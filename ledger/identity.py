import hashlib
from io import BytesIO
import re
import secrets
import sqlite3
import time
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Request, Response
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .mail import password_reset_email, support_email, verification_email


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

CREATE TABLE IF NOT EXISTS user_email_verification (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB UNIQUE,
    expires_at INTEGER NOT NULL,
    last_sent_at INTEGER NOT NULL,
    delivery_status TEXT NOT NULL CHECK (delivery_status IN ('sending', 'sent', 'failed', 'unavailable')),
    verified_at INTEGER
);

CREATE TABLE IF NOT EXISTS user_verification_deliveries (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_password_reset (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    requested_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS user_password_reset_expiry ON user_password_reset(expires_at);

CREATE TABLE IF NOT EXISTS auth_mail_attempts (
    action TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL,
    requested_at INTEGER NOT NULL,
    delivery_status TEXT NOT NULL CHECK(delivery_status IN ('sending', 'failed', 'unavailable')),
    PRIMARY KEY (action, user_id)
);
CREATE INDEX IF NOT EXISTS auth_mail_attempts_token ON auth_mail_attempts(token_hash);

CREATE TABLE IF NOT EXISTS support_requests (
    reference TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    photo BLOB NOT NULL,
    version TEXT NOT NULL
);
"""

router = APIRouter(prefix="/api/auth", tags=["auth"])

SESSION_COOKIE = "ledger_session"
SESSION_MAX_AGE = 30 * 24 * 60 * 60
AUTH_WINDOW = 10 * 60
EMAIL_VERIFICATION_MAX_AGE = 24 * 60 * 60
PASSWORD_RESET_MAX_AGE = 30 * 60
RESEND_INTERVAL = 60
MAIL_CONFIRM_PENDING = "메일 발송 상태를 확인하고 있어요. 잠시 후 이 링크에서 다시 시도해 주세요."
AVATAR_MAX_BYTES = 5 * 1024 * 1024
_AVATAR_MIME = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
TOKEN_PATTERN = re.compile(r"[a-zA-Z0-9_-]{43}")
EMAIL_LOCAL_PATTERN = re.compile(r"[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+")
DOMAIN_LABEL_PATTERN = re.compile(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?")
DUMMY_SALT = secrets.token_bytes(16)


class Credentials(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=1024)


ConfirmationToken = Annotated[str, Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")]


class Registration(Credentials):
    name: str | None = Field(default=None, max_length=80)
    invite_token: ConfirmationToken | None = None


class VerificationContext(BaseModel):
    invite_token: ConfirmationToken | None = None


class VerificationInput(BaseModel):
    token: ConfirmationToken


class EmailInput(BaseModel):
    email: str = Field(max_length=320)


class VerificationEmailChange(VerificationContext, EmailInput):
    pass


class ResetConfirmation(VerificationInput):
    password: str = Field(max_length=1024)


class SupportRequest(EmailInput):
    message: str = Field(max_length=2000)


def normalize_email(value: str) -> str:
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


def _validate_password(password: str) -> None:
    if len(password) < 8:
        raise HTTPException(422, "비밀번호는 8자 이상이어야 해요.")


def _token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def _request_token_hash(request: Request) -> bytes | None:
    token = request.cookies.get(SESSION_COOKIE)
    return _token_hash(token) if token and TOKEN_PATTERN.fullmatch(token) else None


def avatar_url(request: Request, user_id: int, version: str | None) -> str | None:
    if version is None:
        return None
    prefix = request.scope.get("root_path", "").rstrip("/")
    return f"{prefix}/api/auth/avatars/{user_id}?v={version}"


_USER_FIELDS = """SELECT u.id, u.email, u.name, u.password_salt, u.password_hash, p.version,
                         (v.user_id IS NULL OR v.verified_at IS NOT NULL) AS email_verified,
                         CASE WHEN v.user_id IS NULL THEN 'legacy'
                              WHEN v.verified_at IS NOT NULL THEN 'verified'
                              ELSE COALESCE(a.delivery_status, v.delivery_status) END AS verification_status,
                         COALESCE(d.last_sent_at, CASE WHEN v.delivery_status='sent' THEN v.last_sent_at END) AS last_verified_mail_sent,
                         MAX(COALESCE(a.requested_at, 0),
                             CASE WHEN v.delivery_status IN ('sent', 'sending') THEN v.last_sent_at ELSE 0 END) AS latest_mail_attempt
                  FROM users AS u LEFT JOIN user_email_verification AS v ON v.user_id = u.id
                  LEFT JOIN user_verification_deliveries AS d ON d.user_id = u.id
                  LEFT JOIN auth_mail_attempts AS a ON a.user_id=u.id AND a.action='verify-resend'
                  LEFT JOIN user_profiles AS p ON p.user_id = u.id"""


def _public_user(row: sqlite3.Row, request: Request) -> dict:
    verified = bool(row["email_verified"])
    history_scope = hashlib.sha256(
        b"cardnote-history\0" + str(row["id"]).encode("ascii") + b"\0" + bytes(row["password_salt"])
    ).hexdigest()[:32]
    return {"id": row["id"], "email": row["email"], "name": row["name"], "email_verified": verified,
            "history_scope": history_scope,
            "avatar_url": avatar_url(request, row["id"], row["version"]),
            "verification_status": row["verification_status"], "verification": _public_verification(row)}


def _public_verification(row: sqlite3.Row) -> dict:
    attempt = row["latest_mail_attempt"] if not row["email_verified"] else None
    return {"email": row["email"], "status": row["verification_status"],
            "last_sent_at": row["last_verified_mail_sent"], "retry_at": attempt + RESEND_INTERVAL if attempt else None}


def _current_user(request: Request) -> dict | None:
    token_hash = _request_token_hash(request)
    if token_hash is None:
        return None
    with request.app.state.db.read() as connection:
        row = connection.execute(
            _USER_FIELDS + " JOIN sessions AS s ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?",
            (token_hash, int(time.time())),
        ).fetchone()
    return _public_user(row, request) if row is not None else None


def require_user(request: Request) -> dict:
    user = _current_user(request)
    if user is None:
        raise HTTPException(401, "로그인이 필요해요.")
    return user


def require_verified_user(request: Request) -> dict:
    user = require_user(request)
    if not user["email_verified"]:
        raise HTTPException(403, "가입한 이메일의 인증을 먼저 완료해 주세요.")
    return user


def _rate_limit(request: Request, action: str, limit: int, *, account_id: int | None = None, email: str | None = None) -> None:
    client = request.client.host if request.client else "unknown"
    scope = f"email:{email}" if email is not None else client if account_id is None else f"account:{account_id}"
    digest = hashlib.sha256(scope.encode("utf-8")).digest()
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


def _new_session(connection: sqlite3.Connection, request: Request, user_id: int) -> str:
    now = int(time.time())
    previous_hash = _request_token_hash(request)
    if previous_hash is not None:
        connection.execute("DELETE FROM sessions WHERE token_hash = ?", (previous_hash,))
    connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (now,))
    token = secrets.token_urlsafe(32)
    connection.execute(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (_token_hash(token), user_id, now + SESSION_MAX_AGE),
    )
    return token


def _session_cookie_path(request: Request) -> str:
    return request.scope.get("root_path", "").rstrip("/") or "/"


def _set_session(request: Request, response: Response, token: str) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=SESSION_MAX_AGE,
        path=_session_cookie_path(request),
        secure=request.app.state.settings.secure_cookie,
        httponly=True,
        samesite="lax",
    )


def _issue_verification(connection: sqlite3.Connection, user_id: int, now: int) -> str:
    token = secrets.token_urlsafe(32)
    connection.execute(
        """INSERT INTO user_verification_deliveries(user_id, last_sent_at)
           SELECT user_id, last_sent_at FROM user_email_verification WHERE user_id=? AND delivery_status='sent'
           ON CONFLICT(user_id) DO NOTHING""", (user_id,),
    )
    connection.execute(
        """INSERT INTO user_email_verification (user_id, token_hash, expires_at, last_sent_at, delivery_status)
           VALUES (?, ?, ?, ?, 'sending') ON CONFLICT (user_id) DO UPDATE SET token_hash=excluded.token_hash,
           expires_at=excluded.expires_at, last_sent_at=excluded.last_sent_at, delivery_status='sending'""",
        (user_id, _token_hash(token), now + EMAIL_VERIFICATION_MAX_AGE, now),
    )
    return token


def _record_verification_delivery(connection: sqlite3.Connection, user_id: int, now: int) -> None:
    connection.execute(
        """INSERT INTO user_verification_deliveries (user_id, last_sent_at) VALUES (?, ?)
           ON CONFLICT(user_id) DO UPDATE SET last_sent_at=excluded.last_sent_at""", (user_id, now),
    )


def _send_verification(request: Request, user_id: int, email: str, token: str, invite_token: str | None) -> dict:
    status = verification_email(request, email, token, invite_token)
    with request.app.state.db.write() as connection:
        updated = connection.execute(
            "UPDATE user_email_verification SET delivery_status=? WHERE user_id=? AND token_hash=?",
            (status, user_id, _token_hash(token)),
        )
        if updated.rowcount and status == "sent":
            _record_verification_delivery(connection, user_id, int(time.time()))
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user_id,)).fetchone()
    return _public_user(row, request)


def _reserve_mail_attempt(connection: sqlite3.Connection, action: str, user_id: int, now: int) -> str | None:
    token = secrets.token_urlsafe(32)
    reserved = connection.execute(
        """INSERT INTO auth_mail_attempts(action, user_id, token_hash, requested_at, delivery_status) VALUES (?,?,?,?,'sending')
           ON CONFLICT(action, user_id) DO UPDATE SET token_hash=excluded.token_hash,
               requested_at=excluded.requested_at, delivery_status='sending' WHERE auth_mail_attempts.requested_at<=?""",
        (action, user_id, _token_hash(token), now, now - RESEND_INTERVAL),
    )
    return token if reserved.rowcount else None


def _mail_proof_is_pending(connection: sqlite3.Connection, action: str, proof: bytes, now: int,
                           *, user_id: int | None = None) -> bool:
    return connection.execute(
        """SELECT 1 FROM auth_mail_attempts AS a JOIN user_email_verification AS v USING(user_id)
           WHERE a.token_hash=? AND a.action=? AND a.delivery_status='sending' AND a.requested_at>?
             AND (a.action='password-reset' AND v.verified_at IS NOT NULL
                  OR a.user_id=? AND v.verified_at IS NULL)""",
        (proof, action, now - RESEND_INTERVAL, user_id),
    ).fetchone() is not None


def _complete_reset_delivery(request: Request, user_id: int, email: str, token: str) -> None:
    status = password_reset_email(request, email, token)
    token_hash = _token_hash(token)
    now = int(time.time())
    with request.app.state.db.write() as connection:
        scope = (user_id, token_hash)
        if status != "sent":
            connection.execute(
                """UPDATE auth_mail_attempts SET delivery_status=?
                   WHERE action='password-reset' AND user_id=? AND token_hash=?""", (status, *scope),
            )
            return
        connection.execute(
            """INSERT INTO user_password_reset(user_id, token_hash, expires_at, requested_at)
               SELECT a.user_id, a.token_hash, ?, a.requested_at FROM auth_mail_attempts AS a
               JOIN users AS u ON u.id=a.user_id JOIN user_email_verification AS v ON v.user_id=a.user_id
               WHERE a.action='password-reset' AND a.user_id=? AND a.token_hash=? AND u.email=? AND v.verified_at IS NOT NULL
               ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,
                   expires_at=excluded.expires_at, requested_at=excluded.requested_at""",
            (now + PASSWORD_RESET_MAX_AGE, *scope, email),
        )
        connection.execute("DELETE FROM auth_mail_attempts WHERE action='password-reset' AND user_id=? AND token_hash=?", scope)


@router.post("/register", status_code=201)
def register(data: Registration, request: Request, response: Response) -> dict:
    email = normalize_email(data.email)
    _validate_password(data.password)
    name = (data.name or "").strip() or email.split("@", 1)[0]
    _rate_limit(request, "register", 20)
    salt = secrets.token_bytes(16)
    password_hash = _password_hash(data.password, salt)
    with request.app.state.db.write() as connection:
        result = connection.execute(
            """INSERT INTO users (email, name, password_salt, password_hash)
               VALUES (?, ?, ?, ?) ON CONFLICT (email) DO NOTHING""",
            (email, name, salt, password_hash),
        )
        if result.rowcount == 0:
            raise HTTPException(409, "이미 가입된 이메일이에요.")
        user_id = result.lastrowid
        verification_token = _issue_verification(connection, user_id, int(time.time()))
        token = _new_session(connection, request, user_id)
    user = _send_verification(request, user_id, email, verification_token, data.invite_token)
    _set_session(request, response, token)
    return {"user": user, "verification": user["verification"]}


@router.post("/login")
def login(data: Credentials, request: Request, response: Response) -> dict:
    email = normalize_email(data.email)
    _rate_limit(request, "login", 30)
    with request.app.state.db.read() as connection:
        row = connection.execute(
            _USER_FIELDS + " WHERE u.email = ?",
            (email,),
        ).fetchone()

    salt = row["password_salt"] if row is not None else DUMMY_SALT
    password_hash = _password_hash(data.password, salt)
    if row is None or not secrets.compare_digest(password_hash, row["password_hash"]):
        raise HTTPException(401, "이메일 또는 비밀번호를 확인해 주세요.")

    with request.app.state.db.write() as connection:
        latest = connection.execute(_USER_FIELDS + " WHERE u.id=?", (row["id"],)).fetchone()
        if latest is None or latest["email"] != email or not secrets.compare_digest(password_hash, latest["password_hash"]):
            raise HTTPException(401, "이메일 또는 비밀번호를 확인해 주세요.")
        token = _new_session(connection, request, latest["id"])
    _set_session(request, response, token)
    return {"user": _public_user(latest, request)}


@router.post("/password-reset/request", status_code=202)
def request_password_reset(data: EmailInput, request: Request, response: Response, tasks: BackgroundTasks) -> dict:
    email = normalize_email(data.email)
    _rate_limit(request, "password-reset-request", 20)
    response.headers["Cache-Control"] = "no-store"
    accepted = {"ok": True}
    try:
        _rate_limit(request, "password-reset-email", 4, email=email)
    except HTTPException as error:
        if error.status_code != 429:
            raise
        return accepted

    now = int(time.time())
    with request.app.state.db.write() as connection:
        connection.execute("DELETE FROM user_password_reset WHERE expires_at<=?", (now,))
        user = connection.execute(
            """SELECT u.id FROM users AS u JOIN user_email_verification AS v ON v.user_id=u.id
               LEFT JOIN user_password_reset AS r ON r.user_id=u.id
               WHERE u.email=? AND v.verified_at IS NOT NULL AND COALESCE(r.requested_at, 0)<=?""",
            (email, now - RESEND_INTERVAL),
        ).fetchone()
        if user is None:
            return accepted
        token = _reserve_mail_attempt(connection, "password-reset", user["id"], now)
    if token:
        tasks.add_task(_complete_reset_delivery, request, user["id"], email, token)
    return accepted


@router.post("/password-reset/confirm")
def confirm_password_reset(data: ResetConfirmation, request: Request, response: Response) -> dict:
    _rate_limit(request, "password-reset-confirm", 30)
    _validate_password(data.password)
    token_hash = _token_hash(data.token)
    invalid = "만료되었거나 이미 사용한 링크예요. 새 재설정 메일을 요청해 주세요."
    now = int(time.time())
    with request.app.state.db.read() as connection:
        proof = connection.execute(
            """SELECT r.user_id FROM user_password_reset AS r JOIN user_email_verification AS v ON v.user_id=r.user_id
               WHERE r.token_hash=? AND r.expires_at>? AND v.verified_at IS NOT NULL""", (token_hash, now),
        ).fetchone()
        if proof is None and _mail_proof_is_pending(connection, "password-reset", token_hash, now):
            raise HTTPException(409, MAIL_CONFIRM_PENDING)
    if proof is None:
        raise HTTPException(410, invalid)

    salt = secrets.token_bytes(16)
    password_hash = _password_hash(data.password, salt)
    with request.app.state.db.write() as connection:
        user_id = proof["user_id"]
        consumed = connection.execute(
            """DELETE FROM user_password_reset WHERE user_id=? AND token_hash=? AND expires_at>?
               AND EXISTS (SELECT 1 FROM user_email_verification AS v
                           WHERE v.user_id=user_password_reset.user_id AND v.verified_at IS NOT NULL)""",
            (user_id, token_hash, int(time.time())),
        )
        if consumed.rowcount != 1:
            raise HTTPException(410, invalid)
        connection.execute("UPDATE users SET password_salt=?, password_hash=? WHERE id=?", (salt, password_hash, user_id))
        connection.execute("DELETE FROM auth_mail_attempts WHERE action='password-reset' AND user_id=?", (user_id,))
        connection.execute("DELETE FROM account_email_changes WHERE user_id=?", (user_id,))
        connection.execute("DELETE FROM account_email_change_attempts WHERE user_id=?", (user_id,))
        connection.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
        previous = _request_token_hash(request)
        if previous is not None:
            connection.execute("DELETE FROM sessions WHERE token_hash=?", (previous,))
    _clear_session(request, response)
    return {"ok": True}


@router.get("/help")
def auth_help(request: Request) -> dict:
    return {"email": request.app.state.settings.support_email or None}


@router.post("/help", status_code=201)
def request_help(data: SupportRequest, request: Request, tasks: BackgroundTasks) -> dict:
    email = normalize_email(data.email)
    message = data.message.strip()
    if not message:
        raise HTTPException(422, "문의 내용을 입력해 주세요.")
    _rate_limit(request, "support-request", 5)
    reference = secrets.token_hex(8)
    with request.app.state.db.write() as connection:
        connection.execute("INSERT INTO support_requests VALUES (?,?,?,?)", (reference, email, message, int(time.time())))
    if request.app.state.settings.support_email:
        tasks.add_task(support_email, request, reference, email, message)
    return {"reference": reference}


@router.post("/verify-email")
def verify_email(data: VerificationInput, request: Request, user: dict = Depends(require_user)) -> dict:
    now = int(time.time())
    token_hash = _token_hash(data.token)
    with request.app.state.db.write() as connection:
        consumed = connection.execute(
            """UPDATE user_email_verification SET verified_at=?, token_hash=NULL
               WHERE user_id=? AND token_hash=? AND expires_at>? AND verified_at IS NULL""",
            (now, user["id"], token_hash, now),
        )
        if consumed.rowcount != 1:
            if _mail_proof_is_pending(connection, "verify-resend", token_hash, now, user_id=user["id"]):
                raise HTTPException(409, MAIL_CONFIRM_PENDING)
            raise HTTPException(410, "이 계정에서는 사용할 수 없거나 만료된 인증 링크예요. 새 인증 메일을 요청해 주세요.")
        connection.execute("DELETE FROM auth_mail_attempts WHERE action='verify-resend' AND user_id=?", (user["id"],))
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user["id"],)).fetchone()
    return {"user": _public_user(row, request)}


@router.post("/verification/resend")
def resend_verification(request: Request, data: VerificationContext | None = None,
                        user: dict = Depends(require_user)) -> dict:
    if user["email_verified"]:
        return {"verification": {"status": "verified"}}
    _rate_limit(request, "verify-resend", 10, account_id=user["id"])
    now = int(time.time())
    user_id = user["id"]
    with request.app.state.db.write() as connection:
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user_id,)).fetchone()
        if row is None or row["email_verified"]:
            return {"verification": {"status": "verified"}}
        wait = row["latest_mail_attempt"] + RESEND_INTERVAL - now
        if wait > 0:
            raise HTTPException(429, "잠시 후 인증 메일을 다시 요청해 주세요.", headers={"Retry-After": str(wait)})
        token = _reserve_mail_attempt(connection, "verify-resend", user_id, now)
    if token is None:
        raise HTTPException(429, "잠시 후 인증 메일을 다시 요청해 주세요.", headers={"Retry-After": str(RESEND_INTERVAL)})
    status = verification_email(request, row["email"], token, data.invite_token if data else None)
    finished = int(time.time())
    with request.app.state.db.write() as connection:
        scope = user_id, _token_hash(token)
        if status == "sent":
            claim = connection.execute(
                "DELETE FROM auth_mail_attempts WHERE action='verify-resend' AND user_id=? AND token_hash=?", scope,
            )
            if claim.rowcount:
                complete = connection.execute(
                    """UPDATE user_email_verification SET token_hash=?, expires_at=?, last_sent_at=?, delivery_status='sent'
                       WHERE user_id=? AND verified_at IS NULL""",
                    (scope[1], finished + EMAIL_VERIFICATION_MAX_AGE, finished, user_id),
                )
                if complete.rowcount:
                    _record_verification_delivery(connection, user_id, finished)
        else:
            connection.execute(
                "UPDATE auth_mail_attempts SET delivery_status=? WHERE action='verify-resend' AND user_id=? AND token_hash=?",
                (status, *scope),
            )
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user_id,)).fetchone()
    if row is None:
        raise HTTPException(401, "로그인이 필요해요.")
    account = _public_user(row, request)
    return {"user": account, "verification": account["verification"]}


@router.patch("/verification/email")
def correct_verification_email(data: VerificationEmailChange, request: Request,
                               user: dict = Depends(require_user)) -> dict:
    email = normalize_email(data.email)
    _rate_limit(request, "verify-email-correction", 5, account_id=user["id"])
    with request.app.state.db.write() as connection:
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user["id"],)).fetchone()
        if row is None or row["email_verified"]:
            raise HTTPException(409, "이메일 인증을 완료했어요. 설정에서 주소를 변경할 수 있어요.")
        if row["email"] == email:
            raise HTTPException(422, "새 이메일 주소를 입력해 주세요.")
        if connection.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
            raise HTTPException(409, "이 이메일 주소로 변경할 수 없어요.")
        connection.execute("UPDATE users SET email=? WHERE id=?", (email, user["id"]))
        connection.execute("DELETE FROM auth_mail_attempts WHERE user_id=?", (user["id"],))
        connection.execute("DELETE FROM user_password_reset WHERE user_id=?", (user["id"],))
        token = _issue_verification(connection, user["id"], int(time.time()))
        connection.execute("DELETE FROM user_verification_deliveries WHERE user_id=?", (user["id"],))
    account = _send_verification(request, user["id"], email, token, data.invite_token)
    return {"user": account, "verification": account["verification"]}


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    token_hash = _request_token_hash(request)
    if token_hash is not None:
        with request.app.state.db.write() as connection:
            connection.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
    _clear_session(request, response)
    return {"ok": True}


def _clear_session(request: Request, response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.delete_cookie(
        SESSION_COOKIE, path=_session_cookie_path(request), secure=request.app.state.settings.secure_cookie,
        httponly=True, samesite="lax",
    )


@router.get("/me")
def me(request: Request, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"
    return {"user": _current_user(request)}


def _avatar_image(data: bytes, img_format: str) -> bytes:
    try:
        with Image.open(BytesIO(data), formats=[img_format]) as received:
            if (received.width > 8192 or received.height > 8192 or received.width * received.height > 16_000_000
                    or getattr(received, "n_frames", 1) != 1):
                raise ValueError
            received.verify()
        with Image.open(BytesIO(data), formats=[img_format]) as received:
            image = ImageOps.exif_transpose(received)
            image.thumbnail((320, 320))
            mode = "RGBA" if "A" in image.getbands() or "transparency" in image.info else "RGB"
            image = image.convert(mode)
            sanitized = Image.new(mode, image.size)
            sanitized.paste(image)
            output = BytesIO()
            sanitized.save(output, format="WEBP", quality=85)
            return output.getvalue()
    except (Image.DecompressionBombError, OSError, SyntaxError, ValueError):
        raise HTTPException(422, "열 수 있는 JPG, PNG 또는 WebP 사진을 선택해 주세요.") from None


def _set_avatar(request: Request, user_id: int, encoded: bytes | None) -> dict:
    with request.app.state.db.write() as connection:
        if encoded is None:
            connection.execute("DELETE FROM user_profiles WHERE user_id=?", (user_id,))
        else:
            version = hashlib.sha256(encoded).hexdigest()[:16]
            connection.execute(
                """INSERT INTO user_profiles (user_id, photo, version) VALUES (?,?,?)
                   ON CONFLICT (user_id) DO UPDATE SET photo=excluded.photo, version=excluded.version""",
                (user_id, encoded, version),
            )
        row = connection.execute(_USER_FIELDS + " WHERE u.id=?", (user_id,)).fetchone()
    return {"user": _public_user(row, request)}


@router.put("/avatar")
async def upload_avatar(request: Request, user: dict = Depends(require_user)) -> dict:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type not in _AVATAR_MIME:
        raise HTTPException(415, "JPG, PNG 또는 WebP 사진만 등록할 수 있어요.")
    length = request.headers.get("content-length", "")
    if length.isascii() and length.isdigit() and int(length) > AVATAR_MAX_BYTES:
        raise HTTPException(413, "사진 크기를 5MB 이하로 줄여 주세요.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > AVATAR_MAX_BYTES:
            raise HTTPException(413, "사진 크기를 5MB 이하로 줄여 주세요.")
        data.extend(chunk)
    image = await run_in_threadpool(_avatar_image, bytes(data), _AVATAR_MIME[content_type])
    return await run_in_threadpool(_set_avatar, request, user["id"], image)


@router.delete("/avatar")
def remove_avatar(request: Request, user: dict = Depends(require_user)) -> dict:
    return _set_avatar(request, user["id"], None)


@router.get("/avatars/{user_id}")
def get_avatar(user_id: Annotated[int, Path(ge=1, le=2**63 - 1)], request: Request,
               user: dict = Depends(require_user)) -> Response:
    with request.app.state.db.read() as connection:
        row = connection.execute(
            """SELECT p.photo FROM user_profiles p WHERE p.user_id=? AND (p.user_id=? OR EXISTS (
                 SELECT 1 FROM group_members viewer JOIN group_members peer ON peer.group_id=viewer.group_id
                 WHERE viewer.user_id=? AND peer.user_id=p.user_id
               ))""",
            (user_id, user["id"], user["id"]),
        ).fetchone()
    if row is None:
        raise HTTPException(404, "프로필 사진을 찾을 수 없어요.")
    return Response(row["photo"], media_type="image/webp",
                    headers={"Cache-Control": "private, no-store", "Content-Disposition": 'inline; filename="avatar.webp"'})
