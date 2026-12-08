"""Card connections, registration, and transaction synchronization."""
from __future__ import annotations

from calendar import monthrange
from collections import Counter, defaultdict
from collections.abc import Callable
from contextlib import contextmanager
from datetime import UTC, date, datetime, time as dt_time, timedelta
from decimal import Decimal, InvalidOperation, Overflow, ROUND_HALF_UP
from hashlib import sha256
import json
import logging
import re
import sqlite3
import time
from typing import Annotated, Literal
from uuid import uuid4
from zoneinfo import ZoneInfo

from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictFloat, StrictInt

from .categories import MAJOR_NAMES, _MINOR_PARENTS, classify_rules_for_user, requeue_failed_for_user, set_manual_category
from .codef import Approval, CardProvider, ProviderCard, ProviderError, normalized_card_number
from .db import Database
from .fx import FxError, FxService, currency_places, to_krw_minor
from .identity import get_demo_proxy, require_user
from .issuers import ISSUERS, MANUAL_ISSUER, MANUAL_ISSUER_NAME, PASSWORD_ISSUERS, issuer_display_name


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
    original_currency TEXT,
    original_amount_minor INTEGER,
    fx_rate REAL,
    fx_rate_date TEXT,
    fx_source TEXT NOT NULL DEFAULT '',
    entry_source TEXT NOT NULL DEFAULT 'sync',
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
    original_currency TEXT,
    original_amount_minor INTEGER,
    original_net_minor INTEGER,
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
        tx_columns = {row["name"] for row in connection.execute("PRAGMA table_info(transactions)")}
        for column, ddl in (
            ("original_currency", "TEXT"),
            ("original_amount_minor", "INTEGER"),
            ("fx_rate", "REAL"),
            ("fx_rate_date", "TEXT"),
            ("fx_source", "TEXT NOT NULL DEFAULT ''"),
            ("entry_source", "TEXT NOT NULL DEFAULT 'sync'"),
        ):
            if column not in tx_columns:
                connection.execute(f"ALTER TABLE transactions ADD COLUMN {column} {ddl}")
        rev_columns = {row["name"] for row in connection.execute("PRAGMA table_info(card_reversals)")}
        for column, ddl in (
            ("original_currency", "TEXT"),
            ("original_amount_minor", "INTEGER"),
            ("original_net_minor", "INTEGER"),
        ):
            if column not in rev_columns:
                connection.execute(f"ALTER TABLE card_reversals ADD COLUMN {column} {ddl}")


_KST = ZoneInfo("Asia/Seoul")
_LOGGER = logging.getLogger(__name__)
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
    base_currency = approval.original_currency or approval.currency
    base_amount = approval.original_amount_minor if approval.original_amount_minor is not None else approval.amount_minor
    return _fingerprint(
        _approval_key(approval.approval_no) if with_number else "", approval.on.isoformat(), approval.at,
        _normalized_name(approval.merchant), base_currency, base_amount, approval.kind,
    )


def _masked_number(value: str) -> str:
    suffix = normalized_card_number(value)[-4:]
    if not re.fullmatch(r"[0-9*x•]{4}", suffix) or not any(character.isdigit() for character in suffix):
        return "••••"
    tail = "".join(character if character.isdigit() else "•" for character in suffix)
    return f"•••• {tail}"


class CardService:
    def __init__(self, db: Database, provider: CardProvider, cipher: Fernet, *, clock=None,
                 fx_service: FxService | None = None, sandbox_provider: CardProvider | None = None,
                 is_sandbox_user: Callable[[int], bool] | None = None):
        self.db = db
        self.provider = provider
        self.cipher = cipher
        self.clock = clock or (lambda: datetime.now(UTC))
        self.fx_service = fx_service
        self._sandbox_provider = sandbox_provider
        self._is_sandbox_user = is_sandbox_user
        timeout = max(provider.timeout, sandbox_provider.timeout) if sandbox_provider is not None else provider.timeout
        self._lease_seconds = max(120, timeout * 4 + 30)

    @property
    def mode(self) -> str:
        return self.provider.mode

    def is_sandbox_user(self, user_id: int) -> bool:
        return self._is_sandbox_user is not None and self._is_sandbox_user(user_id)

    def provider_for_user(self, user_id: int) -> CardProvider:
        if self._sandbox_provider is not None and self.is_sandbox_user(user_id):
            return self._sandbox_provider
        return self.provider

    def mode_for_user(self, user_id: int) -> str:
        return self.provider_for_user(user_id).mode

    def _decode(self, value: bytes) -> str:
        try:
            return self.cipher.decrypt(value).decode()
        except (InvalidToken, UnicodeError):
            raise ProviderError("저장된 카드 연결 정보를 읽을 수 없습니다. 운영 설정을 확인해 주세요.") from None

    @contextmanager
    def _lock(self, user_id: int, daily_day: str | None = None, now: datetime | None = None):
        mode = self.mode_for_user(user_id)
        token = uuid4().hex
        with self.db.write() as connection:
            connection.execute(
                "INSERT INTO card_sync_state(user_id, mode) VALUES (?, ?) ON CONFLICT DO NOTHING",
                (user_id, mode),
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
                (token, time.time() + self._lease_seconds, user_id, mode, time.time(),
                 daily_day, daily_day, now.isoformat() if now else None, user_id, mode),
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
                    (user_id, mode, token),
                )

    def _check_token(self, connection, user_id: int, token: str) -> None:
        renewed = connection.execute(
            "UPDATE card_sync_state SET lease_until = ? WHERE user_id = ? AND mode = ? AND lock_token = ?",
            (time.time() + self._lease_seconds, user_id, self.mode_for_user(user_id), token),
        ).rowcount
        if not renewed:
            raise SyncBusy

    def _renew(self, user_id: int, token: str) -> None:
        with self.db.write() as connection:
            self._check_token(connection, user_id, token)

    def overview(self, user_id: int) -> dict:
        mode = self.mode_for_user(user_id)
        with self.db.read() as connection:
            cards = connection.execute(
                """
                SELECT id, issuer, label, masked_number, registered, available,
                       history_start, history_gap_before, synced_through, unregistered_at
                FROM cards WHERE user_id = ? AND mode = ? AND issuer != ?
                  AND (available = 1 OR registered = 1 OR unregistered_at IS NOT NULL) ORDER BY id
                """,
                (user_id, mode, MANUAL_ISSUER),
            ).fetchall()
            links = connection.execute(
                """SELECT l.issuer, l.linked_at, l.disconnect_pending, l.last_discovered_at, l.last_success_at, l.sync_issue,
                          MIN(CASE WHEN c.registered=1 THEN c.synced_through END) AS synced_through,
                          SUM(CASE WHEN c.registered=1 AND c.available=0 THEN 1 ELSE 0 END) AS unavailable_cards
                   FROM card_connections l LEFT JOIN cards c USING(user_id, mode, issuer)
                   WHERE l.user_id = ? AND l.mode = ? GROUP BY l.issuer ORDER BY l.linked_at, l.issuer""",
                (user_id, mode),
            ).fetchall()
            state = connection.execute(
                "SELECT last_sync_at FROM card_sync_state WHERE user_id = ? AND mode = ?", (user_id, mode),
            ).fetchone()
        return {
            "mode": mode,
            "last_sync_at": state["last_sync_at"] if state else None,
            "issuers": [
                {"code": code, "name": issuer.name, "help_url": issuer.help_url, "help_note": issuer.help_note}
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
                               (_provider_issue(error), user_id, self.mode_for_user(user_id), issuer))

    def connect(self, user_id: int, issuer: str, username: str, password: str) -> dict:
        if issuer not in PASSWORD_ISSUERS:
            raise InvalidCards("지원 카드사를 선택해 주세요.")
        username = username.strip()
        if not username or not password.strip():
            raise InvalidCards("카드사 아이디와 비밀번호를 입력해 주세요.")
        provider = self.provider_for_user(user_id)
        mode = provider.mode
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                current = connection.execute(
                    "SELECT connected_id FROM card_credentials WHERE user_id = ? AND mode = ?", (user_id, mode),
                ).fetchone()
                linked = connection.execute(
                    "SELECT disconnect_pending FROM card_connections WHERE user_id = ? AND mode = ? AND issuer = ?",
                    (user_id, mode, issuer),
                ).fetchone()
            if linked and linked["disconnect_pending"]:
                raise DisconnectPending
            previous_id = self._decode(current["connected_id"]) if current else None
            try:
                connected_id = provider.link(previous_id, issuer, username, password, existing=bool(linked))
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
                    (user_id, mode, self.cipher.encrypt(connected_id.encode())),
                )
                connection.execute(
                    """
                    INSERT INTO card_connections(user_id, mode, issuer, linked_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT(user_id, mode, issuer) DO UPDATE SET linked_at = excluded.linked_at
                    """,
                    (user_id, mode, issuer, self.clock().astimezone(UTC).isoformat()),
                )
            # Persist the external link before listing cards so a failed listing can be retried using it.
            self._discover(user_id, token, issuer, connected_id)
            overview = self.overview(user_id)
        return {
            "connection": next(row for row in overview["connections"] if row["issuer"] == issuer),
            "cards": [row for row in overview["cards"] if row["issuer"] == issuer],
        }

    def _discover(self, user_id: int, token: str, issuer: str, connected_id: str) -> None:
        provider = self.provider_for_user(user_id)
        mode = provider.mode
        try:
            discovered = provider.cards(connected_id, issuer)
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                scope = user_id, mode, issuer
                current_cards = connection.execute(
                    "SELECT source_key, source_number, label, duplicate_index FROM cards "
                    "WHERE user_id = ? AND mode = ? AND issuer = ?", scope,
                ).fetchall()
                by_number = defaultdict(list)
                for current_card in current_cards:
                    number_key = normalized_card_number(self._decode(current_card["source_number"]))
                    by_number[number_key].append(current_card)
                counts = Counter(normalized_card_number(card.number) for card in discovered)
                if mode != "mock" and any(count > 1 for count in counts.values()):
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
                        (user_id, mode, issuer, card.label, _masked_number(card.number), key,
                         self.cipher.encrypt(card.number.encode()), card.duplicate_index),
                    )
                connection.execute(
                    """UPDATE card_connections SET last_discovered_at=?, sync_issue=NULL
                       WHERE user_id=? AND mode=? AND issuer=?""",
                    (self.clock().astimezone(UTC).isoformat(), *scope),
                )
        except ProviderError as error:
            self._mark_issuer_issue(user_id, token, issuer, error)
            raise

    def disconnect(self, user_id: int, issuer: str) -> dict:
        if issuer not in ISSUERS:
            raise InvalidCards("카드사를 찾을 수 없어요.")
        provider = self.provider_for_user(user_id)
        mode = provider.mode
        scope = (user_id, mode, issuer)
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
                provider.unlink(self._decode(linked["connected_id"]), issuer)
                with self.db.write() as connection:
                    self._check_token(connection, user_id, token)
                    connection.execute("DELETE FROM card_connections WHERE user_id = ? AND mode = ? AND issuer = ?", scope)
                    connection.execute(
                        """DELETE FROM card_credentials WHERE user_id = ? AND mode = ? AND NOT EXISTS (
                             SELECT 1 FROM card_connections WHERE user_id = ? AND mode = ?)""",
                        (user_id, mode, user_id, mode),
                    )
        return {"ok": True, "issuer": issuer}

    def register(self, user_id: int, card_ids: list[int]) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                rows = self._sync_cards(connection, user_id)
            selected = [row for row in rows if row["id"] in card_ids]
            if {row["id"] for row in selected} != set(card_ids):
                raise InvalidCards("연결한 계정에서 사용 가능한 카드를 선택해 주세요.")
            synced_count = self._sync(user_id, token, [row for row in selected if not row["registered"]],
                                      now=self.clock())
            cards = self.overview(user_id)["cards"]
        return {"cards": cards, "synced_count": synced_count}

    def unregister(self, user_id: int, card_id: int) -> dict:
        with self._lock(user_id) as token:
            with self.db.write() as connection:
                self._check_token(connection, user_id, token)
                changed = connection.execute(
                    """UPDATE cards SET registered = 0, unregistered_at = COALESCE(unregistered_at, ?)
                       WHERE id = ? AND user_id = ? AND mode = ? AND issuer != ?
                         AND (registered = 1 OR unregistered_at IS NOT NULL)""",
                    (self.clock().astimezone(UTC).isoformat(), card_id, user_id, self.mode_for_user(user_id), MANUAL_ISSUER),
                ).rowcount
                if not changed:
                    raise InvalidCards("등록된 카드를 찾을 수 없어요.")
        return {"ok": True, "card_id": card_id}

    def refresh(self, user_id: int, issuer: str | None = None) -> dict:
        with self._lock(user_id) as token:
            with self.db.read() as connection:
                rows = [row for row in self._sync_cards(connection, user_id)
                        if row["registered"] and (issuer is None or row["issuer"] == issuer)]
            if issuer is not None and not rows:
                raise InvalidCards("이 카드사에 조회할 수 있는 등록 카드가 없어요.")
            counts, issues = self._refresh_issuers(user_id, token, rows, now=self.clock())
            if issues and not counts:
                raise next(iter(issues.values()))
            mode = self.mode_for_user(user_id)
            requeue_failed_for_user(self.db, user_id, mode, issuer=issuer)
            try:
                classify_rules_for_user(self.db, user_id, mode)
            except Exception:
                _LOGGER.warning("Rule classification after refresh failed; background worker will retry.")
            return {
                "refreshed_at": self.clock().astimezone(UTC).isoformat(),
                "results": [
                    {"issuer": code, "ok": True, "synced_count": count}
                    for code, count in counts.items()
                ] + [
                    {"issuer": code, "ok": False, "synced_count": 0, "message": _provider_message(error)}
                    for code, error in issues.items()
                ],
                "synced_count": sum(counts.values()),
            }

    def _refresh_issuers(self, user_id: int, token: str, cards: list[sqlite3.Row], *,
                         now: datetime, daily_day: str | None = None) -> tuple[dict[str, int], dict[str, ProviderError]]:
        grouped = defaultdict(list)
        for card in cards:
            grouped[card["issuer"]].append(card)

        counts = {}
        issues = {}
        for issuer, rows in grouped.items():
            try:
                counts[issuer] = self._sync(user_id, token, rows, now=now, daily_day=daily_day)
            except ProviderError as error:
                issues[issuer] = error
        return counts, issues

    def _sync_cards(self, connection, user_id: int) -> list[sqlite3.Row]:
        return connection.execute(
            "SELECT c.*, a.connected_id FROM cards c JOIN card_credentials a USING (user_id, mode) "
            "WHERE c.user_id = ? AND c.mode = ? AND c.available = 1 ORDER BY c.id",
            (user_id, self.mode_for_user(user_id)),
        ).fetchall()

    def _sync(self, user_id: int, token: str, cards: list[sqlite3.Row], *, now: datetime,
              daily_day: str | None = None) -> int:
        provider = self.provider_for_user(user_id)
        mode = provider.mode
        if not cards:
            classify_rules_for_user(self.db, user_id, mode)
            return 0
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
            if mode != "mock" and history_months:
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
                        item for item in provider.approvals(connected_id, card["issuer"], provider_card, first, last)
                        if first <= item.on <= last
                    )
            except ProviderError as error:
                self._mark_issuer_issue(user_id, token, card["issuer"], error)
                raise
            if self.fx_service is not None and approvals:
                approvals = self.fx_service.convert_approvals(approvals)
            results.append((card["id"], card["issuer"], floor, gap, approvals))
        synced_count = 0
        with self.db.write() as connection:
            self._check_token(connection, user_id, token)
            for card_id, issuer, floor, gap, approvals in results:
                synced_count += _reconcile(connection, user_id, card_id, approvals, issuer)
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
                [(last_sync, daily_day, user_id, mode, issuer) for issuer in {result[1] for result in results}],
            )
            connection.execute(
                "UPDATE card_sync_state SET last_sync_at = ? WHERE user_id = ? AND mode = ?",
                (last_sync, user_id, mode),
            )
        try:
            classify_rules_for_user(self.db, user_id, mode)
        except Exception:
            _LOGGER.warning("Rule classification after sync failed; background worker will retry.")
        return synced_count

    def _scheduled_sync(self, user_id: int, now: datetime, day: str) -> bool:
        mode = self.mode_for_user(user_id)
        try:
            with self._lock(user_id, day, now) as token:
                with self.db.read() as connection:
                    cards = [row for row in self._sync_cards(connection, user_id) if row["registered"]]
                    synced_today = {row["issuer"] for row in connection.execute(
                        "SELECT issuer FROM card_connections WHERE user_id=? AND mode=? AND last_daily_day=?",
                        (user_id, mode, day),
                    )}
                if not cards:
                    return False
                pending = {row["issuer"] for row in cards if row["issuer"] not in synced_today or row["synced_through"] != day}
                _, issues = self._refresh_issuers(user_id, token, [row for row in cards if row["issuer"] in pending],
                                               now=now, daily_day=day)
                with self.db.write() as connection:
                    self._check_token(connection, user_id, token)
                    if not issues:
                        connection.execute(
                            """UPDATE card_sync_state SET last_daily_day = ?, failures = 0, next_retry_at = NULL
                               WHERE user_id = ? AND mode = ?""", (day, user_id, mode),
                        )
                        return True
                    row = connection.execute(
                        "SELECT failures FROM card_sync_state WHERE user_id = ? AND mode = ?", (user_id, mode),
                    ).fetchone()
                    failures = min(row["failures"] + 1, 8)
                    retry = max(now, self.clock().astimezone(UTC)) + timedelta(minutes=min(60, 2 ** failures))
                    connection.execute(
                        "UPDATE card_sync_state SET failures = ?, next_retry_at = ? WHERE user_id = ? AND mode = ?",
                        (failures, retry.isoformat(), user_id, mode),
                    )
                return False
        except SyncBusy:
            return False

    def _ensure_manual_card(self, connection: sqlite3.Connection, user_id: int) -> sqlite3.Row:
        mode = self.mode_for_user(user_id)
        row = connection.execute(
            "SELECT id, label, issuer FROM cards WHERE user_id = ? AND mode = ? AND issuer = ? AND source_key = 'manual'",
            (user_id, mode, MANUAL_ISSUER),
        ).fetchone()
        if row is not None:
            return row
        connection.execute(
            """INSERT INTO cards(
                   user_id, mode, issuer, label, masked_number, source_key, source_number,
                   duplicate_index, registered, available
               ) VALUES (?, ?, ?, ?, '', 'manual', ?, 1, 1, 0)""",
            (user_id, mode, MANUAL_ISSUER, MANUAL_ISSUER_NAME, self.cipher.encrypt(b"manual")),
        )
        return connection.execute(
            "SELECT id, label, issuer FROM cards WHERE user_id = ? AND mode = ? AND issuer = ? AND source_key = 'manual'",
            (user_id, mode, MANUAL_ISSUER),
        ).fetchone()

    def create_manual_transaction(
        self,
        user_id: int,
        *,
        occurred_on: str,
        merchant: str,
        amount: int | float | str | Decimal,
        currency: str = "KRW",
        krw_amount: int | None = None,
        occurred_at: str = "",
        card_id: int | None = None,
        kind: str = "purchase",
        major_id: str | None = None,
        minor_id: str | None = None,
    ) -> dict:
        try:
            day = date.fromisoformat(occurred_on.strip())
            if day.isoformat() != occurred_on.strip():
                raise ValueError
        except ValueError:
            raise HTTPException(422, "결제일은 YYYY-MM-DD 형식이어야 해요.") from None

        at_clean = occurred_at.strip()
        if at_clean:
            try:
                if len(at_clean) == 5 and at_clean[2] == ":":
                    at_clean += ":00"
                at_clean = dt_time.fromisoformat(at_clean).isoformat(timespec="seconds")
            except ValueError:
                raise HTTPException(422, "결제 시각은 HH:MM 또는 HH:MM:SS 형식이어야 해요.") from None

        merchant_clean = " ".join(merchant.split()).strip()
        if not merchant_clean or len(merchant_clean) > 200:
            raise HTTPException(422, "가맹점 이름을 1~200자로 입력해 주세요.")

        cur_code = currency.strip().upper()
        if not re.fullmatch(r"[A-Z]{3}", cur_code):
            raise HTTPException(422, "통화 코드는 3자리 영문 ISO 코드여야 해요. (예: KRW, USD, JPY)")

        if kind not in {"purchase", "installment", "cash_advance"}:
            raise HTTPException(422, "거래 유형은 purchase, installment, cash_advance 중 하나여야 해요.")

        if major_id is not None:
            if major_id not in MAJOR_NAMES:
                raise HTTPException(422, "알 수 없는 대분류예요.")
            if minor_id is not None and _MINOR_PARENTS.get(minor_id) != major_id:
                raise HTTPException(422, "선택한 대분류에 속하지 않는 소분류예요.")
        elif minor_id is not None:
            raise HTTPException(422, "소분류를 지정하려면 대분류를 먼저 지정해 주세요.")

        places = currency_places(cur_code)
        if isinstance(amount, bool):
            raise HTTPException(422, "결제 금액은 0보다 큰 올바른 숫자여야 해요.")
        raw_text = str(amount).strip()
        if isinstance(amount, str):
            if not re.fullmatch(r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?", raw_text):
                raise HTTPException(422, "결제 금액 형식을 확인해 주세요. (예: 15000 또는 1,250.50)")
            raw_text = raw_text.replace(",", "")
        try:
            raw_dec = Decimal(raw_text)
            if not raw_dec.is_finite() or raw_dec <= 0:
                raise ValueError
            minor_dec = raw_dec.scaleb(places)
            if minor_dec != minor_dec.to_integral_value() or minor_dec >= 2**62:
                raise ValueError
            raw_minor = int(minor_dec)
        except (InvalidOperation, Overflow, ValueError):
            raise HTTPException(422, "결제 금액은 0보다 큰 올바른 숫자여야 해요.") from None

        if krw_amount is not None:
            if not isinstance(krw_amount, int) or isinstance(krw_amount, bool) or krw_amount <= 0 or krw_amount >= 2**62:
                raise HTTPException(422, "원화 금액(krw_amount)은 1원 이상의 정수여야 해요.")

        original_currency: str | None = None
        original_amount_minor: int | None = None
        fx_rate: float | None = None
        fx_rate_date: str | None = None
        fx_source = ""
        final_currency = "KRW"
        final_amount_minor = raw_minor

        if cur_code != "KRW":
            original_currency = cur_code
            original_amount_minor = raw_minor
            if krw_amount is not None:
                final_amount_minor = krw_amount
                major_foreign = Decimal(raw_minor).scaleb(-places)
                fx_rate = float((Decimal(krw_amount) / major_foreign).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))
                fx_rate_date = day.isoformat()
                fx_source = "manual"
            else:
                fx_svc = self.fx_service or FxService(self.db)
                try:
                    quote = fx_svc.get_rate(cur_code, day)
                    final_amount_minor = to_krw_minor(raw_minor, cur_code, quote.rate)
                except FxError as err:
                    raise HTTPException(502, f"{err} 원화 금액(krw_amount)을 함께 입력하거나 잠시 후 다시 시도해 주세요.") from None
                if final_amount_minor <= 0 or final_amount_minor >= 2**62:
                    raise HTTPException(422, "환산된 원화 금액이 허용 범위를 벗어났어요.")
                fx_rate = float(quote.rate)
                fx_rate_date = quote.rate_date
                fx_source = quote.source
        elif krw_amount is not None:
            final_amount_minor = krw_amount

        approval = Approval(
            day, at_clean, merchant_clean, final_currency, final_amount_minor, final_amount_minor,
            "approved", kind, "", False, False,
            original_currency, original_amount_minor, fx_rate, fx_rate_date, fx_source,
        )

        mode = self.mode_for_user(user_id)
        with self.db.write() as connection:
            if card_id is not None:
                card_row = connection.execute(
                    """SELECT id, label, issuer FROM cards
                       WHERE id = ? AND user_id = ? AND mode = ? AND issuer != ?""",
                    (card_id, user_id, mode, MANUAL_ISSUER),
                ).fetchone()
                if card_row is None:
                    raise HTTPException(404, "지정한 카드를 찾을 수 없어요.")
            else:
                card_row = self._ensure_manual_card(connection, user_id)

            tx_id = _insert_transaction(
                connection, user_id, card_row["id"], approval, f"manual:{uuid4().hex}", 1,
                approval_key="", entry_source="manual",
            )
            if major_id is not None:
                now_ts = time.time()
                connection.execute(
                    """INSERT INTO transaction_categories(
                           transaction_id, merchant_key, major_id, minor_id, source, reason, state,
                           failure_count, retry_at, lease_token, lease_until, updated_at,
                           classifier_version, needs_review, reason_code, reviewed_at
                       ) VALUES (?, ?, ?, ?, 'manual', '직접 선택한 분류예요.', 'classified',
                                 0, NULL, NULL, 0, ?, 2, 0, 'manual', ?)
                       ON CONFLICT(transaction_id) DO UPDATE SET
                           major_id = excluded.major_id, minor_id = excluded.minor_id,
                           source = 'manual', reason = excluded.reason, state = 'classified',
                           updated_at = excluded.updated_at, reviewed_at = excluded.reviewed_at,
                           needs_review = 0, reason_code = 'manual'""",
                    (tx_id, _normalized_name(merchant_clean), major_id, minor_id, now_ts, now_ts),
                )

        if major_id is not None:
            cat_source, cat_state = "manual", "classified"
        else:
            try:
                classify_rules_for_user(self.db, user_id, mode)
            except Exception:
                _LOGGER.warning("Rule classification after manual insert failed; background worker will retry.")
            with self.db.read() as connection:
                cat = connection.execute(
                    "SELECT major_id, minor_id, source, state FROM transaction_categories WHERE transaction_id = ?",
                    (tx_id,),
                ).fetchone()
            major_id = cat["major_id"] if cat else None
            minor_id = cat["minor_id"] if cat else None
            cat_source = cat["source"] if cat else "none"
            cat_state = cat["state"] if cat else "pending"

        tx = {
            "id": tx_id,
            "occurred_on": day.isoformat(),
            "occurred_at": at_clean,
            "merchant": merchant_clean,
            "currency": final_currency,
            "amount_minor": final_amount_minor,
            "net_minor": final_amount_minor,
            "status": "approved",
            "kind": kind,
            "net_estimated": False,
            "card_id": card_row["id"],
            "card_name": card_row["label"],
            "issuer": card_row["issuer"],
            "issuer_name": issuer_display_name(card_row["issuer"]),
            "entry_source": "manual",
            "major_id": major_id,
            "minor_id": minor_id,
            "category_source": cat_source,
            "category_state": cat_state,
        }
        if original_currency:
            tx.update({
                "original_currency": original_currency,
                "original_amount_minor": original_amount_minor,
                "fx_rate": fx_rate,
                "fx_rate_date": fx_rate_date,
                "fx_source": fx_source,
            })
        return {"transaction": tx}

    def delete_manual_transaction(self, user_id: int, transaction_id: int) -> dict:
        with self.db.write() as connection:
            row = connection.execute(
                """SELECT t.id, t.entry_source
                   FROM transactions t
                   JOIN cards c ON c.id = t.card_id AND c.user_id = t.user_id
                   WHERE t.id = ? AND t.user_id = ? AND c.mode = ?""",
                (transaction_id, user_id, self.mode_for_user(user_id)),
            ).fetchone()
            if row is None:
                raise HTTPException(404, "거래를 찾을 수 없어요.")
            if row["entry_source"] != "manual":
                raise HTTPException(400, "카드사에서 자동으로 가져온 거래는 삭제할 수 없어요. 직접 등록한 거래만 삭제할 수 있어요.")
            connection.execute("DELETE FROM transactions WHERE id = ? AND user_id = ?", (transaction_id, user_id))
        return {"ok": True, "transaction_id": transaction_id}


def _update_snapshot(connection, row, approval: Approval) -> bool:
    # Upgrade stored foreign row to KRW, or upgrade estimated FX rate to authoritative issuer KRW amount.
    is_fx_upgrade = approval.currency == "KRW" and (
        row["currency"] != "KRW"
        or (approval.fx_source == "issuer" and row["fx_source"] != "issuer")
    )
    if is_fx_upgrade:
        if row["snapshot_status"] == "canceled" or approval.status == "canceled":
            new_status, new_net, new_est = "canceled", 0, False
        elif row["snapshot_status"] == "partially_canceled" and approval.status == "approved":
            # Preserve existing cancellation ratio under upgraded KRW gross amount
            ratio = (row["snapshot_net"] / row["amount_minor"]) if row["amount_minor"] > 0 else 1.0
            new_status = "partially_canceled"
            new_net = max(0, min(approval.amount_minor, round(approval.amount_minor * ratio)))
            new_est = bool(row["snapshot_estimated"])
        else:
            new_status = approval.status
            new_net = approval.net_minor
            new_est = bool(approval.net_estimated)
        connection.execute(
            """UPDATE transactions
               SET currency = 'KRW', amount_minor = ?, net_minor = ?, snapshot_net = ?,
                   snapshot_status = ?, snapshot_estimated = ?,
                   original_currency = COALESCE(?, original_currency),
                   original_amount_minor = COALESCE(?, original_amount_minor),
                   fx_rate = ?, fx_rate_date = ?, fx_source = ?
               WHERE id = ?""",
            (
                approval.amount_minor, new_net, new_net, new_status, new_est,
                approval.original_currency, approval.original_amount_minor,
                approval.fx_rate, approval.fx_rate_date, approval.fx_source,
                row["id"],
            ),
        )
        return True

    # Never mix currency units (e.g. unconverted USD cents overwriting a stored KRW row during an FX outage).
    if row["currency"] != approval.currency:
        if approval.status == "canceled" and row["snapshot_status"] != "canceled":
            connection.execute(
                "UPDATE transactions SET snapshot_net = 0, snapshot_status = 'canceled', snapshot_estimated = 0 WHERE id = ?",
                (row["id"],),
            )
            return True
        return False

    if row["snapshot_status"] == "canceled" or (row["snapshot_status"] == "partially_canceled"
                                                and approval.status == "approved"):
        return False
    if approval.net_estimated and row["snapshot_status"] == "partially_canceled" and not row["snapshot_estimated"]:
        net, estimated = row["snapshot_net"], False
    else:
        net, estimated = approval.net_minor, approval.net_estimated
    if (row["snapshot_net"], row["snapshot_status"], row["snapshot_estimated"]) == (net, approval.status, estimated):
        return False
    connection.execute(
        "UPDATE transactions SET snapshot_net = ?, snapshot_status = ?, snapshot_estimated = ? WHERE id = ?",
        (net, approval.status, estimated, row["id"]),
    )
    return True


def _insert_transaction(connection, user_id: int, card_id: int, item: Approval, fingerprint: str,
                        occurrence: int, *, approval_key: str | None = None, entry_source: str = "sync") -> int:
    inserted = connection.execute(
        """
        INSERT INTO transactions(
            user_id, card_id, occurred_on, occurred_at, merchant, currency, amount_minor,
            net_minor, status, kind, net_estimated, fingerprint, occurrence, approval_key,
            snapshot_net, snapshot_status, snapshot_estimated,
            original_currency, original_amount_minor, fx_rate, fx_rate_date, fx_source, entry_source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, card_id, item.on.isoformat(), item.at, item.merchant, item.currency, item.amount_minor,
         item.net_minor, item.status, item.kind, item.net_estimated, fingerprint, occurrence,
         _approval_key(item.approval_no) if approval_key is None else approval_key,
         item.net_minor, item.status, item.net_estimated,
         item.original_currency, item.original_amount_minor, item.fx_rate, item.fx_rate_date, item.fx_source,
         entry_source),
    )
    return inserted.lastrowid


def _reconcile(connection, user_id: int, card_id: int, approvals: list[Approval], issuer: str) -> int:
    # KB uses the same flag for full and partial cancellation slips.
    amount_based = issuer == "0301"
    snapshots = defaultdict(list)
    reversals = defaultdict(list)
    signature_counts = Counter()
    changed = set()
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
                    changed.add(candidates[0]["id"])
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
                (row for row in unmatched if row["currency"] == item.currency
                 and not (item.fx_source == "issuer" and row["fx_source"] != "issuer")
                 and row["snapshot_status"] == item.status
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
                if _update_snapshot(connection, match, item):
                    changed.add(match["id"])
            else:
                occurrence += 1
                changed.add(_insert_transaction(connection, user_id, card_id, item, fingerprint, occurrence))

    reversal_kinds = {}
    for fingerprint, incoming in reversals.items():
        for index, item in enumerate(sorted(incoming, key=lambda row: (row.status, row.net_minor, row.net_estimated)), 1):
            reversal_kinds[fingerprint, index] = item.kind
            orig_net = None
            if item.original_currency and item.original_amount_minor is not None:
                if item.amount_minor > 0:
                    orig_net = int(round(item.original_amount_minor * item.net_minor / item.amount_minor))
                else:
                    orig_net = -item.original_amount_minor
            connection.execute(
                """
                INSERT INTO card_reversals(
                    card_id, fingerprint, occurrence, approval_key, occurred_on, occurred_at, merchant,
                    currency, amount_minor, net_minor, status, net_estimated,
                    original_currency, original_amount_minor, original_net_minor
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(card_id, fingerprint, occurrence) DO UPDATE SET
                    currency = CASE WHEN excluded.currency = 'KRW' THEN 'KRW' ELSE card_reversals.currency END,
                    amount_minor = CASE WHEN excluded.currency = 'KRW' THEN excluded.amount_minor ELSE card_reversals.amount_minor END,
                    net_minor = CASE WHEN excluded.currency = 'KRW' OR card_reversals.currency = excluded.currency
                                     THEN excluded.net_minor ELSE card_reversals.net_minor END,
                    status = excluded.status, net_estimated = excluded.net_estimated,
                    original_currency = COALESCE(excluded.original_currency, card_reversals.original_currency),
                    original_amount_minor = COALESCE(excluded.original_amount_minor, card_reversals.original_amount_minor),
                    original_net_minor = COALESCE(excluded.original_net_minor, card_reversals.original_net_minor)
                WHERE excluded.net_estimated = 0 OR card_reversals.net_estimated = 1
                """,
                (card_id, fingerprint, index, _approval_key(item.approval_no), item.on.isoformat(), item.at,
                 item.merchant, item.currency, item.amount_minor, item.net_minor, item.status, item.net_estimated,
                 item.original_currency, item.original_amount_minor, orig_net),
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
                changed.add(transaction_id)
        elif provisional_id is not None:
            values = reversal["net_minor"], reversal["status"], reversal["net_estimated"]
            update = connection.execute(
                """UPDATE transactions SET net_minor = ?, status = ?, net_estimated = ?
                   WHERE id = ? AND (net_minor, status, net_estimated) IS NOT (?, ?, ?)""",
                (*values, provisional_id, *values),
            )
            if update.rowcount:
                changed.add(provisional_id)
        else:
            item = Approval(
                date.fromisoformat(reversal["occurred_on"]), reversal["occurred_at"], reversal["merchant"],
                reversal["currency"], reversal["amount_minor"], reversal["net_minor"], reversal["status"],
                reversal_kinds.get(key, "purchase"), "", bool(reversal["net_estimated"]), True,
                reversal["original_currency"], reversal["original_amount_minor"],
            )
            provisional_id = _insert_transaction(
                connection, user_id, card_id, item, f"reversal:{key[0]}", key[1], approval_key=reversal["approval_key"],
            )
            changed.add(provisional_id)
            connection.execute(
                "INSERT INTO provisional_reversals(card_id, fingerprint, occurrence, provisional_id) VALUES (?, ?, ?, ?)",
                (card_id, *key, provisional_id),
            )

    adjusted = connection.execute(
        """
        WITH scaled_reversals AS (
            SELECT r.transaction_id,
                   CASE
                       WHEN t.original_currency IS NOT NULL
                            AND COALESCE(r.original_currency, r.currency) = t.original_currency
                            AND t.original_amount_minor > 0
                       THEN CAST(ROUND(
                            t.amount_minor * COALESCE(r.original_net_minor, r.net_minor) * 1.0 / t.original_amount_minor
                       ) AS INTEGER)
                       ELSE r.net_minor
                   END AS effective_net_minor,
                   r.net_estimated,
                   r.status
            FROM card_reversals r
            JOIN transactions t ON t.id = r.transaction_id
            WHERE r.card_id = :card_id AND r.transaction_id IS NOT NULL
        ), adjustments AS (
            SELECT transaction_id, SUM(effective_net_minor) AS net_delta, MAX(net_estimated) AS estimated,
                   MAX(status = 'canceled') AS has_cancellation
            FROM scaled_reversals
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
        ), updated AS (
            SELECT t.id,
                   CASE WHEN e.fully_canceled THEN 'canceled'
                        WHEN t.snapshot_status = 'partially_canceled' OR e.has_adjustments THEN 'partially_canceled'
                        ELSE 'approved' END AS status,
                   CASE WHEN e.fully_canceled THEN 0
                        ELSE MIN(t.snapshot_net, MAX(0, t.amount_minor + e.net_delta)) END AS net_minor,
                   CASE WHEN e.fully_canceled THEN 0 ELSE t.snapshot_estimated OR e.estimated END AS net_estimated
            FROM effective e JOIN transactions t ON t.id = e.id
        )
        UPDATE transactions AS t
        SET status = u.status, net_minor = u.net_minor, net_estimated = u.net_estimated
        FROM updated u
        WHERE t.id = u.id AND (t.status, t.net_minor, t.net_estimated) IS NOT (u.status, u.net_minor, u.net_estimated)
        RETURNING id
        """,
        {"card_id": card_id, "amount_based": amount_based},
    )
    changed.update(row["id"] for row in adjusted)
    return len(changed)


def _match_reversal(connection, card_id: int, reversal, *, amount_based: bool) -> int | None:
    if not reversal["approval_key"]:
        return None
    match_cur = reversal["original_currency"] or reversal["currency"]
    orig_amt = reversal["original_amount_minor"]
    target_amount = orig_amt if orig_amt is not None else reversal["amount_minor"]
    if reversal["status"] == "canceled":
        minimum = target_amount
    elif orig_amt is not None and reversal["original_net_minor"] is not None:
        minimum = abs(reversal["original_net_minor"])
    elif orig_amt is not None and reversal["amount_minor"] > 0:
        minimum = max(1, round(orig_amt * abs(reversal["net_minor"]) / reversal["amount_minor"]))
    else:
        minimum = abs(reversal["net_minor"])
    candidates = connection.execute(
        """
        SELECT id, occurred_on, merchant, COALESCE(original_amount_minor, amount_minor) AS match_amount,
          EXISTS (SELECT 1 FROM card_reversals r WHERE r.transaction_id = transactions.id AND r.status = 'canceled'
                  AND (NOT ? OR -COALESCE(r.original_net_minor, r.net_minor) >= COALESCE(transactions.original_amount_minor, transactions.amount_minor))) AS already_reversed
        FROM transactions
        WHERE card_id = ? AND approval_key = ? AND occurred_on <= ?
          AND COALESCE(original_currency, currency) = ?
          AND COALESCE(original_amount_minor, amount_minor) >= ?
          AND NOT EXISTS (SELECT 1 FROM provisional_reversals p WHERE p.provisional_id = transactions.id)
        ORDER BY id
        """,
        (amount_based, card_id, reversal["approval_key"], reversal["occurred_on"], match_cur, minimum),
    ).fetchall()
    eligible = [row for row in candidates if not row["already_reversed"]]
    exact_amount = [row for row in eligible if row["match_amount"] == target_amount]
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
    return sum(service._scheduled_sync(row["user_id"], now, day)
               for row in user_ids if not service.is_sandbox_user(row["user_id"]))


router = APIRouter(prefix="/api/cards")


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
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_list", {})
    user = require_user(request)
    return request.app.state.card_service.overview(user["id"])


@router.post("/connections")
def connect_cards(body: ConnectRequest, request: Request):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_connect", {
            "issuer": body.issuer, "username": body.username, "password": body.password.get_secret_value(),
        })
    user = require_user(request)
    try:
        return request.app.state.card_service.connect(
            user["id"], body.issuer, body.username, body.password.get_secret_value(),
        )
    except InvalidCards as error:
        raise HTTPException(400, detail=str(error)) from None
    except DisconnectPending:
        raise HTTPException(409, detail="진행 중인 카드사 연결 해제를 완료한 뒤 다시 연결해 주세요.") from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        status = 400 if error.code in {"CF-03002", "CF-12108"} else 502
        raise HTTPException(status, detail=_provider_message(error)) from None


@router.delete("/connections/{issuer}")
def disconnect_cards(issuer: str, request: Request):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_disconnect", {"issuer": issuer})
    user = require_user(request)
    try:
        return request.app.state.card_service.disconnect(user["id"], issuer)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회 또는 연결 변경이 진행 중이에요. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError:
        raise HTTPException(502, detail="새 거래 수집을 중단했어요. CODEF 연결 해제를 완료하려면 다시 시도해 주세요.") from None


@router.post("/register")
def register_cards(body: RegisterRequest, request: Request):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_register", {"card_ids": body.card_ids})
    user = require_user(request)
    try:
        return request.app.state.card_service.register(user["id"], body.card_ids)
    except InvalidCards as error:
        raise HTTPException(400, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        status = 400 if error.code in {"CF-03002", "CF-12108"} else 502
        raise HTTPException(status, detail=_provider_message(error)) from None


@router.post("/refresh")
def refresh_cards(request: Request, issuer: Annotated[str | None, Query(pattern=r"^\d{4}$")] = None):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_refresh", {"issuer": issuer})
    user = require_user(request)
    try:
        return request.app.state.card_service.refresh(user["id"], issuer=issuer)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None
    except ProviderError as error:
        status = 400 if error.code in {"CF-03002", "CF-12108"} else 502
        raise HTTPException(status, detail=_provider_message(error)) from None


@router.delete("/{card_id}/registration")
def unregister_card(card_id: Annotated[int, Path(ge=1, le=2**63 - 1)], request: Request):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "cards_unregister", {"card_id": card_id})
    user = require_user(request)
    try:
        return request.app.state.card_service.unregister(user["id"], card_id)
    except InvalidCards as error:
        raise HTTPException(404, detail=str(error)) from None
    except SyncBusy:
        raise HTTPException(409, detail="카드 조회가 진행 중입니다. 잠시 후 다시 시도해 주세요.") from None


def _provider_message(error: ProviderError) -> str:
    return f"{error} ({error.code})" if error.code else str(error)


transactions_router = APIRouter(prefix="/api/transactions")


class CreateManualTransactionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    occurred_on: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$")
    occurred_at: str = Field(default="", max_length=8)
    merchant: str = Field(min_length=1, max_length=200)
    amount: StrictInt | StrictFloat | str
    currency: str = Field(default="KRW", min_length=3, max_length=3)
    krw_amount: StrictInt | None = Field(default=None, ge=1, le=2**62 - 1)
    card_id: StrictInt | None = Field(default=None, ge=1, le=2**63 - 1)
    kind: Literal["purchase", "installment", "cash_advance"] = "purchase"
    major_id: str | None = Field(default=None, max_length=40)
    minor_id: str | None = Field(default=None, max_length=40)


@transactions_router.post("", status_code=201)
def create_transaction(body: CreateManualTransactionRequest, request: Request):
    arguments = body.model_dump()
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "transaction_create", arguments)
    user = require_user(request)
    return request.app.state.card_service.create_manual_transaction(user["id"], **arguments)


@transactions_router.delete("/{transaction_id}")
def delete_transaction(transaction_id: Annotated[int, Path(ge=1, le=2**63 - 1)], request: Request):
    proxy = get_demo_proxy(request)
    if proxy is not None:
        return proxy.call_tool(request, "transaction_delete", {"transaction_id": transaction_id})
    user = require_user(request)
    return request.app.state.card_service.delete_manual_transaction(user["id"], transaction_id)
