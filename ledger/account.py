"""Verified profile changes and user-directed data management."""
import json
import secrets
import sqlite3
import time
import unicodedata

from base64 import b64encode

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, SecretStr

from . import groups
from .identity import (
    ConfirmationToken, SESSION_COOKIE, _password_hash, _public_user, _rate_limit,
    _request_token_hash, _session_cookie_path, _token_hash, _USER_FIELDS,
    normalize_email, require_verified_user,
)
from .mail import _link, _send


SCHEMA = """
CREATE TABLE IF NOT EXISTS account_email_changes (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash BLOB NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_email_change_attempts (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash BLOB NOT NULL,
    expires_at INTEGER NOT NULL
);
"""
router = APIRouter(prefix="/api/account", tags=["account"])
_EMAIL_CHANGE_LIFETIME = 30 * 60
_EMAIL_SEND_LEASE = 2 * 60


class ProfileInput(BaseModel):
    name: str = Field(max_length=80)


class AccountProof(BaseModel):
    password: SecretStr = Field(min_length=1, max_length=1024)


class EmailChangeInput(AccountProof):
    email: str = Field(max_length=320)


class EmailChangeConfirmation(BaseModel):
    token: ConfirmationToken


class PendingEmailChange(BaseModel):
    email: str = Field(max_length=320)
    expires_at: int = Field(gt=0)


class RemovalInput(AccountProof):
    confirmation: str = Field(max_length=30)


def _user_row(connection: sqlite3.Connection, user_id: int) -> sqlite3.Row:
    row = connection.execute(_USER_FIELDS + " WHERE u.id = ?", (user_id,)).fetchone()
    if row is None:
        raise HTTPException(401, "다시 로그인해 주세요.")
    return row


def _prove_password(request: Request, user_id: int, password: SecretStr) -> bytes:
    _rate_limit(request, "account-settings-password", 8, account_id=user_id)
    with request.app.state.db.read() as connection:
        row = _user_row(connection, user_id)
    result = _password_hash(password.get_secret_value(), row["password_salt"])
    if not secrets.compare_digest(result, row["password_hash"]):
        raise HTTPException(403, "현재 비밀번호를 다시 확인해 주세요.")
    return result


def _check_session(connection: sqlite3.Connection, request: Request, user_id: int, proof: bytes | None = None) -> None:
    token = _request_token_hash(request)
    session = connection.execute(
        "SELECT 1 FROM sessions WHERE user_id = ? AND token_hash = ? AND expires_at > ?",
        (user_id, token, int(time.time())),
    ).fetchone()
    if session is None or (proof is not None and not secrets.compare_digest(
        proof, _user_row(connection, user_id)["password_hash"],
    )):
        raise HTTPException(401, "다시 로그인해 주세요.")


@router.patch("/profile")
def edit_profile(data: ProfileInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    name = " ".join(data.name.split())
    if not name or any(unicodedata.category(character) in {"Cc", "Cf"} for character in name):
        raise HTTPException(422, "다른 사람에게 표시할 이름을 입력해 주세요.")
    with request.app.state.db.write() as connection:
        _check_session(connection, request, user["id"])
        connection.execute("UPDATE users SET name = ? WHERE id = ?", (name, user["id"]))
        return {"user": _public_user(_user_row(connection, user["id"]), request)}


def _check_email_target(connection: sqlite3.Connection, user: sqlite3.Row, email: str) -> None:
    existing = connection.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
    if existing is not None and (existing["id"] != user["id"] or user["verification_status"] != "legacy"):
        raise HTTPException(409, "지금 계정과 다른, 사용 가능한 이메일 주소를 입력해 주세요.")


def _email_change_token(connection: sqlite3.Connection, user_id: int) -> bytes | None:
    pending = connection.execute("SELECT token_hash FROM account_email_changes WHERE user_id = ?", (user_id,)).fetchone()
    return pending["token_hash"] if pending else None


def _review_email_change(connection: sqlite3.Connection, user_id: int, token_hash: bytes) -> dict:
    now = int(time.time())
    pending = connection.execute(
        "SELECT email, expires_at FROM account_email_changes WHERE user_id=? AND token_hash=? AND expires_at>?",
        (user_id, token_hash, now),
    ).fetchone()
    if pending is not None:
        return dict(pending)
    sending = connection.execute(
        "SELECT 1 FROM account_email_change_attempts WHERE user_id=? AND token_hash=? AND expires_at>?",
        (user_id, token_hash, now),
    ).fetchone()
    if sending:
        raise HTTPException(409, "메일 발송을 확인하고 있어요. 잠시 후 이 링크에서 다시 시도해 주세요.")
    raise HTTPException(410, "확인 링크를 사용할 수 없어요. 내 계정에서 이메일 변경을 다시 요청해 주세요.")


@router.get("/email")
def email_change_status(request: Request, user: dict = Depends(require_verified_user)) -> dict:
    user_id = user["id"]
    now = int(time.time())
    with request.app.state.db.read() as connection:
        _check_session(connection, request, user_id)
        pending = connection.execute(
            "SELECT email, expires_at FROM account_email_changes WHERE user_id=? AND expires_at>?",
            (user_id, now),
        ).fetchone()
        sending = connection.execute(
            "SELECT 1 FROM account_email_change_attempts WHERE user_id=? AND expires_at>?", (user_id, now),
        ).fetchone()
        return {"pending": dict(pending) if pending else None, "sending": bool(sending)}


@router.post("/email/preview")
def preview_email_change(data: EmailChangeConfirmation, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    user_id = user["id"]
    with request.app.state.db.read() as connection:
        _check_session(connection, request, user_id)
        pending = _review_email_change(connection, user_id, _token_hash(data.token))
        return {"current_email": _user_row(connection, user_id)["email"], "pending": pending}


@router.delete("/email", status_code=204)
def cancel_email_change(data: PendingEmailChange, request: Request, user: dict = Depends(require_verified_user)) -> None:
    user_id = user["id"]
    with request.app.state.db.write() as connection:
        _check_session(connection, request, user_id)
        removed = connection.execute(
            "DELETE FROM account_email_changes WHERE user_id=? AND email=? AND expires_at=? AND expires_at>?",
            (user_id, normalize_email(data.email), data.expires_at, int(time.time())),
        ).rowcount
        if not removed:
            raise HTTPException(409, "대기 중인 이메일 변경 요청이 바뀌었어요. 최신 상태를 확인해 주세요.")
        connection.execute("DELETE FROM account_email_change_attempts WHERE user_id=?", (user_id,))


@router.post("/email", status_code=202)
def request_email_change(data: EmailChangeInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    email = normalize_email(data.email)
    user_id = user["id"]
    proof = _prove_password(request, user_id, data.password)
    _rate_limit(request, "account-email-change", 3, account_id=user_id)
    token = secrets.token_urlsafe(32)
    hash_value = _token_hash(token)
    db = request.app.state.db
    with db.write() as connection:
        _check_session(connection, request, user_id, proof)
        before = _user_row(connection, user_id)
        _check_email_target(connection, before, email)
        previous_token = _email_change_token(connection, user_id)
        now = int(time.time())
        attempt = connection.execute(
            """INSERT INTO account_email_change_attempts (user_id, token_hash, expires_at) VALUES (?, ?, ?)
               ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at
               WHERE account_email_change_attempts.expires_at <= ?""",
            (user_id, hash_value, now + _EMAIL_SEND_LEASE, now),
        ).rowcount
        if attempt != 1:
            raise HTTPException(409, "확인 메일을 보내는 중이에요. 잠시 후 받은편지함을 확인해 주세요.")

    try:
        status = _send(request, email, "[카드노트] 새 로그인 이메일을 확인해 주세요", (
            "카드노트 로그인 이메일 변경 요청을 받았어요. 현재 로그인 이메일로 로그인한 상태에서 "
            "아래 링크를 열어 새 주소를 확인해 주세요.\n\n"
            f"{_link(request, f'/settings/email/{token}')}\n\n"
            "링크는 30분 동안 한 번 사용할 수 있어요. 요청하지 않았다면 건너뛰어 주세요.\n"
        ))
        if status != "sent":
            message = "확인 메일을 보내지 못했어요. 잠시 후 다시 시도해 주세요."
            if previous_token:
                message += " 아직 유효한 기존 확인 링크는 계속 사용할 수 있어요."
            raise HTTPException(503, message)
        with db.write() as connection:
            _check_session(connection, request, user_id, proof)
            current = _user_row(connection, user_id)
            attempt = connection.execute(
                "SELECT 1 FROM account_email_change_attempts WHERE user_id=? AND token_hash=? AND expires_at>?",
                (user_id, hash_value, int(time.time())),
            ).fetchone()
            if not attempt or current["email"] != before["email"] or _email_change_token(connection, user_id) != previous_token:
                raise HTTPException(409, "이메일 변경 상태가 바뀌었어요. 가장 최근에 받은 확인 메일을 확인해 주세요.")
            _check_email_target(connection, current, email)
            expires_at = int(time.time()) + _EMAIL_CHANGE_LIFETIME
            connection.execute(
                """INSERT INTO account_email_changes (user_id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)
                   ON CONFLICT (user_id) DO UPDATE SET email=excluded.email, token_hash=excluded.token_hash,
                                                        expires_at=excluded.expires_at""",
                (user_id, email, hash_value, expires_at),
            )
    finally:
        with db.write() as connection:
            connection.execute("DELETE FROM account_email_change_attempts WHERE user_id=? AND token_hash=?",
                               (user_id, hash_value))
    return {"email": email, "expires_at": expires_at, "status": status}


@router.post("/email/confirm")
def confirm_email_change(data: EmailChangeConfirmation, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    user_id = user["id"]
    _rate_limit(request, "account-email-confirm", 8, account_id=user_id)
    now = int(time.time())
    with request.app.state.db.write() as connection:
        _check_session(connection, request, user_id)
        candidate = _review_email_change(connection, user_id, _token_hash(data.token))
        if connection.execute("SELECT 1 FROM users WHERE email = ? AND id <> ?", (candidate["email"], user_id)).fetchone():
            raise HTTPException(409, "이메일을 사용할 수 없어요. 다른 주소로 변경을 요청해 주세요.")
        connection.execute("UPDATE users SET email = ? WHERE id = ?", (candidate["email"], user_id))
        connection.execute(
            """INSERT INTO user_email_verification (user_id, expires_at, last_sent_at, delivery_status, verified_at)
               VALUES (?, 0, ?, 'sent', ?) ON CONFLICT(user_id) DO UPDATE SET token_hash=NULL,
               expires_at=0, last_sent_at=excluded.last_sent_at, delivery_status='sent', verified_at=excluded.verified_at""",
            (user_id, now, now),
        )
        connection.execute("DELETE FROM account_email_changes WHERE user_id = ?", (user_id,))
        connection.execute("DELETE FROM account_email_change_attempts WHERE user_id = ?", (user_id,))
        connection.execute("DELETE FROM user_password_reset WHERE user_id = ?", (user_id,))
        connection.execute("DELETE FROM auth_mail_attempts WHERE user_id = ?", (user_id,))
        connection.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
                           (user_id, _request_token_hash(request)))
        return {"user": _public_user(_user_row(connection, user_id), request)}


@router.get("/export")
def export_data(request: Request, user: dict = Depends(require_verified_user)) -> JSONResponse:
    user_id = user["id"]
    with request.app.state.db.read() as connection:
        _check_session(connection, request, user_id)
        cards = connection.execute(
            """SELECT id, mode, issuer, label, masked_number, registered, history_start, synced_through
               FROM cards WHERE user_id = ? ORDER BY id""", (user_id,),
        )
        transactions = connection.execute(
            """SELECT t.id, t.card_id, t.occurred_on, t.occurred_at, t.merchant, t.currency,
                      t.amount_minor, t.net_minor, t.status, t.kind, t.net_estimated, c.major_id, c.minor_id,
                      p.note, p.tags
               FROM transactions AS t LEFT JOIN transaction_categories AS c ON c.transaction_id = t.id
               LEFT JOIN transaction_private AS p ON p.transaction_id = t.id
               WHERE t.user_id = ? ORDER BY t.occurred_on DESC, t.id DESC""", (user_id,),
        )
        memberships = connection.execute(
            """SELECT g.id, g.name, gm.role, gm.filter_json, a.alias FROM group_members AS gm
               JOIN ledger_groups AS g ON g.id = gm.group_id
               LEFT JOIN group_member_aliases AS a ON a.group_id = g.id AND a.user_id = gm.user_id
               WHERE gm.user_id = ? ORDER BY g.id""", (user_id,),
        )
        merchant_rules = connection.execute(
            """SELECT mode, merchant_key, major_id, minor_id, after_transaction_id
               FROM user_merchant_categories WHERE user_id = ? ORDER BY mode, merchant_key""", (user_id,),
        )
        avatar = connection.execute("SELECT photo FROM user_profiles WHERE user_id = ?", (user_id,)).fetchone()
        profile = {key: user[key] for key in ("name", "email", "email_verified")}
        if avatar is not None:
            profile["avatar_webp_base64"] = b64encode(avatar["photo"]).decode("ascii")
        payload = {
            "profile": profile,
            "cards": [dict(row) for row in cards],
            "transactions": [{**dict(row), "tags": json.loads(row["tags"]) if row["tags"] else []}
                             for row in transactions],
            "merchant_rules": [dict(row) for row in merchant_rules],
            "groups": [{"id": row["id"], "name": row["name"], "role": row["role"], "alias": row["alias"],
                        "sharing_rule": json.loads(row["filter_json"]) if row["filter_json"] else None}
                       for row in memberships],
        }
    return JSONResponse(payload, headers={"Content-Disposition": 'attachment; filename="cardnote-account.json"'})


@router.delete("", status_code=204)
def remove_account(data: RemovalInput, request: Request, response: Response,
                   user: dict = Depends(require_verified_user)) -> None:
    if data.confirmation != "계정 삭제":
        raise HTTPException(422, "계정 삭제를 확인하는 문구를 입력해 주세요.")
    user_id = user["id"]
    proof = _prove_password(request, user_id, data.password)
    with request.app.state.db.write() as connection:
        _check_session(connection, request, user_id, proof)
        connected_modes = {
            row["mode"] for row in connection.execute("SELECT DISTINCT mode FROM card_connections WHERE user_id = ?", (user_id,))
        }
        if request.app.state.settings.codef_mode in connected_modes:
            raise HTTPException(409, {"code": "active_connections",
                                      "message": "카드 관리에서 연결된 카드사를 모두 해제한 뒤 계정을 삭제할 수 있어요."})
        if connected_modes:
            raise HTTPException(409, {"code": "older_connections",
                                      "message": "계정에 이전 카드사 연결이 남아 있어요. 지원팀에 연결 해제를 요청해 주세요."})
        if connection.execute(
            "SELECT 1 FROM card_sync_state WHERE user_id = ? AND lock_token IS NOT NULL AND lease_until > ?",
            (user_id, time.time()),
        ).fetchone():
            raise HTTPException(409, "카드 작업이 끝난 뒤 다시 시도해 주세요.")
        memberships = connection.execute("SELECT group_id FROM group_members WHERE user_id = ?", (user_id,)).fetchall()
        for membership in memberships:
            groups.remove_membership(connection, membership["group_id"], user_id)
        connection.execute("DELETE FROM users WHERE id = ?", (user_id,))
    response.delete_cookie(
        SESSION_COOKIE, path=_session_cookie_path(request), secure=request.app.state.settings.secure_cookie,
        httponly=True, samesite="lax",
    )
