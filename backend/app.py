"""Inkling API (FastAPI). Run from the project root:

    .venv\\Scripts\\python -m uvicorn app:app --app-dir backend --port 8765

All endpoints live under /api; the frontend is served as static files at /.
Everyone signs in with their own account (see auth.py); each course belongs to one account.
On a public server also set LOCK_AI_SETTINGS=1.
"""
from __future__ import annotations

import os
import re
import tempfile
import time
from pathlib import Path

from dotenv import load_dotenv

ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(ENV_FILE)

from fastapi import FastAPI, File, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import BaseModel  # noqa: E402

import auth  # noqa: E402
import store  # noqa: E402
from rag import generators, llm  # noqa: E402
from rag.chunking import chunk_sections  # noqa: E402
from rag.ingest import IngestError, extract  # noqa: E402

app = FastAPI(title="Inkling - RAG-SLCM")


@app.on_event("startup")
def _check_ai():  # logs whether the AI key/model work, without slowing the start
    import threading
    threading.Thread(target=llm.self_test, daemon=True).start()
app.middleware("http")(auth.middleware)
FRONTEND = store.ROOT / "frontend"
MAX_UPLOAD_MB = 40


def course_or_404(cid: str) -> dict:
    try:
        return store.load(cid)
    except KeyError:
        raise HTTPException(404, "Course not found")


def index_with_docs(cid: str, doc_ids: list[str] | None = None):
    """Search index for the course, or only for the chosen files when `doc_ids` is given."""
    course = course_or_404(cid)
    if doc_ids and not set(doc_ids) & {d["id"] for d in course["docs"]}:
        raise HTTPException(400, "None of the chosen files are in this course any more. Pick again.")
    idx = store.index(cid, doc_ids)
    if not idx.chunks:
        raise HTTPException(400, "Upload some study material to this course first.")
    return idx


# ------------------------------------------------------------------ status, health, sign-in
@app.get("/api/status")
def status(request: Request):
    user = auth.get_user(request.state.user)
    return {"llm": llm.describe(), "semantic": os.getenv("SEMANTIC_SEARCH") == "1",
            "user": auth.public(user) if user else None, "ai_locked": ai_locked()}


@app.get("/api/health")
def health():  # for the host's health check; open without signing in
    return {"ok": True}


class SignUp(BaseModel):
    name: str
    email: str
    password: str


class Login(BaseModel):
    email: str
    password: str


def _signed_in_as(user: dict, request: Request) -> JSONResponse:
    response = JSONResponse({"user": auth.public(user)})
    auth.set_cookie(response, request, user["id"])
    return response


@app.post("/api/signup")
def signup(body: SignUp, request: Request):
    try:
        return _signed_in_as(auth.sign_up(body.name, body.email, body.password), request)
    except auth.AuthError as e:
        raise HTTPException(400, str(e))


@app.post("/api/login")
def login(body: Login, request: Request):
    try:
        return _signed_in_as(auth.sign_in(body.email, body.password), request)
    except auth.AuthError as e:
        raise HTTPException(401, str(e))


@app.post("/api/logout")
def logout():
    response = JSONResponse({"ok": True})
    response.delete_cookie(auth.COOKIE)
    return response


# ------------------------------------------------------------------ connect an AI (API key)
# The key is typed into the app once, tested, then saved to the local .env file (never to git,
# never sent back to the browser in full). On a public server set LOCK_AI_SETTINGS=1: the key
# then comes only from the host's environment variables and nobody can change it from the app.
def ai_locked() -> bool:
    return os.getenv("LOCK_AI_SETTINGS", "") == "1"


def _refuse_if_locked() -> None:
    if ai_locked():
        raise HTTPException(403, "The AI key on this site is set by the admin in the server settings.")
class LLMSettings(BaseModel):
    provider: str
    api_key: str = ""  # empty = keep the key already saved
    model: str = ""


def _save_env(values: dict[str, str]) -> None:
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
    for key, value in values.items():
        new = f"{key}={value}"
        for i, line in enumerate(lines):
            if re.match(rf"^\s*{key}\s*=", line):
                lines[i] = new
                break
        else:
            lines.append(new)
    ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


@app.get("/api/settings/llm")
def llm_settings():
    key = os.getenv("LLM_API_KEY", "").strip()
    return {"provider": llm.provider(), "model": os.getenv("LLM_MODEL", "").strip(),
            "has_key": bool(key), "key_hint": f"…{key[-4:]}" if len(key) > 8 else "",
            "providers": llm.PROVIDERS, "locked": ai_locked(), **llm.describe()}


@app.post("/api/settings/llm")
def connect_llm(body: LLMSettings):
    _refuse_if_locked()
    provider = body.provider.strip().lower()
    if provider not in llm.PROVIDERS:
        raise HTTPException(400, "Unknown AI provider.")
    old = {k: os.getenv(k, "") for k in ("LLM_PROVIDER", "LLM_API_KEY", "LLM_MODEL")}
    same_provider = provider == old["LLM_PROVIDER"].strip().lower()
    new = {"LLM_PROVIDER": provider,
           "LLM_API_KEY": body.api_key.strip() or (old["LLM_API_KEY"] if same_provider else ""),
           "LLM_MODEL": body.model.strip()}
    if provider != "ollama" and not new["LLM_API_KEY"]:
        raise HTTPException(400, "Paste your API key first.")
    os.environ.update(new)
    try:
        llm.chat("You are a connection test.", "Reply with the single word: ok", max_tokens=10)
    except llm.LLMError as exc:
        os.environ.update(old)  # keep the previous working setup
        raise HTTPException(400, f"That key didn't work: {exc}")
    _save_env(new)
    return llm.describe()


@app.delete("/api/settings/llm")
def disconnect_llm():
    _refuse_if_locked()
    os.environ["LLM_API_KEY"] = ""
    _save_env({"LLM_API_KEY": ""})
    return llm.describe()


class NewCourse(BaseModel):
    name: str
    emoji: str = "📘"


@app.get("/api/courses")
def courses(request: Request):
    return store.list_courses(request.state.user)  # only this account's courses


@app.post("/api/courses")
def create_course(body: NewCourse, request: Request):
    return store.create(body.name, request.state.user, body.emoji)


@app.patch("/api/courses/{cid}")
def rename_course(cid: str, body: NewCourse):
    course = course_or_404(cid)
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "Give the course a name")
    course["name"], course["emoji"] = name[:80], body.emoji or course.get("emoji", "📘")
    store.save(course)
    return {"id": cid, "name": course["name"], "emoji": course["emoji"]}


@app.delete("/api/courses/{cid}")
def delete_course(cid: str):
    course_or_404(cid)
    store.delete(cid)
    return {"ok": True}


@app.get("/api/courses/{cid}")
def course_detail(cid: str):
    course = course_or_404(cid)
    idx = store.index(cid)
    docs = [{k: d[k] for k in ("id", "name", "ext", "size", "sections", "uploaded")} | {"chunks": len(d["chunks"])}
            for d in course["docs"]]
    return {
        "id": course["id"], "name": course["name"], "emoji": course.get("emoji", "📘"),
        "docs": docs, "chunks": len(idx.chunks),
        "keyterms": [{"term": t["term"], "key": t["key"], "score": t["score"]} for t in idx.keyterms[:24]],
        "activity": course.get("activity", [])[:12],
    }


# ------------------------------------------------------------------ study pack
# Made automatically after an upload: summary, MCQs, flashcards and a mid-sem paper.
# Each part is generated once and cached in the course until its files change.
PACK_PARTS = {
    "summary": lambda idx, name: generators.summary(idx),
    "mcqs": lambda idx, name: generators.mcqs(idx, 10),
    "flashcards": lambda idx, name: generators.flashcards(idx, 12),
    "paper": lambda idx, name: generators.paper(idx, "mid_sem", name),
}


def _pack(course: dict) -> dict:
    """The cached pack, or {} if the files changed since, or if it was made offline
    and an AI is connected now (so it is rebuilt with the AI)."""
    pack = course.get("pack") or {}
    if pack.get("docs_version") != course.get("docs_version", 0):
        return {}
    if llm.available() and pack.get("made_with") != llm.provider():
        return {}
    return pack


@app.get("/api/courses/{cid}/pack")
def get_pack(cid: str):
    pack = _pack(course_or_404(cid))
    return {part: pack.get(part) for part in PACK_PARTS}


@app.post("/api/courses/{cid}/pack/{part}")
def make_pack_part(cid: str, part: str, fresh: bool = False):
    if part not in PACK_PARTS:
        raise HTTPException(404, f"Unknown part '{part}'")
    course = course_or_404(cid)
    cached = _pack(course).get(part)
    if cached is not None and not fresh:
        return cached
    result = PACK_PARTS[part](index_with_docs(cid), course["name"])
    if part == "mcqs":
        result = {"questions": result}
    elif part == "flashcards":
        result = {"cards": result}
    course = store.load(cid)  # re-read: other parts may have been saved meanwhile
    pack = _pack(course) or {"docs_version": course.get("docs_version", 0),
                             "made_with": llm.provider() if llm.available() else "offline"}
    pack[part] = result
    course["pack"] = pack
    store.save(course)
    return result


# ------------------------------------------------------------------ documents
def _extract_bytes(data: bytes, name: str):
    """ingest.extract() reads from a file path, so give it a temporary copy of the upload."""
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        path = Path(tmp) / f"upload{Path(name).suffix.lower()}"
        path.write_bytes(data)
        return extract(path, name)


@app.post("/api/courses/{cid}/documents")
async def upload(cid: str, files: list[UploadFile] = File(...)):
    course = course_or_404(cid)
    results = []
    for f in files:
        name = Path(f.filename or "upload").name
        ext = Path(name).suffix.lower().lstrip(".")
        data = await f.read()
        if len(data) > MAX_UPLOAD_MB * 1024 * 1024:
            results.append({"name": name, "error": f"Larger than {MAX_UPLOAD_MB} MB"})
            continue
        if any(d["name"] == name and d["size"] == len(data) for d in course["docs"]):
            results.append({"name": name, "error": "Already in this course"})
            continue
        try:
            sections = _extract_bytes(data, name)
        except IngestError as exc:
            results.append({"name": name, "error": str(exc)})
            continue
        except Exception as exc:  # corrupt file etc.
            results.append({"name": name, "error": f"Could not read file: {exc}"})
            continue
        doc_id = store.new_id()
        chunks = chunk_sections(sections, doc_id)
        store.save_upload(cid, doc_id, ext, data)  # keep the original, for re-reading later
        course["docs"].append({"id": doc_id, "name": name, "ext": ext, "size": len(data),
                               "sections": len(sections), "uploaded": time.time(), "chunks": chunks})
        store.log(course, "upload", name)
        results.append({"name": name, "ok": True, "sections": len(sections), "chunks": len(chunks)})
    course["docs_version"] = course.get("docs_version", 0) + 1
    store.save(course)
    return {"results": results}


@app.delete("/api/courses/{cid}/documents/{doc_id}")
def delete_document(cid: str, doc_id: str):
    course = course_or_404(cid)
    for doc in [d for d in course["docs"] if d["id"] == doc_id]:
        store.delete_upload(cid, doc)
    course["docs"] = [d for d in course["docs"] if d["id"] != doc_id]
    course["docs_version"] = course.get("docs_version", 0) + 1
    store.save(course)
    return {"ok": True}


@app.post("/api/courses/{cid}/reindex")
def reindex(cid: str):
    """Re-read every stored file with the current ingest code (after improving ingest.py)."""
    course = course_or_404(cid)
    for doc in course["docs"]:
        data = store.read_upload(cid, doc)
        if data is None:
            continue
        sections = _extract_bytes(data, doc["name"])
        doc["chunks"] = chunk_sections(sections, doc["id"])
        doc["sections"] = len(sections)
    course["docs_version"] = course.get("docs_version", 0) + 1
    store.save(course)
    return {"ok": True, "docs": len(course["docs"])}


@app.get("/api/courses/{cid}/chunks/{chunk_id}")
def chunk(cid: str, chunk_id: str):
    idx = index_with_docs(cid)
    c = idx.by_id.get(chunk_id)
    if not c:
        raise HTTPException(404, "Passage not found")
    return {"id": c["id"], "text": c["text"], "loc": c["loc"], "doc": idx.doc_name(c["doc_id"])}


# ------------------------------------------------------------------ study tools
class Ask(BaseModel):
    question: str
    history: list[dict] = []
    style: str = "default"


@app.post("/api/courses/{cid}/ask")
def ask(cid: str, body: Ask):
    if not body.question.strip():
        raise HTTPException(400, "Ask a question first.")
    result = generators.answer(index_with_docs(cid), body.question, body.history, body.style)
    course = store.load(cid)
    store.log(course, "ask", body.question[:120])
    store.save(course)
    return result


class Generate(BaseModel):
    count: int = 10
    topic: str = ""
    difficulty: str = "medium"
    doc_ids: list[str] = []  # empty = all files in the course


@app.post("/api/courses/{cid}/mcq")
def mcq(cid: str, body: Generate):
    qs = generators.mcqs(index_with_docs(cid, body.doc_ids), max(1, min(body.count, 25)), body.topic, body.difficulty)
    if not qs:
        raise HTTPException(400, "Not enough material to write questions yet - upload more notes.")
    return {"questions": qs}


@app.post("/api/courses/{cid}/flashcards")
def cards(cid: str, body: Generate):
    return {"cards": generators.flashcards(index_with_docs(cid, body.doc_ids), max(1, min(body.count, 40)), body.topic)}


class PaperReq(BaseModel):
    preset: str = "mid_sem"
    course_title: str = ""
    institute: str = ""
    topic: str = ""
    doc_ids: list[str] = []  # empty = all files in the course


@app.post("/api/courses/{cid}/paper")
def paper(cid: str, body: PaperReq):
    idx = index_with_docs(cid, body.doc_ids)
    result = generators.paper(idx, body.preset, body.course_title or store.load(cid)["name"], body.institute, body.topic)
    course = store.load(cid)
    store.log(course, "paper", result["header"]["exam"])
    store.save(course)
    return result


@app.get("/api/presets")
def presets():
    return {k: {"label": v["label"], "duration": v["duration"],
                "marks": sum(s["attempt"] * s["marks"] for s in v["sections"])}
            for k, v in generators.PRESETS.items()}


class VivaQ(BaseModel):
    topic: str = ""


@app.post("/api/courses/{cid}/viva/question")
def viva_question(cid: str, body: VivaQ):
    q = generators.viva_question(index_with_docs(cid), store.load(cid).get("mastery", {}), body.topic)
    if not q:
        raise HTTPException(400, "Not enough material for a viva yet.")
    return q


class VivaA(BaseModel):
    question: str
    answer: str
    key: str
    term: str
    chunks: list[str]


@app.post("/api/courses/{cid}/viva/grade")
def viva_grade(cid: str, body: VivaA):
    result = generators.viva_grade(index_with_docs(cid), body.question, body.answer, body.key, body.chunks)
    course = store.load(cid)
    store.record_mastery(course, body.key, body.term, result["score"] >= 6)
    store.log(course, "viva", f"{body.term}: {result['score']}/10")
    store.save(course)
    return result


# ------------------------------------------------------------------ progress & concept map
class Attempt(BaseModel):
    topic: str
    correct: bool
    kind: str = "quiz"


def _key(label: str) -> str:
    return re.sub(r"\s+", " ", label.lower()).strip()


@app.post("/api/courses/{cid}/progress")
def progress_record(cid: str, attempts: list[Attempt]):
    course = course_or_404(cid)
    for a in attempts:
        store.record_mastery(course, _key(a.topic), a.topic, a.correct)
    if attempts:
        right = sum(a.correct for a in attempts)
        store.log(course, attempts[0].kind, f"{right}/{len(attempts)} correct")
    store.save(course)
    return {"ok": True}


@app.get("/api/courses/{cid}/progress")
def progress(cid: str):
    course = course_or_404(cid)
    idx = store.index(cid)
    mastery = course.get("mastery", {})
    rows = []
    for key, m in mastery.items():
        rows.append({"key": key, "label": m["label"], "right": m["right"], "seen": m["seen"],
                     "level": round((m["right"] + 1) / (m["seen"] + 2), 2)})
    rows.sort(key=lambda r: r["level"])
    seen = set(mastery)
    untouched = [t["term"] for t in idx.keyterms if t["key"] not in seen][:10]
    total_seen = sum(m["seen"] for m in mastery.values())
    total_right = sum(m["right"] for m in mastery.values())
    return {"topics": rows, "untouched": untouched, "attempts": total_seen,
            "accuracy": round(total_right / total_seen, 2) if total_seen else None,
            "coverage": round(len(seen & {t["key"] for t in idx.keyterms}) / max(len(idx.keyterms), 1), 2),
            "activity": course.get("activity", [])[:20]}


@app.get("/api/courses/{cid}/graph")
def graph(cid: str):
    idx = index_with_docs(cid)
    mastery = store.load(cid).get("mastery", {})
    nodes = []
    for t, n in zip(idx.keyterms, idx.graph["nodes"]):
        m = mastery.get(t["key"])
        nodes.append({**n, "definition": t["definition"], "chunk": t["definition_chunk"],
                      "mastery": None if not m else round((m["right"] + 1) / (m["seen"] + 2), 2)})
    return {"nodes": nodes, "edges": idx.graph["edges"]}


class FreshStatic(StaticFiles):
    """Serve the frontend with 'no-cache' so a browser refresh always picks up edited JS/CSS."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount("/", FreshStatic(directory=FRONTEND, html=True), name="frontend")
