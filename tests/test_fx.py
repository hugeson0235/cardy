from datetime import UTC, date, datetime
from decimal import Decimal
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from cryptography.fernet import Fernet
import httpx

from ledger import cards, categories, codef, dashboard, fx, groups, identity
from ledger.db import Database


class FxServiceTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.db = Database(Path(directory) / "fx.db")
        self.db.initialize(cards.SCHEMA, fx.SCHEMA)
        cards.migrate_cards(self.db)

    def test_frankfurter_historical_rate_cached_in_sqlite(self):
        calls = []

        def handler(request: httpx.Request) -> httpx.Response:
            calls.append(str(request.url))
            return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": "2026-11-20", "rates": {"KRW": 1339.44}})

        service = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        first = service.get_rate("USD", date(2026, 11, 20))
        second = service.get_rate("usd", date(2026, 11, 20))
        self.assertEqual(first.rate, Decimal("1339.44"))
        self.assertEqual(first.rate_date, "2026-11-20")
        self.assertEqual(first.source, "frankfurter")
        self.assertEqual(second.rate, Decimal("1339.44"))
        self.assertEqual(len(calls), 1)

    def test_fallback_to_currency_api_for_non_ecb_currencies(self):
        calls = []

        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            calls.append(url)
            if "api.frankfurter.dev" in url:
                return httpx.Response(404, json={"message": "not found"})
            if "currency-api@2026-11-20" in url and "/twd.min.json" in url:
                return httpx.Response(200, json={"date": "2026-11-20", "twd": {"krw": 40.52265}})
            return httpx.Response(404)

        service = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        quote = service.get_rate("TWD", date(2026, 11, 20))
        self.assertEqual(quote.source, "currency_api")
        self.assertEqual(quote.rate_date, "2026-11-20")
        self.assertEqual(quote.rate, Decimal("40.52265"))
        # Second lookup hits cache without extra HTTP calls
        cached = service.get_rate("TWD", date(2026, 11, 20))
        self.assertEqual(cached.rate, Decimal("40.52265"))
        self.assertEqual(len(calls), 2)

    def test_weekend_rolls_back_to_prior_business_day_on_fallback(self):
        def handler(request: httpx.Request) -> httpx.Response:
            url = str(request.url)
            if "api.frankfurter.dev" in url:
                return httpx.Response(404)
            if "currency-api@2026-11-20" in url:
                return httpx.Response(200, json={"date": "2026-11-20", "vnd": {"krw": 0.0518}})
            return httpx.Response(404)

        service = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        # Sunday 2026-11-22 steps back to Friday 2026-11-20
        quote = service.get_rate("VND", date(2026, 11, 22))
        self.assertEqual(quote.requested_date, "2026-11-22")
        self.assertEqual(quote.rate_date, "2026-11-20")
        self.assertEqual(quote.rate, Decimal("0.0518"))

    def test_to_krw_minor_handles_zero_two_and_three_decimal_currencies(self):
        self.assertEqual(fx.to_krw_minor(1250, "USD", Decimal("1339.44")), 16743)
        self.assertEqual(fx.to_krw_minor(1500, "JPY", Decimal("9.12")), 13680)
        self.assertEqual(fx.to_krw_minor(1000, "KWD", Decimal("4300")), 4300)
        self.assertEqual(fx.to_krw_minor(-1250, "USD", Decimal("1339.44")), -16743)

    def test_convert_approval_preserves_original_when_fx_unavailable(self):
        def handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("offline")

        service = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        approval = codef.Approval(
            date(2026, 11, 20), "12:00:00", "OVERSEAS COFFEE", "USD", 1250, 1250, "approved", "purchase", "A1",
        )
        converted = service.convert_approval(approval)
        self.assertEqual(converted, approval)

    def test_convert_approval_converts_usd_to_krw_and_sets_metadata(self):
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": "2026-11-20", "rates": {"KRW": 1339.44}})

        service = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        approval = codef.Approval(
            date(2026, 11, 20), "12:00:00", "OVERSEAS COFFEE", "USD", 1250, 1000, "partially_canceled", "purchase", "A1",
        )
        converted = service.convert_approval(approval)
        self.assertEqual(converted.currency, "KRW")
        self.assertEqual(converted.amount_minor, 16743)
        self.assertEqual(converted.net_minor, 13394)
        self.assertEqual(converted.original_currency, "USD")
        self.assertEqual(converted.original_amount_minor, 1250)
        self.assertEqual(converted.fx_rate_date, "2026-11-20")
        self.assertEqual(converted.fx_source, "frankfurter")
        self.assertAlmostEqual(converted.fx_rate, 1339.44, places=4)


class ForeignCurrencySyncTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.db = Database(Path(directory) / "sync_fx.db")
        self.db.initialize(identity.SCHEMA, cards.SCHEMA, groups.SCHEMA, categories.SCHEMA, fx.SCHEMA)
        cards.migrate_cards(self.db)
        groups.migrate_groups(self.db)
        categories.migrate_categories(self.db)

    def test_parse_approval_prefers_resKRWAmt_over_foreign_currency(self):
        record = {
            "resUsedDate": "20261120",
            "resUsedTime": "143000",
            "resMemberStoreName": "BLUE BOTTLE TOKYO",
            "resHomeForeignType": "2",
            "resAccountCurrency": "USD",
            "resUsedAmount": "12.50",
            "resKRWAmt": "16900",
            "resCancelYN": "0",
            "resApprovalNo": "FX1001",
        }
        approval = codef.parse_approval(record, issuer="0306")
        self.assertIsNotNone(approval)
        self.assertEqual(approval.currency, "KRW")
        self.assertEqual(approval.amount_minor, 16900)
        self.assertEqual(approval.net_minor, 16900)
        self.assertEqual(approval.original_currency, "USD")
        self.assertEqual(approval.original_amount_minor, 1250)
        self.assertEqual(approval.fx_source, "issuer")
        self.assertEqual(approval.fx_rate_date, "2026-11-20")
        self.assertAlmostEqual(approval.fx_rate, 1352.0, places=2)

    def test_parse_approval_partial_cancel_with_resKRWAmt_scales_net_amount(self):
        record = {
            "resUsedDate": "20261120",
            "resUsedTime": "143000",
            "resMemberStoreName": "AMAZON US",
            "resHomeForeignType": "2",
            "resAccountCurrency": "USD",
            "resUsedAmount": "100.00",
            "resCancelAmount": "25.00",
            "resKRWAmt": "136000",
            "resCancelYN": "2",
            "resApprovalNo": "FX1002",
        }
        approval = codef.parse_approval(record, issuer="0306")
        self.assertEqual(approval.currency, "KRW")
        self.assertEqual(approval.amount_minor, 136000)
        self.assertEqual(approval.net_minor, 102000)
        self.assertEqual(approval.original_currency, "USD")
        self.assertEqual(approval.original_amount_minor, 10000)
        self.assertEqual(approval.fx_source, "issuer")

    def test_sync_converts_foreign_approval_deduplicates_and_matches_reversal(self):
        approvals_to_return = [
            codef.Approval(date(2026, 11, 20), "11:00:00", "STRIPE US", "USD", 1250, 1250, "approved", "purchase", "AP900"),
        ]

        class FakeProvider:
            mode = "demo"
            timeout = 1.0
            def link(self, connected_id, issuer, username, password, *, existing):
                return "cid-1"
            def unlink(self, connected_id, issuer):
                pass
            def cards(self, connected_id, issuer):
                return [codef.ProviderCard("4111-1111-1111-1111", "신한 글로벌", 1)]
            def approvals(self, connected_id, issuer, card, start, end):
                return list(approvals_to_return)

        def fx_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": "2026-11-20", "rates": {"KRW": 1339.44}})

        fx_service = fx.FxService(self.db, transport=httpx.MockTransport(fx_handler))
        service = cards.CardService(
            self.db, FakeProvider(), Fernet(Fernet.generate_key()),
            clock=lambda: datetime(2026, 11, 25, 10, tzinfo=UTC),
            fx_service=fx_service,
        )
        user, _ = identity.register_user(self.db, "fx@example.test", "CardyPassword2026!", "테스터")
        conn = service.connect(user["id"], "0306", "demo", "demo")
        card_id = conn["cards"][0]["id"]

        reg = service.register(user["id"], [card_id])
        self.assertEqual(reg["synced_count"], 1)

        dash = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")
        self.assertEqual(len(dash["transactions"]), 1)
        tx = dash["transactions"][0]
        self.assertEqual(tx["currency"], "KRW")
        self.assertEqual(tx["amount_minor"], 16743)
        self.assertEqual(tx["net_minor"], 16743)
        self.assertEqual(tx["original_currency"], "USD")
        self.assertEqual(tx["original_amount_minor"], 1250)
        self.assertEqual(tx["fx_source"], "frankfurter")
        self.assertEqual(tx["fx_rate_date"], "2026-11-20")

        # Re-sync same approval -> must NOT duplicate
        again = service.refresh(user["id"], "0306")
        self.assertEqual(again["synced_count"], 0)

        # Now add a matching USD reversal on a later date -> cancels original KRW transaction cleanly!
        approvals_to_return.append(
            codef.Approval(date(2026, 11, 22), "09:00:00", "STRIPE US", "USD", 1250, -1250, "canceled", "purchase", "AP900", False, True)
        )
        rev = service.refresh(user["id"], "0306")
        self.assertGreaterEqual(rev["synced_count"], 1)
        dash2 = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")
        self.assertEqual(len(dash2["transactions"]), 1)
        self.assertEqual(dash2["transactions"][0]["status"], "canceled")
        self.assertEqual(dash2["transactions"][0]["net_minor"], 0)

    def test_backfill_foreign_transactions_updates_existing_rows(self):
        user, _ = identity.register_user(self.db, "backfill@example.test", "CardyPassword2026!", "소급")
        cipher = Fernet(Fernet.generate_key())
        with self.db.write() as conn:
            card_id = conn.execute(
                """INSERT INTO cards(user_id, mode, issuer, label, masked_number, source_key, source_number, duplicate_index, registered, available)
                   VALUES (?, 'mock', '0306', '신한', '•••• 1111', 'k1', ?, 1, 1, 1)""",
                (user["id"], cipher.encrypt(b"1111")),
            ).lastrowid
            conn.execute(
                """INSERT INTO transactions(user_id, card_id, occurred_on, occurred_at, merchant, currency, amount_minor,
                   net_minor, status, kind, net_estimated, fingerprint, occurrence, approval_key, snapshot_net, snapshot_status, snapshot_estimated)
                   VALUES (?, ?, '2026-11-20', '10:00:00', 'TOKYO RAMEN', 'JPY', 1500, 1500, 'approved', 'purchase', 0, 'fp-jpy', 1, '', 1500, 'approved', 0)""",
                (user["id"], card_id),
            )

        def fx_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"amount": 1.0, "base": "JPY", "date": "2026-11-20", "rates": {"KRW": 9.12}})

        fx_service = fx.FxService(self.db, transport=httpx.MockTransport(fx_handler))
        updated = fx_service.backfill_foreign_transactions()
        self.assertEqual(updated, 1)
        with self.db.read() as conn:
            row = conn.execute("SELECT * FROM transactions WHERE fingerprint = 'fp-jpy'").fetchone()
        self.assertEqual(row["currency"], "KRW")
        self.assertEqual(row["amount_minor"], 13680)
        self.assertEqual(row["net_minor"], 13680)
        self.assertEqual(row["original_currency"], "JPY")
        self.assertEqual(row["original_amount_minor"], 1500)
        self.assertEqual(row["fx_source"], "frankfurter")

    def test_resync_keeps_krw_during_fx_outage_and_upgrades_to_issuer_krw(self):
        state = {"approvals": [
            codef.Approval(date(2026, 11, 20), "11:00:00", "OVERSEAS SHOP", "USD", 10000, 10000, "approved", "purchase", "UP1"),
        ], "offline": False}

        class FakeProvider:
            mode = "demo"
            timeout = 1.0
            def link(self, connected_id, issuer, username, password, *, existing): return "cid"
            def unlink(self, connected_id, issuer): pass
            def cards(self, connected_id, issuer): return [codef.ProviderCard("4111-1111-1111-1111", "신한", 1)]
            def approvals(self, connected_id, issuer, card, start, end): return list(state["approvals"])

        def fx_handler(request: httpx.Request) -> httpx.Response:
            if state["offline"]:
                raise httpx.ConnectError("down")
            return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": "2026-11-20", "rates": {"KRW": 1300.0}})

        fx_svc = fx.FxService(self.db, transport=httpx.MockTransport(fx_handler))
        svc = cards.CardService(
            self.db, FakeProvider(), Fernet(Fernet.generate_key()),
            clock=lambda: datetime(2026, 11, 25, 10, tzinfo=UTC), fx_service=fx_svc,
        )
        user, _ = identity.register_user(self.db, "upgrade@example.test", "CardyPassword2026!", "업그레이드")
        cid = svc.connect(user["id"], "0306", "demo", "demo")["cards"][0]["id"]
        svc.register(user["id"], [cid])

        # 1. FX outage on re-sync with same USD approval must NOT overwrite KRW 130,000 with 10,000 USD cents
        state["offline"] = True
        svc.refresh(user["id"], "0306")
        tx = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")["transactions"][0]
        self.assertEqual((tx["currency"], tx["amount_minor"], tx["net_minor"]), ("KRW", 130000, 130000))

        # 2. Later sync includes issuer resKRWAmt=136,000 -> upgrades earlier frankfurter estimate cleanly
        state["approvals"] = [
            codef.Approval(date(2026, 11, 20), "11:00:00", "OVERSEAS SHOP", "KRW", 136000, 136000,
                           "approved", "purchase", "UP1", False, False, "USD", 10000, 1360.0, "2026-11-20", "issuer"),
        ]
        svc.refresh(user["id"], "0306")
        tx2 = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")["transactions"][0]
        self.assertEqual((tx2["currency"], tx2["amount_minor"], tx2["net_minor"], tx2["fx_source"]), ("KRW", 136000, 136000, "issuer"))

        # 3. Unconverted USD full reversal during FX outage still matches & cancels the KRW purchase
        state["approvals"].append(
            codef.Approval(date(2026, 11, 22), "09:00:00", "OVERSEAS SHOP", "USD", 10000, -10000, "canceled", "purchase", "UP1", False, True)
        )
        svc.refresh(user["id"], "0306")
        dash3 = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")
        self.assertEqual(len(dash3["transactions"]), 1)
        self.assertEqual((dash3["transactions"][0]["status"], dash3["transactions"][0]["net_minor"]), ("canceled", 0))

    def test_kb_full_foreign_reversal_cancels_even_with_lower_fx_rate(self):
        state = {"approvals": [
            codef.Approval(date(2026, 11, 20), "11:00:00", "KB US", "USD", 10000, 10000, "approved", "purchase", "KB1"),
        ]}

        class FakeProvider:
            mode = "demo"
            timeout = 1.0
            def link(self, connected_id, issuer, username, password, *, existing): return "cid"
            def unlink(self, connected_id, issuer): pass
            def cards(self, connected_id, issuer): return [codef.ProviderCard("4111-2222-3333-4444", "국민", 1)]
            def approvals(self, connected_id, issuer, card, start, end): return list(state["approvals"])

        def fx_handler(request: httpx.Request) -> httpx.Response:
            rate = 1400.0 if "2026-11-20" in str(request.url) else 1300.0
            day = "2026-11-20" if "2026-11-20" in str(request.url) else "2026-11-22"
            return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": day, "rates": {"KRW": rate}})

        fx_svc = fx.FxService(self.db, transport=httpx.MockTransport(fx_handler))
        svc = cards.CardService(
            self.db, FakeProvider(), Fernet(Fernet.generate_key()),
            clock=lambda: datetime(2026, 11, 25, 10, tzinfo=UTC), fx_service=fx_svc,
        )
        user, _ = identity.register_user(self.db, "kb@example.test", "CardyPassword2026!", "국민")
        cid = svc.connect(user["id"], "0301", "demo", "demo")["cards"][0]["id"]
        svc.register(user["id"], [cid])
        state["approvals"].append(
            codef.Approval(date(2026, 11, 22), "09:00:00", "KB US", "USD", 10000, -10000, "canceled", "purchase", "KB1", False, True)
        )
        svc.refresh(user["id"], "0301")
        tx = dashboard.get_personal_dashboard(self.db, "demo", user["id"], date(2026, 11, 25), month="2026-11")["transactions"][0]
        self.assertEqual((tx["status"], tx["net_minor"]), ("canceled", 0))

    def test_frankfurter_rejects_stale_quote_older_than_7_days(self):
        def handler(request: httpx.Request) -> httpx.Response:
            if "api.frankfurter.dev" in str(request.url):
                return httpx.Response(200, json={"amount": 1.0, "base": "USD", "date": "2026-11-01", "rates": {"KRW": 1300.0}})
            return httpx.Response(404)

        svc = fx.FxService(self.db, transport=httpx.MockTransport(handler))
        with self.assertRaises(fx.FxError):
            svc.get_rate("USD", date(2026, 11, 20))


if __name__ == "__main__":
    unittest.main()
