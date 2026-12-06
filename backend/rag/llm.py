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
    "groq": ("https://api.groq.com/openai/v1", "llama-3.3-70b-versatile"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash"),
    "ollama": ("http://localhost:11434/v1", "llama3.1"),
}
ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-5-5"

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
    return os.getenv("LLM_MODEL", "").strip() or default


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
        for attempt in range(3):
            r = httpx.post(
                f"{base.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {key or 'ollama'}"},
                json={
                    "model": _model(p),
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                },
                timeout=120,
            )
            if r.status_code != 429 or attempt == 2:
                break
            # Rate limited ("too many tokens this minute"): wait as long as the server asks, then retry.
            wait = min(float(r.headers.get("retry-after") or 10), 30)
            print(f"[llm] {p} rate limit, retrying in {wait:.0f}s")
            time.sleep(wait)
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"] or ""
    except httpx.HTTPStatusError as exc:
        raise LLMError(f"{p} returned {exc.response.status_code}: {exc.response.text[:200]}") from exc
    except (httpx.HTTPError, KeyError, IndexError) as exc:
        raise LLMError(f"{p} request failed: {exc}") from exc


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
