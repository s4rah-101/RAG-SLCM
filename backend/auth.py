"""Optional site password, for when Inkling runs on a public server.

Set APP_PASSWORD (e.g. in Render's environment variables) to turn it on. Everyone then
has to type that one shared password once; after that a cookie keeps them signed in for
30 days. Without APP_PASSWORD (on your own laptop) the app stays open, as before.

The cookie holds an HMAC of the password, never the password itself, so changing
APP_PASSWORD signs everybody out.
"""
from __future__ import annotations

import hashlib
import hmac
import os

from fastapi import Request
from fastapi.responses import JSONResponse, RedirectResponse

COOKIE = "inkling_session"
MAX_AGE = 30 * 24 * 3600  # 30 days
# Reachable without signing in: the login page, its stylesheet, and the health check.
OPEN_PATHS = {"/login.html", "/api/login", "/api/health"}
OPEN_PREFIXES = ("/css/",)


def password() -> str:
    return os.getenv("APP_PASSWORD", "")


def enabled() -> bool:
    return bool(password())


def token() -> str:
    return hmac.new(password().encode(), b"inkling-session-v1", hashlib.sha256).hexdigest()


def password_ok(guess: str) -> bool:
    return hmac.compare_digest(guess.encode(), password().encode())


def signed_in(request: Request) -> bool:
    return hmac.compare_digest(request.cookies.get(COOKIE, ""), token())


async def middleware(request: Request, call_next):
    """Runs before every request: lets it through, or asks the visitor to sign in."""
    path = request.url.path
    if not enabled() or path in OPEN_PATHS or path.startswith(OPEN_PREFIXES) or signed_in(request):
        return await call_next(request)
    if path.startswith("/api/"):
        return JSONResponse({"detail": "Please sign in."}, status_code=401)
    return RedirectResponse("/login.html", status_code=303)


def set_cookie(response, request: Request) -> None:
    response.set_cookie(COOKIE, token(), max_age=MAX_AGE, httponly=True, samesite="lax",
                        secure=request.url.scheme == "https")
