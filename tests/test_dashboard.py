from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app


PERSONAL = "/api/dashboard/personal"


async def idle_worker(_db, _gateway, stopped, *, mode):
    await stopped.wait()


class DashboardApiTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        app = create_app(Settings(db_path=Path(directory) / "dashboard.sqlite3", sync_enabled=False))
        self.enterContext(patch("ledger.categories.category_worker", idle_worker))
        self.client = self.enterContext(TestClient(app))
        self.db = app.state.db
        self.owner = self.register(self.client, "owner", "소유자")
        # September 10 in Seoul, still September 9 in UTC.
        app.state.card_service.clock = lambda: datetime(2026, 9, 9, 15, 15, tzinfo=UTC)

    def register(self, client, account, name):
        response = client.post("/api/auth/register", json={
            "email": f"dashboard-{account}@example.com",
            "password": "a-long-test-password",
            "name": name,
        })
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["user"]["id"]

    def card(self, owner=None, *, mode="mock", registered=1, label="개인 카드"):
        with self.db.write() as connection:
            return connection.execute(
                """INSERT INTO cards (user_id, mode, issuer, label, masked_number,
                                       source_key, source_number, duplicate_index, registered)
                   VALUES (?, ?, '0304', ?, '•••• 1234', ?, X'01', 0, ?)""",
                (owner or self.owner, mode, label, label, registered),
            ).lastrowid

    def transaction(self, card, day, net, *, owner=None, currency="KRW", estimated=False,
                    status="approved", merchant="동네 상점", category=None):
        with self.db.write() as connection:
            transaction_id = connection.execute(
                """INSERT INTO transactions (user_id, card_id, occurred_on, occurred_at, merchant,
                     currency, amount_minor, net_minor, status, kind, net_estimated, fingerprint,
                     occurrence, approval_key, snapshot_net, snapshot_status)
                   VALUES (?, ?, ?, '10:10:00', ?, ?, 10000, ?, ?, 'purchase', ?, ?, 0, '', ?, ?)""",
                (owner or self.owner, card, day, merchant, currency, net, status, int(estimated),
                 f"{day}|{merchant}|{net}", net, status),
            ).lastrowid
            if category:
                connection.execute(
                    """INSERT INTO transaction_categories
                       (transaction_id, merchant_key, major_id, minor_id, state, source)
                       VALUES (?, ?, ?, ?, 'classified', 'manual')""",
                    (transaction_id, merchant, *category),
                )
            return transaction_id

    def dashboard(self, path=PERSONAL, client=None, **query):
        response = (client or self.client).get(path, params=query)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_personal_dashboard_preserves_periods_currency_and_pagination(self):
        card = self.card()
        selected = self.transaction(card, "2026-09-10", 8000, estimated=True, status="partially_canceled")
        self.transaction(card, "2026-09-10", 0, status="canceled")
        self.transaction(card, "2026-09-02", -500, currency="USD", status="canceled", category=("food", "cafe"))
        self.transaction(card, "2026-09-11", 100)
        self.transaction(card, "2026-08-10", 4000)
        self.transaction(card, "2026-08-11", 9000)
        self.transaction(self.card(mode="sandbox"), "2026-09-10", 200)
        self.transaction(self.card(registered=0, label="미등록 카드"), "2026-09-10", 300)

        dashboard = self.dashboard(limit=1, offset=1)
        krw = {"currency": "KRW", "net_minor": 8000, "estimated_count": 1, "count": 2}
        usd = {"currency": "USD", "net_minor": -500, "estimated_count": 0, "count": 1}
        previous = {"currency": "KRW", "net_minor": 4000, "estimated_count": 0, "count": 1}
        self.assertEqual(dashboard["month"], "2026-09")
        self.assertEqual(dashboard["today"], "2026-09-10")
        self.assertEqual(dashboard["period"], {"from": "2026-09-01", "to": "2026-09-10"})
        self.assertEqual(dashboard["comparison_period"], {"from": "2026-08-01", "to": "2026-08-10"})
        self.assertEqual(dashboard["totals"], [krw, usd])
        self.assertEqual(dashboard["previous_totals"], [previous])
        self.assertEqual(dashboard["comparison_daily"], [{"date": "2026-08-10", "totals": [previous]}])
        self.assertEqual(dashboard["categories"], [
            {"major_id": None, "minor_id": None, "totals": [krw]},
            {"major_id": "food", "minor_id": "cafe", "totals": [usd]},
        ])
        self.assertEqual(dashboard["daily"][1], {"date": "2026-09-02", "totals": [usd]})
        self.assertEqual(dashboard["daily"][9], {"date": "2026-09-10", "totals": [krw]})
        self.assertEqual(dashboard["daily"][10], {"date": "2026-09-11", "totals": []})
        self.assertEqual(len(dashboard["daily"]), 30)
        self.assertEqual((dashboard["total"], dashboard["limit"], dashboard["offset"]), (3, 1, 1))
        self.assertEqual(dashboard["transactions"], [{
            "id": selected, "occurred_on": "2026-09-10", "occurred_at": "10:10:00", "merchant": "동네 상점",
            "currency": "KRW", "amount_minor": 10000, "net_minor": 8000, "status": "partially_canceled",
            "kind": "purchase", "net_estimated": True, "card_id": card, "card_name": "개인 카드", "issuer": "0304",
            "issuer_name": "NH농협카드", "major_id": None, "minor_id": None, "category_source": "none",
            "category_state": "pending",
        }])

    def test_personal_filters_apply_to_current_and_comparison_rows(self):
        card = self.card()
        category = ("food", "cafe")
        selected = self.transaction(card, "2026-09-09", 200, merchant="Cafe Sol", category=category)
        self.transaction(card, "2026-09-09", 300, merchant="Cafe Luna", category=category)
        self.transaction(card, "2026-09-09", 400, merchant="Cafe Sol")
        self.transaction(card, "2026-09-08", 500, merchant="Cafe Sol", category=category)
        self.transaction(card, "2026-08-09", 600, merchant="Cafe Sol", category=category)
        self.transaction(card, "2026-08-10", 700, merchant="Cafe Sol", category=category)

        dashboard = self.dashboard(date="2026-09-09", q="cAFE sOL", major_id="food")
        self.assertEqual(dashboard, self.dashboard(day="2026-09-09", q="cAFE sOL", major_id="food"))
        self.assertEqual(dashboard["period"], {"from": "2026-09-09", "to": "2026-09-09"})
        self.assertEqual(dashboard["comparison_period"], {"from": "2026-08-09", "to": "2026-08-09"})
        self.assertEqual(dashboard["total"], 1)
        self.assertEqual(dashboard["totals"][0]["net_minor"], 200)
        self.assertEqual(dashboard["previous_totals"][0]["net_minor"], 600)
        self.assertEqual(dashboard["categories"], [{
            "major_id": "food", "minor_id": "cafe", "totals": dashboard["totals"],
        }])
        row, = dashboard["transactions"]
        self.assertEqual(row["id"], selected)
        self.assertEqual((row["major_id"], row["minor_id"]), category)
        self.assertEqual((row["category_source"], row["category_state"]), ("manual", "classified"))

    def test_group_dashboard_shares_member_history_in_current_mode(self):
        guest = TestClient(self.client.app)
        outsider = TestClient(self.client.app)
        self.addCleanup(guest.close)
        self.addCleanup(outsider.close)
        guest_id = self.register(guest, "guest", "참여자")
        outsider_id = self.register(outsider, "outsider", "외부인")
        with self.db.write() as connection:
            group_id = connection.execute("INSERT INTO ledger_groups (name) VALUES ('가족')").lastrowid
            connection.executemany(
                "INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, ?)",
                [(group_id, self.owner, "owner"), (group_id, guest_id, "member")],
            )
            # Reproduce old databases that still carry sharing rules on membership.
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(group_members)")}
            if "filter_mode" not in columns:
                connection.execute("ALTER TABLE group_members ADD COLUMN filter_mode TEXT")
                connection.execute("ALTER TABLE group_members ADD COLUMN filter_json TEXT")
            connection.execute(
                """UPDATE group_members SET filter_mode = 'mock', filter_json = '{"op":"none"}'
                   WHERE group_id = ? AND user_id = ?""",
                (group_id, guest_id),
            )
        owner_card = self.card()
        guest_card = self.card(guest_id, registered=0)
        owner_transaction = self.transaction(owner_card, "2026-08-02", 100, merchant="공유 상점")
        guest_transaction = self.transaction(guest_card, "2026-08-03", 300, owner=guest_id, merchant="공유 상점")
        self.transaction(guest_card, "2026-08-04", 900, owner=guest_id)
        self.transaction(self.card(guest_id, mode="sandbox"), "2026-08-03", 500, owner=guest_id, merchant="공유 상점")
        self.transaction(self.card(outsider_id), "2026-08-03", 700, owner=outsider_id, merchant="공유 상점")

        url = f"/api/dashboard/groups/{group_id}"
        dashboard = self.dashboard(url, guest, month="2026-08", q="공유")
        self.assertEqual(dashboard["group"], {"id": group_id, "name": "가족", "role": "member"})
        self.assertEqual(dashboard["total"], 2)
        self.assertEqual(dashboard["totals"][0]["net_minor"], 400)
        self.assertEqual(
            [(row["id"], row["owner_id"], row["owner_name"]) for row in dashboard["transactions"]],
            [(guest_transaction, guest_id, "참여자"), (owner_transaction, self.owner, "소유자")],
        )
        self.assertEqual(dashboard["members"], [
            {"id": self.owner, "name": "소유자", "role": "owner", "transaction_count": 1,
             "totals": [{"currency": "KRW", "net_minor": 100, "estimated_count": 0, "count": 1}]},
            {"id": guest_id, "name": "참여자", "role": "member", "transaction_count": 1,
             "totals": [{"currency": "KRW", "net_minor": 300, "estimated_count": 0, "count": 1}]},
        ])
        self.assertEqual(self.dashboard(url, guest, date="2026-08-03", q="공유")["total"], 1)
        self.assertEqual(self.dashboard(url, month="2026-08")["total"], 3)
        self.assertEqual(outsider.get(url).status_code, 404)
        self.assertEqual(outsider.get(PERSONAL, params={"month": "2026-08"}).json()["total"], 1)

    def test_dashboard_routes_require_authentication_and_validate_query(self):
        anonymous = TestClient(self.client.app)
        self.addCleanup(anonymous.close)
        self.assertEqual(anonymous.get(PERSONAL).status_code, 401)
        self.assertEqual(anonymous.get("/api/dashboard/groups/1").status_code, 401)
        for query in ({"limit": 201}, {"offset": -1}, {"month": "0000-01"}, {"date": "20260909"}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(PERSONAL, params=query).status_code, 422)
