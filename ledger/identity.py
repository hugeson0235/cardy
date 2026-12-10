import hashlib
import re
import secrets
import sqlite3
import time
from typing import TYPE_CHECKING

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .db import Database

if TYPE_CHECKING:
    from .demo_proxy import DemoMcpProxy


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_salt BLOB NOT NULL,
    password_hash BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash BLOB PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS auth_rate_limits (
    action TEXT NOT NULL,
    client_hash BLOB NOT NULL,
    attempts INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (action, client_hash)
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_expires_at ON auth_rate_limits(expires_at);
"""

router = APIRouter(prefix="/api/auth", tags=["auth"])

SESSION_COOKIE = "ledger_session"
SESSION_MAX_AGE = 30 * 24 * 60 * 60
AUTH_WINDOW = 10 * 60
TOKEN_PATTERN = re.compile(r"[a-zA-Z0-9_-]{43}")
EMAIL_LOCAL_PATTERN = re.compile(r"[a-zA-Z0-9.!#$%&'*+/=?^`{|}~-]+")
DOMAIN_LABEL_PATTERN = re.compile(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?")
DUMMY_SALT = secrets.token_bytes(16)
INVALID_LOGIN = "이메일 또는 비밀번호를 확인해 주세요."


class Credentials(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


class Registration(Credentials):
    name: str | None = Field(default=None, max_length=80)


def normalize_email(value: str) -> str:
    if len(value) > 320:
        raise HTTPException(422, "올바른 이메일 주소를 입력해 주세요.")
    local, separator, domain = value.strip().partition("@")
    try:
        domain = domain.encode("idna").decode("ascii").lower()
    except UnicodeError:
        domain = ""
    labels = domain.split(".")
    if (
        not separator
        or not EMAIL_LOCAL_PATTERN.fullmatch(local)
        or len(local) > 64
        or local.startswith(".")
        or local.endswith(".")
        or ".." in local
        or len(local) + len(domain) + 1 > 254
        or len(labels) < 2
        or any(not DOMAIN_LABEL_PATTERN.fullmatch(label) for label in labels)
    ):
        raise HTTPException(422, "올바른 이메일 주소를 입력해 주세요.")
    return f"{local.lower()}@{domain}"


def _password_hash(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=2**15, r=8, p=3, dklen=32, maxmem=64 * 1024**2
    )


def _token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def _new_session(connection: sqlite3.Connection, user_id: int, max_age: int = SESSION_MAX_AGE) -> str:
    now = int(time.time())
    token = secrets.token_urlsafe(32)
    connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
    connection.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (_token_hash(token), user_id, now + max_age),
    )
    return token


def create_session_token(db: Database, user_id: int, max_age: int = SESSION_MAX_AGE) -> str:
    with db.write() as connection:
        return _new_session(connection, user_id, max_age=max_age)


def register_user(db: Database, email: str, password: str, name: str = "") -> tuple[dict, str]:
    email = normalize_email(email)
    if not 8 <= len(password) <= 1024:
        raise HTTPException(422, "비밀번호는 8자 이상 1024자 이하여야 해요.")
    if len(name) > 80:
        raise HTTPException(422, "이름은 80자 이하여야 해요.")
    name = name.strip() or email.split("@", 1)[0]
    salt = secrets.token_bytes(16)
    password_hash = _password_hash(password, salt)
    with db.write() as connection:
        user = connection.execute(
            """INSERT INTO users (email, name, password_salt, password_hash)
               VALUES (?, ?, ?, ?) ON CONFLICT (email) DO NOTHING
               RETURNING id, email, name""",
            (email, name, salt, password_hash),
        ).fetchone()
        if user is None:
            raise HTTPException(409, "이미 가입된 이메일이에요.")
        token = _new_session(connection, user["id"])
    return dict(user), token


def login_user(db: Database, email: str, password: str) -> tuple[dict, str]:
    email = normalize_email(email)
    if len(password) > 1024:
        raise HTTPException(422, "비밀번호는 1024자 이하여야 해요.")
    with db.read() as connection:
        row = connection.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()

    salt = row["password_salt"] if row is not None else DUMMY_SALT
    password_hash = _password_hash(password, salt)
    if row is None or not secrets.compare_digest(password_hash, row["password_hash"]):
        raise HTTPException(401, INVALID_LOGIN)

    with db.write() as connection:
        user = connection.execute(
            "SELECT id, email, name FROM users WHERE id = ? AND email = ? AND password_hash = ?",
            (row["id"], email, row["password_hash"]),
        ).fetchone()
        if user is None:
            raise HTTPException(401, INVALID_LOGIN)
        token = _new_session(connection, user["id"])
    return dict(user), token


def logout_session(db: Database, token: str | None) -> None:
    if token and TOKEN_PATTERN.fullmatch(token):
        with db.write() as connection:
            connection.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(token),))


def logout_all_sessions(db: Database, user_id: int) -> int:
    with db.write() as connection:
        return connection.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,)).rowcount


def get_user_by_token(db: Database, token: str | None) -> dict | None:
    if not token or not TOKEN_PATTERN.fullmatch(token):
        return None
    with db.read() as connection:
        user = connection.execute(
            """SELECT u.id, u.email, u.name FROM sessions AS s JOIN users AS u ON u.id = s.user_id
               WHERE s.token_hash = ? AND s.expires_at > ?""",
            (_token_hash(token), int(time.time())),
        ).fetchone()
    return dict(user) if user is not None else None


def get_demo_proxy(request: Request) -> "DemoMcpProxy | None":
    proxy = getattr(request.app.state, "demo_proxy", None)
    if proxy is not None and proxy.get_session(request) is not None:
        return proxy
    return None


def _local_web_user(request: Request) -> dict | None:
    user = get_user_by_token(request.app.state.db, request.cookies.get(SESSION_COOKIE))
    proxy = getattr(request.app.state, "demo_proxy", None)
    if user is not None and proxy is not None and proxy.is_demo_email(user["email"]):
        return None
    return user


def require_user(request: Request) -> dict:
    user = _local_web_user(request)
    if user is None:
        raise HTTPException(401, "로그인이 필요해요.")
    return user


def require_web_session(request: Request) -> "tuple[DemoMcpProxy | None, dict | None]":
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy, None
    return None, require_user(request)


def _rate_limit(request: Request, action: str, limit: int) -> None:
    client = request.client.host if request.client else "unknown"
    digest = hashlib.sha256(client.encode("utf-8")).digest()
    now = int(time.time())
    with request.app.state.db.write() as connection:
        connection.execute("DELETE FROM auth_rate_limits WHERE expires_at <= ?", (now,))
        result = connection.execute(
            """INSERT INTO auth_rate_limits (action, client_hash, attempts, expires_at)
               VALUES (?, ?, 1, ?)
               ON CONFLICT (action, client_hash) DO UPDATE SET attempts = attempts + 1
               WHERE attempts < ?""",
            (action, digest, now + AUTH_WINDOW, limit),
        )
        if result.rowcount == 0:
            expiry = connection.execute(
                "SELECT expires_at FROM auth_rate_limits WHERE action = ? AND client_hash = ?",
                (action, digest),
            ).fetchone()["expires_at"]
            raise HTTPException(
                429, "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.",
                headers={"Retry-After": str(expiry - now)},
            )


def _cookie_options(request: Request) -> dict:
    return {
        "path": request.scope.get("root_path", "").rstrip("/") or "/",
        "secure": request.app.state.settings.secure_cookie,
        "httponly": True,
        "samesite": "lax",
    }


def _set_session_cookie(request: Request, response: Response, token: str) -> None:
    db = request.app.state.db
    proxy = get_demo_proxy(request)
    if proxy is not None:
        proxy.forget_session(request, db)
    logout_session(db, request.cookies.get(SESSION_COOKIE))
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_MAX_AGE, **_cookie_options(request))


@router.post("/register", status_code=201)
def register(data: Registration, request: Request, response: Response) -> dict:
    email = normalize_email(data.email)
    _rate_limit(request, "register", 20)
    proxy = getattr(request.app.state, "demo_proxy", None)
    if proxy is not None and proxy.is_demo_email(email):
        raise HTTPException(409, "이미 가입된 이메일이에요.")
    user, token = register_user(request.app.state.db, email, data.password, data.name or "")
    _set_session_cookie(request, response, token)
    return {"user": user}


@router.post("/login")
def login(data: Credentials, request: Request, response: Response) -> dict:
    email = normalize_email(data.email)
    _rate_limit(request, "login", 30)
    db = request.app.state.db
    proxy = getattr(request.app.state, "demo_proxy", None)
    if proxy is not None and proxy.is_demo_email(email):
        user, token = proxy.login(db, email, data.password)
    else:
        user, token = login_user(db, email, data.password)
    _set_session_cookie(request, response, token)
    return {"user": user}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    db = request.app.state.db
    proxy = getattr(request.app.state, "demo_proxy", None)
    if proxy is not None and proxy.logout(request, db):
        response.delete_cookie(SESSION_COOKIE, **_cookie_options(request))
        return {"ok": True}
    token = request.cookies.get(SESSION_COOKIE)
    user = _local_web_user(request)
    if user is not None and hasattr(request.app.state, "chat_store"):
        request.app.state.chat_store.close_for_user(db, user["id"])
    logout_session(db, token)
    demo_service = getattr(request.app.state, "demo_service", None)
    if user is not None and demo_service is not None:
        demo_service.reset_if_demo_user(user["id"])
    response.delete_cookie(SESSION_COOKIE, **_cookie_options(request))
    return {"ok": True}


@router.get("/me")
def me(request: Request) -> dict:
    proxy = get_demo_proxy(request)
    if proxy is not None:
        try:
            return proxy.call_tool(request, "auth_me", {})
        except HTTPException as error:
            if error.status_code == 401:
                return {"user": None}
            raise
    return {"user": _local_web_user(request)}
