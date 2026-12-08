from dataclasses import replace
from functools import partial
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient

from ledger import cards, categories, identity
from ledger.assistant_gateway import GatewayError, LetsurGateway
from ledger.config import Settings
from ledger.db import Database
from ledger.main import create_app


class Model:
    available = True

    def __init__(self, *replies):
        self.replies = iter(replies)
        self.calls = []

    def complete(self, messages, *, tools=None):
        self.calls.append((json.loads(json.dumps(messages)), tools))
        reply = next(self.replies)
        if isinstance(reply, Exception):
            raise reply
        if callable(reply):
            reply = reply()
        return reply


def answer(major, minor, confidence="high", reason="가맹점 이름에서 거래 종류를 확인했어요."):
    return {"content": json.dumps(
        {"major_id": major, "minor_id": minor, "confidence": confidence, "reason": reason}
    ), "tool_calls": []}


class CategoryTest(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(TemporaryDirectory()))
        self.db = Database(folder / "test.sqlite3")
        self.db.initialize(identity.SCHEMA, cards.SCHEMA, categories.SCHEMA)
        with self.db.write() as conn:
            for user_id in (1, 2):
                conn.execute(
                    "INSERT INTO users (id, email, name, password_salt, password_hash) "
                    "VALUES (?, ?, '사용자', x'00', x'00')",
                    (user_id, f"{user_id}@test.example"),
                )
                conn.execute(
                    "INSERT INTO cards (id, user_id, issuer, label, masked_number, source_key, "
                    "source_number, duplicate_index, registered) "
                    "VALUES (?, ?, '0301', '비공개 카드 별칭', '2222', ?, x'00', 0, 1)",
                    (user_id, user_id, str(user_id)),
                )

    def transaction(self, merchant, user_id=1, *, card_id=None):
        with self.db.write() as conn:
            return conn.execute(
                "INSERT INTO transactions (user_id, card_id, occurred_on, occurred_at, merchant, currency, "
                "amount_minor, net_minor, status, kind, fingerprint, occurrence, approval_key, snapshot_net, "
                "snapshot_status) VALUES (?, ?, '2026-11-30', '12:00:00', ?, 'KRW', 32123, 32123, "
                "'approved', 'purchase', lower(hex(randomblob(16))), 1, 'private-approval-key', 32123, 'approved')",
                (user_id, card_id if card_id is not None else user_id, merchant),
            ).lastrowid

    def classification(self, transaction_id):
        with self.db.read() as conn:
            row = conn.execute(
                "SELECT major_id, minor_id, state, source FROM transaction_categories WHERE transaction_id = ?",
                (transaction_id,),
            ).fetchone()
        return tuple(row)

    def test_synchronous_rules_are_scoped_to_the_user_and_mode_and_preserve_manual_clears(self):
        known = self.transaction("㈜스타벅스코리아 강남역점")
        self.transaction("모호한 이름")
        override = self.transaction("이마트")
        peer = self.transaction("스타벅스", user_id=2)
        with self.db.write() as conn:
            conn.execute("""INSERT INTO cards
                (id, user_id, mode, issuer, label, masked_number, source_key, source_number, duplicate_index, registered)
                VALUES (3, 1, 'demo', '0301', '데모 카드', '3333', '3', x'00', 0, 1)
            """)
            conn.execute("""INSERT INTO transaction_categories
                (transaction_id, merchant_key, source, state) VALUES (?, '이마트', 'manual', 'unidentifiable')
            """, (override,))
        other_mode = self.transaction("스타벅스", card_id=3)

        self.assertEqual(categories.classify_rules_for_user(self.db, 1, "mock"), 1)
        self.assertEqual(categories.classify_rules_for_user(self.db, 1, "mock"), 0)
        self.assertEqual(self.classification(known), ("food", "cafe", "classified", "merchant"))
        self.assertEqual(self.classification(override), (None, None, "unidentifiable", "manual"))
        with self.db.read() as conn:
            assigned = conn.execute(
                "SELECT transaction_id FROM transaction_categories WHERE major_id IS NOT NULL"
            ).fetchall()
        self.assertEqual([row[0] for row in assigned], [known])
        self.assertEqual(categories.classify_rules_for_user(self.db, 2, "mock"), 1)
        self.assertEqual(self.classification(peer), ("food", "cafe", "classified", "merchant"))
        self.assertEqual(categories.classify_rules_for_user(self.db, 1, "demo"), 1)
        self.assertEqual(self.classification(other_mode), ("food", "cafe", "classified", "merchant"))

    def test_scans_existing_and_new_rows_and_uses_verified_merchants_without_model(self):
        first = self.transaction("  스타벅스  ")
        unavailable = Model()
        unavailable.available = False
        self.assertTrue(categories.process_category_job(self.db, unavailable))
        second = self.transaction("이마트")
        self.assertTrue(categories.process_category_job(self.db, unavailable))
        self.assertFalse(categories.process_category_job(self.db, unavailable))
        self.assertEqual(self.classification(first), ("food", "cafe", "classified", "merchant"))
        self.assertEqual(self.classification(second), ("food", "groceries", "classified", "merchant"))
        self.assertEqual(unavailable.calls, [])

    def test_lifespan_runs_configured_model_without_browser_access_or_daily_sync(self):
        def wait_for_classification(tx, source):
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                with self.db.read() as conn:
                    row = conn.execute(
                        "SELECT state, source FROM transaction_categories WHERE transaction_id = ?", (tx,),
                    ).fetchone()
                if row and tuple(row) == ("classified", source):
                    return
                time.sleep(0.01)
            self.fail(f"Transaction {tx} was not classified by the worker")

        historical = self.transaction("스타벅스")
        app = create_app(Settings(db_path=self.db.path, sync_enabled=False,
                                  letsur_api_key="fake-secret", letsur_model="model-code"))
        request = httpx.Request("POST", "https://gw.letsur.ai/v1/chat/completions")
        model = httpx.Response(200, request=request, json={"choices": [{"message": {
            "content": answer("food", "dining")["content"],
        }}]})
        faster_worker = partial(categories.category_worker, poll_interval=0.01)
        with (patch("ledger.categories.category_worker", faster_worker),
              patch("ledger.assistant_gateway.httpx.post", return_value=model), TestClient(app)):
            wait_for_classification(historical, "merchant")
            wait_for_classification(self.transaction("모호한 이름"), "model")

    def test_api_routes_require_ownership_and_validate_category_pairs_and_sqlite_id_bounds(self):
        tx = self.transaction("이마트")
        outsider_tx = self.transaction("이마트", user_id=2)
        token = "a" * 43
        with self.db.write() as conn:
            conn.execute("INSERT INTO sessions VALUES (?, 1, ?)",
                         (identity._token_hash(token), int(time.time()) + 60))
        with TestClient(create_app(Settings(db_path=self.db.path, sync_enabled=False))) as client:
            self.assertEqual(client.get("/api/categories").status_code, 401)
            client.cookies.set(identity.SESSION_COOKIE, token)
            taxonomy = client.get("/api/categories").json()
            self.assertEqual(set(taxonomy), {"categories"})
            self.assertIn({"id": "other", "name": "기타", "minors": []}, taxonomy["categories"])
            body = {"major_id": "food", "minor_id": "dining"}
            self.assertEqual(client.put(f"/api/transactions/{outsider_tx}/category", json=body).status_code, 404)
            self.assertEqual(client.put(f"/api/transactions/{2 ** 63}/category", json=body).status_code, 422)
            endpoint = f"/api/transactions/{tx}/category"
            self.assertEqual(client.put(endpoint, json={**body, "major_id": "transport"}).status_code, 422)
            self.assertEqual(client.put(endpoint, json=body).json(),
                             {"transaction_id": tx, **body, "category_source": "manual"})
            major_only = {"major_id": "education", "minor_id": None}
            self.assertEqual(client.put(endpoint, json=major_only).json(),
                             {"transaction_id": tx, **major_only, "category_source": "manual"})
            body = {"major_id": None, "minor_id": None}
            self.assertEqual(client.put(endpoint, json=body).json(),
                             {"transaction_id": tx, **body, "category_source": "manual"})
            self.assertEqual(client.post("/api/categories/retry").status_code, 404)

    def test_unknown_unconfigured_rows_remain_distinct_from_other_and_resume_with_a_model(self):
        tx = self.transaction("모호한 이름")
        unavailable = Model()
        unavailable.available = False
        self.assertTrue(categories.process_category_job(self.db, unavailable))
        self.assertEqual(self.classification(tx), (None, None, "pending", "none"))
        self.assertFalse(categories.process_category_job(self.db, unavailable))
        model = Model(answer("other", None))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("other", None, "classified", "model"))

    def test_category_service_rejects_out_of_range_transaction_ids(self):
        for invalid in (0, 2**63):
            with self.subTest(transaction_id=invalid):
                with self.assertRaises(HTTPException) as error:
                    categories.set_manual_category(self.db, 1, "mock", invalid, "food", "cafe")
                self.assertEqual(error.exception.status_code, 422)

    def test_invalid_parent_is_an_error_while_supported_lower_confidence_keeps_the_category(self):
        first = self.transaction("이름 A")
        second = self.transaction("이름 B")
        model = Model(answer("transport", "cafe"), answer("food", "cafe", "low"))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(first), (None, None, "failed", "none"))
        self.assertEqual(self.classification(second), ("food", "cafe", "classified", "model"))
        with self.db.read() as conn:
            self.assertEqual(conn.execute("SELECT needs_review FROM transaction_categories WHERE transaction_id = ?",
                                          (second,)).fetchone()["needs_review"], 1)

    def test_local_evidence_keeps_the_most_specific_defensible_category(self):
        cases = (
            ("㈜스타벅스코리아 강남역점", "food", "cafe", "classified", "verified_merchant", 0),
            ("롯데하이마트 분당점", "shopping", "electronics", "classified", "verified_merchant", 0),
            ("쿠팡(주)", "shopping", None, "classified", "verified_merchant", 0),
            ("롯데백화점 의류매장", "shopping", "apparel", "classified", "merchant_description", 0),
            ("동네 동물병원", "leisure", "pets", "classified", "merchant_description", 0),
            ("KG이니시스 - 가상동 치과의원", "health", "dental", "classified", "merchant_description", 0),
            ("푸드네트워크", "food", None, "classified", "merchant_hint", 1),
            ("카페와 정육점", "food", None, "classified", "merchant_description", 0),
            ("한국 지방세납부", "other", None, "classified", "merchant_description", 0),
            ("토스페이먼츠(주)", None, None, "unidentifiable", "processor_only", 0),
            ("NHN KCP 온라인결제", None, None, "unidentifiable", "processor_only", 0),
            ("기업스마트", None, None, "pending", "model_unavailable", 0),
            ("***", None, None, "unidentifiable", "no_merchant_clue", 0),
        )
        gateway = Model()
        gateway.available = False
        for merchant, major, minor, state, reason_code, review in cases:
            with self.subTest(merchant=merchant):
                tx = self.transaction(merchant)
                self.assertTrue(categories.process_category_job(self.db, gateway))
                with self.db.read() as conn:
                    row = conn.execute("SELECT major_id, minor_id, state, reason_code, needs_review "
                                       "FROM transaction_categories WHERE transaction_id = ?", (tx,)).fetchone()
                self.assertEqual(tuple(row), (major, minor, state, reason_code, review))

    def test_model_accepts_a_defensible_major_and_distinguishes_no_evidence_from_error(self):
        first, second = self.transaction("두리카로"), self.transaction("바름별")
        model = Model(answer("shopping", None, "medium"),
                      answer(None, None, "low", "지출 목적을 알 수 있는 단서가 없어요."))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(first), ("shopping", None, "classified", "model"))
        self.assertEqual(self.classification(second), (None, None, "unidentifiable", "none"))

    def test_model_accepts_json_inside_an_optional_markdown_fence(self):
        for language in ("json", ""):
            with self.subTest(language=language):
                tx = self.transaction("두리카로")
                response = answer("food", "cafe")
                response["content"] = f" \n```{language}\n{response['content']}\n```\n "
                self.assertTrue(categories.process_category_job(self.db, Model(response)))
                self.assertEqual(self.classification(tx), ("food", "cafe", "classified", "model"))

    def test_model_rejects_prose_after_a_fenced_json_response(self):
        tx = self.transaction("두리카로")
        response = answer("food", "cafe")
        response["content"] = f"```json\n{response['content']}\n```\n추가 설명"
        self.assertTrue(categories.process_category_job(self.db, Model(response)))
        self.assertEqual(self.classification(tx), (None, None, "failed", "none"))

    def test_merchant_hints_classify_immediately_without_a_model_call(self):
        tx = self.transaction("푸드네트워크")
        model = Model(answer("shopping", "general"))
        self.assertEqual(categories.classify_rules_for_user(self.db, 1, "mock"), 1)
        self.assertFalse(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("food", None, "classified", "merchant"))
        with self.db.read() as conn:
            cause = conn.execute("SELECT reason_code FROM transaction_categories WHERE transaction_id = ?",
                                 (tx,)).fetchone()["reason_code"]
        self.assertEqual(cause, "merchant_hint")

    def test_worker_keeps_legacy_classified_transactions_out_of_the_model_queue(self):
        automated = self.transaction("모호한 거래 A")
        pending = self.transaction("모호한 거래 B")
        with self.db.write() as conn:
            conn.execute("INSERT INTO transaction_categories (transaction_id, merchant_key, major_id, minor_id, "
                         "source, state, classifier_version) VALUES (?, '모호한 거래 A', 'shopping', 'general', 'model', "
                         "'classified', 1)", (automated,))
            conn.execute("INSERT INTO transaction_categories (transaction_id, merchant_key, major_id, minor_id, "
                         "source, state, classifier_version) VALUES (?, '모호한 거래 B', NULL, NULL, 'none', "
                         "'review', 1)", (pending,))
        model = Model(answer("food", "cafe"))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(automated), ("shopping", "general", "classified", "model"))
        self.assertEqual(self.classification(pending), ("food", "cafe", "classified", "model"))
        self.assertFalse(categories.process_category_job(self.db, model))

    def test_schema_migration_preserves_legacy_categories_and_alias_reconciliation(self):
        manual = self.transaction("가상동 모빌리티")
        approved = self.transaction("가상동 모빌리티")
        unrecognized = self.transaction("가상결제")
        with self.db.write() as conn:
            conn.execute("DROP TRIGGER preserve_manual_category_on_alias")
            conn.execute("DROP TABLE transaction_categories")
            conn.execute("""CREATE TABLE transaction_categories (
                transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
                merchant_key TEXT NOT NULL, major_id TEXT, minor_id TEXT, source TEXT NOT NULL,
                reason TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending','classified','review','failed')),
                failure_count INTEGER DEFAULT 0, retry_at REAL, lease_token TEXT,
                lease_until REAL DEFAULT 0, updated_at REAL DEFAULT 0
            )""")
            conn.execute("""INSERT INTO transaction_categories
                (transaction_id, merchant_key, major_id, minor_id, source, reason, state)
                VALUES (?, '가상동 모빌리티', 'transport', 'taxi', 'manual', '지켜야 할 수정', 'classified'),
                       (?, '가상결제', NULL, NULL, 'none', 'AI 설정이 필요해요.', 'review')""", (manual, unrecognized))
            conn.execute("""CREATE TABLE transaction_private (
                transaction_id INTEGER PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
                note TEXT NOT NULL, tags TEXT NOT NULL
            )""")
            conn.execute("""CREATE TRIGGER preserve_transaction_private_on_alias
                AFTER INSERT ON transaction_aliases BEGIN
                    INSERT OR IGNORE INTO transaction_private
                    SELECT NEW.transaction_id, note, tags FROM transaction_private WHERE transaction_id = NEW.alias_id;
                END
            """)
            conn.execute("INSERT INTO transaction_private VALUES (?, '기존 메모', '[]')", (manual,))
        self.db.initialize(categories.SCHEMA)
        categories.migrate_categories(self.db)
        categories.migrate_categories(self.db)
        self.assertEqual(self.classification(manual), ("transport", "taxi", "classified", "manual"))
        with self.db.write() as conn:
            conn.execute("INSERT INTO transaction_aliases VALUES (?, ?)", (manual, approved))
            notes = conn.execute("SELECT transaction_id, note FROM transaction_private").fetchall()
            self.assertEqual([tuple(row) for row in notes], [(manual, "기존 메모")])
            conn.execute("DELETE FROM transactions WHERE id = ?", (manual,))
        self.assertEqual(self.classification(approved), ("transport", "taxi", "classified", "manual"))
        gateway = Model()
        gateway.available = False
        self.assertTrue(categories.process_category_job(self.db, gateway))
        self.assertEqual(self.classification(unrecognized), (None, None, "pending", "none"))

    def test_classification_preserves_a_short_sanitized_model_reason(self):
        tx = self.transaction("미확인결제")
        model = Model(answer("food", "cafe", reason="카페\u202e\n1234 - 5678 - 9012 - 3456 " + "설명 " * 80))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("food", "cafe", "classified", "model"))
        with self.db.read() as conn:
            reason = conn.execute(
                "SELECT reason FROM transaction_categories WHERE transaction_id = ?", (tx,),
            ).fetchone()["reason"]
        self.assertTrue(reason.startswith("카페 [번호 숨김] 설명"))
        self.assertLessEqual(len(reason), 120)

    def test_worker_claims_only_registered_cards_in_its_active_mode(self):
        unregistered = self.transaction("미확인결제")
        demo = self.transaction("미확인결제", user_id=2)
        with self.db.write() as conn:
            conn.execute("UPDATE cards SET registered = 0 WHERE id = 1")
            conn.execute("UPDATE cards SET mode = 'demo' WHERE id = 2")
        model = Model(answer("food", "cafe"))
        self.assertFalse(categories.process_category_job(self.db, model, mode="mock"))
        self.assertEqual(self.classification(unregistered), (None, None, "pending", "none"))
        self.assertEqual(self.classification(demo), (None, None, "pending", "none"))
        self.assertEqual(model.calls, [])
        self.assertTrue(categories.process_category_job(self.db, model, mode="demo"))
        self.assertEqual(self.classification(demo), ("food", "cafe", "classified", "model"))

    def test_unregistered_card_is_not_sent_to_a_second_model_call(self):
        tx = self.transaction("미확인결제")

        def unregister_during_completion():
            with self.db.write() as conn:
                conn.execute("UPDATE cards SET registered = 0 WHERE id = 1")
            return {
                "content": None, "tool_calls": [{"id": "call_1", "type": "function", "function": {
                    "name": "lookup_my_corrections", "arguments": "{}",
                }}],
            }

        model = Model(unregister_during_completion, answer("food", "cafe"))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), (None, None, "pending", "none"))
        self.assertEqual(len(model.calls), 1)
        with self.db.write() as conn:
            conn.execute("UPDATE cards SET registered = 1 WHERE id = 1")
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("food", "cafe", "classified", "model"))

    def test_manual_edits_do_not_create_merchant_rules_for_later_transactions(self):
        before = [self.transaction("스타벅스") for _ in range(2)]
        for tx in before:
            categories.set_manual_category(self.db, 1, "mock", tx, "giving", "gifts")
        same_user = self.transaction("스타벅스")
        other_user = self.transaction("스타벅스", user_id=2)
        model = Model()
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(same_user), ("food", "cafe", "classified", "merchant"))
        self.assertEqual(self.classification(other_user), ("food", "cafe", "classified", "merchant"))
        self.assertEqual(model.calls, [])

    def test_conflicting_corrections_do_not_settle_an_unknown_merchant(self):
        for major, minor in (("food", "cafe"), ("food", "cafe"), ("giving", "gifts")):
            tx = self.transaction("미확인결제")
            categories.set_manual_category(self.db, 1, "mock", tx, major, minor)
        tx = self.transaction("미확인결제")
        model = Model(answer(None, None, confidence="low"))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), (None, None, "unidentifiable", "none"))

    def test_manual_edit_wins_when_the_model_finishes_later(self):
        tx = self.transaction("모호한 이름")

        def edit_during_completion():
            categories.set_manual_category(self.db, 1, "mock", tx, "transport", "taxi")
            return answer("food", "cafe")

        model = Model(edit_during_completion)
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertFalse(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("transport", "taxi", "classified", "manual"))

    def test_manual_alias_merge_wins_when_the_model_finishes_later(self):
        surviving = self.transaction("모호한 이름")
        alias = self.transaction("모호한 이름")
        categories.set_manual_category(self.db, 1, "mock", alias, None, None)

        def merge_during_completion():
            with self.db.write() as conn:
                conn.execute("INSERT INTO transaction_aliases VALUES (?, ?)", (alias, surviving))
                conn.execute("DELETE FROM transactions WHERE id = ?", (alias,))
            return answer("food", "cafe")

        model = Model(merge_during_completion)
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertFalse(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(surviving), (None, None, "unidentifiable", "manual"))

    def test_manual_category_follows_a_reversal_when_sync_resolves_its_alias(self):
        old = self.transaction("택시")
        resolved = self.transaction("택시")
        categories.set_manual_category(self.db, 1, "mock", old, "transport", "taxi")
        with self.db.write() as conn:
            conn.execute("INSERT INTO transaction_aliases VALUES (?, ?)", (old, resolved))
            conn.execute("DELETE FROM transactions WHERE id = ?", (old,))
        self.assertEqual(self.classification(resolved), ("transport", "taxi", "classified", "manual"))
        categories.set_manual_category(self.db, 1, "mock", old, "other", None)
        self.assertEqual(self.classification(resolved), ("other", None, "classified", "manual"))

    def test_newer_reviewed_model_on_an_alias_cannot_replace_manual_category(self):
        alias = self.transaction("모호한 이름")
        surviving = self.transaction("모호한 이름")
        with self.db.write() as conn:
            conn.execute("""INSERT INTO transaction_categories
                (transaction_id, merchant_key, major_id, minor_id, source, state, updated_at, reviewed_at)
                VALUES (?, '모호한 이름', 'food', 'cafe', 'model', 'classified', 200, 200),
                       (?, '모호한 이름', 'transport', 'taxi', 'manual', 'classified', 100, 0)
            """, (alias, surviving))
            conn.execute("INSERT INTO transaction_aliases VALUES (?, ?)", (alias, surviving))
            conn.execute("DELETE FROM transactions WHERE id = ?", (alias,))

        self.assertEqual(self.classification(surviving), ("transport", "taxi", "classified", "manual"))

    def test_model_tool_receives_only_current_users_category_corrections_and_minimal_purchase_data(self):
        same_user = self.transaction("미확인결제")
        other_user = self.transaction("미확인결제", user_id=2)
        tx = self.transaction("미확인결제")
        categories.set_manual_category(self.db, 1, "mock", same_user, "food", "cafe")
        categories.set_manual_category(self.db, 2, "mock", other_user, "finance", "card_fees")
        model = Model({
            "content": None, "tool_calls": [{
                "id": "call_1", "type": "function",
                "function": {"name": "lookup_my_corrections", "arguments": "```json\n{}\n```"},
            }],
        }, answer("food", "cafe"))

        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("food", "cafe", "classified", "model"))
        first_prompt = json.loads(model.calls[0][0][-1]["content"])
        self.assertEqual(first_prompt, {"merchant": "미확인결제", "kind": "purchase"})
        self.assertEqual(model.calls[1][0][-2]["tool_calls"][0]["function"]["arguments"], "{}")
        tool_response = json.loads(model.calls[1][0][-1]["content"])
        self.assertEqual(tool_response, [{"major_id": "food", "minor_id": "cafe", "count": 1}])

    def test_unknown_tool_and_extra_arguments_do_not_query_private_rows(self):
        tx = self.transaction("미확인결제")
        model = Model({
            "content": None, "tool_calls": [{
                "id": "call_1", "type": "function",
                "function": {"name": "lookup_my_corrections", "arguments": '```json\n{"user_id":2}\n```'},
            }],
        })
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), (None, None, "failed", "none"))
        self.assertEqual(len(model.calls), 1)

    def test_failed_model_call_backs_off_and_retries_automatically(self):
        tx = self.transaction("모호한 이름")
        model = Model(GatewayError("provider detail should stay private"), answer("food", "cafe"))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), (None, None, "failed", "none"))
        self.assertFalse(categories.process_category_job(self.db, model))
        with self.db.write() as conn:
            conn.execute("UPDATE transaction_categories SET retry_at = ? WHERE transaction_id = ?", (0, tx))
        self.assertTrue(categories.process_category_job(self.db, model))
        self.assertEqual(self.classification(tx), ("food", "cafe", "classified", "model"))


class GatewayTest(unittest.TestCase):
    def setUp(self):
        self.settings = replace(Settings(), letsur_api_key="fake-secret", letsur_model="model-code")

    def test_uses_configured_model_and_returns_only_assistant_content_and_tool_calls(self):
        request = httpx.Request("POST", "https://gw.letsur.ai/v1/chat/completions")
        tool = {"id": "call_1", "type": "function", "function": {"name": "lookup", "arguments": "{}"}}
        response = httpx.Response(200, request=request, json={"choices": [{"message": {
            "role": "assistant", "content": None, "tool_calls": [tool],
        }}], "internal_provider": "not returned"})
        gateway = LetsurGateway.from_settings(self.settings)

        with patch("ledger.assistant_gateway.httpx.post", return_value=response) as outgoing:
            result = gateway.complete([{"role": "user", "content": "synthetic"}],
                                      tools=[{"type": "function", "function": {"name": "lookup"}}])

        self.assertEqual(result, {"content": None, "tool_calls": [tool]})
        self.assertEqual(outgoing.call_args.args, ("https://gw.letsur.ai/v1/chat/completions",))
        self.assertEqual(outgoing.call_args.kwargs["headers"]["Authorization"], "Bearer fake-secret")
        self.assertEqual(outgoing.call_args.kwargs["json"]["model"], "model-code")
        self.assertFalse(outgoing.call_args.kwargs["follow_redirects"])
        self.assertNotIn("fake-secret", repr(gateway))
        self.assertNotIn("fake-secret", repr(self.settings))

    def test_without_credentials_no_request_leaves_the_process(self):
        gateway = LetsurGateway.from_settings(Settings())
        self.assertFalse(gateway.available)
        with patch("ledger.assistant_gateway.httpx.post") as outgoing:
            with self.assertRaises(GatewayError):
                gateway.complete([])
        outgoing.assert_not_called()


class LetsurChatSettingsTest(unittest.TestCase):
    def test_validate_enforces_chat_timeout_and_tool_call_bounds(self):
        for timeout, calls in ((10, 1), (300, 50)):
            Settings(letsur_chat_timeout_seconds=timeout, letsur_chat_max_tool_calls=calls).validate()

        for name, values in (
            ("LETSUR_CHAT_TIMEOUT_SECONDS", {"letsur_chat_timeout_seconds": 9}),
            ("LETSUR_CHAT_TIMEOUT_SECONDS", {"letsur_chat_timeout_seconds": 301}),
            ("LETSUR_CHAT_MAX_TOOL_CALLS", {"letsur_chat_max_tool_calls": 0}),
            ("LETSUR_CHAT_MAX_TOOL_CALLS", {"letsur_chat_max_tool_calls": 51}),
        ):
            with self.subTest(values=values), self.assertRaisesRegex(ValueError, name):
                Settings(**values).validate()
