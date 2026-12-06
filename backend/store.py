"""Storage for courses and uploaded files.

Each course is one JSON document (name, files' text chunks, progress, study pack) saved at
`courses/<id>.json`; uploaded files are saved at `uploads/<course id>/<file id>.<ext>`.
Where those bytes live depends on the settings:

  * Local folder (default):  ./data, or DATA_DIR if set. Easy to inspect by hand.
  * Supabase Storage:        when SUPABASE_URL and SUPABASE_SERVICE_KEY are set (used on the
                             free Render plan, whose own disk is wiped on every restart).

Courses are also kept in memory, so reading one is instant; every change is written through
to storage straight away. This assumes one server process, which is how Inkling runs.
"""
from __future__ import annotations

import copy
import json
import os
import threading
import time
import uuid
from pathlib import Path

import httpx

from rag.retriever import CourseIndex

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.getenv("DATA_DIR") or ROOT / "data")


# ====================================================================== where bytes live
class LocalFiles:
    """Files in a folder on this computer."""

    def __init__(self, base: Path):
        self.base = base
        for sub in ("courses", "uploads"):
            (base / sub).mkdir(parents=True, exist_ok=True)

    def put(self, path: str, data: bytes) -> None:
        dest = self.base / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        tmp.write_bytes(data)  # write a copy first, then swap it in: a crash can't corrupt the file
        # On Windows, antivirus or the search indexer can briefly hold the file open,
        # which makes replace() fail with "Access is denied". Retry for up to ~2 seconds.
        for attempt in range(20):
            try:
                tmp.replace(dest)
                return
            except PermissionError:
                if attempt == 19:
                    raise
                time.sleep(0.1)

    def get(self, path: str) -> bytes | None:
        p = self.base / path
        return p.read_bytes() if p.exists() else None

    def delete(self, paths: list[str]) -> None:
        for path in paths:
            (self.base / path).unlink(missing_ok=True)

    def list(self, folder: str) -> list[str]:
        """File names (not paths) directly inside `folder`."""
        d = self.base / folder
        return [f.name for f in d.iterdir() if f.is_file() and not f.name.endswith(".tmp")] if d.exists() else []


class SupabaseFiles:
    """Files in a private Supabase Storage bucket, through its REST API."""

    def __init__(self, url: str, key: str, bucket: str):
        self.api = f"{url.rstrip('/')}/storage/v1"
        self.bucket = bucket
        # Legacy keys are JWTs ("eyJ..."), sent in both headers. New secret keys ("sb_secret_...")
        # go only in `apikey`; Supabase turns them into a token itself.
        headers = {"apikey": key}
        if key.startswith("eyJ"):
            headers["Authorization"] = f"Bearer {key}"
        self.http = httpx.Client(headers=headers, timeout=60)
        self._ensure_bucket()

    def _ensure_bucket(self) -> None:
        r = self.http.post(f"{self.api}/bucket", json={"id": self.bucket, "name": self.bucket, "public": False})
        if r.status_code >= 400 and "exist" not in r.text.lower():
            raise RuntimeError(f"Supabase: couldn't create the '{self.bucket}' bucket: {r.status_code} {r.text[:200]}")

    def _url(self, path: str) -> str:
        return f"{self.api}/object/{self.bucket}/{path}"

    def put(self, path: str, data: bytes) -> None:
        r = self.http.post(self._url(path), content=data,
                           headers={"x-upsert": "true", "content-type": "application/octet-stream"})
        r.raise_for_status()

    def get(self, path: str) -> bytes | None:
        r = self.http.get(self._url(path))
        if r.status_code in (400, 404):  # Supabase answers 400 "Object not found" for missing files
            return None
        r.raise_for_status()
        return r.content

    def delete(self, paths: list[str]) -> None:
        if paths:
            self.http.request("DELETE", f"{self.api}/object/{self.bucket}", json={"prefixes": paths}).raise_for_status()

    def list(self, folder: str) -> list[str]:
        names, offset = [], 0
        while True:
            r = self.http.post(f"{self.api}/object/list/{self.bucket}",
                               json={"prefix": folder.rstrip("/") + "/", "limit": 1000, "offset": offset})
            r.raise_for_status()
            page = [o["name"] for o in r.json() if o.get("id")]  # entries without an id are sub-folders
            names += page
            if len(page) < 1000:
                return names
            offset += 1000


def _files():
    # Keys never contain spaces; drop any line break that sneaks in when a key is pasted.
    url, key = os.getenv("SUPABASE_URL", "").strip(), "".join(os.getenv("SUPABASE_SERVICE_KEY", "").split())
    if url and key:
        print(f"[store] saving courses and uploads in Supabase Storage ({url})")
        return SupabaseFiles(url, key, os.getenv("SUPABASE_BUCKET", "inkling").strip() or "inkling")
    print(f"[store] saving courses and uploads in {DATA}")
    return LocalFiles(DATA)


FILES = _files()
_lock = threading.RLock()
_courses: dict[str, dict] = {}  # course id -> course, kept in memory after the first read
_indexes: dict[tuple, tuple[int, CourseIndex]] = {}  # (course id, *chosen doc ids) -> (version, index)


# ====================================================================== courses
def new_id() -> str:
    return uuid.uuid4().hex[:10]


def _course_path(cid: str) -> str:
    if not cid.isalnum():
        raise KeyError(cid)
    return f"courses/{cid}.json"


def _read(cid: str) -> dict:
    """The stored course (shared, don't modify). Raises KeyError if there is none."""
    with _lock:
        if cid not in _courses:
            raw = FILES.get(_course_path(cid))
            if raw is None:
                raise KeyError(cid)
            _courses[cid] = json.loads(raw)
        return _courses[cid]


def _all_courses() -> list[dict]:
    out = []
    for name in FILES.list("courses"):
        if name.endswith(".json"):
            try:
                out.append(_read(name[:-5]))
            except KeyError:
                continue
    return out


def owns(cid: str, owner: str) -> bool:
    """Is this course owner's? (False if there's no such course.)"""
    try:
        return _read(cid).get("owner") == owner
    except KeyError:
        return False


def adopt_unowned(owner: str) -> None:
    """Give courses made before accounts existed to `owner` (the first account)."""
    for c in _all_courses():
        if not c.get("owner"):
            course = load(c["id"])
            course["owner"] = owner
            save(course)


def list_courses(owner: str) -> list[dict]:
    """The courses that belong to `owner`, most recently changed first."""
    out = []
    for c in _all_courses():
        if c.get("owner") == owner:
            out.append({"id": c["id"], "name": c["name"], "emoji": c.get("emoji", "📘"),
                        "docs": len(c["docs"]), "created": c["created"], "updated": c.get("updated", c["created"])})
    return sorted(out, key=lambda c: c["updated"], reverse=True)


def load(cid: str) -> dict:
    """A copy of the course that the caller may change and then pass to save()."""
    return copy.deepcopy(_read(cid))


def save(course: dict) -> None:
    with _lock:
        course["version"] = course.get("version", 0) + 1
        course["updated"] = time.time()
        FILES.put(_course_path(course["id"]), json.dumps(course, ensure_ascii=False).encode("utf-8"))
        _courses[course["id"]] = copy.deepcopy(course)


def create(name: str, owner: str, emoji: str = "📘") -> dict:
    course = {"id": new_id(), "owner": owner, "name": name.strip() or "Untitled course", "emoji": emoji,
              "created": time.time(), "docs": [], "mastery": {}, "activity": [], "version": 0}
    save(course)
    return course


def delete(cid: str) -> None:
    with _lock:
        uploads = [f"uploads/{cid}/{name}" for name in FILES.list(f"uploads/{cid}")]
        FILES.delete([_course_path(cid), *uploads])
        _courses.pop(cid, None)
        for key in [k for k in _indexes if k[0] == cid]:
            del _indexes[key]


# ====================================================================== uploaded files
def _upload_path(cid: str, doc_id: str, ext: str) -> str:
    return f"uploads/{cid}/{doc_id}.{ext}"


def save_upload(cid: str, doc_id: str, ext: str, data: bytes) -> None:
    FILES.put(_upload_path(cid, doc_id, ext), data)


def read_upload(cid: str, doc: dict) -> bytes | None:
    return FILES.get(_upload_path(cid, doc["id"], doc["ext"]))


def delete_upload(cid: str, doc: dict) -> None:
    FILES.delete([_upload_path(cid, doc["id"], doc["ext"])])


# ====================================================================== search index
def index(cid: str, doc_ids: list[str] | None = None) -> CourseIndex:
    """Build (or reuse) the search index for a course. Rebuilt only when docs change.
    With `doc_ids`, the index covers only those files (for a quiz/paper from chosen files)."""
    course = _read(cid)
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


# ====================================================================== small helpers
def log(course: dict, kind: str, detail: str) -> None:
    course.setdefault("activity", []).insert(0, {"kind": kind, "detail": detail, "ts": time.time()})
    del course["activity"][60:]


def record_mastery(course: dict, key: str, label: str, correct: bool) -> None:
    m = course.setdefault("mastery", {}).setdefault(key, {"label": label, "right": 0, "seen": 0})
    m["seen"] += 1
    m["right"] += int(correct)
    m["last"] = time.time()
