from dataclasses import replace
from datetime import UTC, date, datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
import unittest
from urllib.parse import quote, unquote

import httpx
from fastapi.testclient import TestClient

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from base64 import b64decode, b64encode

from ledger.cards import CardService, InvalidCards, SCHEMA, SyncBusy, _windows, initial_start, run_due_syncs
from ledger.db import Database
from ledger.codef import Approval, CodefProvider, MockProvider, ProviderCard, ProviderError, parse_approval


class SampleProvider(MockProvider):
    def __init__(self):
        self.responses = {}
        self.fail = False
        self.fail_issuers = set()
        self.requests = []
        self.revocations = []
        self.fail_revoke = False
        self.card_label = None
        self.started = Event()
        self.release = Event()
        self.release.set()

    def cards(self, connected_id, issuer):
        cards = super().cards(connected_id, issuer)
        if self.card_label:
            cards[0] = replace(cards[0], label=self.card_label)
        return cards

    def unlink(self, connected_id, issuer):
        self.revocations.append((connected_id, issuer))
        if self.fail_revoke:
            raise ProviderError("test outage")

    def approvals(self, connected_id, issuer, card, start, end):
        self.requests.append((card.number, start, end))
        self.started.set()
        if not self.release.wait(5):
            raise AssertionError("test provider was never released")
        if self.fail or issuer in self.fail_issuers:
            raise ProviderError("test outage")
        return [item for item in self.responses.get(card.number, []) if start <= item.on <= end]


class CardServiceTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.db = Database(f"{directory.name}/cards.db")
        self.db.initialize("CREATE TABLE users (id INTEGER PRIMARY KEY); INSERT INTO users VALUES (1), (2);", SCHEMA)
        self.provider = SampleProvider()
        self.cipher = Fernet(Fernet.generate_key())
        self.now = datetime(2026, 11, 29, 11, tzinfo=UTC)
        self.service = CardService(self.db, self.provider, self.cipher, clock=lambda: self.now)

    def connect(self, issuer="0304", user_id=1):
        return self.service.connect(user_id, issuer, "synthetic-user", "transient-test-pass")

    def register(self, count=1):
        cards = self.connect()["cards"][:count]
        self.service.register(1, [card["id"] for card in cards])
        return cards

    def test_initial_calendar_window_clamps_month_end_and_inclusive_limit(self):
        self.assertEqual(initial_start(date(2026, 6, 30)), date(2026, 3, 31))
        self.assertEqual(initial_start(date(2026, 8, 31)), date(2026, 6, 1))
        self.assertEqual(initial_start(date(2026, 11, 29)), date(2026, 8, 30))

    def test_registration_reports_import_window_transaction_count_and_issuer_freshness(self):
        connected = self.connect()
        card = connected["cards"][0]
        approval = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        number = self.provider.cards("synthetic-connection", card["issuer"])[0].number
        self.provider.responses[number] = [approval]
        registered = self.service.register(1, [card["id"]])
        self.assertEqual(registered["registration"], {
            "cards": [card["id"]], "start": "2026-08-30", "end": "2026-11-29", "transaction_count": 1,
        })
        issuer, = registered["connections"]
        self.assertEqual(issuer["last_success_at"], "2026-11-29T11:00:00+00:00")
        self.assertEqual(issuer["synced_through"], "2026-11-29")
        self.assertEqual(issuer["sync_status"], "current")

    def test_refresh_updates_healthy_issuer_even_when_another_issuer_fails(self):
        card = self.register()[0]
        second = next(card for card in self.connect("0303")["cards"] if card["issuer"] == "0303")
        self.service.register(1, [second["id"]])
        second_number = self.provider.requests[-1][0]
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.provider.responses[second_number] = [Approval(date(2026, 11, 30), "08:45:00", "동네 책방", "KRW", 5000,
                                                              5000, "approved", "purchase", "online-samsung")]
        self.provider.fail_issuers.add(card["issuer"])
        overview = self.service.refresh(1)
        statuses = {issuer["issuer"]: issuer["sync_status"] for issuer in overview["connections"]}
        self.assertEqual(statuses, {card["issuer"]: "retry", second["issuer"]: "current"})
        self.assertEqual([issue["issuer"] for issue in overview["refresh_issues"]], [card["issuer"]])
        self.assertEqual(self.service.transactions(1, card_id=second["id"])["total"], 1)

    def test_scheduled_retry_does_not_query_a_healthy_issuer_twice_on_the_same_day(self):
        self.register()
        second = next(card for card in self.connect("0303")["cards"] if card["issuer"] == "0303")
        self.service.register(1, [second["id"]])
        first_number, second_number = [call[0] for call in self.provider.requests]
        self.provider.requests.clear()
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.provider.fail_issuers.add("0304")
        self.assertEqual(run_due_syncs(self.service, 8), 0)
        first_pass = self.service.overview(1)
        self.assertEqual([row["synced_through"] for row in first_pass["cards"] if row["id"] == second["id"]], ["2026-11-30"])
        self.provider.fail_issuers.clear()
        self.now = datetime(2026, 11, 30, 1, tzinfo=UTC)
        self.assertEqual(run_due_syncs(self.service, 8), 1)
        self.assertEqual([call[0] for call in self.provider.requests], [first_number, second_number, first_number])

    def test_issuer_refresh_only_requests_cards_for_that_connection(self):
        self.register()
        second = next(card for card in self.connect("0303")["cards"] if card["issuer"] == "0303")
        self.service.register(1, [second["id"]])
        second_number = self.provider.requests[-1][0]
        self.provider.requests.clear()
        self.service.refresh(1, issuer="0303")
        self.assertEqual([number for number, *_ in self.provider.requests], [second_number])

    def test_discovery_can_resume_without_sending_a_password_again(self):
        connected = self.connect()
        result = self.service.discover(1, "0304")
        self.assertEqual([card["id"] for card in result["cards"]], [card["id"] for card in connected["cards"]])
        self.assertEqual(result["connections"][0]["last_discovered_at"], "2026-11-29T11:00:00+00:00")

    def test_connected_id_shared_across_issuers_and_visible_cards_selected_per_user(self):
        cards = self.connect()["cards"]
        self.connect("0303")
        overview = self.connect("0306")
        self.assertEqual({row["issuer"] for row in overview["connections"]}, {"0303", "0304", "0306"})
        self.assertEqual(len(overview["cards"]), 6)
        self.assertTrue(all(row["masked_number"].startswith("••••") for row in overview["cards"]))
        with self.assertRaisesRegex(Exception, "카드"):
            self.service.register(2, [cards[0]["id"]])
        chosen = [cards[0]["id"], overview["cards"][-1]["id"]]
        overview = self.service.register(1, chosen)
        self.assertEqual({row["id"] for row in overview["cards"] if row["registered"]}, set(chosen))
        self.assertEqual(len(self.provider.requests), 2)
        with self.db.read() as connection:
            dump = "\n".join(connection.iterdump())
        self.assertNotIn("transient-test-pass", dump)
        self.assertNotIn(self.provider.requests[0][0], dump)
        self.assertEqual(self.service.overview(2)["cards"], [])

    def test_catalog_offers_only_password_issuers_and_retains_legacy_issuer_names(self):
        expected = {"0301", "0303", "0304", "0305", "0306", "0309", "0315"}
        overview = self.service.overview(1)
        self.assertEqual({issuer["code"] for issuer in overview["issuers"]}, expected)
        self.assertTrue(all(issuer["login_methods"] == ["password"] for issuer in overview["issuers"]))
        self.assertEqual(overview["issuer_names"]["0002"], "산업은행카드")
        for issuer in expected:
            with self.subTest(issuer=issuer):
                connected = self.connect(issuer)
                self.assertTrue(any(card["issuer"] == issuer for card in connected["cards"]))

    def test_existing_cards_from_unlisted_issuers_are_still_visible(self):
        card = self.register()[0]
        with self.db.write() as connection:
            connection.execute("UPDATE cards SET issuer = '0302' WHERE id = ?", (card["id"],))
        overview = self.service.overview(1)
        self.assertFalse(any(issuer["code"] == "0302" for issuer in overview["issuers"]))
        self.assertEqual(overview["cards"][0]["issuer_name"], "현대카드")
        self.assertTrue(overview["cards"][0]["registered"])

    def test_bc_approval_requests_split_the_initial_window_for_foreign_approvals(self):
        end = date(2026, 11, 29)
        self.assertEqual(list(_windows(initial_start(end), end, "0305")), [
            (date(2026, 8, 30), date(2026, 10, 29)),
            (date(2026, 10, 30), end),
        ])

    def test_reconnecting_a_renamed_card_preserves_its_registration(self):
        registered = self.register()[0]
        self.provider.card_label = "새 카드 표시명"
        cards = self.connect()["cards"]
        self.assertEqual(len(cards), 2)
        self.assertEqual((cards[0]["id"], cards[0]["label"], cards[0]["registered"]),
                         (registered["id"], "새 카드 표시명", True))

    def test_deregistered_card_keeps_history_and_leaves_manual_and_daily_sync(self):
        selected = self.register(count=2)
        archived, active = selected
        archived_number, active_number = (call[0] for call in self.provider.requests)
        first = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        self.provider.responses[archived_number] = [first]
        self.service.refresh(1)
        history = self.service.transactions(1, card_id=archived["id"])
        self.assertEqual(history["total"], 1)

        overview = self.service.unregister(1, archived["id"])
        self.assertEqual([card["id"] for card in overview["cards"] if card["registered"]], [active["id"]])
        self.assertEqual(self.service.unregister(1, archived["id"]), overview)
        self.provider.responses[archived_number].append(replace(first, on=date(2026, 11, 30), approval_no="456"))
        self.provider.requests.clear()
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.service.refresh(1)
        self.assertEqual(run_due_syncs(self.service, 8), 1)
        self.assertEqual([call[0] for call in self.provider.requests], [active_number, active_number])
        self.assertEqual(self.service.transactions(1, card_id=archived["id"]), history)
        self.assertEqual(self.service.transactions(2, card_id=archived["id"])["total"], 0)

        registered = self.service.register(1, [archived["id"]])
        self.assertEqual({card["id"] for card in registered["cards"] if card["registered"]},
                         {archived["id"], active["id"]})
        self.assertEqual(self.service.transactions(1, card_id=archived["id"])["total"], 2)

    def test_disconnect_stops_collection_preserves_history_and_leaves_other_issuers_linked(self):
        nh = self.register()[0]
        nh_number = self.provider.requests[0][0]
        self.provider.responses[nh_number] = [
            Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123"),
        ]
        samsung = next(card for card in self.connect("0303")["cards"] if card["issuer"] == "0303")
        self.service.register(1, [samsung["id"]])
        samsung_number = self.provider.requests[-1][0]
        self.service.refresh(1)
        saved = self.service.transactions(1, card_id=nh["id"])
        self.assertEqual(saved["total"], 1)

        overview = self.service.disconnect(1, "0304")
        self.assertEqual([row["issuer"] for row in overview["connections"]], ["0303"])
        self.assertEqual([row["id"] for row in overview["cards"] if row["registered"]], [samsung["id"]])
        archived = next(row for row in overview["cards"] if row["id"] == nh["id"])
        self.assertFalse(archived["available"])
        self.assertTrue(archived["unregistered_at"])
        self.assertEqual(self.service.transactions(1, card_id=nh["id"]), saved)
        self.assertEqual([issuer for _, issuer in self.provider.revocations], ["0304"])
        self.assertEqual(self.service.disconnect(1, "0304"), overview)
        self.assertEqual(len(self.provider.revocations), 1)
        with self.assertRaises(InvalidCards):
            self.service.register(1, [nh["id"]])

        self.provider.requests.clear()
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.service.refresh(1)
        self.assertEqual(run_due_syncs(self.service, 8), 1)
        self.assertEqual({card_number for card_number, *_ in self.provider.requests}, {samsung_number})

        self.service.disconnect(1, "0303")
        with self.db.read() as connection:
            self.assertIsNone(connection.execute("SELECT connected_id FROM card_credentials WHERE user_id = 1").fetchone())
        restored = self.connect()
        rediscovered = next(row for row in restored["cards"] if row["id"] == nh["id"])
        self.assertTrue(rediscovered["available"])
        self.assertFalse(rediscovered["registered"])
        self.assertEqual(self.service.transactions(1, card_id=nh["id"]), saved)

    def test_failed_revocation_pauses_collection_and_survives_restart_until_retry(self):
        self.register()
        self.provider.fail_revoke = True
        with self.assertRaises(ProviderError):
            self.service.disconnect(1, "0304")
        restarted = CardService(self.db, self.provider, self.cipher, clock=lambda: self.now)
        pending = restarted.overview(1)
        self.assertTrue(pending["connections"][0]["disconnect_pending"])
        self.assertFalse(any(row["registered"] for row in pending["cards"]))
        with self.assertRaises(SyncBusy):
            restarted.connect(1, "0304", "synthetic-user", "transient-test-pass")
        self.provider.requests.clear()
        restarted.refresh(1)
        self.assertEqual(self.provider.requests, [])

        self.provider.fail_revoke = False
        self.assertEqual(restarted.disconnect(1, "0304")["connections"], [])
        self.assertEqual([issuer for _, issuer in self.provider.revocations], ["0304", "0304"])

    def test_reconcile_identical_approvals_without_replacing_transaction_ids(self):
        card = self.register()[0]
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        separate = replace(original, on=date(2026, 11, 19))
        partial = replace(original, status="partially_canceled", net_minor=7000)
        self.provider.responses[number] = [original, original, separate]
        self.service.refresh(1)

        before = self.service.transactions(1)
        self.assertEqual(before["total"], 3)
        self.provider.responses[number] = [separate, partial, original]
        self.service.refresh(1)
        after = self.service.transactions(1, card_id=card["id"])
        self.assertEqual({tx["id"] for tx in before["transactions"]}, {tx["id"] for tx in after["transactions"]})
        self.assertEqual(after["totals"], [{"currency": "KRW", "net_minor": 27000}])
        self.service.refresh(1)
        self.assertEqual(self.service.transactions(1), after)

    def test_full_cancellation_snapshot_suppresses_stale_positive_row(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        self.provider.responses[number] = [original]
        self.service.refresh(1)
        transaction_id = self.service.transactions(1)["transactions"][0]["id"]
        self.provider.responses[number] = [original, replace(original, status="canceled", net_minor=0)]
        self.service.refresh(1)
        rows = self.service.transactions(1)["transactions"]
        self.assertEqual([(row["id"], row["status"], row["net_minor"]) for row in rows], [(transaction_id, "canceled", 0)])

    def test_kb_cancellation_slips_apply_partial_and_full_amounts_to_the_original(self):
        card = self.connect("0301")["cards"][0]
        self.service.register(1, [card["id"]])
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10_000, 10_000,
                            "approved", "purchase", "123")
        slip = replace(original, on=date(2026, 11, 24), amount_minor=3_000, net_minor=-3_000,
                       status="canceled", reversal=True)
        self.provider.responses[number] = [original, slip]
        self.service.refresh(1)
        rows = self.service.transactions(1)["transactions"]
        self.assertEqual([(row["status"], row["net_minor"]) for row in rows], [("partially_canceled", 7_000)])
        self.provider.responses[number].append(replace(slip, on=date(2026, 11, 25), amount_minor=7_000,
                                                       net_minor=-7_000))
        self.service.refresh(1)
        updated = self.service.transactions(1)["transactions"]
        self.assertEqual([(row["id"], row["status"], row["net_minor"]) for row in updated],
                         [(rows[0]["id"], "canceled", 0)])

    def test_samsung_separate_reversal_updates_existing_charge(self):
        card = self.connect("0303")["cards"][0]
        self.service.register(1, [card["id"]])
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        same_approval_other_charge = replace(original, on=date(2026, 11, 19), amount_minor=20000, net_minor=20000)
        self.provider.responses[number] = [original, same_approval_other_charge]
        self.service.refresh(1)
        transaction_id = self.service.transactions(1)["transactions"][1]["id"]
        reversal = replace(original, on=date(2026, 11, 23), at="11:10:00", status="canceled",
                           net_minor=-10000, reversal=True)
        self.provider.responses[number] = [reversal, original, same_approval_other_charge]
        self.service.refresh(1)
        after = self.service.transactions(1)
        self.assertEqual(after["totals"], [{"currency": "KRW", "net_minor": 20000}])
        self.assertEqual((after["transactions"][1]["id"], after["transactions"][1]["status"]),
                         (transaction_id, "canceled"))
        self.service.refresh(1)
        self.assertEqual(after, self.service.transactions(1))

    def test_unknown_partial_amount_reports_the_upper_bound(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        reversal = replace(original, on=date(2026, 11, 23), at="11:10:00", status="partially_canceled",
                           net_minor=0, net_estimated=True, reversal=True)
        self.provider.responses[number] = [original, reversal]
        self.service.refresh(1)
        result = self.service.transactions(1)
        self.assertTrue(result["transactions"][0]["net_estimated"])
        self.assertEqual(result["totals"], [{"currency": "KRW", "net_minor": 10000, "estimated_count": 1}])

    def test_unmatched_reversals_appear_as_dated_credits_and_merge_once(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 10000, "approved", "purchase", "123")
        reversal = replace(original, on=date(2026, 11, 23), at="11:10:00", status="canceled",
                           net_minor=-10000, reversal=True)
        self.provider.responses[number] = [reversal]
        self.service.refresh(1)
        before = self.service.transactions(1)
        row = before["transactions"][0]
        self.assertEqual((row["occurred_on"], row["status"], row["net_minor"]), ("2026-11-23", "canceled", -10000))
        self.assertTrue(row["standalone_reversal"])
        self.assertEqual(before["totals"], [{"currency": "KRW", "net_minor": -10000}])
        self.service.refresh(1)
        self.assertEqual(self.service.transactions(1), before)

        self.provider.responses[number] = [original, reversal]
        self.service.refresh(1)
        after = self.service.transactions(1)
        merged = after["transactions"][0]
        self.assertEqual(after["total"], 1)
        self.assertEqual((merged["occurred_on"], merged["status"], merged["net_minor"]), ("2026-11-18", "canceled", 0))
        self.assertFalse(merged["standalone_reversal"])
        with self.db.read() as connection:
            alias = connection.execute("SELECT transaction_id FROM transaction_aliases WHERE alias_id = ?", (row["id"],)).fetchone()
        self.assertTrue(merged["id"] == row["id"] or (alias and alias["transaction_id"] == merged["id"]))
        self.service.refresh(1)
        self.assertEqual(self.service.transactions(1), after)

    def test_unmatched_unknown_partial_is_visible_in_transactions_and_estimated_totals(self):
        self.register()
        number = self.provider.requests[0][0]
        reversal = Approval(date(2026, 11, 18), "12:30:21", "공원", "KRW", 10000, 0, "partially_canceled",
                            "purchase", "123", net_estimated=True, reversal=True)
        self.provider.responses[number] = [reversal]
        self.service.refresh(1)
        result = self.service.transactions(1)
        self.assertEqual(result["total"], 1)
        self.assertTrue(result["transactions"][0]["net_estimated"])
        self.assertEqual(result["totals"], [{"currency": "KRW", "net_minor": 0, "estimated_count": 1}])

    def test_status_variants_without_identity_keep_distinct_first_import_occurrences(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "", "공원", "KRW", 10000, 10000, "approved", "purchase", "")
        self.provider.responses[number] = [original, replace(original, status="canceled", net_minor=0)]
        self.service.refresh(1)
        result = self.service.transactions(1)
        self.assertEqual(result["total"], 2)
        self.assertEqual(result["totals"], [{"currency": "KRW", "net_minor": 10000}])
        self.provider.responses[number].reverse()
        self.service.refresh(1)
        self.assertEqual(self.service.transactions(1), result)

    def test_late_approval_number_preserves_unique_unidentified_transaction(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "", "공원", "USD", 10000, 10000, "approved", "purchase", "")
        self.provider.responses[number] = [original]
        self.service.refresh(1)
        row_id = self.service.transactions(1)["transactions"][0]["id"]
        self.provider.responses[number] = [replace(original, approval_no="X123")]
        self.service.refresh(1)
        result = self.service.transactions(1)
        self.assertEqual([row["id"] for row in result["transactions"]], [row_id])
        self.assertEqual(result["totals"], [{"currency": "USD", "net_minor": 10000}])

    def test_late_number_does_not_replace_either_of_two_unidentified_transactions(self):
        self.register()
        number = self.provider.requests[0][0]
        original = Approval(date(2026, 11, 18), "", "공원", "USD", 10000, 10000, "approved", "purchase", "")
        self.provider.responses[number] = [original, original]
        self.service.refresh(1)
        before = {row["id"] for row in self.service.transactions(1)["transactions"]}
        self.provider.responses[number] = [replace(original, approval_no="X123")]
        self.service.refresh(1)
        after = {row["id"] for row in self.service.transactions(1)["transactions"]}
        self.assertLess(before, after)

    def test_partially_masked_card_tail_remains_visible(self):
        self.provider.cards = lambda connected_id, issuer: [ProviderCard("12345678****901*", "부분 마스킹")]
        row = self.connect("0306")["cards"][0]
        self.assertEqual(row["masked_number"], "•••• 901•")

    def test_daily_success_is_recorded_once_and_failures_retry_after_delay(self):
        self.register()
        self.provider.requests.clear()
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.provider.fail = True
        self.assertEqual(run_due_syncs(self.service, 8), 0)
        self.assertEqual(run_due_syncs(self.service, 8), 0)
        self.assertEqual(len(self.provider.requests), 1)
        self.provider.fail = False
        self.now = datetime(2026, 11, 30, 1, tzinfo=UTC)
        self.assertEqual(run_due_syncs(self.service, 8), 1)
        self.assertEqual(run_due_syncs(self.service, 8), 0)
        self.assertEqual(len(self.provider.requests), 2)

    def test_manual_and_daily_sync_share_a_per_user_lock(self):
        self.register()
        self.now = datetime(2026, 11, 30, 0, tzinfo=UTC)
        self.provider.requests.clear()
        self.provider.started.clear()
        self.provider.release.clear()
        errors = []

        def manual():
            try:
                self.service.refresh(1)
            except Exception as error:
                errors.append(error)

        worker = Thread(target=manual)
        worker.start()
        try:
            self.assertTrue(self.provider.started.wait(5))
            self.assertEqual(run_due_syncs(self.service, 8), 0)
            with self.assertRaises(SyncBusy):
                self.service.disconnect(1, "0304")
            self.assertEqual(self.provider.revocations, [])
        finally:
            self.provider.release.set()
            worker.join(5)
        self.assertEqual(errors, [])
        self.assertEqual(len(self.provider.requests), 1)

    def test_retrieval_after_long_outage_chunks_the_entire_missing_period(self):
        self.register()
        self.provider.requests.clear()
        self.now = datetime(2027, 5, 25, 12, tzinfo=UTC)
        self.service.refresh(1)
        windows = [(start, end) for _, start, end in self.provider.requests]
        self.assertEqual(windows[0], (date(2026, 11, 30), date(2027, 3, 1)))
        self.assertEqual(windows[-1], (date(2027, 3, 2), date(2027, 5, 25)))


class CardRegistrationApiTests(unittest.TestCase):
    def test_only_the_owner_can_deregister_and_can_still_edit_archived_transactions(self):
        from ledger.config import Settings
        from ledger.main import create_app
        from test_identity import register_unverified, register_verified

        directory = self.enterContext(TemporaryDirectory())
        app = create_app(Settings(db_path=Path(directory) / "cards.db", sync_enabled=False))
        owner = self.enterContext(TestClient(app))
        guest = TestClient(app)
        self.addCleanup(guest.close)
        register_verified(owner, "owner-cards@example.test")
        register_unverified(guest, "guest-cards@example.test")
        connection = owner.post("/api/cards/connections", json={
            "issuer": "0304", "username": "test-owner", "password": "test-password",
        })
        self.assertEqual(connection.status_code, 200, connection.text)
        card_id = connection.json()["cards"][0]["id"]
        self.assertEqual(owner.post("/api/cards/register", json={"card_ids": [card_id]}).status_code, 200)
        transaction_id = owner.get("/api/transactions").json()["transactions"][0]["id"]
        endpoint = f"/api/cards/{card_id}/registration"
        self.assertEqual(guest.delete(endpoint).status_code, 403)
        register_verified(guest, "verified-guest-cards@example.test")
        self.assertEqual(guest.delete(endpoint).status_code, 404)
        self.assertEqual(owner.delete(endpoint).status_code, 200)
        self.assertFalse(owner.get("/api/cards").json()["cards"][0]["registered"])
        self.assertEqual(owner.get("/api/transactions").json()["transactions"][0]["id"], transaction_id)
        edit = owner.put(f"/api/transactions/{transaction_id}/category", json={"major_id": "other", "minor_id": None})
        self.assertEqual(edit.status_code, 200, edit.text)
        self.assertEqual(edit.json()["category"]["source"], "manual")


class CodefNormalizationTests(unittest.TestCase):
    def test_unlink_only_removes_the_issuer_and_verifies_ambiguous_retries(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_key = key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        account = {"countryCode": "KR", "businessType": "CD", "clientType": "P", "organization": "0304", "loginType": "1"}
        legacy_account = {**account, "loginType": "0"}
        calls = []
        deletion_confirmed = True
        remains_after_delete = False
        was_deleted = False

        def handler(request):
            nonlocal was_deleted
            if request.url.path == "/oauth/token":
                return httpx.Response(200, json={"access_token": "fixture-token", "expires_in": 3600})
            body = json.loads(unquote(request.content.decode()))
            calls.append(request.url.path)
            self.assertEqual(body["connectedId"], "fixture-connection")
            if request.url.path == "/v1/account/delete":
                self.assertCountEqual(body["accountList"], [account, legacy_account])
                was_deleted = not remains_after_delete
                data = {"successList": [account, legacy_account], "connectedId": "fixture-connection"} if deletion_confirmed else {}
                return httpx.Response(200, json={"result": {"code": "CF-00000"}, "data": data})
            self.assertEqual(request.url.path, "/v1/account/list")
            self.assertEqual(set(body), {"connectedId"})
            methods = [{**account, "organization": None, "organizationCode": "0303"}]
            if not was_deleted:
                methods.extend({**item, "organization": None, "organizationCode": "0304"} for item in (account, legacy_account))
            return httpx.Response(200, json={"result": {"code": "CF-00000"}, "data": {"accountList": methods}})

        provider = CodefProvider("sandbox", "demo-id", "demo-secret", b64encode(public_key).decode(), 2,
                                transport=httpx.MockTransport(handler))
        provider.unlink("fixture-connection", "0304")
        self.assertEqual(calls, ["/v1/account/list", "/v1/account/delete"])
        provider.unlink("fixture-connection", "0304")
        self.assertEqual(calls[-2:], ["/v1/account/delete", "/v1/account/list"])
        deletion_confirmed = False
        was_deleted = False
        provider.unlink("fixture-connection", "0304")
        self.assertEqual(calls[-3:], ["/v1/account/list", "/v1/account/delete", "/v1/account/list"])
        remains_after_delete = True
        was_deleted = False
        with self.assertRaises(ProviderError):
            provider.unlink("fixture-connection", "0304")

    def test_partial_foreign_amount_uses_iso_minor_units(self):
        result = parse_approval({
            "resUsedDate": "20261127",
            "resUsedTime": "120117",
            "resCardNo": "536148******0000",
            "resMemberStoreName": "BOOKS",
            "resUsedAmount": "1,200.50",
            "resPaymentType": "2",
            "resInstallmentMonth": "3",
            "resAccountCurrency": "USD",
            "resApprovalNo": "69331111",
            "resHomeForeignType": "2",
            "resCancelYN": "2",
            "resCancelAmount": "20.75",
        })
        self.assertEqual((result.amount_minor, result.net_minor, result.kind), (120050, 117975, "installment"))

    def test_declined_approvals_do_not_contribute_to_ledger(self):
        result = parse_approval({"resCancelYN": "3"})
        self.assertIsNone(result)


class CodefHttpContractTests(unittest.TestCase):
    def test_documented_routes_and_encoded_authorization_flow(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public = key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        paths = []
        account_issuers = []
        requests = []

        def handler(request):
            paths.append((request.url.host, request.url.path))
            if request.url.path == "/oauth/token":
                self.assertEqual(request.headers["Authorization"], "Basic ZGVtby1pZDpkZW1vLXNlY3JldA==")
                self.assertEqual(request.content, b"grant_type=client_credentials&scope=read")
                return httpx.Response(200, json={"access_token": "fixture-token", "expires_in": 3600})
            payload = json.loads(unquote(request.content.decode()))
            self.assertEqual(request.headers["Authorization"], "Bearer fixture-token")
            requests.append(payload)
            if "accountList" in payload:
                account = payload["accountList"][0]
                encoded_ciphertext = b64decode(account["password"])
                self.assertEqual(key.decrypt(encoded_ciphertext, padding.PKCS1v15()).decode(), "fixture-password")
                self.assertEqual((account["countryCode"], account["businessType"], account["clientType"], account["loginType"]),
                                 ("KR", "CD", "P", "1"))
                account_issuers.append(account["organization"])
                data = {"connectedId": "fixture-connection", "errorList": [], "successList": []}
            elif request.url.path.endswith("/card-list"):
                data = {"resCardNo": "9490-9812-3456-0000", "resCardName": "샘플 카드", "resIssueDate": "20220101"}
            else:
                data = {
                    "resUsedDate": "20261127", "resUsedTime": "120117", "resCardNo": "9490********0000",
                    "resMemberStoreName": "샘플 가게", "resUsedAmount": "7000", "resPaymentType": "1",
                    "resAccountCurrency": "KRW", "resApprovalNo": "69331111", "resHomeForeignType": "1",
                    "resCancelYN": "0",
                }
            wire = quote(json.dumps({"result": {"code": "CF-00000"}, "data": data}, ensure_ascii=False), safe="")
            return httpx.Response(200, text=wire)

        provider = CodefProvider("sandbox", "demo-id", "demo-secret", b64encode(public).decode(), 2,
                                transport=httpx.MockTransport(handler))
        password = "fixture-password"
        connected = provider.link(None, "0304", "fixture-user", password, existing=False)
        provider.link(connected, "0303", "fixture-user", password, existing=False)
        provider.link(connected, "0304", "fixture-user", password, existing=True)
        cards = provider.cards(connected, "0304")
        self.assertEqual(cards, [ProviderCard("9490-9812-3456-0000", "샘플 카드", 1, "20220101")])
        approvals = provider.approvals(connected, "0304", cards[0], date(2026, 11, 1), date(2026, 11, 29))
        self.assertEqual((approvals[0].merchant, approvals[0].net_minor), ("샘플 가게", 7000))
        self.assertEqual(account_issuers, ["0304", "0303", "0304"])
        self.assertEqual(paths, [
            ("oauth.codef.io", "/oauth/token"),
            ("sandbox.codef.io", "/v1/account/create"),
            ("sandbox.codef.io", "/v1/account/add"),
            ("sandbox.codef.io", "/v1/account/update"),
            ("sandbox.codef.io", "/v1/kr/card/p/account/card-list"),
            ("sandbox.codef.io", "/v1/kr/card/p/account/approval-list"),
        ])
        self.assertEqual(requests[-1], {
            "organization": "0304", "connectedId": "fixture-connection", "startDate": "20261101",
            "endDate": "20261129", "orderBy": "0", "inquiryType": "0",
            "cardNo": "9490-9812-3456-0000", "memberStoreInfoType": "0",
        })


    def test_card_specific_approval_accepts_documented_short_number_suffixes(self):
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        public_key = key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        suffix = "0000"

        def handler(request):
            if request.url.path == "/oauth/token":
                return httpx.Response(200, json={"access_token": "fixture-token"})
            return httpx.Response(200, json={
                "result": {"code": "CF-00000"},
                "data": [{"resCardNo": suffix, "resUsedDate": "20261127", "resUsedAmount": "7000", "resCancelYN": "0"}],
            })

        provider = CodefProvider("sandbox", "demo-id", "demo-secret", b64encode(public_key).decode(), 2,
                                transport=httpx.MockTransport(handler))
        card = ProviderCard("9490********0000", "샘플 카드")
        days = date(2026, 11, 1), date(2026, 11, 29)
        self.assertEqual(len(provider.approvals("fixture-connection", "0303", card, *days)), 1)
        suffix = "000"
        self.assertEqual(len(provider.approvals("fixture-connection", "0304", card, *days)), 1)
        suffix = "001"
        with self.assertRaises(ProviderError):
            provider.approvals("fixture-connection", "0304", card, *days)
