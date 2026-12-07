from datetime import UTC, datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx

from ledger import fx
from ledger.config import Settings
from ledger.main import create_app


class ManualTransactionsTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.enterContext(patch("ledger.main.categories.category_worker"))
        self.app = create_app(Settings(
            db_path=Path(directory) / "manual.db",
            sync_enabled=False,
            mcp_api_key="manual-mcp-key",
        ))
        self.client = self.enterContext(TestClient(self.app))
        self.app.state.card_service.clock = lambda: datetime(2026, 11, 25, 10, tzinfo=UTC)

        def fx_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={
                "amount": 1.0,
                "base": "USD",
                "date": "2026-11-20",
                "rates": {"KRW": 1339.44},
            })

        mock_fx = fx.FxService(self.app.state.db, transport=httpx.MockTransport(fx_handler))
        self.app.state.fx_service = mock_fx
        self.app.state.card_service.fx_service = mock_fx

        res = self.client.post("/api/auth/register", json={
            "email": "manual@example.test",
            "password": "CardyPassword2026!",
            "name": "김지우",
        })
        self.assertEqual(res.status_code, 201)

    def test_create_krw_manual_transaction_uses_hidden_manual_card(self):
        res = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20",
            "occurred_at": "12:30:00",
            "merchant": "성수동 영수증 카페",
            "amount": 6500,
            "major_id": "food",
            "minor_id": "cafe",
        })
        self.assertEqual(res.status_code, 201, res.text)
        tx = res.json()["transaction"]
        self.assertEqual(tx["currency"], "KRW")
        self.assertEqual(tx["amount_minor"], 6500)
        self.assertEqual(tx["net_minor"], 6500)
        self.assertEqual(tx["issuer"], "manual")
        self.assertEqual(tx["issuer_name"], "직접 입력")
        self.assertEqual(tx["entry_source"], "manual")
        self.assertEqual(tx["major_id"], "food")
        self.assertEqual(tx["minor_id"], "cafe")

        # Must appear in personal dashboard
        dash = self.client.get("/api/dashboard/personal", params={"month": "2026-11"}).json()
        self.assertEqual(len(dash["transactions"]), 1)
        self.assertEqual(dash["transactions"][0]["merchant"], "성수동 영수증 카페")
        self.assertEqual(dash["transactions"][0]["entry_source"], "manual")
        self.assertEqual(dash["transactions"][0]["issuer_name"], "직접 입력")

        # Hidden manual card must NOT leak into GET /api/cards
        cards_overview = self.client.get("/api/cards").json()
        self.assertEqual(cards_overview["cards"], [])
        self.assertEqual(cards_overview["connections"], [])

    def test_create_foreign_manual_transaction_prefers_krw_amount_else_uses_fx_rate(self):
        # A: explicit krw_amount wins over FX lookup
        res_explicit = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20",
            "merchant": "TOKYO SUSHI",
            "amount": "20.00",
            "currency": "USD",
            "krw_amount": 27500,
        })
        self.assertEqual(res_explicit.status_code, 201, res_explicit.text)
        tx_a = res_explicit.json()["transaction"]
        self.assertEqual(tx_a["currency"], "KRW")
        self.assertEqual(tx_a["amount_minor"], 27500)
        self.assertEqual(tx_a["original_currency"], "USD")
        self.assertEqual(tx_a["original_amount_minor"], 2000)
        self.assertEqual(tx_a["fx_source"], "manual")

        # B: no krw_amount -> uses payment-date FX rate
        res_fx = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20",
            "merchant": "APPLE US",
            "amount": 12.5,
            "currency": "USD",
        })
        self.assertEqual(res_fx.status_code, 201, res_fx.text)
        tx_b = res_fx.json()["transaction"]
        self.assertEqual(tx_b["currency"], "KRW")
        self.assertEqual(tx_b["amount_minor"], 16743)
        self.assertEqual(tx_b["original_currency"], "USD")
        self.assertEqual(tx_b["original_amount_minor"], 1250)
        self.assertEqual(tx_b["fx_source"], "frankfurter")
        self.assertEqual(tx_b["fx_rate_date"], "2026-11-20")

    def test_create_manual_transaction_explicit_card_ownership_and_delete_guards(self):
        # Connect and register a real mock card
        conn = self.client.post("/api/cards/connections", json={
            "issuer": "0306", "username": "demo", "password": "demo",
        }).json()
        card_id = conn["cards"][0]["id"]
        self.client.post("/api/cards/register", json={"card_ids": [card_id]})

        # Attach manual tx to explicit card
        res = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-21",
            "merchant": "영수증 직접 등록",
            "amount": 11000,
            "card_id": card_id,
        })
        self.assertEqual(res.status_code, 201, res.text)
        manual_id = res.json()["transaction"]["id"]
        self.assertEqual(res.json()["transaction"]["card_id"], card_id)

        # Find a synced transaction ID -> deleting synced tx must fail with 400
        dash = self.client.get("/api/dashboard/personal", params={"month": "2026-11"}).json()
        synced_tx = next(t for t in dash["transactions"] if t.get("entry_source") != "manual")
        del_synced = self.client.delete(f"/api/transactions/{synced_tx['id']}")
        self.assertEqual(del_synced.status_code, 400)

        # Another user cannot delete manual tx or attach to card_id
        other = TestClient(self.app)
        self.addCleanup(other.close)
        other.post("/api/auth/register", json={
            "email": "other@example.test", "password": "CardyPassword2026!", "name": "다른사람",
        })
        self.assertEqual(other.delete(f"/api/transactions/{manual_id}").status_code, 404)
        self.assertEqual(other.post("/api/transactions", json={
            "occurred_on": "2026-11-21", "merchant": "타인카드", "amount": 5000, "card_id": card_id,
        }).status_code, 404)

        # Owner CAN delete own manual tx
        del_ok = self.client.delete(f"/api/transactions/{manual_id}")
        self.assertEqual(del_ok.status_code, 200)
        self.assertEqual(del_ok.json(), {"ok": True, "transaction_id": manual_id})

    def test_mcp_transaction_create_and_delete_round_trip(self):
        headers = {"X-MCP-API-Key": "manual-mcp-key"}
        login_res = self.client.post("/mcp", headers=headers, json={
            "jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "auth_login", "arguments": {
                "email": "manual@example.test", "password": "CardyPassword2026!",
            }},
        }).json()
        token = json.loads(login_res["result"]["content"][0]["text"])["session_token"]

        create_res = self.client.post("/mcp", headers=headers, json={
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": "transaction_create", "arguments": {
                "session_token": token,
                "occurred_on": "2026-11-20",
                "merchant": "BLUE BOTTLE NYC",
                "amount": 12.5,
                "currency": "USD",
                "major_id": "food",
                "minor_id": "cafe",
            }},
        }).json()
        self.assertFalse(create_res["result"].get("isError"), create_res)
        tx = json.loads(create_res["result"]["content"][0]["text"])["transaction"]
        self.assertEqual(tx["currency"], "KRW")
        self.assertEqual(tx["amount_minor"], 16743)
        self.assertEqual(tx["original_currency"], "USD")
        self.assertEqual(tx["entry_source"], "manual")

        del_res = self.client.post("/mcp", headers=headers, json={
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "transaction_delete", "arguments": {
                "session_token": token,
                "transaction_id": tx["id"],
            }},
        }).json()
        self.assertFalse(del_res["result"].get("isError"), del_res)
        self.assertEqual(json.loads(del_res["result"]["content"][0]["text"]), {"ok": True, "transaction_id": tx["id"]})

    def test_rejects_bool_ambiguous_comma_and_overflow_amounts(self):
        # JSON boolean true must NOT be accepted as amount 1
        r_bool = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20", "merchant": "불리언", "amount": True,
        })
        self.assertEqual(r_bool.status_code, 422)
        # Ambiguous decimal comma "12,50" must NOT silently become 1250
        r_comma = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20", "merchant": "콤마", "amount": "12,50", "currency": "USD",
        })
        self.assertEqual(r_comma.status_code, 422)
        # Valid thousands comma "1,250.50" IS accepted
        r_ok = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20", "merchant": "정상콤마", "amount": "1,250.50", "currency": "USD", "krw_amount": 1650000,
        })
        self.assertEqual(r_ok.status_code, 201)
        # Huge overflow string must return 422 (never 500)
        r_over = self.client.post("/api/transactions", json={
            "occurred_on": "2026-11-20", "merchant": "오버플로", "amount": "1e50", "currency": "USD",
        })
        self.assertEqual(r_over.status_code, 422)


if __name__ == "__main__":
    unittest.main()
