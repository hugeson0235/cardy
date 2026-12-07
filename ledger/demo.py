"""Seed and restore the contest review account and its group companions."""

from contextlib import ExitStack, contextmanager
from datetime import UTC, date, timedelta
import secrets
import sqlite3
from threading import Lock
import time

from . import cards, categories, groups, identity
from .codef import Approval, DemoMockProvider
from .config import Settings
from .db import Database


SCHEMA = """
CREATE TABLE IF NOT EXISTS demo_sandbox_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    demo_email TEXT NOT NULL,
    seeded_at TEXT NOT NULL,
    version INTEGER NOT NULL
);
"""

_VERSION = 1
_MODE = "mock"
_CONNECTED_ID = "demo-seed-connected"
_COMPANIONS = (("partner@demo.cardy.invalid", "김하늘"), ("traveler@demo.cardy.invalid", "박서준"))


class DemoAccountService:
    card_service: cards.CardService

    def __init__(self, db: Database, settings: Settings):
        self.db = db
        self.settings = settings
        self.email = identity.normalize_email(settings.demo_account_email)
        if self.email in {email for email, _ in _COMPANIONS}:
            raise ValueError("DEMO_ACCOUNT_EMAIL must differ from the sandbox companion emails")
        self.demo_user_id: int
        self._sandbox_user_ids: tuple[int, ...] = ()
        self._reset_lock = Lock()

    def is_demo_user(self, user_id: int) -> bool:
        return bool(self._sandbox_user_ids) and user_id == self.demo_user_id

    def is_sandbox_user(self, user_id: int) -> bool:
        return user_id in self._sandbox_user_ids

    @staticmethod
    def _ensure_user(connection: sqlite3.Connection, email: str, name: str, password: str | None = None) -> int:
        row = connection.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        if row is None:
            salt = secrets.token_bytes(16)
            password_hash = identity._password_hash(password if password is not None else secrets.token_urlsafe(32), salt)
            return connection.execute(
                "INSERT INTO users (email, name, password_salt, password_hash) VALUES (?, ?, ?, ?)",
                (email, name, salt, password_hash),
            ).lastrowid

        if row["name"] != name:
            connection.execute("UPDATE users SET name = ? WHERE id = ?", (name, row["id"]))
        if password is not None and not secrets.compare_digest(
            identity._password_hash(password, row["password_salt"]), row["password_hash"],
        ):
            salt = secrets.token_bytes(16)
            connection.execute(
                "UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?",
                (salt, identity._password_hash(password, salt), row["id"]),
            )
        return row["id"]

    def _seed_is_current(self, connection: sqlite3.Connection) -> bool:
        return connection.execute(
            "SELECT 1 FROM demo_sandbox_state WHERE id = 1 AND demo_email = ? AND version = ?",
            (self.email, _VERSION),
        ).fetchone() is not None

    def ensure_initialized(self) -> None:
        with self.db.write() as connection:
            self.demo_user_id = self._ensure_user(
                connection, self.email, self.settings.demo_account_name, self.settings.demo_account_password,
            )
            companions = tuple(self._ensure_user(connection, *companion) for companion in _COMPANIONS)
            self._sandbox_user_ids = (self.demo_user_id, *companions)
            seed_is_current = self._seed_is_current(connection)
        if not seed_is_current:
            self.reset(only_if_uninitialized=True)

    def reset_if_demo_user(self, user_id: int) -> bool:
        if not self.is_demo_user(user_id):
            return False
        self.reset()
        return True

    @contextmanager
    def _card_locks(self):
        deadline = time.monotonic() + 10.0
        with ExitStack() as locks:
            tokens = {}
            for user_id in sorted(self._sandbox_user_ids):
                while True:
                    try:
                        tokens[user_id] = locks.enter_context(self.card_service._lock(user_id))
                    except cards.SyncBusy:
                        if time.monotonic() >= deadline:
                            raise
                        time.sleep(0.05)
                    else:
                        break
            yield tokens

    def reset(self, *, only_if_uninitialized: bool = False) -> None:
        provider = self.card_service.provider_for_user(self.demo_user_id)
        if not isinstance(provider, DemoMockProvider):
            raise RuntimeError("The demo sandbox requires DemoMockProvider")

        with self._reset_lock, self._card_locks() as tokens, self.db.write() as connection:
            # Another app worker may have completed the initial seed while we waited for the leases.
            if only_if_uninitialized and self._seed_is_current(connection):
                return
            now = self.card_service.clock().astimezone(UTC)
            today = now.astimezone(cards._KST).date()
            timestamp = now.isoformat()
            for user_id, token in tokens.items():
                self.card_service._check_token(connection, user_id, token)

            scope = (_MODE, *self._sandbox_user_ids)
            for table in ("card_connections", "card_credentials", "cards"):
                connection.execute(f"DELETE FROM {table} WHERE mode = ? AND user_id IN (?, ?, ?)", scope)
            leases = connection.execute(
                """DELETE FROM card_sync_state WHERE mode = ? AND user_id IN (?, ?, ?)
                   RETURNING user_id, lock_token, lease_until""",
                scope,
            ).fetchall()
            self._clean_groups(connection)

            _, partner_id, traveler_id = self._sandbox_user_ids
            for user_id, issuers in (
                (self.demo_user_id, ("0306", "0303")), (partner_id, ("0304",)), (traveler_id, ("0301",)),
            ):
                registered_cards = self._seed_cards(connection, provider, user_id, issuers, today, timestamp)
                if self.is_demo_user(user_id):
                    self._seed_review_transactions(connection, registered_cards, today)
                categories.classify_rules_for_user(self.db, user_id, _MODE, connection=connection)

            self._seed_groups(connection, partner_id, traveler_id)
            # Carry the leases across the replacement so competing card requests wait until release.
            connection.executemany(
                """INSERT INTO card_sync_state(user_id, mode, lock_token, lease_until, last_sync_at, last_daily_day)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                [(row["user_id"], _MODE, row["lock_token"], row["lease_until"], timestamp, today.isoformat())
                 for row in leases],
            )
            connection.execute(
                """INSERT INTO demo_sandbox_state(id, demo_email, seeded_at, version) VALUES (1, ?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET demo_email = excluded.demo_email,
                       seeded_at = excluded.seeded_at, version = excluded.version""",
                (self.email, timestamp, _VERSION),
            )

    def _clean_groups(self, connection: sqlite3.Connection) -> None:
        sandbox = self._sandbox_user_ids
        connection.execute(
            """DELETE FROM ledger_groups
               WHERE id IN (SELECT group_id FROM group_members WHERE user_id IN (?, ?, ?))
                 AND NOT EXISTS (
                     SELECT 1 FROM group_members
                     WHERE group_id = ledger_groups.id AND user_id NOT IN (?, ?, ?)
                 )""",
            (*sandbox, *sandbox),
        )
        departing_owners = connection.execute(
            "SELECT group_id FROM group_members WHERE user_id IN (?, ?, ?) AND role = 'owner'",
            sandbox,
        ).fetchall()
        connection.execute("DELETE FROM group_members WHERE user_id IN (?, ?, ?)", sandbox)
        for owner in departing_owners:
            scope = (owner["group_id"],)
            connection.execute(
                """UPDATE group_members SET role = 'owner'
                   WHERE id = (SELECT MIN(id) FROM group_members WHERE group_id = ?)""",
                scope,
            )
            connection.execute("DELETE FROM group_invite_codes WHERE group_id = ?", scope)

    def _seed_cards(
        self, connection: sqlite3.Connection, provider: DemoMockProvider, user_id: int,
        issuers: tuple[str, ...], today: date, timestamp: str,
    ) -> dict[str, int]:
        encrypt = self.card_service.cipher.encrypt
        history_start = cards.initial_start(today)
        today_iso = today.isoformat()
        connection.execute(
            "INSERT INTO card_credentials(user_id, mode, connected_id) VALUES (?, ?, ?)",
            (user_id, _MODE, encrypt(_CONNECTED_ID.encode())),
        )
        registered_cards = {}
        for issuer in issuers:
            connection.execute(
                """INSERT INTO card_connections(user_id, mode, issuer, linked_at, last_discovered_at,
                                                last_success_at, last_daily_day)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (user_id, _MODE, issuer, timestamp, timestamp, timestamp, today_iso),
            )
            discovered = provider.cards(_CONNECTED_ID, issuer)
            if not self.is_demo_user(user_id):
                discovered = discovered[:1]
            for index, card in enumerate(discovered):
                registered = index == 0
                card_id = connection.execute(
                    """INSERT INTO cards(user_id, mode, issuer, label, masked_number, source_key, source_number,
                                         duplicate_index, registered, history_start, synced_through)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (user_id, _MODE, issuer, card.label, cards._masked_number(card.number), f"demo-seed:{index}",
                     encrypt(card.number.encode()), card.duplicate_index, registered,
                     history_start.isoformat() if registered else None, today_iso if registered else None),
                ).lastrowid
                if registered:
                    registered_cards[issuer] = card_id
                    approvals = provider.approvals(_CONNECTED_ID, issuer, card, history_start, today)
                    cards._reconcile(connection, user_id, card_id, approvals, issuer)
        return registered_cards

    def _seed_review_transactions(
        self, connection: sqlite3.Connection, registered_cards: dict[str, int], today: date,
    ) -> None:
        month_start = today.replace(day=1)
        yesterday = max(month_start, today - timedelta(days=1))
        two_days_ago = max(month_start, today - timedelta(days=2))
        reviewed_at = time.time()
        for index, (issuer, merchant, amount, day, at) in enumerate((
            ("0306", "블루보틀 성수", 13500, two_days_ago, "14:20:00"),
            ("0303", "올리브영 강남", 28400, yesterday, "18:45:00"),
            ("0306", "넷플릭스 구독", 13500, today, "09:10:00"),
        ), 1):
            approval = Approval(day, at, merchant, "KRW", amount, amount, "approved", "purchase", "")
            transaction_id = cards._insert_transaction(
                connection, self.demo_user_id, registered_cards[issuer], approval, f"seed:unclassified:{index}", 1,
            )
            connection.execute(
                """INSERT INTO transaction_categories(transaction_id, merchant_key, source, state, reason_code,
                                                      reason, classifier_version, updated_at, reviewed_at)
                   VALUES (?, ?, 'none', 'unidentifiable', 'unclassified_confirmed', ?, ?, ?, ?)""",
                (transaction_id, categories._merchant_key(merchant),
                 "가맹점 표기만으로 업종을 확정하기 어려워 확인이 필요해요.",
                 categories.CLASSIFIER_VERSION, reviewed_at, reviewed_at),
            )

        overseas = Approval(
            yesterday, "11:30:00", "BLUE BOTTLE TOKYO", "KRW", 17205, 17205, "approved", "purchase", "",
            original_currency="JPY", original_amount_minor=1850, fx_rate=9.3, fx_rate_date=yesterday.isoformat(),
            fx_source="frankfurter",
        )
        transaction_id = cards._insert_transaction(
            connection, self.demo_user_id, registered_cards["0303"], overseas, "seed:overseas", 1,
            entry_source="manual",
        )
        categories._save_category(
            connection, transaction_id, overseas.merchant,
            categories.CategoryResult("classified", "manual", categories._MANUAL_REASON, "food", "cafe", reason_code="manual"),
        )

    def _seed_groups(self, connection: sqlite3.Connection, partner_id: int, traveler_id: int) -> None:
        for name, owner_id, member_id in (
            ("우리집 가계부", self.demo_user_id, partner_id),
            ("제주 여행 가계부", traveler_id, self.demo_user_id),
            ("팀 점심 모임", partner_id, traveler_id),
        ):
            group_id = connection.execute("INSERT INTO ledger_groups(name) VALUES (?)", (name,)).lastrowid
            connection.executemany(
                "INSERT INTO group_members(group_id, user_id, role) VALUES (?, ?, ?)",
                [(group_id, owner_id, "owner"), (group_id, member_id, "member")],
            )
        compact = "".join(self.settings.demo_invite_code.replace("-", "").split()).upper()
        connection.execute(
            "INSERT INTO group_invite_codes(group_id, code) VALUES (?, ?)", (group_id, groups._format_code(compact)),
        )
