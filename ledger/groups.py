import secrets
import sqlite3
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel

from .db import Database
from .identity import require_web_session


SCHEMA = """
CREATE TABLE IF NOT EXISTS ledger_groups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES ledger_groups(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
    UNIQUE (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user_id ON group_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS group_members_one_owner ON group_members(group_id)
    WHERE role = 'owner';
"""

router = APIRouter(prefix="/api/groups", tags=["groups"])
RecordId = Annotated[int, Path(ge=1, le=2**63 - 1)]
_INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_LEGACY_MEMBER_TRIGGERS = (
    "group_activity_member_joined",
    "group_activity_member_left",
    "group_filter_drafts_member_joined",
    "group_filter_drafts_member_left",
    "group_filter_drafts_role_changed",
    "group_filter_drafts_active_changed",
)


class GroupInput(BaseModel):
    name: str


class JoinInput(BaseModel):
    invite_code: str


def migrate_groups(db: Database) -> None:
    with db.write() as connection:
        for trigger in _LEGACY_MEMBER_TRIGGERS:
            connection.execute(f"DROP TRIGGER IF EXISTS {trigger}")
        connection.execute("""
            CREATE TABLE IF NOT EXISTS group_invite_codes (
                group_id INTEGER PRIMARY KEY REFERENCES ledger_groups(id) ON DELETE CASCADE,
                code TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL DEFAULT (unixepoch())
            )
        """)


def _membership(connection: sqlite3.Connection, group_id: int, user_id: int) -> sqlite3.Row:
    membership = connection.execute("""
        SELECT g.id, g.name, m.role
        FROM ledger_groups AS g JOIN group_members AS m ON m.group_id = g.id
        WHERE g.id = ? AND m.user_id = ?
    """, (group_id, user_id)).fetchone()
    if membership is None:
        raise HTTPException(404, "그룹을 찾을 수 없어요.")
    return membership


def _require_owner(connection: sqlite3.Connection, group_id: int, user_id: int) -> None:
    if _membership(connection, group_id, user_id)["role"] != "owner":
        raise HTTPException(403, "그룹 소유자만 할 수 있어요.")


def list_user_groups(db: Database, user_id: int) -> dict:
    with db.read() as connection:
        groups = connection.execute("""
            SELECT g.id, g.name, m.role,
                   (SELECT count(*) FROM group_members WHERE group_id = g.id) AS member_count
            FROM ledger_groups AS g JOIN group_members AS m ON m.group_id = g.id
            WHERE m.user_id = ? ORDER BY g.id
        """, (user_id,)).fetchall()
    return {"groups": [dict(group) for group in groups]}


def create_user_group(db: Database, user_id: int, name: str) -> dict:
    name = name.strip()
    if not 1 <= len(name) <= 100:
        raise HTTPException(422, "그룹 이름을 1~100자로 입력해 주세요.")
    with db.write() as connection:
        group_id = connection.execute("INSERT INTO ledger_groups (name) VALUES (?)", (name,)).lastrowid
        connection.execute(
            "INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'owner')", (group_id, user_id),
        )
    return {"group": {"id": group_id, "name": name, "role": "owner", "member_count": 1}}


def get_group_detail(db: Database, user_id: int, group_id: int) -> dict:
    with db.read() as connection:
        group = dict(_membership(connection, group_id, user_id))
        is_owner = group["role"] == "owner"
        group["invite_code"] = None
        if is_owner:
            invitation = connection.execute(
                "SELECT code FROM group_invite_codes WHERE group_id = ?", (group_id,),
            ).fetchone()
            if invitation is not None:
                group["invite_code"] = invitation["code"]
        rows = connection.execute("""
            SELECT u.id, u.name, m.role, CASE WHEN ? OR u.id = ? THEN u.email END AS email
            FROM group_members AS m JOIN users AS u ON u.id = m.user_id
            WHERE m.group_id = ? ORDER BY m.id
        """, (is_owner, user_id, group_id)).fetchall()
    members = []
    for row in rows:
        member = dict(row)
        if row["email"] is None:
            del member["email"]
        members.append(member)
    return {"group": group, "members": members}


def _format_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def issue_invite_code(db: Database, user_id: int, group_id: int) -> dict:
    with db.write() as connection:
        _require_owner(connection, group_id, user_id)
        while True:
            code = _format_code("".join(secrets.choice(_INVITE_ALPHABET) for _ in range(8)))
            if connection.execute("SELECT 1 FROM group_invite_codes WHERE code = ?", (code,)).fetchone() is None:
                break
        connection.execute("""
            INSERT INTO group_invite_codes (group_id, code) VALUES (?, ?)
            ON CONFLICT(group_id) DO UPDATE SET code = excluded.code, created_at = excluded.created_at
        """, (group_id, code))
    return {"group_id": group_id, "invite_code": code}


def join_group_by_code(db: Database, user_id: int, invite_code: str) -> dict:
    compact = "".join(invite_code.replace("-", "").split())
    code = compact.upper()
    if len(code) != 8 or not compact.isascii() or any(character not in _INVITE_ALPHABET for character in code):
        raise HTTPException(404, "유효한 초대 코드를 찾을 수 없어요.")
    with db.write() as connection:
        invitation = connection.execute(
            "SELECT group_id FROM group_invite_codes WHERE code = ?", (_format_code(code),),
        ).fetchone()
        if invitation is None:
            raise HTTPException(404, "유효한 초대 코드를 찾을 수 없어요.")
        group_id = invitation["group_id"]
        result = connection.execute("""
            INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')
            ON CONFLICT(group_id, user_id) DO NOTHING
        """, (group_id, user_id))
        already_member = result.rowcount == 0
        group = dict(_membership(connection, group_id, user_id))
        group["member_count"] = connection.execute(
            "SELECT count(*) FROM group_members WHERE group_id = ?", (group_id,),
        ).fetchone()[0]
    return {"group": group, "already_member": already_member}


def leave_user_group(db: Database, user_id: int, group_id: int) -> dict:
    with db.write() as connection:
        membership = _membership(connection, group_id, user_id)
        connection.execute("DELETE FROM group_members WHERE group_id = ? AND user_id = ?", (group_id, user_id))
        if membership["role"] == "owner":
            successor = connection.execute(
                "SELECT id FROM group_members WHERE group_id = ? ORDER BY id LIMIT 1", (group_id,),
            ).fetchone()
            if successor is None:
                connection.execute("DELETE FROM ledger_groups WHERE id = ?", (group_id,))
            else:
                connection.execute("UPDATE group_members SET role = 'owner' WHERE id = ?", (successor["id"],))
                connection.execute("DELETE FROM group_invite_codes WHERE group_id = ?", (group_id,))
    return {"ok": True, "group_id": group_id}


def remove_group_member(db: Database, user_id: int, group_id: int, member_id: int) -> dict:
    with db.write() as connection:
        _require_owner(connection, group_id, user_id)
        if member_id == user_id:
            raise HTTPException(409, "소유자가 탈퇴하려면 그룹 나가기를 사용해 주세요.")
        result = connection.execute(
            "DELETE FROM group_members WHERE group_id = ? AND user_id = ?", (group_id, member_id),
        )
        if result.rowcount == 0:
            raise HTTPException(404, "그룹 구성원을 찾을 수 없어요.")
        connection.execute("DELETE FROM group_invite_codes WHERE group_id = ?", (group_id,))
    return {"ok": True, "group_id": group_id, "user_id": member_id}


@router.get("")
def list_groups(request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_list", {})
    return list_user_groups(request.app.state.db, user["id"])


@router.post("", status_code=201)
def create_group(data: GroupInput, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_create", {"name": data.name})
    return create_user_group(request.app.state.db, user["id"], data.name)


@router.post("/join")
def join_group(data: JoinInput, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_join", {"invite_code": data.invite_code})
    return join_group_by_code(request.app.state.db, user["id"], data.invite_code)


@router.get("/{group_id}")
def group_detail(group_id: RecordId, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_detail", {"group_id": group_id})
    return get_group_detail(request.app.state.db, user["id"], group_id)


@router.post("/{group_id}/invite-code")
def create_invite_code(group_id: RecordId, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_create_invite_code", {"group_id": group_id})
    return issue_invite_code(request.app.state.db, user["id"], group_id)


@router.post("/{group_id}/leave")
def leave_group(group_id: RecordId, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_leave", {"group_id": group_id})
    return leave_user_group(request.app.state.db, user["id"], group_id)


@router.delete("/{group_id}/members/{user_id}")
def remove_member(group_id: RecordId, user_id: RecordId, request: Request, session=Depends(require_web_session)) -> dict:
    proxy, owner = session
    if proxy is not None:
        return proxy.call_tool(request, "groups_remove_member", {"group_id": group_id, "user_id": user_id})
    return remove_group_member(request.app.state.db, owner["id"], group_id, user_id)
