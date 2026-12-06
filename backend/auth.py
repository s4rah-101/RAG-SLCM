"""Accounts: sign up, sign in, sign out. Every course belongs to the account that made it.

How it works (no extra service needed; it uses the same storage as the courses):
  * Sign up: name + email + password. The password is never stored. We keep a random
    "salt" and the scrypt hash of salt + password, at `users/<user id>.json`.
    The user id is derived from the email, so looking an account up by email is one read.
  * Sign in: hash the typed password with the stored salt and compare.
  * After that, a cookie keeps you signed in for 30 days. The cookie holds your user id,
    an expiry time and an HMAC signature made with a server secret, so it can't be forged
    or edited (change the id and the signature no longer matches).
  * The middleware below runs before every request. It sends visitors who aren't signed in
    to the login page, and returns "not found" for any course that isn't theirs.

The server secret comes from SESSION_SECRET if set; otherwise one is made once and saved in
storage (`secrets/session.key`), so restarts don't sign everyone out.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import threading
import time

from fastapi import Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse

import store

COOKIE = "inkling_session"
MAX_AGE = 30 * 24 * 3600  # 30 days
# Reachable without signing in: the login page, its stylesheet, and the health check.
OPEN_PATHS = {"/login.html", "/js/motion.js", "/api/login", "/api/signup", "/api/health"}  # motion.js: login page animation
OPEN_PREFIXES = ("/css/",)

_lock = threading.Lock()
_secret: bytes | None = None


class AuthError(Exception):
    """A sign-up or sign-in problem to show to the user."""


# ------------------------------------------------------------------ server secret
def secret() -> bytes:
    global _secret
    if _secret is None:
        env = os.getenv("SESSION_SECRET", "").strip()
        if env:
            _secret = env.encode()
        else:
            with _lock:
                _secret = store.FILES.get("secrets/session.key")
                if not _secret:
                    _secret = secrets.token_hex(32).encode()
                    store.FILES.put("secrets/session.key", _secret)
    return _secret


# ------------------------------------------------------------------ accounts
def normal_email(email: str) -> str:
    return email.strip().lower()


def user_id(email: str) -> str:
    return hashlib.sha256(normal_email(email).encode()).hexdigest()[:20]


def _path(uid: str) -> str:
    if not uid.isalnum():
        raise KeyError(uid)
    return f"users/{uid}.json"


def get_user(uid: str | None) -> dict | None:
    if not uid:
        return None
    try:
        raw = store.FILES.get(_path(uid))
    except KeyError:
        return None
    return json.loads(raw) if raw else None


def _hash(password: str, salt: bytes) -> str:
    # scrypt is deliberately slow and memory-hungry, so stolen hashes are very hard to crack.
    return hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32).hex()


def sign_up(name: str, email: str, password: str) -> dict:
    email, name = normal_email(email), name.strip()[:60]
    if "@" not in email or "." not in email.split("@")[-1] or len(email) > 200:
        raise AuthError("Enter a valid email address.")
    if len(password) < 8:
        raise AuthError("Use a password of at least 8 characters.")
    if not name:
        raise AuthError("Tell us your name.")
    uid = user_id(email)
    with _lock:
        if get_user(uid):
            raise AuthError("There's already an account with that email. Sign in instead.")
        first = not store.FILES.list("users")
        salt = secrets.token_bytes(16)
        user = {"id": uid, "name": name, "email": email, "salt": salt.hex(),
                "hash": _hash(password, salt), "created": time.time()}
        store.FILES.put(_path(uid), json.dumps(user).encode())
    if first:
        # Courses made before accounts existed have no owner; the first account gets them.
        store.adopt_unowned(uid)
    return user


def sign_in(email: str, password: str) -> dict:
    user = get_user(user_id(email))
    # Compare even when there's no such account, so the reply takes the same time either way.
    expected = user["hash"] if user else "0" * 64
    actual = _hash(password, bytes.fromhex(user["salt"]) if user else b"no-such-user")
    if not user or not hmac.compare_digest(actual, expected):
        time.sleep(1)  # makes guessing passwords slow
        raise AuthError("Wrong email or password.")
    return user


def public(user: dict) -> dict:
    """What the browser may see about an account."""
    return {"id": user["id"], "name": user["name"], "email": user["email"]}


# ------------------------------------------------------------------ session cookie
def _sign(text: str) -> str:
    return hmac.new(secret(), text.encode(), hashlib.sha256).hexdigest()


def make_token(uid: str) -> str:
    body = f"{uid}.{int(time.time()) + MAX_AGE}"
    return f"{body}.{_sign(body)}"


def read_token(token: str) -> str | None:
    """The user id in a valid, unexpired cookie, else None."""
    try:
        uid, expires, sig = token.split(".")
        if hmac.compare_digest(sig, _sign(f"{uid}.{expires}")) and int(expires) > time.time():
            return uid
    except ValueError:
        pass
    return None


def set_cookie(response, request: Request, uid: str) -> None:
    response.set_cookie(COOKIE, make_token(uid), max_age=MAX_AGE, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https")


# ------------------------------------------------------------------ runs before every request
async def middleware(request: Request, call_next):
    path = request.url.path
    request.state.user = uid = read_token(request.cookies.get(COOKIE, ""))
    if path in OPEN_PATHS or path.startswith(OPEN_PREFIXES):
        return await call_next(request)
    if not uid:
        if path.startswith("/api/"):
            return JSONResponse({"detail": "Please sign in."}, status_code=401)
        return RedirectResponse("/login.html", status_code=303)
    # /api/courses/<id>/...: only the owner may see or change a course.
    parts = path.split("/")
    # (run_in_threadpool: the first read of a course may go over the network to Supabase.)
    if path.startswith("/api/courses/") and len(parts) > 3 and parts[3] \
            and not await run_in_threadpool(store.owns, parts[3], uid):
        return JSONResponse({"detail": "Course not found"}, status_code=404)
    return await call_next(request)
