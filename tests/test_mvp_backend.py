from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app


API_ROUTES = {
    ("POST", "/api/auth/register"),
    ("POST", "/api/auth/login"),
    ("POST", "/api/auth/logout"),
    ("GET", "/api/auth/me"),
    ("GET", "/api/cards"),
    ("POST", "/api/cards/connections"),
    ("DELETE", "/api/cards/connections/{issuer}"),
    ("POST", "/api/cards/register"),
    ("DELETE", "/api/cards/{card_id}/registration"),
    ("POST", "/api/cards/refresh"),
    ("GET", "/api/categories"),
    ("PUT", "/api/transactions/{transaction_id}/category"),
    ("POST", "/api/transactions"),
    ("DELETE", "/api/transactions/{transaction_id}"),
    ("GET", "/api/dashboard/personal"),
    ("GET", "/api/dashboard/groups/{group_id}"),
    ("GET", "/api/groups"),
    ("POST", "/api/groups"),
    ("GET", "/api/groups/{group_id}"),
    ("POST", "/api/groups/{group_id}/invite-code"),
    ("POST", "/api/groups/join"),
    ("POST", "/api/groups/{group_id}/leave"),
    ("DELETE", "/api/groups/{group_id}/members/{user_id}"),
    ("GET", "/api/chat/status"),
    ("POST", "/api/chat"),
    ("DELETE", "/api/chat/{conversation_id}"),
}


class MvpBackendTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch("ledger.main.categories.category_worker"))
        self.app = create_app(Settings(db_path=Path(directory) / "mvp.db", sync_enabled=False))
        self.client = self.enterContext(TestClient(self.app))
        self.app.state.card_service.clock = lambda: datetime(2026, 12, 6, 10, tzinfo=UTC)

    def test_exact_api_routes(self):
        routes = [
            (method, path)
            for path, operations in self.app.openapi()["paths"].items()
            if path.startswith("/api/")
            for method in operations
        ]
        self.assertEqual(len(routes), len(API_ROUTES))
        self.assertEqual({(method.upper(), path) for method, path in routes}, API_ROUTES)
        self.assertEqual(self.client.get("/healthz").json(), {"status": "ok"})

    def test_card_lifecycle_preserves_transactions_after_unregister_and_disconnect(self):
        self.assertEqual(self.client.get("/api/cards").status_code, 401)
        response = self.client.post("/api/auth/register", json={
            "email": "cardholder@example.test", "password": "cardy-test-password",
        })
        self.assertEqual(response.status_code, 201)
        overview = self.client.get("/api/cards").json()
        self.assertEqual({issuer["code"] for issuer in overview["issuers"]},
                         {"0301", "0303", "0304", "0305", "0306", "0309", "0315"})
        for issuer in overview["issuers"]:
            self.assertTrue(issuer["help_url"].startswith("https://"), issuer)
            self.assertTrue(issuer["help_note"].strip(), issuer)

        connection = self.client.post("/api/cards/connections", json={
            "issuer": "0304", "username": "test-owner", "password": "test-password",
        })
        self.assertEqual(connection.status_code, 200, connection.text)
        self.assertEqual(connection.json()["connection"]["issuer"], "0304")
        card_id = connection.json()["cards"][0]["id"]
        response = self.client.post("/api/cards/register", json={"card_ids": [card_id]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertGreater(response.json()["synced_count"], 0)
        with self.app.state.db.read() as conn:
            self.assertGreater(conn.execute(
                "SELECT COUNT(*) FROM transaction_categories WHERE source = 'merchant'"
            ).fetchone()[0], 0)
            history = conn.execute("SELECT COUNT(*) FROM transactions WHERE card_id=?", (card_id,)).fetchone()[0]

        response = self.client.post("/api/cards/refresh")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["synced_count"], 0)
        self.assertTrue(response.json()["refreshed_at"])
        self.assertEqual([result["issuer"] for result in response.json()["results"]], ["0304"])

        guest = TestClient(self.app)
        self.addCleanup(guest.close)
        guest.post("/api/auth/register", json={"email": "guest@example.test", "password": "guest-password"})
        self.assertEqual(guest.delete(f"/api/cards/{card_id}/registration").status_code, 404)

        response = self.client.delete(f"/api/cards/{card_id}/registration")
        self.assertEqual(response.json(), {"ok": True, "card_id": card_id})
        self.assertFalse(self.client.get("/api/cards").json()["cards"][0]["registered"])
        response = self.client.delete("/api/cards/connections/0304")
        self.assertEqual(response.json(), {"ok": True, "issuer": "0304"})
        self.assertEqual(self.client.get("/api/cards").json()["connections"], [])
        with self.app.state.db.read() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM transactions WHERE card_id=?", (card_id,)).fetchone()[0],
                             history)
