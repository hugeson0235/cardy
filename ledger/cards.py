"""Card selection, synchronization and the private transaction ledger."""
from __future__ import annotations

from calendar import monthrange
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
import json
import re
import sqlite3
import time
from typing import Annotated, Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictInt

from .codef import Approval, CardProvider, ProviderCard, ProviderError, normalized_card_number
from .db import Database
from .identity import require_user, require_verified_user
from .issuers import ISSUERS, PASSWORD_ISSUERS


SCHEMA = """
CREATE TABLE IF NOT EXISTS card_credentials (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    connected_id BLOB NOT NULL,
    PRIMARY KEY (user_id, mode)
);
CREATE TABLE IF NOT EXISTS card_connections (
    user_id INTEGER NOT NULL,
    mode TEXT NOT NULL,
    issuer TEXT NOT NULL,
    linked_at TEXT NOT NULL,
    disconnect_pending INTEGER NOT NULL DEFAULT 0 CHECK (disconnect_pending IN (0, 1)),
    last_discovered_at TEXT,
    last_success_at TEXT,
    last_daily_day TEXT,
    sync_issue TEXT CHECK (sync_issue IN ('retry', 'reauth')),
    PRIMARY KEY (user_id, mode, issuer),
    FOREIGN KEY (user_id, mode) REFERENCES card_credentials(user_id, mode) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'mock',
    issuer TEXT NOT NULL,
    label TEXT NOT NULL,
    masked_number TEXT NOT NULL,
    source_key TEXT NOT NULL,
    source_number BLOB NOT NULL,
    duplicate_index INTEGER NOT NULL,
    registered INTEGER NOT NULL DEFAULT 0 CHECK (registered IN (0, 1)),
    available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
    history_start TEXT,
    history_gap_before TEXT,
    synced_through TEXT,
    unregistered_at TEXT,
    UNIQUE (user_id, mode, issuer, source_key),
    UNIQUE (id, user_id)
);
CREATE INDEX IF NOT EXISTS cards_sync_candidates ON cards(mode, registered, available, user_id);
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    card_id INTEGER NOT NULL,
    occurred_on TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    merchant TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    net_minor INTEGER NOT NULL,
    status TEXT NOT NULL,
    kind TEXT NOT NULL,
    net_estimated INTEGER NOT NULL DEFAULT 0,
    fingerprint TEXT NOT NULL,
    occurrence INTEGER NOT NULL,
    approval_key TEXT NOT NULL,
    snapshot_net INTEGER NOT NULL,
    snapshot_status TEXT NOT NULL,
    snapshot_estimated INTEGER NOT NULL DEFAULT 0,
    UNIQUE (card_id, fingerprint, occurrence),
    FOREIGN KEY (card_id, user_id) REFERENCES cards(id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS transactions_user_date ON transactions(user_id, occurred_on DESC, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS transactions_reversal_match ON transactions(card_id, approval_key, occurred_on);
CREATE TABLE IF NOT EXISTS card_reversals (
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    occurrence INTEGER NOT NULL,
    approval_key TEXT NOT NULL,
    occurred_on TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    merchant TEXT NOT NULL,
    currency TEXT NOT NULL,
    amount_minor INTEGER NOT NULL,
    net_minor INTEGER NOT NULL,
    status TEXT NOT NULL,
    net_estimated INTEGER NOT NULL,
    transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
    PRIMARY KEY (card_id, fingerprint, occurrence)
);
CREATE INDEX IF NOT EXISTS reversals_transaction ON card_reversals(transaction_id);
CREATE TABLE IF NOT EXISTS provisional_reversals (
    card_id INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    occurrence INTEGER NOT NULL,
    provisional_id INTEGER NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
    PRIMARY KEY (card_id, fingerprint, occurrence),
    FOREIGN KEY (card_id, fingerprint, occurrence)
        REFERENCES card_reversals(card_id, fingerprint, occurrence) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS transaction_aliases (
    alias_id INTEGER PRIMARY KEY,
    transaction_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS transaction_aliases_transaction ON transaction_aliases(transaction_id);
CREATE TABLE IF NOT EXISTS card_sync_state (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    lock_token TEXT,
    lease_until REAL NOT NULL DEFAULT 0,
    last_sync_at TEXT,
    last_daily_day TEXT,
    next_retry_at TEXT,
    failures INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, mode)
);
"""


def migrate_cards(db: Database) -> None:
    with db.write() as connection:
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(cards)")}
        if "unregistered_at" not in columns:
            connection.execute("ALTER TABLE cards ADD COLUMN unregistered_at TEXT")
        connection_columns = {row["name"] for row in connection.execute("PRAGMA table_info(card_connections)")}
        if "disconnect_pending" not in connection_columns:
            connection.execute("ALTER TABLE card_connections ADD COLUMN disconnect_pending INTEGER NOT NULL DEFAULT 0 "
                               "CHECK (disconnect_pending IN (0, 1))")
        for column in ("last_discovered_at", "last_success_at", "last_daily_day", "sync_issue"):
            if column not in connection_columns:
                connection.execute(f"ALTER TABLE card_connections ADD COLUMN {column} TEXT")


_KST = ZoneInfo("Asia/Seoul")
_KINDS = {"purchase", "installment", "cash_advance"}
_STATUSES = {"approved", "partially_canceled", "canceled"}
_DAY = timedelta(days=1)
_MAX_WINDOW_DAYS = 92


class SyncBusy(Exception):
    pass


class DisconnectPending(SyncBusy):
    pass


class InvalidCards(Exception):
    pass


def _provider_issue(error: ProviderError) -> str:
    return "reauth" if error.code in {"CF-03002", "CF-12108"} else "retry"


def _shift_months(day: date, months: int) -> date:
    year, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    month += 1
    return day.replace(year=year, month=month, day=min(day.day, monthrange(year, month)[1]))


def initial_start(today: date) -> date:
    return max(_shift_months(today, -3), today - timedelta(days=_MAX_WINDOW_DAYS - 1))


def _windows(start: date, end: date, issuer: str):
    months = ISSUERS[issuer].request_months
    while start <= end:
        last = min(end, start + timedelta(days=_MAX_WINDOW_DAYS - 1))
        if months:
            last = min(last, _shift_months(start, months) - _DAY)
        yield start, last
        start = last + _DAY


def _fingerprint(*values) -> str:
    return sha256(json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def _normalized_name(name: str) -> str:
    return " ".join(name.split()).casefold()


def _approval_key(approval_no: str) -> str:
    return _fingerprint(approval_no.casefold()) if approval_no else ""


def _approval_fingerprint(approval: Approval, *, with_number: bool = True) -> str:
    return _fingerprint(
        _approval_key(approval.approval_no) if with_number else "", approval.on.isoformat(), approval.at,
        _normalized_name(approval.merchant), approval.currency, approval.amount_minor, approval.kind,
    )


def _masked_number(value: str) -> str:
    suffix = normalized_card_number(value)[-4:]
    if not re.fullmatch(r"[0-9*x•]{4}", suffix) or not any(character.isdigit() for character in suffix):
        return "••••"
    tail = "".join(character if character.isdigit() else "•" for character in suffix)
    return f"•••• {tail}"


class CardService:
    def __init__(self, db, provider: CardProvider, cipher: Fernet, *, clock=None):
        self.db = db
        self.provider = provider
        self.cipher = cipher
        self.clock = clock or (lambda: datetime.now(UTC))
        self._lease_seconds = max(120, provider.timeout * 4 + 30)

    @property
    def mode(self) -> str:
        return self.provider.mode

    def _decode(self, value: bytes) -> str:
        try:
            return self.cipher.decrypt(value).decode()
        except (InvalidToken, UnicodeError):
            raise ProviderError("저장된 카드 연결 정보를 읽을 수 없습니다. 운영 설정을 확인해 주세요.") from None

    @contextmanager
    def _lock(self, user_id: int, daily_day: str | None = None, now: datetime | None = None):
        token = uuid4().hex
        with self.db.write() as connection:
            connection.execute(
                "INSERT INTO card_sync_state(user_id, mode) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (user_id, self.mode),
            )
            claimed = connection.execute(
                """
                UPDATE card_sync_state SET lock_token = ?, lease_until = ?
                WHERE user_id = ? AND mode = ? AND (lock_token IS NULL OR lease_until <= ?)
                  AND (? IS NULL OR (
                    (last_daily_day IS NULL OR last_daily_day < ?)
                    AND (next_retry_at IS NULL OR next_retry_at <= ?)
                    AND EXISTS (
                        SELECT 1 FROM cards WHERE user_id = ? AND mode = ? AND registered = 1 AND available = 1
                    )
                  ))
                """,
                (token, time.time() + self._lease_seconds, user_id, self.mode, time.time(),
                 daily_day, daily_day, now.isoformat() if now else None, user_id, self.mode),
            ).rowcount
        if not claimed:
            raise SyncBusy
        try:
            yield token
        finally:
            with self.db.write() as connection:
                connection.execute(
                    "UPDATE card_sync_state SET lock_token = NULL, lease_until = 0 "
                    "WHERE user_id = ? AND mode = ? AND lock_token = ?",
                    (user_id, self.mode, token),
                )

    def _check_token(self, connection, user_id: int, token: str) -> None:
        renewed = connection.execute(
            "UPDATE card_sync_state SET lease_until = ? WHERE user_id = ? AND mode = ? AND lock_token = ?",
            (time.time() + self._lease_seconds, user_id, self.mode, token),
        ).rowcount
        if not renewed:
            raise SyncBusy

    def _renew(self, user_id: int, token: str) -> None:
        with self.db.write() as connection:
            self._check_token(connection, user_id, token)

    def overview(self, user_id: int) -> dict:
        with self.db.read() as connection:
            cards = connection.execute(
                """
                SELECT id, issuer, label, masked_number, registered, available,
                       history_start, history_gap_before, synced_through, unregistered_at
                FROM cards WHERE user_id = ? AND mode = ?
                  AND (available = 1 OR registered = 1 OR unregistered_at IS NOT NULL) ORDER BY id
                """,
                (user_id, self.mode),
            ).fetchall()
            links = connection.execute(
                """SELECT l.issuer, l.linked_at, l.disconnect_pending, l.last_discovered_at, l.last_success_at, l.sync_issue,
                          MIN(CASE WHEN c.registered=1 THEN c.synced_through END) AS synced_through,
                          SUM(CASE WHEN c.registered=1 AND c.available=0 THEN 1 ELSE 0 END) AS unavailable_cards
                   FROM card_connections l LEFT JOIN cards c USING(user_id, mode, issuer)
                   WHERE l.user_id = ? AND l.mode = ? GROUP BY l.issuer ORDER BY l.linked_at, l.issuer""",
                (user_id, self.mode),
            ).fetchall()
            state = connection.execute(
                "SELECT last_sync_at FROM card_sync_state WHERE user_id = ? AND mode = ?", (user_id, self.mode),
            ).fetchone()
        return {
            "mode": self.mode,
            "last_sync_at": state["last_sync_at"] if state else None,
            "issuers": [
                {"code": code, "name": issuer.name, "login_methods": ["password"]}
                for code, issuer in PASSWORD_ISSUERS.items()
            ],
            "issuer_names": {code: issuer.name for code, issuer in ISSUERS.items()},
            "connections": [self._connection_summary(row) for row in links],
            "cards": [
                {**dict(row), "registered": bool(row["registered"]), "available": bool(row["available"]),
                 "issuer_name": ISSUERS[row["issuer"]].name}
                for row in cards
            ],
        }

    @staticmethod
    def _connection_summary(row: sqlite3.Row) -> dict:
        status = row["sync_issue"]
        if row["disconnect_pending"]:
            status = "disconnect_pending"
        elif not status:
            if row["unavailable_cards"]:
                status = "unavailable"
            else:
                status = "current" if row["synced_through"] else "waiting"
        return {"issuer": row["issuer"], "linked_at": row["linked_at"],
                "issuer_name": ISSUERS[row["issuer"]].name, "disconnect_pending": bool(row["disconnect_pending"]),
                "last_discovered_at": row["last_discovered_at"], "last_success_at": row["last_success_at"],
                "synced_through": row["synced_through"], "sync_status": status}

    def _mark_issuer_issue(self, user_id: int, token: str, issuer: str, error: ProviderError) -> None:
        with self.db.write() as connection:
            self._check_token(connection, user_id, token)
            connection.execute("UPDATE card_connections SET sync_issue=? WHERE user_id=? AND mode=? AND issuer=?",
                               (_provider_issue(error), user_id, self.mode, issuer))

    def connect(self, user_id: int, issuer: str, username: str, password: str) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                current = connection.execute(
                    "SELECT connected_id FROM card_credentials WHERE user_id = ? AND mode = ?", (user_id, self.mode),
                ).fetchone()
                linked = connection.execute(
                    "SELECT disconnect_pending FROM card_connections WHERE user_id = ? AND mode = ? AND issuer = ?",
                    (user_id, self.mode, issuer),
                ).fetchone()
            if linked and linked["disconnect_pending"]:
                raise DisconnectPending
            previous_id = self._decode(current["connected_id"]) if current else None
            try:
                connected_id = self.provider.link(previous_id, issuer, username, password, existing=bool(linked))
            except ProviderError as error:
                if linked:
                    self._mark_issuer_issue(user_id, token, issuer, error)
                raise
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                connection.execute(
                    """
                    INSERT INTO card_credentials(user_id, mode, connected_id) VALUES (?, ?, ?)
                    ON CONFLICT(user_id, mode) DO UPDATE SET connected_id = excluded.connected_id
                    """,
                    (user_id, self.mode, self.cipher.encrypt(connected_id.encode())),
                )
                connection.execute(
                    """
                    INSERT INTO card_connections(user_id, mode, issuer, linked_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(user_id, mode, issuer) DO UPDATE SET linked_at = excluded.linked_at
                    """,
                    (user_id, self.mode, issuer, self.clock().astimezone(UTC).isoformat()),
                )
            # Persist the external link before listing cards so a failed listing can be retried using it.
            self._discover(user_id, token, issuer, connected_id, credentials_updated=True)
        return self.overview(user_id)

    def discover(self, user_id: int, issuer: str) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                link = connection.execute(
                    """SELECT a.connected_id, l.disconnect_pending FROM card_connections l JOIN card_credentials a USING(user_id, mode)
                       WHERE l.user_id=? AND l.mode=? AND l.issuer=?""", (user_id, self.mode, issuer),
                ).fetchone()
            if not link:
                raise InvalidCards("먼저 카드사를 연결해 주세요.")
            if link["disconnect_pending"]:
                raise DisconnectPending
            self._discover(user_id, token, issuer, self._decode(link["connected_id"]))
        return self.overview(user_id)

    def _discover(self, user_id: int, token: str, issuer: str, connected_id: str, *, credentials_updated=False) -> None:
        try:
            discovered = self.provider.cards(connected_id, issuer)
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                scope = user_id, self.mode, issuer
                current_cards = connection.execute(
                    "SELECT source_key, source_number, label, duplicate_index FROM cards "
                    "WHERE user_id = ? AND mode = ? AND issuer = ?", scope,
                ).fetchall()
                by_number = defaultdict(list)
                for current_card in current_cards:
                    number_key = normalized_card_number(self._decode(current_card["source_number"]))
                    by_number[number_key].append(current_card)
                counts = Counter(normalized_card_number(card.number) for card in discovered)
                if self.mode != "mock" and any(count > 1 for count in counts.values()):
                    raise ProviderError("CODEF가 동일한 카드번호를 반환했습니다. 카드별 내역을 구분할 수 없습니다.")
                connection.execute(
                    "UPDATE cards SET available = 0 WHERE user_id = ? AND mode = ? AND issuer = ?", scope,
                )
                for card in discovered:
                    number_key = normalized_card_number(card.number)
                    candidates = by_number[number_key]
                    if len(candidates) == counts[number_key] == 1:
                        match = candidates[0]
                    else:
                        match = next((record for record in candidates if record["label"] == card.label
                                      and record["duplicate_index"] == card.duplicate_index), None)
                    key = match["source_key"] if match is not None else uuid4().hex
                    connection.execute(
                        """
                        INSERT INTO cards(user_id, mode, issuer, label, masked_number, source_key, source_number,
                                          duplicate_index)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(user_id, mode, issuer, source_key) DO UPDATE SET
                          label = excluded.label, masked_number = excluded.masked_number, available = 1,
                          source_number = excluded.source_number, duplicate_index = excluded.duplicate_index
                        """,
                        (user_id, self.mode, issuer, card.label, _masked_number(card.number), key,
                         self.cipher.encrypt(card.number.encode()), card.duplicate_index),
                    )
                connection.execute(
                    """UPDATE card_connections SET last_discovered_at=?,
                         sync_issue=CASE WHEN (last_success_at IS NULL AND sync_issue='retry') OR ? THEN NULL
                                         ELSE sync_issue END
                       WHERE user_id=? AND mode=? AND issuer=?""",
                    (self.clock().astimezone(UTC).isoformat(), credentials_updated, *scope),
                )
        except ProviderError as error:
            self._mark_issuer_issue(user_id, token, issuer, error)
            raise

    def disconnect(self, user_id: int, issuer: str) -> dict:
        scope = (user_id, self.mode, issuer)
        with self._lock(user_id) as token:
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                linked = connection.execute(
                    "SELECT a.connected_id FROM card_connections l JOIN card_credentials a USING (user_id, mode) "
                    "WHERE l.user_id = ? AND l.mode = ? AND l.issuer = ?", scope,
                ).fetchone()
                if linked is not None:
                    connection.execute(
                        "UPDATE card_connections SET disconnect_pending = 1 WHERE user_id = ? AND mode = ? AND issuer = ?",
                        scope,
                    )
                    # Stop future collection even if stopping access at CODEF takes another attempt.
                    connection.execute(
                        """UPDATE cards SET available = 0, registered = 0,
                               unregistered_at = CASE WHEN registered = 1 THEN COALESCE(unregistered_at, ?)
                                                      ELSE unregistered_at END
                           WHERE user_id = ? AND mode = ? AND issuer = ?""",
                        (self.clock().astimezone(UTC).isoformat(), *scope),
                    )
            if linked is not None:
                self.provider.unlink(self._decode(linked["connected_id"]), issuer)
                with self.db.write() as connection:
                    self._check_token(connection, user_id, token)
                    connection.execute("DELETE FROM card_connections WHERE user_id = ? AND mode = ? AND issuer = ?", scope)
                    connection.execute(
                        """DELETE FROM card_credentials WHERE user_id = ? AND mode = ? AND NOT EXISTS (
                             SELECT 1 FROM card_connections WHERE user_id = ? AND mode = ?)""",
                        (user_id, self.mode, user_id, self.mode),
                    )
        return self.overview(user_id)

    def register(self, user_id: int, card_ids: list[int]) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                rows = self._sync_cards(connection, user_id)
            selected = [row for row in rows if row["id"] in card_ids]
            if {row["id"] for row in selected} != set(card_ids):
                raise InvalidCards("연결한 계정에서 사용 가능한 카드를 선택해 주세요.")
            registration = self._sync(user_id, token, [row for row in selected if not row["registered"]],
                                      now=self.clock(), summarize=True)
        return {**self.overview(user_id), "registration": registration}

    def unregister(self, user_id: int, card_id: int) -> dict:
        with self._lock(user_id) as token:
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                changed = connection.execute(
                    """UPDATE cards SET registered = 0, unregistered_at = COALESCE(unregistered_at, ?)
                       WHERE id = ? AND user_id = ? AND mode = ?
                         AND (registered = 1 OR unregistered_at IS NOT NULL)""",
                    (self.clock().astimezone(UTC).isoformat(), card_id, user_id, self.mode),
                ).rowcount
                if not changed:
                    raise InvalidCards("등록된 카드를 찾을 수 없어요.")
        return self.overview(user_id)

    def refresh(self, user_id: int, *, issuer: str | None = None) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                rows = [row for row in self._sync_cards(connection, user_id)
                        if row["registered"] and (issuer is None or row["issuer"] == issuer)]
            if issuer is not None and not rows:
                raise InvalidCards("이 카드사에 조회할 수 있는 등록 카드가 없어요.")
            issues = self._refresh_issuers(user_id, token, rows, now=self.clock())
            if issues and len(issues) == len({row["issuer"] for row in rows}):
                raise issues[0][1]
        overview = self.overview(user_id)
        if issues:
            overview["refresh_issues"] = [{"issuer": code, "issuer_name": ISSUERS[code].name,
                                           "message": _provider_message(error)} for code, error in issues]
        return overview

    def _refresh_issuers(self, user_id: int, token: str, cards: list[sqlite3.Row], *,
                         now: datetime, daily_day: str | None = None) -> list[tuple[str, ProviderError]]:
        grouped = defaultdict(list)
        for card in cards:
            grouped[card["issuer"]].append(card)

        issues = []
        for issuer, rows in grouped.items():
            try:
                self._sync(user_id, token, rows, now=now, daily_day=daily_day)
            except ProviderError as error:
                issues.append((issuer, error))
        return issues

    def _sync_cards(self, connection, user_id: int) -> list[sqlite3.Row]:
        return connection.execute(
            "SELECT c.*, a.connected_id FROM cards c JOIN card_credentials a USING (user_id, mode) "
            "WHERE c.user_id = ? AND c.mode = ? AND c.available = 1 ORDER BY c.id",
            (user_id, self.mode),
        ).fetchall()

    def _sync(self, user_id: int, token: str, cards: list[sqlite3.Row], *, now: datetime,
              daily_day: str | None = None, summarize: bool = False) -> dict | None:
        if not cards:
            return
        today = now.astimezone(_KST).date()
        results = []
        for card in cards:
            initial = initial_start(today)
            gap = card["history_gap_before"]
            if card["history_start"]:
                floor = date.fromisoformat(card["history_start"])
                next_date = date.fromisoformat(card["synced_through"]) + _DAY
                start = max(floor, min(initial, next_date))
            else:
                floor = start = initial
            history_months = ISSUERS[card["issuer"]].max_history_months
            if self.mode != "mock" and history_months:
                earliest = _shift_months(today, -history_months)
                if start < earliest:
                    gap = earliest.isoformat()
                    start = earliest
            provider_card = ProviderCard(self._decode(card["source_number"]), card["label"], card["duplicate_index"])
            connected_id = self._decode(card["connected_id"])
            approvals = []
            try:
                for first, last in _windows(start, today, card["issuer"]):
                    self._renew(user_id, token)
                    approvals.extend(
                        item for item in self.provider.approvals(connected_id, card["issuer"], provider_card, first, last)
                        if first <= item.on <= last
                    )
            except ProviderError as error:
                self._mark_issuer_issue(user_id, token, card["issuer"], error)
                raise
            results.append((card["id"], card["issuer"], floor, gap, start, approvals))
        with self.db.write() as connection:
            self._check_token(connection, user_id, token)
            for card_id, issuer, floor, gap, start, approvals in results:
                _reconcile(connection, user_id, card_id, approvals, issuer)
                connection.execute(
                    """
                    UPDATE cards SET registered = 1, unregistered_at = NULL, history_start = ?, history_gap_before = ?,
                      synced_through = MAX(COALESCE(synced_through, ''), ?)
                    WHERE id = ? AND user_id = ?
                    """,
                    (floor.isoformat(), gap, today.isoformat(), card_id, user_id),
                )
            last_sync = self.clock().astimezone(UTC).isoformat()
            connection.executemany(
                """UPDATE card_connections SET last_success_at=?, sync_issue=NULL, last_daily_day=COALESCE(?, last_daily_day)
                   WHERE user_id=? AND mode=? AND issuer=?""",
                [(last_sync, daily_day, user_id, self.mode, issuer) for issuer in {result[1] for result in results}],
            )
            connection.execute(
                "UPDATE card_sync_state SET last_sync_at = ? WHERE user_id = ? AND mode = ?",
                (last_sync, user_id, self.mode),
            )
            if summarize:
                ids = [result[0] for result in results]
                first = min(result[4] for result in results).isoformat()
                last = today.isoformat()
                placeholders = ",".join("?" for _ in ids)
                count = connection.execute(
                    f"SELECT COUNT(*) FROM transactions WHERE user_id=? AND card_id IN ({placeholders}) AND occurred_on BETWEEN ? AND ?",
                    (user_id, *ids, first, last),
                ).fetchone()[0]
                return {"cards": ids, "start": first, "end": last, "transaction_count": count}

    def _scheduled_sync(self, user_id: int, now: datetime, day: str) -> bool:
        try:
            with self._lock(user_id, day, now) as token:
                with self.db.read() as connection:
                    cards = [row for row in self._sync_cards(connection, user_id) if row["registered"]]
                    synced_today = {row["issuer"] for row in connection.execute(
                        "SELECT issuer FROM card_connections WHERE user_id=? AND mode=? AND last_daily_day=?",
                        (user_id, self.mode, day),
                    )}
                if not cards:
                    return False
                pending = {row["issuer"] for row in cards if row["issuer"] not in synced_today or row["synced_through"] != day}
                issues = self._refresh_issuers(user_id, token, [row for row in cards if row["issuer"] in pending],
                                               now=now, daily_day=day)
                with self.db.write() as connection:
                    self._check_token(connection, user_id, token)
                    if not issues:
                        connection.execute(
                            """UPDATE card_sync_state SET last_daily_day = ?, failures = 0, next_retry_at = NULL
                               WHERE user_id = ? AND mode = ?""", (day, user_id, self.mode),
                        )
                        return True
                    row = connection.execute(
                        "SELECT failures FROM card_sync_state WHERE user_id = ? AND mode = ?", (user_id, self.mode),
                    ).fetchone()
                    failures = min(row["failures"] + 1, 8)
                    retry = max(now, self.clock().astimezone(UTC)) + timedelta(minutes=min(60, 2 ** failures))
                    connection.execute(
                        "UPDATE card_sync_state SET failures = ?, next_retry_at = ? WHERE user_id = ? AND mode = ?",
                        (failures, retry.isoformat(), user_id, self.mode),
                    )
                return False
        except SyncBusy:
            return False

    def transactions(self, user_id: int, *, card_id: int | None = None, type: str | None = None,
                     q: str = "", from_date: date | None = None, to_date: date | None = None,
                     offset: int = 0, limit: int = 50) -> dict:
        conditions = ["t.user_id = ?", "c.mode = ?", "(c.registered = 1 OR c.unregistered_at IS NOT NULL)"]
        params = [user_id, self.mode]
        for field, value in (
            ("t.card_id", card_id),
            ("t.kind", type if type in _KINDS else None),
            ("t.status", type if type in _STATUSES else None),
        ):
            if value is not None:
                conditions.append(f"{field} = ?")
                params.append(value)
        if q.strip():
            needle = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            conditions.append("(t.merchant LIKE ? ESCAPE '\\' OR c.label LIKE ? ESCAPE '\\')")
            params.extend((f"%{needle}%", f"%{needle}%"))
        if from_date:
            conditions.append("t.occurred_on >= ?")
            params.append(from_date.isoformat())
        if to_date:
            conditions.append("t.occurred_on <= ?")
            params.append(to_date.isoformat())
        filtered = "FROM transactions t JOIN cards c ON c.id = t.card_id WHERE " + " AND ".join(conditions)
        with self.db.read() as connection:
            rows = connection.execute(
                "SELECT t.id, t.card_id, c.label AS card_label, c.issuer, t.occurred_on, t.occurred_at, "
                "t.merchant, t.currency, t.amount_minor, t.net_minor, t.status, t.kind, t.net_estimated, "
                "EXISTS (SELECT 1 FROM provisional_reversals p WHERE p.provisional_id = t.id) AS standalone_reversal "
                + filtered + " ORDER BY t.occurred_on DESC, t.occurred_at DESC, t.id DESC LIMIT ? OFFSET ?",
                (*params, limit, offset),
            ).fetchall()
            summary = connection.execute(
                "SELECT t.currency, COUNT(*) AS row_count, SUM(t.net_minor) AS net_minor, "
                "SUM(t.net_estimated) AS estimated_count " + filtered + " GROUP BY t.currency ORDER BY t.currency",
                params,
            ).fetchall()
        return {
            "transactions": [
                {**dict(row), "net_estimated": bool(row["net_estimated"]),
                 "standalone_reversal": bool(row["standalone_reversal"])}
                for row in rows
            ],
            "totals": [
                {"currency": row["currency"], "net_minor": row["net_minor"],
                 **({"estimated_count": row["estimated_count"]} if row["estimated_count"] else {})}
                for row in summary
            ],
            "total": sum(row["row_count"] for row in summary),
            "limit": limit,
            "offset": offset,
        }


def _update_snapshot(connection, row, approval: Approval) -> None:
    if row["snapshot_status"] == "canceled" or (row["snapshot_status"] == "partially_canceled"
                                                and approval.status == "approved"):
        return
    if approval.net_estimated and row["snapshot_status"] == "partially_canceled" and not row["snapshot_estimated"]:
        net, estimated = row["snapshot_net"], False
    else:
        net, estimated = approval.net_minor, approval.net_estimated
    connection.execute(
        "UPDATE transactions SET snapshot_net = ?, snapshot_status = ?, snapshot_estimated = ? WHERE id = ?",
        (net, approval.status, estimated, row["id"]),
    )


def _insert_transaction(connection, user_id: int, card_id: int, item: Approval, fingerprint: str,
                        occurrence: int, *, approval_key: str | None = None) -> int:
    inserted = connection.execute(
        """
        INSERT INTO transactions(
            user_id, card_id, occurred_on, occurred_at, merchant, currency, amount_minor,
            net_minor, status, kind, net_estimated, fingerprint, occurrence, approval_key,
            snapshot_net, snapshot_status, snapshot_estimated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, card_id, item.on.isoformat(), item.at, item.merchant, item.currency, item.amount_minor,
         item.net_minor, item.status, item.kind, item.net_estimated, fingerprint, occurrence,
         _approval_key(item.approval_no) if approval_key is None else approval_key,
         item.net_minor, item.status, item.net_estimated),
    )
    return inserted.lastrowid


def _reconcile(connection, user_id: int, card_id: int, approvals: list[Approval], issuer: str) -> None:
    # KB uses the same flag for full and partial cancellation slips.
    amount_based = issuer == "0301"
    snapshots = defaultdict(list)
    reversals = defaultdict(list)
    signature_counts = Counter()
    for approval in approvals:
        target = reversals if approval.reversal else snapshots
        target[_approval_fingerprint(approval)].append(approval)
        if not approval.reversal:
            signature_counts[_approval_fingerprint(approval, with_number=False)] += 1

    for fingerprint, incoming in snapshots.items():
        existing = connection.execute(
            "SELECT * FROM transactions WHERE card_id = ? AND fingerprint = ? ORDER BY occurrence",
            (card_id, fingerprint),
        ).fetchall()
        numbered = bool(incoming[0].approval_no)
        if numbered and not existing:
            signature = _approval_fingerprint(incoming[0], with_number=False)
            if signature_counts[signature] == 1:
                candidates = connection.execute(
                    "SELECT * FROM transactions WHERE card_id = ? AND fingerprint = ? ORDER BY occurrence",
                    (card_id, signature),
                ).fetchall()
                if len(candidates) == 1:
                    connection.execute(
                        "UPDATE transactions SET fingerprint = ?, approval_key = ? WHERE id = ?",
                        (fingerprint, _approval_key(incoming[0].approval_no), candidates[0]["id"]),
                    )
                    existing = candidates

        if numbered:
            approved = [item for item in incoming if item.status == "approved"]
            canceled = [item for item in incoming if item.status != "approved"]
            # Numbered responses can carry an earlier state alongside a later amendment.
            # Unnumbered rows have too little evidence for collapsing mixed-status occurrences.
            known_count = max(len(existing), len(approved), len(canceled))
            incoming = canceled + approved[:max(0, known_count - len(canceled))]
        # Match unchanged amended occurrences before applying newer cancellation rows to an
        # approved occurrence, so reversal updates retain transaction IDs.
        pending = []
        unmatched = list(existing)
        for item in incoming:
            match = next(
                (row for row in unmatched if row["snapshot_status"] == item.status
                 and row["snapshot_net"] == item.net_minor and row["snapshot_estimated"] == item.net_estimated), None,
            )
            if match is None:
                pending.append(item)
            else:
                unmatched.remove(match)

        occurrence = max((row["occurrence"] for row in existing), default=0)
        for item in pending:
            match = next((row for row in unmatched if row["snapshot_status"] == "approved"), None)
            if match is None and unmatched:
                match = unmatched[0]
            if match is not None:
                unmatched.remove(match)
                _update_snapshot(connection, match, item)
            else:
                occurrence += 1
                _insert_transaction(connection, user_id, card_id, item, fingerprint, occurrence)

    reversal_kinds = {}
    for fingerprint, incoming in reversals.items():
        for index, item in enumerate(sorted(incoming, key=lambda row: (row.status, row.net_minor, row.net_estimated)), 1):
            reversal_kinds[fingerprint, index] = item.kind
            connection.execute(
                """
                INSERT INTO card_reversals(
                    card_id, fingerprint, occurrence, approval_key, occurred_on, occurred_at, merchant,
                    currency, amount_minor, net_minor, status, net_estimated
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(card_id, fingerprint, occurrence) DO UPDATE SET
                    net_minor = excluded.net_minor, status = excluded.status, net_estimated = excluded.net_estimated
                WHERE excluded.net_estimated = 0 OR card_reversals.net_estimated = 1
                """,
                (card_id, fingerprint, index, _approval_key(item.approval_no), item.on.isoformat(), item.at,
                 item.merchant, item.currency, item.amount_minor, item.net_minor, item.status, item.net_estimated),
            )

    pending_reversals = connection.execute(
        """
        SELECT r.*, p.provisional_id FROM card_reversals r
        LEFT JOIN provisional_reversals p USING (card_id, fingerprint, occurrence)
        WHERE r.card_id = ? AND r.transaction_id IS NULL
        ORDER BY r.occurred_on, r.occurred_at, r.fingerprint, r.occurrence
        """,
        (card_id,),
    ).fetchall()
    for reversal in pending_reversals:
        key = reversal["fingerprint"], reversal["occurrence"]
        provisional_id = reversal["provisional_id"]
        transaction_id = _match_reversal(connection, card_id, reversal, amount_based=amount_based)
        if transaction_id is not None:
            connection.execute(
                "UPDATE card_reversals SET transaction_id = ? WHERE card_id = ? AND fingerprint = ? AND occurrence = ?",
                (transaction_id, card_id, *key),
            )
            if provisional_id is not None:
                connection.execute(
                    "INSERT INTO transaction_aliases(alias_id, transaction_id) VALUES (?, ?)",
                    (provisional_id, transaction_id),
                )
                connection.execute("DELETE FROM transactions WHERE id = ?", (provisional_id,))
        elif provisional_id is not None:
            connection.execute(
                "UPDATE transactions SET net_minor = ?, status = ?, net_estimated = ? WHERE id = ?",
                (reversal["net_minor"], reversal["status"], reversal["net_estimated"], provisional_id),
            )
        else:
            item = Approval(
                date.fromisoformat(reversal["occurred_on"]), reversal["occurred_at"], reversal["merchant"],
                reversal["currency"], reversal["amount_minor"], reversal["net_minor"], reversal["status"],
                reversal_kinds.get(key, "purchase"), "", bool(reversal["net_estimated"]), True,
            )
            provisional_id = _insert_transaction(
                connection, user_id, card_id, item, f"reversal:{key[0]}", key[1], approval_key=reversal["approval_key"],
            )
            connection.execute(
                "INSERT INTO provisional_reversals(card_id, fingerprint, occurrence, provisional_id) VALUES (?, ?, ?, ?)",
                (card_id, *key, provisional_id),
            )

    connection.execute(
        """
        WITH adjustments AS (
            SELECT transaction_id, SUM(net_minor) AS net_delta, MAX(net_estimated) AS estimated,
                   MAX(status = 'canceled') AS has_cancellation
            FROM card_reversals WHERE card_id = :card_id AND transaction_id IS NOT NULL
            GROUP BY transaction_id
        ), effective AS (
            SELECT t.id, r.transaction_id IS NOT NULL AS has_adjustments,
                   COALESCE(r.net_delta, 0) AS net_delta, COALESCE(r.estimated, 0) AS estimated,
                   t.snapshot_status = 'canceled'
                       OR CASE WHEN :amount_based AND r.has_cancellation THEN -r.net_delta >= t.amount_minor
                               ELSE COALESCE(r.has_cancellation, 0) END AS fully_canceled
            FROM transactions t LEFT JOIN adjustments r ON r.transaction_id = t.id
            WHERE t.card_id = :card_id AND NOT EXISTS (
                SELECT 1 FROM provisional_reversals p WHERE p.provisional_id = t.id
            )
        )
        UPDATE transactions AS t SET
          status = CASE WHEN e.fully_canceled THEN 'canceled'
                        WHEN t.snapshot_status = 'partially_canceled' OR e.has_adjustments THEN 'partially_canceled'
                        ELSE 'approved' END,
          net_minor = CASE WHEN e.fully_canceled THEN 0
                           ELSE MIN(t.snapshot_net, MAX(0, t.amount_minor + e.net_delta)) END,
          net_estimated = CASE WHEN e.fully_canceled THEN 0 ELSE t.snapshot_estimated OR e.estimated END
        FROM effective e WHERE t.id = e.id
        """,
        {"card_id": card_id, "amount_based": amount_based},
    )


def _match_reversal(connection, card_id: int, reversal, *, amount_based: bool) -> int | None:
    if not reversal["approval_key"]:
        return None
    minimum = reversal["amount_minor"] if reversal["status"] == "canceled" else abs(reversal["net_minor"])
    candidates = connection.execute(
        """
        SELECT id, occurred_on, merchant, amount_minor,
          EXISTS (SELECT 1 FROM card_reversals r WHERE r.transaction_id = transactions.id AND r.status = 'canceled'
                  AND (NOT ? OR -r.net_minor >= transactions.amount_minor)) AS already_reversed
        FROM transactions
        WHERE card_id = ? AND approval_key = ? AND occurred_on <= ? AND currency = ? AND amount_minor >= ?
          AND NOT EXISTS (SELECT 1 FROM provisional_reversals p WHERE p.provisional_id = transactions.id)
        ORDER BY id
        """,
        (amount_based, card_id, reversal["approval_key"], reversal["occurred_on"], reversal["currency"], minimum),
    ).fetchall()
    eligible = [row for row in candidates if not row["already_reversed"]]
    exact_amount = [row for row in eligible if row["amount_minor"] == reversal["amount_minor"]]
    if reversal["status"] == "canceled" and not amount_based:
        eligible = exact_amount
    elif (amount_based or reversal["net_estimated"]) and exact_amount:
        eligible = exact_amount
    exact_merchant = [row for row in eligible if _normalized_name(row["merchant"]) == _normalized_name(reversal["merchant"])]
    if exact_merchant:
        eligible = exact_merchant
    same_day = [row for row in eligible if row["occurred_on"] == reversal["occurred_on"]]
    if same_day:
        eligible = same_day
    if len(eligible) == 1:
        return eligible[0]["id"]
    return None


def run_due_syncs(service: CardService, hour_kst: int, *, now: datetime | None = None) -> int:
    now = (now or service.clock()).astimezone(UTC)
    local = now.astimezone(_KST)
    if local.hour < hour_kst:
        return 0
    with service.db.read() as connection:
        user_ids = connection.execute(
            "SELECT DISTINCT user_id FROM cards WHERE mode = ? AND registered = 1 AND available = 1 ORDER BY user_id",
            (service.mode,),
        ).fetchall()
    day = local.date().isoformat()
    return sum(service._scheduled_sync(row["user_id"], now, day) for row in user_ids)


router = APIRouter(prefix="/api/cards")
transactions_router = APIRouter(prefix="/api/transactions")


class ConnectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    issuer: str
    # Cached clients can still send the previous explicit password method.
    login_method: Literal["password"] = "password"
    username: str = Field(min_length=1, max_length=512)
    password: SecretStr = Field(min_length=1, max_length=1024)


class RegisterRequest(BaseModel):
    card_ids: list[StrictInt] = Field(min_length=1, max_length=200)


@router.get("")
def get_cards(request: Request):
    user = require_user(request)
    return request.app.state.card_service.overview(user["id"])


@router.post("/connections")
def connect_cards(body: ConnectRequest, request: Request):
    user = require_verified_user(request)
    if body.issuer not in PASSWORD_ISSUERS:
        raise HTTPException(400, detail="지원 카드사를 선택해 주세요.")
    username = body.username.strip()
    password = body.password.get_secret_value()
    if not username or not password.strip():
        raise HTTPException(400, detail="카드사 아이디와 비밀번호를 입력해 주세요.")
    try:
        return request.app.state.card_service.connect(user["id"], body.issuer, username, password)
    except DisconnectPending:
        raise HTTPException(409, detail="진행 중인 카드사 연결 해제를 완료한 뒤 다시 연결해 주세요.") from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        raise HTTPException(502, detail=_provider_message(error)) from None


@router.delete("/connections/{issuer}")
def disconnect_cards(issuer: str, request: Request):
    user = require_verified_user(request)
    if issuer not in ISSUERS:
        raise HTTPException(404, detail="카드사를 찾을 수 없어요.")
    try:
        return request.app.state.card_service.disconnect(user["id"], issuer)
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회 또는 연결 변경이 진행 중이에요. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError:
        raise HTTPException(502, detail="새 거래 수집을 중단했어요. CODEF 연결 해제를 완료하려면 다시 시도해 주세요.") from None


@router.post("/connections/{issuer}/discover")
def discover_cards(issuer: str, request: Request):
    user = require_verified_user(request)
    if issuer not in ISSUERS:
        raise HTTPException(404, detail="카드사를 찾을 수 없어요.")
    try:
        return request.app.state.card_service.discover(user["id"], issuer)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except DisconnectPending:
        raise HTTPException(409, detail="진행 중인 카드사 연결 해제를 완료한 뒤 다시 시도해 주세요.") from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        raise HTTPException(502, detail=_provider_message(error)) from None


@router.post("/register")
def register_cards(body: RegisterRequest, request: Request):
    user = require_verified_user(request)
    try:
        return request.app.state.card_service.register(user["id"], body.card_ids)
    except InvalidCards as error:
        raise HTTPException(400, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        raise HTTPException(502, detail=_provider_message(error)) from None


@router.post("/refresh")
def refresh_cards(request: Request, issuer: Annotated[str | None, Query(pattern=r"^\d{4}$")] = None):
    user = require_verified_user(request)
    try:
        return request.app.state.card_service.refresh(user["id"], issuer=issuer)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        raise HTTPException(502, detail=_provider_message(error)) from None


@router.delete("/{card_id}/registration")
def unregister_card(card_id: Annotated[int, Path(ge=1, le=2**63 - 1)], request: Request):
    user = require_verified_user(request)
    try:
        return request.app.state.card_service.unregister(user["id"], card_id)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None


def _provider_message(error: ProviderError) -> str:
    return f"{error} ({error.code})" if error.code else str(error)


@transactions_router.get("")
def get_transactions(
    request: Request,
    card_id: Annotated[int | None, Query(gt=0)] = None,
    type: str | None = None,
    q: Annotated[str, Query(max_length=150)] = "",
    from_date: date | None = None,
    to_date: date | None = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    user = require_user(request)
    if type and type not in _KINDS | _STATUSES | {"all"}:
        raise HTTPException(400, detail="거래 유형을 확인해 주세요.")
    if from_date and to_date and from_date > to_date:
        raise HTTPException(400, detail="조회 시작일은 종료일보다 늦을 수 없습니다.")
    return request.app.state.card_service.transactions(
        user["id"], card_id=card_id, type=type, q=q, from_date=from_date,
        to_date=to_date, offset=offset, limit=limit,
    )
