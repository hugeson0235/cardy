import json
import sqlite3
import unittest

from fastapi import HTTPException

from ledger.filters import describe_sharing, draft_locally, interpret_sharing, matches_filter, owned_cards, plan_sharing, validate_filter


class ModelReply:
    available = True

    def __init__(self, result):
        self.result = result

    def complete(self, messages):
        return {"content": json.dumps(self.result), "tool_calls": []}


class FiltersTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript("""
            CREATE TABLE cards(id INTEGER, user_id INTEGER, label TEXT, issuer TEXT, registered INTEGER,
              masked_number TEXT DEFAULT '');
            CREATE TABLE transactions(id INTEGER, user_id INTEGER, card_id INTEGER, merchant TEXT);
            CREATE TABLE transaction_aliases(alias_id INTEGER, transaction_id INTEGER);
            INSERT INTO cards(id, user_id, label, issuer, registered)
              VALUES (1, 1, '삼성 iD', '0303', 1), (2, 1, '신한 체크', '0306', 1),
              (3, 2, '삼성 iD', '0303', 1), (4, 1, '농협', '0304', 0);
            INSERT INTO transactions VALUES (17, 1, 1, '스타벅스 코리아'), (21, 1, 2, '스타벅스 코리아'),
              (22, 1, 2, '서울교통공사'), (37, 2, 3, '다른 사용자의 카페');
            INSERT INTO transaction_aliases VALUES (33, 17), (38, 37);
        """)
        self.addCleanup(self.conn.close)

    def test_nested_natural_request_preserves_alternatives(self):
        tree = draft_locally(self.conn, 1, "삼성카드의 일시불 또는 신한카드의 할부만 공유해 줘")
        self.assertTrue(matches_filter(tree, dict(id=17, card_id=1, kind="purchase", status="approved")))
        self.assertTrue(matches_filter(tree, dict(id=22, card_id=2, kind="installment", status="approved")))
        self.assertFalse(matches_filter(tree, dict(id=22, card_id=2, kind="purchase", status="approved")))

    def test_ambiguous_disjunction_does_not_assume_an_unrestricted_second_branch(self):
        with self.assertRaises(HTTPException) as raised:
            draft_locally(self.conn, 1, "삼성카드의 일시불 또는 할부만 공유해 줘")
        self.assertIn("카드", raised.exception.detail)
        transaction = dict(id=17, card_id=2, kind="installment", status="approved")
        scoped = draft_locally(self.conn, 1, "삼성카드 그리고 (일시불 또는 할부)만 공유해 줘")
        separate = draft_locally(self.conn, 1, "(삼성카드의 일시불) 또는 할부만 공유해 줘")
        self.assertFalse(matches_filter(scoped, transaction))
        self.assertTrue(matches_filter(separate, transaction))

    def test_model_can_normalize_equivalent_alternatives(self):
        combined = {"field": "type", "values": ["canceled", "approved"]}
        result = interpret_sharing("승인 또는 취소 거래만 공유", owned_cards(self.conn, 1, None),
                                   ModelReply({"status": "ready", "filter": combined}))
        self.assertEqual(result, combined)

    def test_model_cannot_substitute_registered_cards_for_future_transactions(self):
        narrower = {
            "op": "and", "children": [
                {"field": "card", "values": [1, 2]}, {"field": "type", "values": ["installment"]},
            ],
        }
        result = interpret_sharing("할부 거래만 공유", owned_cards(self.conn, 1, None),
                                   ModelReply({"status": "ready", "filter": narrower}))
        self.assertTrue(matches_filter(result, {"card_id": 80, "kind": "installment", "status": "approved"}))

    def test_model_cannot_switch_and_to_or_while_retaining_same_conditions(self):
        broadened = {
            "op": "or", "children": [
                {"field": "card", "values": [1]}, {"field": "type", "values": ["installment"]},
            ],
        }
        result = interpret_sharing("삼성카드의 할부만 공유", owned_cards(self.conn, 1, None),
                                   ModelReply({"status": "ready", "filter": broadened}))
        self.assertFalse(matches_filter(result, {"card_id": 80, "kind": "installment", "status": "approved"}))
        self.assertFalse(matches_filter(result, {"card_id": 1, "kind": "purchase", "status": "approved"}))

    def test_model_can_refine_unsupported_scope_clarification(self):
        with self.assertRaises(HTTPException) as error:
            interpret_sharing("맛집에서 결제한 것만 공유", owned_cards(self.conn, 1, None),
                              ModelReply({"status": "clarify", "reason": "category"}))
        self.assertIn("카테고리", error.exception.detail)

    def test_new_issuer_names_select_owned_registered_cards(self):
        self.conn.executemany("INSERT INTO cards(id, user_id, label, issuer, registered) VALUES (?, ?, ?, ?, ?)", [
            (5, 1, "현대 ZERO", "0302", 1), (6, 1, "현대 M", "0302", 1),
            (7, 1, "현대 X", "0302", 0), (8, 2, "현대 Z", "0302", 1),
            (9, 1, "다모아 체크", "0002", 1), (10, 1, "다담", "0301", 1),
        ])
        for prompt, expected in (
            ("현대카드 전체만 공유", [5, 6]),
            ("산업은행 카드의 거래만 공유", [9]),
            ("ＫＢ 국민카드 거래만 공유", [10]),
        ):
            with self.subTest(prompt=prompt):
                self.assertEqual(draft_locally(self.conn, 1, prompt), {"field": "card", "values": expected})

    def test_new_requests_require_clarification_for_unsupported_scopes(self):
        for prompt, detail in (
            ("삼성카드로 쓴 스타벅스 결제만 공유", "가맹점"),
            ("거래 #17번만 공유", "개별 거래"),
            ("삼성카드의 식비만 공유", "카테고리"),
            ("우리 동네 카페 거래만 공유", "카테고리"),
        ):
            with self.subTest(prompt=prompt), self.assertRaises(HTTPException) as raised:
                draft_locally(self.conn, 1, prompt)
            self.assertIn(detail, raised.exception.detail)

    def test_ambiguous_issuer_needs_a_card_label_or_four_digits(self):
        self.conn.execute("UPDATE cards SET masked_number = '•••• 1111' WHERE id = 2")
        self.conn.execute("INSERT INTO cards VALUES (5, 1, '신한 Deep', '0306', 1, '•••• 2222')")
        with self.assertRaises(HTTPException) as raised:
            draft_locally(self.conn, 1, "신한카드 거래 중 할부만 공유")
        self.assertIn("여러 장", raised.exception.detail)
        self.assertEqual(draft_locally(self.conn, 1, "신한카드 끝자리 2222 거래만 공유"),
                         {"field": "card", "values": [5]})
        self.assertEqual(draft_locally(self.conn, 1, "신한 Deep의 할부만 보고 싶어요"), {
            "op": "and", "children": [{"field": "card", "values": [5]}, {"field": "type", "values": ["installment"]}]
        })

    def test_bad_criteria_cannot_be_normalized_to_a_broader_share(self):
        for prompt in ("삼성카드 5만원 이상", "삼성카드를 제외하고 공유", "모두 공개하지 마", "삼성카드 또는",
                       "전체 또는 할부", "알 수 없는 가맹점과 신한카드", "삼성카드농협", "무슨 일이 있어도 모든 거래"):
            with self.subTest(prompt=prompt), self.assertRaises(HTTPException):
                draft_locally(self.conn, 1, prompt)
        for tree in ({"field": "card", "values": [3]}, {"field": "card", "values": [4]},
                     {"field": "transaction", "values": [37]}, {"field": "card", "values": [True]},
                     {"op": "or", "children": []}, {"op": "all", "extra": True}):
            with self.subTest(tree=tree), self.assertRaises(HTTPException):
                validate_filter(self.conn, 1, tree)

    def test_all_must_be_explicit(self):
        self.assertEqual(draft_locally(self.conn, 1, "모든 거래를 공유해 주세요"), {"op": "all"})
        self.assertFalse(matches_filter(None, dict(id=17, card_id=1, kind="purchase", status="approved")))

    def test_reconciled_refund_keeps_the_original_share_selection(self):
        tree = validate_filter(self.conn, 1, {"field": "transaction", "values": [33]})
        self.assertTrue(matches_filter(tree, {"id": 17, "aliases": [33]}))
        self.assertFalse(matches_filter(tree, {"id": 22, "aliases": []}))
        with self.assertRaises(HTTPException):
            validate_filter(self.conn, 1, {"field": "transaction", "values": [38]})

    def test_unknown_category_never_matches_a_negated_category(self):
        tree = {"op": "not", "child": {"field": "minor", "values": ["cafe"]}}
        self.assertFalse(matches_filter(tree, {"category_state": "pending"}))
        self.assertFalse(matches_filter(tree, {"major_id": "food", "minor_id": None}))
        self.assertFalse(matches_filter(tree, {"minor_id": "cafe"}))
        self.assertTrue(matches_filter(tree, {"minor_id": "dining"}))

    def test_nested_rules_observe_real_merchant_amount_date_and_weekday(self):
        tree = {"op": "and", "children": [
            {"op": "or", "children": [{"field": "major", "values": ["food"]},
                                      {"field": "merchant", "comparison": "contains", "values": ["스타벅스"]}]},
            {"op": "not", "child": {"field": "amount", "comparison": "lt", "value": 3000, "currency": "KRW"}},
            {"field": "date", "comparison": "gte", "value": "2026-11-01"},
            {"field": "weekday", "values": [6, 7]},
        ]}
        row = {"merchant": "스타벅스 코리아", "amount_minor": 5300, "currency": "KRW", "occurred_on": "2026-11-28"}
        self.assertTrue(matches_filter(tree, row))
        self.assertFalse(matches_filter(tree, {**row, "currency": "USD"}))
        self.assertFalse(matches_filter(tree, {**row, "occurred_on": "2026-11-30"}))
        self.assertFalse(matches_filter(tree, {**row, "amount_minor": 2900}))

    def test_model_can_propose_capability_limited_rules_with_assumptions(self):
        tree = {"op": "not", "child": {"field": "merchant", "comparison": "contains", "values": ["스타벅스"]}}
        plan = plan_sharing("스타벅스를 빼고 공유해 줘", owned_cards(self.conn, 1, None),
                            ModelReply({"status": "ready", "filter": tree, "assumptions": []}))
        self.assertFalse(matches_filter(plan.tree, {"merchant": "스타벅스 코리아"}))
        self.assertTrue(matches_filter(plan.tree, {"merchant": "투썸플레이스"}))

    def test_relationship_request_uses_a_category_proxy_without_guessing_the_person(self):
        plan = plan_sharing("커플 관련된 거래를 자동으로 판단해서 공유해줘", [], None)
        self.assertTrue(plan.assumptions)
        self.assertTrue(matches_filter(plan.tree, {"minor_id": "dining"}))
        self.assertFalse(matches_filter(plan.tree, {"major_id": "food", "minor_id": "groceries"}))
        self.assertFalse(matches_filter(plan.tree, {"category_state": "pending"}))

    def test_followup_can_exclude_a_category_and_limit_weekdays_offline(self):
        first = plan_sharing("커플 관련된 거래를 자동으로 판단해서 공유해줘", [])
        refined = plan_sharing("카페는 빼고 주말 거래만 공유해 줘", [], previous=first.tree)
        weekend = {"occurred_on": "2026-11-28", "minor_id": "dining"}
        self.assertTrue(matches_filter(refined.tree, weekend))
        self.assertFalse(matches_filter(refined.tree, {**weekend, "occurred_on": "2026-11-30"}))
        self.assertFalse(matches_filter(refined.tree, {**weekend, "minor_id": "cafe"}))

    def test_korean_category_noun_list_refines_the_proxy_without_losing_not_or_weekends(self):
        initial = plan_sharing("커플 관련된 거래를 자동으로 판단해서 공유해줘", [])
        rule = plan_sharing("영화는 빼고 주말 외식과 카페만", [], previous=initial.tree).tree
        choices = (
            ("2026-11-28", "dining", True), ("2026-11-29", "cafe", True),
            ("2026-11-27", "dining", False), ("2026-11-28", "performances", False),
            ("2026-11-29", None, False),
        )
        for day, category, expected in choices:
            with self.subTest(day=day, category=category):
                self.assertEqual(matches_filter(rule, {"occurred_on": day, "minor_id": category}), expected)

    def test_amount_summary_uses_major_currency_units_for_the_review(self):
        scope = plan_sharing("12.50 USD 이상", []).tree
        self.assertEqual(describe_sharing(scope, []), "결제 금액 12.50 USD 이상")
        self.assertTrue(matches_filter(scope, {"amount_minor": 1250, "currency": "USD"}))

    def test_model_cannot_activate_or_propose_unlimited_or_unknown_rules(self):
        for invalid in ({"op": "all"}, {"op": "not", "child": {"op": "all"}},
                        {"field": "transaction", "values": [17]}, {"field": "minor", "values": ["invented"]},
                        {"field": "card", "values": [3]}, {"field": "weekday", "values": [0]}):
            with self.subTest(invalid=invalid), self.assertRaises(HTTPException):
                plan_sharing("새로운 개인 조건을 생각해 줘", owned_cards(self.conn, 1, None),
                             ModelReply({"status": "ready", "filter": invalid, "assumptions": []}))
