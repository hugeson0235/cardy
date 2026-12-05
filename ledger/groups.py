import hashlib
import json
import secrets
import sqlite3
import time
import unicodedata
from collections import Counter
from collections.abc import Sequence
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from .categories import MAJOR_NAMES, MINOR_NAMES
from .filters import describe_sharing, matches_filter, owned_cards, plan_sharing, sharing_uses_category, validate_share_filter
from .identity import _rate_limit, avatar_url, normalize_email, require_user, require_verified_user
from .mail import invitation_email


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
    filter_mode TEXT,
    filter_json TEXT,
    CHECK ((filter_mode IS NULL) = (filter_json IS NULL)),
    UNIQUE (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS group_members_user_id ON group_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS group_members_one_owner ON group_members(group_id)
    WHERE role = 'owner';

CREATE TABLE IF NOT EXISTS group_invitations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES ledger_groups(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash BLOB NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    UNIQUE (group_id, email)
);
CREATE INDEX IF NOT EXISTS group_invitations_expiry ON group_invitations(expires_at);

CREATE TABLE IF NOT EXISTS group_invitation_delivery (
    invitation_id INTEGER PRIMARY KEY REFERENCES group_invitations(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unavailable', 'legacy')),
    outcome TEXT NOT NULL DEFAULT 'pending'
        CHECK (outcome IN ('pending', 'accepted', 'canceled', 'declined'))
);

CREATE TABLE IF NOT EXISTS group_invitation_sends (
    invitation_id INTEGER PRIMARY KEY REFERENCES group_invitations(id) ON DELETE CASCADE,
    inviter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    sent_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_invitation_attempts (
    invitation_id INTEGER PRIMARY KEY REFERENCES group_invitations(id) ON DELETE CASCADE,
    token_hash BLOB UNIQUE,
    attempted_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sending', 'sent', 'failed', 'unavailable')),
    CHECK ((status = 'sending') = (token_hash IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS group_member_aliases (
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    alias TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id),
    FOREIGN KEY (group_id, user_id) REFERENCES group_members(group_id, user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS group_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_id INTEGER NOT NULL REFERENCES ledger_groups(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('member_joined', 'member_left', 'invite_sent', 'sharing_saved', 'sharing_stopped')),
    created_at INTEGER NOT NULL,
    viewer_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT,
    before_count INTEGER,
    after_count INTEGER
);
CREATE INDEX IF NOT EXISTS group_activity_group ON group_activity(group_id, id DESC);

CREATE TABLE IF NOT EXISTS group_activity_views (
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    joined_event_id INTEGER NOT NULL DEFAULT 0,
    seen_member_event_id INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_id, user_id),
    FOREIGN KEY (group_id, user_id) REFERENCES group_members(group_id, user_id) ON DELETE CASCADE
);

CREATE TRIGGER IF NOT EXISTS group_activity_member_joined AFTER INSERT ON group_members
WHEN NEW.role = 'member' BEGIN
    INSERT INTO group_activity (group_id, kind, created_at) VALUES (NEW.group_id, 'member_joined', unixepoch());
    INSERT INTO group_activity_views (group_id, user_id, joined_event_id, seen_member_event_id)
    VALUES (NEW.group_id, NEW.user_id, last_insert_rowid(), last_insert_rowid());
END;

CREATE TRIGGER IF NOT EXISTS group_activity_member_left AFTER DELETE ON group_members BEGIN
    INSERT INTO group_activity (group_id, kind, created_at)
    SELECT id, 'member_left', unixepoch() FROM ledger_groups WHERE id = OLD.group_id;
    DELETE FROM group_activity WHERE group_id = OLD.group_id AND viewer_id = OLD.user_id;
END;

CREATE TABLE IF NOT EXISTS group_filter_drafts (
    token_hash BLOB PRIMARY KEY NOT NULL,
    group_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    mode TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    filter_json TEXT,
    summary TEXT,
    CHECK ((filter_json IS NULL) = (summary IS NULL)),
    FOREIGN KEY (group_id, user_id) REFERENCES group_members(group_id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS group_filter_drafts_member ON group_filter_drafts(group_id, user_id);
CREATE INDEX IF NOT EXISTS group_filter_drafts_expiry ON group_filter_drafts(expires_at);

CREATE TABLE IF NOT EXISTS group_filter_draft_reviews (
    token_hash BLOB PRIMARY KEY NOT NULL REFERENCES group_filter_drafts(token_hash) ON DELETE CASCADE,
    fingerprint BLOB NOT NULL,
    edit_active INTEGER NOT NULL CHECK (edit_active IN (0, 1))
);

CREATE TRIGGER IF NOT EXISTS group_filter_drafts_member_joined AFTER INSERT ON group_members BEGIN
    DELETE FROM group_filter_drafts WHERE group_id = NEW.group_id;
END;
CREATE TRIGGER IF NOT EXISTS group_filter_drafts_member_left AFTER DELETE ON group_members BEGIN
    DELETE FROM group_filter_drafts WHERE group_id = OLD.group_id;
END;
CREATE TRIGGER IF NOT EXISTS group_filter_drafts_role_changed AFTER UPDATE OF role ON group_members
WHEN OLD.role != NEW.role BEGIN
    DELETE FROM group_filter_drafts WHERE group_id = NEW.group_id;
END;
CREATE TRIGGER IF NOT EXISTS group_filter_drafts_active_changed
AFTER UPDATE OF filter_mode, filter_json ON group_members
WHEN OLD.filter_mode IS NOT NEW.filter_mode OR OLD.filter_json IS NOT NEW.filter_json BEGIN
    DELETE FROM group_filter_drafts WHERE group_id = NEW.group_id AND user_id = NEW.user_id;
END;
"""

router = APIRouter(prefix="/api/groups", tags=["groups"])
INVITATION_MAX_AGE = 7 * 24 * 60 * 60
INVITATION_SEND_MAX_AGE = 120
FILTER_DRAFT_MAX_AGE = 10 * 60
RecordId = Annotated[int, Path(ge=1, le=2**63 - 1)]
DraftToken = Annotated[str, Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")]
SharingPrompt = Annotated[str, Field(min_length=1, max_length=500)]
PreviewView = Literal["matches", "added", "removed"]
_REVIEW_CATEGORY_FIELDS = {"major_id", "minor_id", "category_state", "needs_review"}


class GroupInput(BaseModel):
    name: str = Field(max_length=100)


class GroupAliasInput(BaseModel):
    alias: str = Field(max_length=32)


class ActivitySeenInput(BaseModel):
    event_id: int = Field(ge=1, le=2**63 - 1)


class InvitationInput(BaseModel):
    email: str = Field(max_length=320)


class InvitationTokenInput(BaseModel):
    token: str = Field(min_length=43, max_length=43, pattern=r"^[A-Za-z0-9_-]+$")


class FilterDraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: SharingPrompt
    history: list[SharingPrompt] = Field(default_factory=list, max_length=9)
    previous_draft_token: DraftToken | None = None
    edit_active: bool = Field(default=False, strict=True)


class FilterConfirmationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    draft_token: DraftToken


class FilterPreviewInput(FilterConfirmationInput):
    view: PreviewView = "matches"
    limit: int = Field(default=10, ge=1, le=50)
    offset: int = Field(default=0, ge=0, le=2**31 - 1)


def _membership(connection: sqlite3.Connection, group_id: int, user_id: int) -> sqlite3.Row:
    row = connection.execute(
        """SELECT g.id, g.name, m.role, m.filter_mode, m.filter_json
           FROM ledger_groups AS g JOIN group_members AS m ON m.group_id = g.id
           WHERE g.id = ? AND m.user_id = ?""",
        (group_id, user_id),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "그룹을 찾을 수 없어요.")
    return row


def _require_owner(connection: sqlite3.Connection, group_id: int, user_id: int) -> None:
    if _membership(connection, group_id, user_id)["role"] != "owner":
        raise HTTPException(403, "그룹 소유자만 할 수 있어요.")


def _visible_member_label(value: str | None) -> str:
    text = unicodedata.normalize("NFC", value or "")
    return "".join(character for character in text if unicodedata.category(character) not in {"Cc", "Cf"}).strip()


def _member_label_key(value: str) -> str:
    return unicodedata.normalize("NFKC", value).casefold()


def group_member_names(members: Sequence[sqlite3.Row | dict]) -> dict[int, str]:
    base = {
        member["id"]: _visible_member_label(member["alias"]) or _visible_member_label(member["name"]) or "구성원"
        for member in members
    }
    occurrences = Counter(_member_label_key(label) for label in base.values())
    reserved = set(occurrences)
    numbered: Counter[str] = Counter()
    names = {}
    for member_id, label in base.items():
        key = _member_label_key(label)
        if occurrences[key] > 1:
            while True:
                numbered[key] += 1
                candidate = f"{label} · {numbered[key]}"
                candidate_key = _member_label_key(candidate)
                if candidate_key not in reserved:
                    reserved.add(candidate_key)
                    label = candidate
                    break
        names[member_id] = label
    return names


@router.get("")
def list_groups(request: Request, user: dict = Depends(require_user)) -> dict:
    with request.app.state.db.read() as connection:
        groups = connection.execute(
            """SELECT g.id, g.name, m.role,
                      (SELECT count(*) FROM group_members WHERE group_id = g.id) AS member_count
               FROM ledger_groups AS g JOIN group_members AS m ON m.group_id = g.id
               WHERE m.user_id = ? ORDER BY g.id""",
            (user["id"],),
        ).fetchall()
    return {"groups": [dict(row) for row in groups], "invitations": []}


@router.post("", status_code=201)
def create_group(data: GroupInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    name = data.name.strip()
    if not name:
        raise HTTPException(422, "그룹 이름을 입력해 주세요.")
    with request.app.state.db.write() as connection:
        group_id = connection.execute("INSERT INTO ledger_groups (name) VALUES (?)", (name,)).lastrowid
        connection.execute(
            "INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'owner')",
            (group_id, user["id"]),
        )
    return {"group": {"id": group_id, "name": name, "role": "owner"}}


@router.patch("/{group_id}")
def rename_group(group_id: RecordId, data: GroupInput, request: Request, user: dict = Depends(require_user)) -> dict:
    name = data.name.strip()
    if not name:
        raise HTTPException(422, "그룹 이름을 입력해 주세요.")
    with request.app.state.db.write() as connection:
        _require_owner(connection, group_id, user["id"])
        connection.execute("UPDATE ledger_groups SET name = ? WHERE id = ?", (name, group_id))
    return {"group": {"id": group_id, "name": name, "role": "owner"}}


@router.patch("/{group_id}/members/me")
def set_group_alias(
    group_id: RecordId, data: GroupAliasInput, request: Request, user: dict = Depends(require_user),
) -> dict:
    alias = unicodedata.normalize("NFC", " ".join(data.alias.split()))
    if _visible_member_label(alias) != alias:
        raise HTTPException(422, "별명에서 보이지 않는 문자를 지워 주세요.")
    with request.app.state.db.write() as connection:
        _membership(connection, group_id, user["id"])
        if alias:
            peers = connection.execute(
                """SELECT a.alias FROM group_member_aliases AS a WHERE a.group_id = ? AND a.user_id != ?""",
                (group_id, user["id"]),
            )
            key = _member_label_key(alias)
            if any(_member_label_key(_visible_member_label(row["alias"])) == key for row in peers):
                raise HTTPException(409, "이미 다른 구성원이 쓰는 별명이에요.")
            connection.execute(
                """INSERT INTO group_member_aliases (group_id, user_id, alias) VALUES (?, ?, ?)
                   ON CONFLICT (group_id, user_id) DO UPDATE SET alias = excluded.alias""",
                (group_id, user["id"], alias),
            )
        else:
            connection.execute("DELETE FROM group_member_aliases WHERE group_id = ? AND user_id = ?", (group_id, user["id"]))
    return {"alias": alias or None}


def _token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def _find_invitation(connection: sqlite3.Connection, token: str, email: str) -> sqlite3.Row:
    digest = _token_hash(token)
    invitation = connection.execute(
        """SELECT i.id AS invitation_id, g.id, g.name, i.email, i.expires_at, i.token_hash,
                  COALESCE(d.outcome, 'pending') AS outcome, u.name AS inviter_name
           FROM group_invitations AS i
           JOIN ledger_groups AS g ON g.id = i.group_id
           LEFT JOIN group_invitation_delivery AS d ON d.invitation_id = i.id
           LEFT JOIN group_invitation_sends AS s ON s.invitation_id = i.id
           LEFT JOIN users AS u ON u.id = s.inviter_id
           WHERE i.token_hash = ? OR i.id = (SELECT invitation_id FROM group_invitation_attempts
                                              WHERE token_hash = ? AND attempted_at > ?)""",
        (digest, digest, int(time.time()) - INVITATION_SEND_MAX_AGE),
    ).fetchone()
    if invitation is None:
        raise HTTPException(404, {"code": "invalid", "message": "이 초대 링크를 사용할 수 없어요. 가장 최근에 받은 초대 메일을 확인해 주세요."})
    if invitation["email"] != email:
        raise HTTPException(404, {"code": "wrong_account", "message": "이 계정으로 받은 초대가 아니에요. 초대받은 이메일로 로그인해 주세요."})
    if invitation["outcome"] == "canceled":
        raise HTTPException(404, {"code": "canceled", "message": "그룹장이 취소한 초대예요. 새 초대를 요청해 주세요."})
    if invitation["outcome"] != "pending":
        raise HTTPException(404, {"code": "already_used", "message": "이미 응답한 초대예요. 참여한 그룹은 그룹 목록에서 열 수 있어요."})
    if invitation["token_hash"] != digest:
        raise HTTPException(409, {"code": "sending", "message": "초대 링크를 준비하는 중이에요. 잠시 후 다시 확인해 주세요."})
    if invitation["expires_at"] <= int(time.time()):
        raise HTTPException(404, {"code": "expired", "message": "초대 링크가 만료됐어요. 그룹장에게 새 초대를 요청해 주세요."})
    return invitation


@router.post("/invitations/preview")
def preview_invitation(data: InvitationTokenInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    with request.app.state.db.read() as connection:
        invitation = _find_invitation(connection, data.token, user["email"])
    return {
        "group": {"id": invitation["id"], "name": invitation["name"]},
        "inviter_name": invitation["inviter_name"], "email": user["email"],
    }


def _set_invitation_outcome(connection: sqlite3.Connection, invitation_id: int, outcome: str) -> None:
    # Keep durable delivery history while removing the redeemed or canceled token from circulation.
    connection.execute(
        """INSERT INTO group_invitation_delivery (invitation_id, status, outcome) VALUES (?, 'legacy', ?)
           ON CONFLICT (invitation_id) DO UPDATE SET outcome=excluded.outcome""",
        (invitation_id, outcome),
    )


@router.post("/invitations/redeem")
def redeem_invitation(data: InvitationTokenInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    with request.app.state.db.write() as connection:
        invitation = _find_invitation(connection, data.token, user["email"])
        connection.execute(
            """INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')
               ON CONFLICT (group_id, user_id) DO NOTHING""",
            (invitation["id"], user["id"]),
        )
        _set_invitation_outcome(connection, invitation["invitation_id"], "accepted")
    return {"group": {"id": invitation["id"], "name": invitation["name"], "role": "member"}}


@router.post("/invitations/decline")
def decline_invitation(data: InvitationTokenInput, request: Request, user: dict = Depends(require_verified_user)) -> dict:
    with request.app.state.db.write() as connection:
        invitation = _find_invitation(connection, data.token, user["email"])
        _set_invitation_outcome(connection, invitation["invitation_id"], "declined")
    return {"ok": True}


def _group_transactions(
    connection: sqlite3.Connection,
    group_id: int,
    mode: str,
    filters: dict[int, dict],
    limit: int,
    offset: int,
) -> tuple[list[dict], list[dict], int]:
    if not filters:
        return [], [], 0

    rows = connection.execute(
        """SELECT t.id, t.card_id, c.label AS card_label, c.issuer, t.occurred_on,
                  t.occurred_at, t.merchant, t.currency, t.amount_minor, t.net_minor,
                  t.status, t.kind, t.net_estimated, u.name AS owner_name, t.user_id,
                  tc.major_id, tc.minor_id, tc.state AS category_state,
                  (SELECT group_concat(a.alias_id) FROM transaction_aliases AS a
                   WHERE a.transaction_id = t.id) AS alias_ids,
                  EXISTS (SELECT 1 FROM provisional_reversals AS p
                          WHERE p.provisional_id = t.id) AS standalone_reversal
           FROM group_members AS m
           JOIN users AS u ON u.id = m.user_id
           JOIN transactions AS t ON t.user_id = m.user_id
           JOIN cards AS c ON c.id = t.card_id AND c.user_id = t.user_id
             AND (c.registered = 1 OR c.unregistered_at IS NOT NULL)
           LEFT JOIN transaction_categories AS tc ON tc.transaction_id = t.id
           WHERE m.group_id = ? AND m.filter_mode = ? AND c.mode = ?
           ORDER BY t.occurred_on DESC, t.occurred_at DESC, t.id DESC""",
        (group_id, mode, mode),
    )
    totals: dict[str, dict] = {}
    page = []
    total = 0
    for row in rows:
        transaction = dict(row)
        owner_id = transaction.pop("user_id")
        alias_ids = transaction.pop("alias_ids")
        aliases = [int(value) for value in alias_ids.split(",")] if alias_ids else []
        if not matches_filter(filters[owner_id], {**transaction, "aliases": aliases}):
            continue
        for field in ("major_id", "minor_id", "category_state"):
            del transaction[field]
        currency = transaction["currency"]
        transaction["net_estimated"] = bool(transaction["net_estimated"])
        transaction["standalone_reversal"] = bool(transaction["standalone_reversal"])
        tally = totals.setdefault(currency, {"currency": currency, "net_minor": 0, "estimated_count": 0})
        tally["net_minor"] += transaction["net_minor"]
        tally["estimated_count"] += transaction["net_estimated"]
        if offset <= total < offset + limit:
            page.append(transaction)
        total += 1
    return page, [totals[code] for code in sorted(totals)], total


_INVITATION_FIELDS = """SELECT i.id, i.email, i.expires_at, s.sent_at, COALESCE(d.status, 'legacy') AS delivery_status,
                               a.attempted_at AS last_attempt_at, a.status AS last_attempt_status,
                               COALESCE(d.outcome, 'pending') AS outcome
                        FROM group_invitations AS i LEFT JOIN group_invitation_delivery AS d ON d.invitation_id=i.id
                        LEFT JOIN group_invitation_sends AS s ON s.invitation_id=i.id
                        LEFT JOIN group_invitation_attempts AS a ON a.invitation_id=i.id"""


def _public_invitation(row: sqlite3.Row, now: int) -> dict:
    invitation = dict(row)
    status = invitation.pop("outcome")
    if invitation["last_attempt_status"] == "sending" and invitation["last_attempt_at"] <= now - INVITATION_SEND_MAX_AGE:
        invitation["last_attempt_status"] = "failed"
        if invitation["delivery_status"] == "sending":
            invitation["delivery_status"] = "failed"
    if status == "pending":
        if invitation["expires_at"] <= now:
            status = "expired"
        elif invitation["delivery_status"] in {"failed", "unavailable"}:
            status = "failed"
    return {**invitation, "status": status}


def _new_member_notice(connection: sqlite3.Connection, group_id: int, user_id: int) -> dict:
    row = connection.execute(
        """SELECT count(*) AS new_member_count, max(e.id) AS new_member_event_id
           FROM group_activity AS e LEFT JOIN group_activity_views AS v ON v.group_id = e.group_id AND v.user_id = ?
           WHERE e.group_id = ? AND e.kind = 'member_joined' AND e.id > COALESCE(v.seen_member_event_id, 0)""",
        (user_id, group_id),
    ).fetchone()
    return dict(row)


@router.get("/{group_id}/activity")
def group_activity(
    group_id: RecordId, request: Request, user: dict = Depends(require_user),
    before: int | None = Query(default=None, ge=1, le=2**63 - 1),
) -> dict:
    mode = request.app.state.settings.codef_mode
    with request.app.state.db.read() as connection:
        membership = _membership(connection, group_id, user["id"])
        rows = connection.execute(
            """SELECT e.id, e.kind, e.created_at, e.before_count, e.after_count
               FROM group_activity AS e LEFT JOIN group_activity_views AS v ON v.group_id = e.group_id AND v.user_id = ?
               WHERE e.group_id = ? AND (? IS NULL OR e.id < ?) AND (
                 (e.viewer_id IS NULL AND e.id > COALESCE(v.joined_event_id, 0)) OR
                 (e.viewer_id = ? AND (e.mode IS NULL OR e.mode = ?) AND (e.kind != 'invite_sent' OR ?))
               ) ORDER BY e.id DESC LIMIT 31""",
            (user["id"], group_id, before, before, user["id"], mode, membership["role"] == "owner"),
        ).fetchall()
        notice = _new_member_notice(connection, group_id, user["id"])
    return {"events": [dict(row) for row in rows[:30]], "before": rows[29]["id"] if len(rows) > 30 else None, **notice}


@router.post("/{group_id}/activity/seen")
def see_member_activity(
    group_id: RecordId, data: ActivitySeenInput, request: Request, user: dict = Depends(require_user),
) -> dict:
    with request.app.state.db.write() as connection:
        _membership(connection, group_id, user["id"])
        event = connection.execute(
            """SELECT e.id FROM group_activity AS e
               LEFT JOIN group_activity_views AS v ON v.group_id = e.group_id AND v.user_id = ?
               WHERE e.group_id = ? AND e.id = ? AND e.kind = 'member_joined' AND e.id > COALESCE(v.joined_event_id, 0)""",
            (user["id"], group_id, data.event_id),
        ).fetchone()
        if event is None:
            raise HTTPException(404, "그룹 활동을 찾을 수 없어요.")
        connection.execute(
            """INSERT INTO group_activity_views (group_id, user_id, seen_member_event_id) VALUES (?, ?, ?)
               ON CONFLICT (group_id, user_id) DO UPDATE SET
               seen_member_event_id = max(group_activity_views.seen_member_event_id, excluded.seen_member_event_id)""",
            (group_id, user["id"], event["id"]),
        )
        return _new_member_notice(connection, group_id, user["id"])


@router.get("/{group_id}")
def group_detail(
    group_id: RecordId,
    request: Request,
    user: dict = Depends(require_user),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    include_transactions: bool = True,
) -> dict:
    mode = request.app.state.settings.codef_mode
    with request.app.state.db.read() as connection:
        membership = _membership(connection, group_id, user["id"])
        members = connection.execute(
            """SELECT u.id, u.name, u.email, m.role, a.alias, p.version AS avatar_version,
                      CASE WHEN m.filter_mode = ? THEN m.filter_json END AS filter_json
               FROM group_members AS m JOIN users AS u ON u.id = m.user_id
               LEFT JOIN user_profiles AS p ON p.user_id = u.id
               LEFT JOIN group_member_aliases AS a ON a.group_id = m.group_id AND a.user_id = m.user_id
               WHERE m.group_id = ? ORDER BY (m.role = 'owner') DESC, m.id""",
            (mode, group_id),
        ).fetchall()
        filters = {row["id"]: json.loads(row["filter_json"]) for row in members if row["filter_json"] is not None}
        names = group_member_names(members)
        public_members = []
        for row in members:
            member = dict(row)
            member["display_name"] = names[member["id"]]
            del member["filter_json"]
            member["avatar_url"] = avatar_url(request, member["id"], member.pop("avatar_version"))
            if membership["role"] != "owner" and member["id"] != user["id"]:
                del member["email"]
            public_members.append(member)
        page, totals, total = _group_transactions(connection, group_id, mode, filters, limit, offset) if include_transactions else ([], [], 0)
        own_filter = filters.get(user["id"])
        response = {
            "group": {"id": membership["id"], "name": membership["name"], "role": membership["role"]},
            "members": public_members,
            "transactions": page,
            "totals": totals,
            "filter": own_filter,
            "filter_summary": describe_sharing(
                own_filter, owned_cards(connection, user["id"], mode, include_archived=True)
            ) if own_filter else None,
            "filter_category_based": sharing_uses_category(own_filter),
            "total": total,
            "limit": limit,
            "offset": offset,
            **_new_member_notice(connection, group_id, user["id"]),
        }
        if membership["role"] == "owner":
            invitations = connection.execute(
                _INVITATION_FIELDS + " WHERE i.group_id=? ORDER BY i.id DESC",
                (group_id,),
            )
            now = int(time.time())
            response["invitations"] = [_public_invitation(row, now) for row in invitations]
    return response


def _send_invitation(request: Request, user: dict, group_id: int, *, email: str | None = None,
                     invitation_id: int | None = None) -> dict:
    _rate_limit(request, "group-invite", 30, account_id=user["id"])
    token = secrets.token_urlsafe(32)
    token_hash = _token_hash(token)
    now = int(time.time())
    with request.app.state.db.write() as connection:
        group = _membership(connection, group_id, user["id"])
        if group["role"] != "owner":
            raise HTTPException(403, "그룹 소유자만 할 수 있어요.")
        if invitation_id is not None:
            previous = connection.execute(
                _INVITATION_FIELDS + " WHERE i.group_id=? AND i.id=?", (group_id, invitation_id),
            ).fetchone()
            if previous is None:
                raise HTTPException(404, "초대를 찾을 수 없어요.")
            if previous["outcome"] != "pending":
                raise HTTPException(409, "이미 응답했거나 취소된 초대는 다시 보낼 수 없어요.")
            email = previous["email"]
        else:
            previous = connection.execute(
                _INVITATION_FIELDS + " WHERE i.group_id=? AND i.email=?", (group_id, email),
            ).fetchone()
        existing = connection.execute(
            """SELECT 1 FROM group_members AS m JOIN users AS u ON u.id = m.user_id
               WHERE m.group_id = ? AND u.email = ?""",
            (group_id, email),
        ).fetchone()
        if existing is not None:
            raise HTTPException(409, "이미 그룹에 속한 이메일이에요.")
        if previous and previous["last_attempt_status"] == "sending" and previous["last_attempt_at"] > now - INVITATION_SEND_MAX_AGE:
            raise HTTPException(409, "이 초대 메일을 보내는 중이에요. 잠시 후 다시 확인해 주세요.")
        preserve_link = bool(previous and previous["outcome"] == "pending" and previous["expires_at"] > now
                             and previous["delivery_status"] in {"sent", "legacy"})
        if preserve_link:
            invitation_id = previous["id"]
        else:
            invitation_id = connection.execute(
                """INSERT INTO group_invitations (group_id, email, token_hash, expires_at) VALUES (?, ?, ?, ?)
                   ON CONFLICT (group_id, email) DO UPDATE SET
                     token_hash = excluded.token_hash, expires_at = excluded.expires_at RETURNING id""",
                (group_id, email, token_hash, now + INVITATION_MAX_AGE),
            ).fetchone()["id"]
            connection.execute(
                """INSERT INTO group_invitation_delivery (invitation_id, status) VALUES (?, 'sending')
                   ON CONFLICT (invitation_id) DO UPDATE SET status='sending', outcome='pending'""",
                (invitation_id,),
            )
            _record_invitation_send(connection, invitation_id, user["id"], now)
        connection.execute(
            """INSERT INTO group_invitation_attempts (invitation_id, token_hash, attempted_at, status) VALUES (?, ?, ?, 'sending')
               ON CONFLICT (invitation_id) DO UPDATE SET token_hash=excluded.token_hash, attempted_at=excluded.attempted_at, status='sending'""",
            (invitation_id, token_hash, now),
        )
    status = invitation_email(request, email, token, group["name"], user["name"])
    with request.app.state.db.write() as connection:
        attempt = connection.execute(
            """UPDATE group_invitation_attempts SET status=?, token_hash=NULL WHERE invitation_id=? AND token_hash=?""",
            (status, invitation_id, token_hash),
        )
        if attempt.rowcount == 0:
            raise HTTPException(409, "초대 상태가 바뀌었어요. 초대 목록을 다시 확인해 주세요.")
        delivered = status == "sent"
        if preserve_link and delivered:
            # An acceptance, refusal, or cancellation can finish while the mail is being delivered.
            promoted = connection.execute(
                """UPDATE group_invitations SET token_hash=?, expires_at=? WHERE id=? AND NOT EXISTS (
                       SELECT 1 FROM group_invitation_delivery WHERE invitation_id=? AND outcome != 'pending')""",
                (token_hash, now + INVITATION_MAX_AGE, invitation_id, invitation_id),
            )
            delivered = promoted.rowcount == 1
            if delivered:
                _record_invitation_send(connection, invitation_id, user["id"], now)
        if not preserve_link or delivered:
            connection.execute(
                """INSERT INTO group_invitation_delivery (invitation_id, status) VALUES (?, ?)
                   ON CONFLICT (invitation_id) DO UPDATE SET status=excluded.status""",
                (invitation_id, status),
            )
        if delivered:
            connection.execute(
                """INSERT INTO group_activity (group_id, kind, created_at, viewer_id)
                   SELECT group_id, 'invite_sent', ?, inviter_id FROM group_invitations AS i
                   JOIN group_invitation_sends AS s ON s.invitation_id = i.id
                   WHERE i.id = ? AND s.inviter_id IS NOT NULL
                     AND EXISTS (SELECT 1 FROM group_members WHERE group_id = i.group_id AND user_id = s.inviter_id)""",
                (now, invitation_id),
            )
        result = connection.execute(_INVITATION_FIELDS + " WHERE i.id=?", (invitation_id,)).fetchone()
    if result is None:
        raise HTTPException(404, "초대를 찾을 수 없어요.")
    return {"invitation": _public_invitation(result, int(time.time()))}


def _record_invitation_send(connection: sqlite3.Connection, invitation_id: int, inviter_id: int, when: int) -> None:
    connection.execute(
        """INSERT INTO group_invitation_sends (invitation_id, inviter_id, sent_at)
           VALUES (?, (SELECT id FROM users WHERE id=?), ?)
           ON CONFLICT (invitation_id) DO UPDATE SET inviter_id=excluded.inviter_id, sent_at=excluded.sent_at""",
        (invitation_id, inviter_id, when),
    )


@router.post("/{group_id}/invitations", status_code=201)
def invite(group_id: RecordId, data: InvitationInput, request: Request,
           user: dict = Depends(require_verified_user)) -> dict:
    return _send_invitation(request, user, group_id, email=normalize_email(data.email))


@router.post("/{group_id}/invitations/{invitation_id}/resend")
def resend_invitation(group_id: RecordId, invitation_id: RecordId, request: Request,
                      user: dict = Depends(require_verified_user)) -> dict:
    return _send_invitation(request, user, group_id, invitation_id=invitation_id)


@router.delete("/{group_id}/invitations/{invitation_id}")
def cancel_invitation(
    group_id: RecordId, invitation_id: RecordId, request: Request, user: dict = Depends(require_verified_user)
) -> dict:
    with request.app.state.db.write() as connection:
        _require_owner(connection, group_id, user["id"])
        result = connection.execute(
            _INVITATION_FIELDS + " WHERE i.group_id=? AND i.id=?", (group_id, invitation_id),
        ).fetchone()
        if result is None:
            raise HTTPException(404, "초대를 찾을 수 없어요.")
        if result["outcome"] != "pending":
            raise HTTPException(409, "이미 처리된 초대예요.")
        _set_invitation_outcome(connection, invitation_id, "canceled")
    return {"ok": True}


@router.delete("/{group_id}/members/{user_id}")
def remove_member(group_id: RecordId, user_id: RecordId, request: Request, owner: dict = Depends(require_user)) -> dict:
    with request.app.state.db.write() as connection:
        _require_owner(connection, group_id, owner["id"])
        if user_id == owner["id"]:
            raise HTTPException(409, "소유자가 탈퇴하려면 그룹 나가기를 사용해 주세요.")
        result = connection.execute(
            "DELETE FROM group_members WHERE group_id = ? AND user_id = ?", (group_id, user_id)
        )
        if result.rowcount == 0:
            raise HTTPException(404, "그룹 구성원을 찾을 수 없어요.")
    return {"ok": True}


@router.post("/{group_id}/leave")
def leave_group(group_id: RecordId, request: Request, user: dict = Depends(require_user)) -> dict:
    with request.app.state.db.write() as connection:
        remove_membership(connection, group_id, user["id"])
    return {"ok": True}


def remove_membership(connection: sqlite3.Connection, group_id: int, user_id: int) -> None:
    membership = _membership(connection, group_id, user_id)
    connection.execute("DELETE FROM group_members WHERE group_id = ? AND user_id = ?", (group_id, user_id))
    if membership["role"] == "owner":
        successor = connection.execute(
            "SELECT id FROM group_members WHERE group_id = ? ORDER BY id LIMIT 1", (group_id,)
        ).fetchone()
        if successor is None:
            connection.execute("DELETE FROM ledger_groups WHERE id = ?", (group_id,))
        else:
            connection.execute("UPDATE group_members SET role = 'owner' WHERE id = ?", (successor["id"],))


@router.get("/{group_id}/filter")
def get_filter(group_id: RecordId, request: Request, user: dict = Depends(require_user)) -> dict:
    mode = request.app.state.settings.codef_mode
    with request.app.state.db.read() as connection:
        membership = _membership(connection, group_id, user["id"])
        if membership["filter_mode"] != mode:
            return {"filter": None}
        tree = json.loads(membership["filter_json"])
        return {
            "filter": tree,
            "summary": describe_sharing(tree, owned_cards(connection, user["id"], mode, include_archived=True)),
            "category_based": sharing_uses_category(tree),
        }


def _stale_filter_draft() -> HTTPException:
    return HTTPException(409, "검토한 공유 범위가 만료되었거나 변경됐어요. 범위를 다시 확인해 주세요.")


def _active_sharing_rule(membership: sqlite3.Row, mode: str) -> dict | None:
    return json.loads(membership["filter_json"]) if membership["filter_mode"] == mode else None


def _sharing_review(
    connection: sqlite3.Connection, user_id: int, mode: str, active: dict | None, proposed: dict | None,
    *, view: PreviewView = "matches", limit: int = 0, offset: int = 0,
) -> tuple[bytes, dict[str, int], list[dict]]:
    rows = connection.execute(
        """SELECT t.id, t.card_id, t.kind, t.status, t.merchant, t.amount_minor, t.currency, t.occurred_on,
                  t.occurred_at, t.net_minor, t.net_estimated, c.label AS card_label, c.issuer,
                  tc.major_id, tc.minor_id, tc.state AS category_state, tc.needs_review,
                  EXISTS (SELECT 1 FROM provisional_reversals AS p
                          WHERE p.provisional_id = t.id) AS standalone_reversal,
                  (SELECT group_concat(a.alias_id) FROM transaction_aliases AS a
                   WHERE a.transaction_id = t.id) AS alias_ids
           FROM transactions AS t
           JOIN cards AS c ON c.id = t.card_id AND c.user_id = t.user_id
           LEFT JOIN transaction_categories AS tc ON tc.transaction_id = t.id
           WHERE t.user_id = ? AND c.mode = ? AND (c.registered = 1 OR c.unregistered_at IS NOT NULL)
           ORDER BY t.occurred_on DESC, t.occurred_at DESC, t.id DESC""",
        (user_id, mode),
    )
    digest = hashlib.sha256()
    counts = {"matches": 0, "added": 0, "removed": 0}
    page = []
    category_sensitive = sharing_uses_category(active) or sharing_uses_category(proposed)
    for row in rows:
        transaction = dict(row)
        aliases = transaction.pop("alias_ids")
        if aliases:
            transaction["aliases"] = [int(alias) for alias in aliases.split(",")]
        before = matches_filter(active, transaction)
        after = matches_filter(proposed, transaction)
        if not (before or after):
            continue
        transaction.pop("aliases", None)
        fingerprint_row = transaction if category_sensitive else {
            key: value for key, value in transaction.items() if key not in _REVIEW_CATEGORY_FIELDS
        }
        digest.update(json.dumps([before, after, fingerprint_row], ensure_ascii=False, sort_keys=True).encode("utf-8"))
        digest.update(b"\n")
        views = []
        if after:
            views.append("matches")
            if not before:
                views.append("added")
        else:
            views.append("removed")
        for item in views:
            if item == view and offset <= counts[item] < offset + limit:
                public_row = {
                    key: transaction[key] for key in (
                        "id", "merchant", "card_label", "occurred_on", "net_minor", "currency", "net_estimated"
                    )
                }
                public_row["category_label"] = (
                    MINOR_NAMES.get(transaction["minor_id"]) or MAJOR_NAMES.get(transaction["major_id"]) or "미분류"
                )
                page.append(public_row)
            counts[item] += 1
    return digest.digest(), counts, page


@router.get("/{group_id}/filter/transactions")
def current_filter_transactions(
    group_id: RecordId, request: Request, user: dict = Depends(require_user),
    limit: int = Query(default=5, ge=1, le=50), offset: int = Query(default=0, ge=0, le=2**31 - 1),
) -> dict:
    mode = request.app.state.settings.codef_mode
    with request.app.state.db.read() as connection:
        membership = _membership(connection, group_id, user["id"])
        active = _active_sharing_rule(membership, mode)
        if active is None:
            return {"transactions": [], "total": 0, "limit": limit, "offset": offset}
        _, counts, page = _sharing_review(connection, user["id"], mode, None, active, limit=limit, offset=offset)
    return {"transactions": page, "total": counts["matches"], "limit": limit, "offset": offset}


def _reviewed_draft(
    connection: sqlite3.Connection, digest: bytes, group_id: int, user_id: int, mode: str
) -> sqlite3.Row:
    row = connection.execute(
        """SELECT d.filter_json, d.summary, r.fingerprint, r.edit_active
           FROM group_filter_drafts AS d JOIN group_filter_draft_reviews AS r ON r.token_hash = d.token_hash
           WHERE d.token_hash = ? AND d.group_id = ? AND d.user_id = ? AND d.mode = ?
             AND d.expires_at > ?""",
        (digest, group_id, user_id, mode, int(time.time())),
    ).fetchone()
    if row is None:
        raise _stale_filter_draft()
    return row


@router.post("/{group_id}/filter/draft")
def create_filter_draft(
    group_id: RecordId, data: FilterDraftInput, request: Request, user: dict = Depends(require_user)
) -> dict:
    db = request.app.state.db
    mode = request.app.state.settings.codef_mode
    user_id = user["id"]
    if (data.edit_active or data.history) and data.previous_draft_token is not None:
        raise HTTPException(422, "검토한 초안에서 이어서 수정해 주세요.")
    token = secrets.token_urlsafe(32)
    token_hash = _token_hash(token)
    previous_hash = _token_hash(data.previous_draft_token) if data.previous_draft_token else None
    now = int(time.time())
    expires_at = now + FILTER_DRAFT_MAX_AGE

    # Reserve before calling the gateway. The triggers invalidate this reservation if either
    # the active consent or the audience changes while the request is being interpreted.
    with db.write() as connection:
        membership = _membership(connection, group_id, user_id)
        connection.execute("DELETE FROM group_filter_drafts WHERE expires_at <= ?", (now,))
        editing = data.edit_active
        active = _active_sharing_rule(membership, mode)
        if editing and active is None:
            raise _stale_filter_draft()
        previous_rule = active if editing else None
        if previous_hash is not None:
            previous = _reviewed_draft(connection, previous_hash, group_id, user_id, mode)
            editing = bool(previous["edit_active"])
            previous_rule = json.loads(previous["filter_json"])
        connection.execute(
            """INSERT INTO group_filter_drafts (token_hash, group_id, user_id, mode, expires_at)
               VALUES (?, ?, ?, ?, ?)""",
            (token_hash, group_id, user_id, mode, expires_at),
        )
        cards = owned_cards(connection, user_id, mode)

    prepared = False
    try:
        today = request.app.state.card_service.clock().astimezone(ZoneInfo("Asia/Seoul")).date()
        gateway = getattr(request.app.state, "gateway", None)
        assumptions = []
        for prompt in [*data.history, data.prompt]:
            plan = plan_sharing(prompt, cards, gateway, previous=previous_rule, today=today)
            previous_rule = plan.tree
            assumptions.extend(plan.assumptions)
        with db.write() as connection:
            membership = _membership(connection, group_id, user_id)
            active = _active_sharing_rule(membership, mode)
            if previous_hash is not None:
                _reviewed_draft(connection, previous_hash, group_id, user_id, mode)
            current_cards = owned_cards(connection, user_id, mode)
            if current_cards != cards:
                raise _stale_filter_draft()
            tree = validate_share_filter(connection, user_id, plan.tree, mode=mode, retained=active if editing else None)
            summary = describe_sharing(tree, owned_cards(connection, user_id, mode, include_archived=True))
            result = connection.execute(
                """UPDATE group_filter_drafts SET filter_json = ?, summary = ?
                   WHERE token_hash = ? AND expires_at > ?""",
                (json.dumps(tree, ensure_ascii=False), summary, token_hash, int(time.time())),
            )
            if result.rowcount != 1:
                raise _stale_filter_draft()
            fingerprint, counts, _ = _sharing_review(connection, user_id, mode, active, tree)
            connection.execute(
                "INSERT INTO group_filter_draft_reviews (token_hash, fingerprint, edit_active) VALUES (?, ?, ?)",
                (token_hash, fingerprint, editing),
            )
            if previous_hash is not None:
                connection.execute("DELETE FROM group_filter_drafts WHERE token_hash = ?", (previous_hash,))
        prepared = True
    finally:
        if not prepared:
            with db.write() as connection:
                connection.execute("DELETE FROM group_filter_drafts WHERE token_hash = ?", (token_hash,))
    return {
        "draft_token": token, "summary": summary, "assumptions": list(dict.fromkeys(assumptions)),
        "match_count": counts["matches"], "added_count": counts["added"], "removed_count": counts["removed"],
        "category_based": sharing_uses_category(tree), "expires_at": expires_at,
    }


@router.post("/{group_id}/filter/draft/transactions")
def preview_filter_transactions(
    group_id: RecordId, data: FilterPreviewInput, request: Request, user: dict = Depends(require_user)
) -> dict:
    mode = request.app.state.settings.codef_mode
    user_id = user["id"]
    with request.app.state.db.read() as connection:
        membership = _membership(connection, group_id, user_id)
        draft = _reviewed_draft(connection, _token_hash(data.draft_token), group_id, user_id, mode)
        fingerprint, counts, page = _sharing_review(
            connection, user_id, mode, _active_sharing_rule(membership, mode), json.loads(draft["filter_json"]),
            view=data.view, limit=data.limit, offset=data.offset,
        )
        if fingerprint != draft["fingerprint"]:
            raise _stale_filter_draft()
    return {"transactions": page, "total": counts[data.view], "limit": data.limit, "offset": data.offset}


@router.post("/{group_id}/filter/confirm")
def confirm_filter(
    group_id: RecordId, data: FilterConfirmationInput, request: Request, user: dict = Depends(require_user)
) -> dict:
    mode = request.app.state.settings.codef_mode
    user_id = user["id"]
    with request.app.state.db.write() as connection:
        membership = _membership(connection, group_id, user_id)
        active = _active_sharing_rule(membership, mode)
        draft = _reviewed_draft(connection, _token_hash(data.draft_token), group_id, user_id, mode)
        try:
            tree = validate_share_filter(
                connection, user_id, json.loads(draft["filter_json"]), mode=mode,
                retained=active if draft["edit_active"] else None,
            )
        except HTTPException as error:
            raise _stale_filter_draft() from error
        if describe_sharing(tree, owned_cards(connection, user_id, mode, include_archived=True)) != draft["summary"]:
            raise _stale_filter_draft()
        fingerprint, counts, _ = _sharing_review(connection, user_id, mode, active, tree)
        if fingerprint != draft["fingerprint"]:
            raise _stale_filter_draft()
        connection.execute(
            "UPDATE group_members SET filter_mode = ?, filter_json = ? WHERE group_id = ? AND user_id = ?",
            (mode, draft["filter_json"], group_id, user_id),
        )
        connection.execute(
            "DELETE FROM group_filter_drafts WHERE group_id = ? AND user_id = ? AND mode = ?",
            (group_id, user_id, mode),
        )
        before = counts["matches"] - counts["added"] + counts["removed"]
        connection.execute(
            """INSERT INTO group_activity (group_id, kind, created_at, viewer_id, mode, before_count, after_count)
               VALUES (?, 'sharing_saved', ?, ?, ?, ?, ?)""",
            (group_id, int(time.time()), user_id, mode, before, counts["matches"]),
        )
    return {"filter": tree, "summary": draft["summary"], "category_based": sharing_uses_category(tree)}


@router.delete("/{group_id}/filter")
def clear_filter(group_id: RecordId, request: Request, user: dict = Depends(require_user)) -> dict:
    with request.app.state.db.write() as connection:
        membership = _membership(connection, group_id, user["id"])
        mode = request.app.state.settings.codef_mode
        active = _active_sharing_rule(membership, mode)
        if active is not None:
            _, counts, _ = _sharing_review(connection, user["id"], mode, active, None)
            connection.execute(
                """INSERT INTO group_activity (group_id, kind, created_at, viewer_id, mode, before_count, after_count)
                   VALUES (?, 'sharing_stopped', ?, ?, ?, ?, 0)""",
                (group_id, int(time.time()), user["id"], mode, counts["removed"]),
            )
        connection.execute(
            """UPDATE group_members SET filter_json = NULL, filter_mode = NULL
               WHERE group_id = ? AND user_id = ? AND filter_mode = ?""",
            (group_id, user["id"], mode),
        )
        connection.execute(
            "DELETE FROM group_filter_drafts WHERE group_id = ? AND user_id = ? AND mode = ?",
            (group_id, user["id"], mode),
        )
    return {"filter": None}
