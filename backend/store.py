"""Tiny JSON-file database: one file per course in data/courses/.

Good enough for a single-user study app and easy to inspect by hand.
Swap for MongoDB/SQLite later without touching the RAG code.
"""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from pathlib import Path

from rag.retriever import CourseIndex

ROOT = Path(__file__).resolve().parent.parent
# Where courses and uploads are kept. Locally: ./data. On a server, point DATA_DIR at a
# persistent disk (e.g. /var/data on Render) so files survive restarts and deploys.
DATA = Path(os.getenv("DATA_DIR") or ROOT / "data")
COURSES = DATA / "courses"
UPLOADS = DATA / "uploads"
for folder in (COURSES, UPLOADS):
    folder.mkdir(parents=True, exist_ok=True)

_lock = threading.RLock()
_indexes: dict[tuple, tuple[int, CourseIndex]] = {}  # (course id, *chosen doc ids) -> (version, index)


def new_id() -> str:
    return uuid.uuid4().hex[:10]


def _path(cid: str) -> Path:
    if not cid.isalnum():
        raise KeyError(cid)
    return COURSES / f"{cid}.json"


def list_courses() -> list[dict]:
    out = []
    for f in sorted(COURSES.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        c = json.loads(f.read_text(encoding="utf-8"))
        out.append({"id": c["id"], "name": c["name"], "emoji": c.get("emoji", "📘"),
                    "docs": len(c["docs"]), "created": c["created"]})
    return out


def load(cid: str) -> dict:
    p = _path(cid)
    if not p.exists():
        raise KeyError(cid)
    return json.loads(p.read_text(encoding="utf-8"))


def save(course: dict) -> None:
    with _lock:
        course["version"] = course.get("version", 0) + 1
        tmp = _path(course["id"]).with_suffix(".tmp")
        tmp.write_text(json.dumps(course, ensure_ascii=False), encoding="utf-8")
        # On Windows, antivirus or the search indexer can briefly hold the file open,
        # which makes replace() fail with "Access is denied". Retry for up to ~2 seconds.
        for attempt in range(20):
            try:
                tmp.replace(_path(course["id"]))
                break
            except PermissionError:
                if attempt == 19:
                    raise
                time.sleep(0.1)


def create(name: str, emoji: str = "📘") -> dict:
    course = {"id": new_id(), "name": name.strip() or "Untitled course", "emoji": emoji,
              "created": time.time(), "docs": [], "mastery": {}, "activity": [], "version": 0}
    save(course)
    return course


def delete(cid: str) -> None:
    with _lock:
        _path(cid).unlink(missing_ok=True)
        for key in [k for k in _indexes if k[0] == cid]:
            del _indexes[key]
        folder = UPLOADS / cid
        if folder.exists():
            for f in folder.iterdir():
                f.unlink()
            folder.rmdir()


def index(cid: str, doc_ids: list[str] | None = None) -> CourseIndex:
    """Build (or reuse) the search index for a course. Rebuilt only when docs change.
    With `doc_ids`, the index covers only those files (for a quiz/paper from chosen files)."""
    course = load(cid)
    docs_version = course.get("docs_version", 0)
    chosen = sorted(set(doc_ids or []) & {d["id"] for d in course["docs"]})
    if len(chosen) == len(course["docs"]):
        chosen = []  # every file chosen: same as the whole course
    key = (cid, *chosen)
    cached = _indexes.get(key)
    if cached and cached[0] == docs_version:
        return cached[1]
    docs = [d for d in course["docs"] if d["id"] in chosen] if chosen else course["docs"]
    idx = CourseIndex(docs)
    _indexes[key] = (docs_version, idx)
    return idx


def log(course: dict, kind: str, detail: str) -> None:
    course.setdefault("activity", []).insert(0, {"kind": kind, "detail": detail, "ts": time.time()})
    del course["activity"][60:]


def record_mastery(course: dict, key: str, label: str, correct: bool) -> None:
    m = course.setdefault("mastery", {}).setdefault(key, {"label": label, "right": 0, "seen": 0})
    m["seen"] += 1
    m["right"] += int(correct)
    m["last"] = time.time()
