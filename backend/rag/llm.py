"""RAG step 4 - GENERATE: one small wrapper around whichever LLM the team uses.

Set LLM_PROVIDER in .env to one of: gemini, groq, openai, ollama, anthropic.
Leave it empty to run fully offline (the app then uses its built-in
extractive / template generators, so every feature still works).

Gemini, Groq, OpenAI and Ollama all speak the same "OpenAI-compatible"
chat API, so one function covers them. Anthropic has its own format.
"""
from __future__ import annotations

import json
import os
import re
import time

import httpx

OPENAI_COMPATIBLE = {
    "openai": ("https://api.openai.com/v1", "gpt-4o-mini"),
    "groq": ("https://api.groq.com/openai/v1", "openai/gpt-oss-120b"),  # Llama 3.3 70B was retired in 2026
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash"),
    "ollama": ("http://localhost:11434/v1", "llama3.1"),
}
ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-5-5"

# If a provider retires its model ("model_not_found"), Inkling asks the provider which models
# exist and switches to the first one from this list (or any chat model) by itself.
PREFERRED = {
    "groq": ["openai/gpt-oss-120b", "qwen/qwen3.6-27b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"],
}
_switched: dict[str, str] = {}  # provider -> model picked after the configured one disappeared

# Shown in the app's "Connect AI" screen.
PROVIDERS = {
    "gemini": {"label": "Google Gemini", "free": True, "key_url": "https://aistudio.google.com/apikey"},
    "groq": {"label": "Groq", "free": True, "key_url": "https://console.groq.com/keys"},
    "openai": {"label": "OpenAI", "free": False, "key_url": "https://platform.openai.com/api-keys"},
    "anthropic": {"label": "Anthropic Claude", "free": False, "key_url": "https://console.anthropic.com/"},
    "ollama": {"label": "Ollama (local, no key)", "free": True, "key_url": "https://ollama.com/download"},
}


class LLMError(Exception):
    pass


def provider() -> str:
    return os.getenv("LLM_PROVIDER", "").strip().lower()


def available() -> bool:
    p = provider()
    if p == "ollama":
        return True
    return p in (*OPENAI_COMPATIBLE, "anthropic") and bool(os.getenv("LLM_API_KEY", "").strip())


def describe() -> dict:
    p = provider()
    if not available():
        return {"online": False, "provider": "offline", "model": "built-in generators"}
    return {"online": True, "provider": p, "model": _model(p)}


def _model(p: str) -> str:
    default = ANTHROPIC_DEFAULT_MODEL if p == "anthropic" else OPENAI_COMPATIBLE[p][1]
    return _switched.get(p) or os.getenv("LLM_MODEL", "").strip() or default


def _pick_model(p: str, base: str, key: str, gone: str) -> str | None:
    """The configured model no longer exists: list the provider's models and choose another."""
    try:
        r = httpx.get(f"{base.rstrip('/')}/models", headers={"Authorization": f"Bearer {key}"}, timeout=30)
        r.raise_for_status()
        ids = [m["id"] for m in r.json().get("data", []) if m.get("active", True)]
    except (httpx.HTTPError, KeyError, ValueError):
        return None
    chat = [i for i in ids if i != gone and not re.search(r"whisper|guard|tts|embed|playai|orpheus|compound", i, re.I)]
    choice = next((m for m in PREFERRED.get(p, []) if m in chat), chat[0] if chat else None)
    if choice:
        print(f"[llm] {p}: model '{gone}' is gone, switching to '{choice}'")
        _switched[p] = choice
    return choice


def chat(system: str, user: str, max_tokens: int = 1800, temperature: float = 0.3) -> str:
    p = provider()
    key = "".join(os.getenv("LLM_API_KEY", "").split())  # no line breaks from pasting
    try:
        if p == "anthropic":
            r = httpx.post(
                "https://api.anthropic.com/v1/messages",
                headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
                json={
                    "model": _model(p),
                    "max_tokens": max_tokens,
                    "system": system,
                    "messages": [{"role": "user", "content": user}],
                },
                timeout=120,
            )
            r.raise_for_status()
            return "".join(b.get("text", "") for b in r.json()["content"])

        base = os.getenv("LLM_BASE_URL", "").strip() or OPENAI_COMPATIBLE[p][0]
        if p == "groq":
            # Groq's free tier counts prompt + max_tokens against a tokens-per-minute limit.
            # Llama models don't "think" first, so 4000 is plenty even for an exam paper.
            max_tokens = min(max_tokens, int(os.getenv("LLM_MAX_TOKENS") or 4000))
        for attempt in range(4):
            model = _model(p)
            body = {
                "model": model,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            }
            if p == "groq" and model.startswith("openai/gpt-oss"):
                body["reasoning_effort"] = "low"  # it "thinks" before answering; keep that short
            r = httpx.post(f"{base.rstrip('/')}/chat/completions", headers={"Authorization": f"Bearer {key or 'ollama'}"},
                           json=body, timeout=120)
            if attempt == 3 or r.status_code not in (404, 413, 429):
                break
            if r.status_code == 404 and "model" in r.text:  # model retired: find another one
                if not _pick_model(p, base, key, model):
                    break
            elif r.status_code == 413:  # prompt + max_tokens is over the per-minute token limit
                m = re.search(r"Limit (\d+), Requested (\d+)", r.text)
                smaller = max_tokens - (int(m[2]) - int(m[1])) - 200 if m else max_tokens // 2
                if smaller < 800:
                    break
                print(f"[llm] {p}: request too large, retrying with max_tokens={smaller}")
                max_tokens = smaller
            else:  # 429 rate limited ("too many tokens this minute"): wait as asked, then retry
                wait = min(float(r.headers.get("retry-after") or 10), 30)
                print(f"[llm] {p} rate limit, retrying in {wait:.0f}s")
                time.sleep(wait)
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"] or ""
    except httpx.HTTPStatusError as exc:
        msg = f"{p} returned {exc.response.status_code}: {exc.response.text[:300]}"
        print(f"[llm] ERROR {msg}")  # also in the server log, so it can be read on Render
        raise LLMError(msg) from exc
    except (httpx.HTTPError, KeyError, IndexError, TypeError) as exc:
        print(f"[llm] ERROR {p} request failed: {exc!r}")
        raise LLMError(f"{p} request failed: {exc}") from exc


def self_test() -> None:
    """One tiny request at server start; the result goes to the server log."""
    if not available():
        print("[llm] self-test: no AI configured")
        return
    try:
        reply = chat("Reply with the single word: ok", "ping", max_tokens=300, temperature=0)
        print(f"[llm] self-test OK: {provider()} / {_model(provider())} replied {reply.strip()[:40]!r}")
        # A request the size of a real one (passages in, a JSON quiz out), as the app sends.
        notes = ("A process is a program in execution. The operating system schedules processes on the CPU "
                 "using algorithms such as round robin, shortest job first and priority scheduling. ") * 40
        data = chat_json("Write multiple-choice questions from the notes. Return "
                         '{"questions":[{"stem":"...","options":["..."],"answer":0}]}',
                         "NOTES:\n" + notes + "\n\nWrite 5 questions.", max_tokens=4000)
        print(f"[llm] self-test JSON OK: {len((data or {}).get('questions', []))} questions")
    except LLMError as exc:
        print(f"[llm] self-test FAILED: {exc}")


def chat_json(system: str, user: str, max_tokens: int = 8000):
    """Ask for JSON and parse it, tolerating ```json fences and chatter around it.
    The token budget is generous because "thinking" models (e.g. Gemini 2.5) spend
    part of it before writing, and a cut-off reply is not valid JSON."""
    system += "\nRespond with valid JSON only. No markdown fences."
    text = chat(system, user, max_tokens, 0.4)  # HTTP problems (bad key, quota) raise here, no retry
    try:
        return _parse_json(text)
    except LLMError as exc:
        print(f"[llm] unusable JSON ({exc}), asking once more")
        return _parse_json(chat(system, user, max_tokens, 0.4))


def _parse_json(text: str):
    cleaned = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.M).strip()
    starts = [i for i in (cleaned.find("{"), cleaned.find("[")) if i >= 0]
    if not starts:
        raise LLMError("Model did not return JSON.")
    start = min(starts)
    end = max(cleaned.rfind("}"), cleaned.rfind("]"))
    try:
        return json.loads(cleaned[start : end + 1])
    except json.JSONDecodeError as exc:
        raise LLMError(f"Could not parse model JSON: {exc}") from exc
