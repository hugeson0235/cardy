from datetime import UTC, datetime
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from test_groups import create_group, invite, redeem, register, share_transactions


PERSONAL = "/api/dashboard/personal"


async def idle_worker(_db, _gateway, stopped, *, mode):
    await stopped.wait()


class DashboardApiTests(unittest.TestCase):
    def setUp(self):
        from ledger.config import Settings
        from ledger.main import create_app

        directory = self.enterContext(TemporaryDirectory())
        app = create_app(Settings(db_path=Path(directory) / "dashboard.sqlite3", sync_enabled=False))
        self.enterContext(patch("ledger.categories.category_worker", idle_worker))
        self.client = self.enterContext(TestClient(app))
        self.guest = TestClient(app)
        self.addCleanup(self.guest.close)
        self.db = app.state.db
        self.owner = register(self.client, "dashboard-owner@example.com", "소유자")
        # September 10 in Seoul, still September 9 in UTC.
        app.state.card_service.clock = lambda: datetime(2026, 9, 9, 15, 15, tzinfo=UTC)

    def card(self, owner=None, *, mode="mock", registered=1, label="개인 카드"):
        owner = owner or self.owner
        with self.db.write() as connection:
            return connection.execute(
                """INSERT INTO cards (user_id, mode, issuer, label, masked_number,
                                       source_key, source_number, duplicate_index, registered)
                   VALUES (?, ?, '0304', ?, '•••• 1234', ?, X'01', 0, ?)""",
                (owner["id"], mode, label, label, registered),
            ).lastrowid

    def transaction(self, card, day, net, *, owner=None, currency="KRW", estimated=False,
                    kind="purchase", status="approved", merchant="동네 상점"):
        owner = owner or self.owner
        with self.db.write() as connection:
            return connection.execute(
                """INSERT INTO transactions (user_id, card_id, occurred_on, occurred_at, merchant,
                     currency, amount_minor, net_minor, status, kind, net_estimated, fingerprint,
                     occurrence, approval_key, snapshot_net, snapshot_status)
                   VALUES (?, ?, ?, '10:10:00', ?, ?, 10000, ?, ?, ?, ?, ?, 0, '', ?, ?)""",
                (owner["id"], card, day, merchant, currency, net, status, kind, int(estimated),
                 f"{day}|{merchant}|{net}", net, status),
            ).lastrowid

    def dashboard(self, client=None, url=PERSONAL, **query):
        client = client or self.client
        response = client.get(url, params=query)
        assert response.status_code == 200, response.text
        return response.json()

    def existing_filter(self, group_id, user, tree, mode="mock"):
        with self.db.write() as connection:
            connection.execute(
                "UPDATE group_members SET filter_mode = ?, filter_json = ? WHERE group_id = ? AND user_id = ?",
                (mode, json.dumps(tree), group_id, user["id"]),
            )

    def test_personal_currency_net_and_filters_drive_every_view(self):
        card = self.card()
        selected = self.transaction(card, "2026-09-10", 8000, estimated=True, status="partially_canceled")
        self.transaction(card, "2026-09-10", 0, status="canceled")
        self.transaction(card, "2026-09-02", 500, currency="USD")
        self.transaction(card, "2026-09-11", 100)
        self.transaction(card, "2026-08-10", 4000, status="partially_canceled")
        self.transaction(card, "2026-08-11", 9000)
        wrong_mode = self.card(mode="sandbox")
        unregistered = self.card(registered=0, label="미등록 카드")
        self.transaction(wrong_mode, "2026-09-10", 200)
        self.transaction(unregistered, "2026-09-10", 300)

        dashboard = self.dashboard(limit=1)
        krw = {"currency": "KRW", "net_minor": 8000, "estimated_count": 1, "count": 2}
        usd = {"currency": "USD", "net_minor": 500, "estimated_count": 0, "count": 1}
        assert dashboard["month"] == "2026-09"
        assert dashboard["today"] == "2026-09-10"
        assert dashboard["period"] == {"from": "2026-09-01", "to": "2026-09-10"}
        assert dashboard["comparison_period"] == {"from": "2026-08-01", "to": "2026-08-10"}
        assert dashboard["totals"] == [krw, usd]
        assert dashboard["previous_totals"] == [{"currency": "KRW", "net_minor": 4000, "estimated_count": 0, "count": 1}]
        assert dashboard["total"] == dashboard["review_count"] == 3
        assert dashboard["categories"] == [{"major_id": None, "minor_id": None, "totals": [krw, usd]}]
        assert dashboard["daily"][9] == {"date": "2026-09-10", "totals": [krw]}
        assert dashboard["daily"][1] == {"date": "2026-09-02", "totals": [usd]}
        assert dashboard["daily"][10] == {"date": "2026-09-11", "totals": []}
        assert len(dashboard["transactions"]) == 1
        assert [row["id"] for row in dashboard["cards"]] == [card]

        detail = self.dashboard(day="2026-09-10", type="partially_canceled", card_id=card,
                                q="동네", review_only=True, major_id="unclassified", currency="KRW")
        only_estimate = {**krw, "count": 1}
        assert detail["total"] == 1
        assert detail["totals"] == [only_estimate]
        assert detail["categories"][0]["totals"] == [only_estimate]
        assert detail["daily"][9]["totals"] == [only_estimate]
        transaction, = detail["transactions"]
        assert transaction["id"] == selected
        assert transaction["net_estimated"] is True
        assert transaction["category"]["state"] == "pending"
        assert self.dashboard(q="%")["total"] == 0
        assert self.dashboard(offset=3)["transactions"] == []
        assert self.client.get(PERSONAL, params={"day": "2026-09-10", "from": "2026-09-01"}).status_code == 422
        assert self.client.get(PERSONAL, params={"day": "0"}).status_code == 422

    def test_largest_changes_preserve_comparable_dates_currencies_and_category(self):
        card = self.card()
        for day, net, code, major, minor in (
            ("2026-09-03", 24000, "KRW", "food", "cafe"),
            ("2026-08-03", 12000, "KRW", "food", "dining"),
            ("2026-08-10", 40000, "KRW", "leisure", "travel"),
            ("2026-08-11", 900000, "KRW", "food", "dining"),
            ("2026-09-08", 300, "JPY", "food", "cafe"),
        ):
            transaction_id = self.transaction(card, day, net, currency=code)
            assert self.client.put(f"/api/transactions/{transaction_id}/category",
                                   json={"major_id": major, "minor_id": minor}).status_code == 200
        assert self.dashboard()["category_changes"] == [
            {"major_id": "food", "currency": "JPY", "current_minor": 300, "previous_minor": 0, "delta_minor": 300},
            {"major_id": "leisure", "currency": "KRW", "current_minor": 0, "previous_minor": 40000, "delta_minor": -40000},
            {"major_id": "food", "currency": "KRW", "current_minor": 24000, "previous_minor": 12000, "delta_minor": 12000},
        ]
        assert [row["major_id"] for row in self.dashboard(major_id="food")["category_changes"]] == ["food", "food"]

    def test_search_can_include_preceding_two_months_keeping_card_and_end_date(self):
        card = self.card()
        second = self.card(label="다른 카드")
        self.transaction(card, "2026-06-30", 100, merchant="스타벅스")
        first_match = self.transaction(card, "2026-07-01", 200, merchant="스타벅스")
        later_match = self.transaction(card, "2026-08-31", 500, merchant="스타벅스")
        self.transaction(second, "2026-09-03", 900, merchant="스타벅스")
        self.transaction(card, "2026-09-11", 1000, merchant="스타벅스")
        self.transaction(card, "2026-08-28", 80, merchant="다른 가맹점")

        assert self.dashboard(card_id=card, q="스타벅스")["total"] == 0
        recent = self.dashboard(card_id=card, q="스타벅스", search_months=3)
        assert recent["period"] == {"from": "2026-07-01", "to": "2026-09-10"}
        assert [row["id"] for row in recent["transactions"]] == [later_match, first_match]
        assert recent["totals"][0]["net_minor"] == 700
        assert recent["previous_totals"] == recent["category_changes"] == []
        assert self.client.get(PERSONAL, params={"search_months": 3}).status_code == 422

    def test_historical_months_compare_complete_months_and_future_is_empty(self):
        card = self.card()
        self.transaction(card, "2026-07-31", 500)
        self.transaction(card, "2026-06-30", 100)
        self.transaction(card, "2026-10-01", 1000)
        historical = self.dashboard(month="2026-07")
        assert historical["period"] == {"from": "2026-07-01", "to": "2026-07-31"}
        assert historical["comparison_period"] == {"from": "2026-06-01", "to": "2026-06-30"}
        assert historical["totals"][0]["net_minor"] == 500
        assert historical["previous_totals"][0]["net_minor"] == 100
        ranged = self.dashboard(month="2026-07", **{"from": "2026-07-30", "to": "2026-07-31"})
        assert ranged["period"] == {"from": "2026-07-30", "to": "2026-07-31"}
        assert ranged["comparison_period"] == {"from": "2026-06-30", "to": "2026-06-30"}
        future = self.dashboard(month="2026-10")
        assert future["total"] == 0
        assert future["totals"] == future["previous_totals"] == []
        assert len(future["daily"]) == 31
        assert all(not day["totals"] for day in future["daily"])

    def test_day_without_an_explicit_month_can_find_historical_transactions(self):
        card = self.card()
        scoped = self.transaction(card, "2026-08-24", 120000)
        self.transaction(card, "2026-09-02", 2000)
        result = self.dashboard(day="2026-08-24")
        assert result["month"] == "2026-08"
        assert result["period"] == {"from": "2026-08-24", "to": "2026-08-24"}
        assert [row["id"] for row in result["transactions"]] == [scoped]

    def test_category_and_review_filters_follow_the_saved_classification(self):
        card = self.card()
        cafe = self.transaction(card, "2026-09-04", 1000, merchant="커피숍")
        groceries = self.transaction(card, "2026-09-04", 2000, merchant="마트")
        other = self.transaction(card, "2026-09-06", 1000, merchant="기타")
        pending = self.transaction(card, "2026-09-05", 2000, merchant="분류 대기")
        for transaction_id, major, minor in ((cafe, "food", "cafe"), (groceries, "food", "groceries"),
                                             (other, "other", None)):
            response = self.client.put(f"/api/transactions/{transaction_id}/category",
                                       json={"major_id": major, "minor_id": minor})
            assert response.status_code == 200, response.text
        dashboard = self.dashboard()
        assert dashboard["review_count"] == 1
        assert [(entry["major_id"], entry["minor_id"]) for entry in dashboard["categories"]] == [
            (None, None), ("food", "cafe"), ("food", "groceries"), ("other", None),
        ]
        food = self.dashboard(major_id="food")
        assert food["total"] == 2
        assert food["daily"][3]["totals"][0]["net_minor"] == food["totals"][0]["net_minor"] == 3000
        filtered = self.dashboard(minor_id="cafe", review=False)
        transaction, = filtered["transactions"]
        assert transaction["id"] == cafe
        assert transaction["category"]["source"] == "manual"
        assert transaction["category"]["state"] == "classified"
        assert self.dashboard(review_only=True)["transactions"][0]["id"] == pending

    def test_classification_counts_match_review_and_pending_drilldowns(self):
        card = self.card()
        suggestion = self.transaction(card, "2026-09-04", 1000, merchant="카페")
        waiting = self.transaction(card, "2026-09-04", 2000, merchant="동네 상점")
        queued = self.transaction(card, "2026-09-05", 2500, merchant="새로 가져온 내역")
        unknown = self.transaction(card, "2026-09-06", 3000, merchant="결제대행")
        with self.db.write() as connection:
            connection.executemany(
                """INSERT INTO transaction_categories (transaction_id, major_id, source, state,
                   needs_review, reason_code, classifier_version, merchant_key) VALUES (?, ?, ?, ?, ?, ?, 2, 'fixture')""",
                [(suggestion, "food", "model", "classified", 1, "model_evidence"),
                 (waiting, None, "none", "pending", 0, "model_unavailable"),
                 (unknown, None, "none", "unidentifiable", 0, "processor_only")],
            )

        counts = self.dashboard()["classification"]
        assert counts == {"pending": 2, "processing": 1, "failed": 0, "unidentifiable": 1, "needs_review": 1}
        assert [row["id"] for row in self.dashboard(needs_review=True)["transactions"]] == [suggestion]
        assert [row["id"] for row in self.dashboard(category_state="pending")["transactions"]] == [queued, waiting]

    def test_group_category_and_day_totals_use_shared_amounts_by_member(self):
        guest = register(self.guest, "intersection@example.com", "친구")
        group_id = create_group(self.client)
        assert redeem(self.guest, invite(self.client, group_id, guest["email"])["token"]).status_code == 200
        mine = self.card()
        theirs = self.card(guest, label="친구 카드")
        owner_tx = self.transaction(mine, "2026-09-05", 10200, status="partially_canceled")
        guest_tx = self.transaction(theirs, "2026-09-05", 5500, owner=guest)
        visible = self.transaction(theirs, "2026-09-06", 1000, kind="installment", owner=guest)
        hidden = self.transaction(mine, "2026-09-05", 9999, kind="installment", merchant="비공개 거래")
        for client, transaction_id, minor in ((self.client, owner_tx, "dining"), (self.guest, guest_tx, "cafe")):
            assert client.put(f"/api/transactions/{transaction_id}/category",
                              json={"major_id": "food", "minor_id": minor}).status_code == 200
        self.existing_filter(group_id, self.owner, {"field": "type", "values": ["purchase"]})
        self.existing_filter(group_id, guest, {"op": "all"})

        url = f"/api/dashboard/groups/{group_id}"
        dashboard = self.dashboard(url=url)
        food = [entry for entry in dashboard["categories"] if entry["major_id"] == "food"]
        assert {entry["members"][0]["member_id"]: entry["members"][0]["totals"][0]["net_minor"]
                for entry in food} == {self.owner["id"]: 10200, guest["id"]: 5500}
        day = dashboard["daily"][4]
        assert {entry["member_id"]: entry["totals"][0]["net_minor"] for entry in day["members"]} == {
            self.owner["id"]: 10200, guest["id"]: 5500,
        }
        narrow = self.dashboard(url=url, day="2026-09-05", member_id=guest["id"], major_id="food")
        assert [entry["id"] for entry in narrow["transactions"]] == [guest_tx]
        assert narrow["daily"][4]["totals"] == narrow["totals"] == narrow["categories"][0]["totals"]
        assert self.client.get(f"{url}/transactions/{guest_tx}").json()["transaction"]["owner_id"] == guest["id"]
        assert self.client.get(f"{url}/transactions/{hidden}").status_code == 404
        assert self.guest.get(f"{PERSONAL}/transactions/{owner_tx}").status_code == 404
        assert self.guest.get(f"{PERSONAL}/transactions/{visible}").status_code == 200

    def test_group_all_views_use_active_members_filters_and_reconciled_aliases(self):
        guest = register(self.guest, "dashboard-guest@example.com", "동거인")
        group_id = create_group(self.client)
        url = f"/api/dashboard/groups/{group_id}"
        group = f"/api/groups/{group_id}"
        assert TestClient(self.client.app).get(url).status_code == 401
        assert self.guest.get(url).status_code == 404
        assert redeem(self.guest, invite(self.client, group_id, guest["email"])["token"]).status_code == 200
        mine = self.card()
        theirs = self.card(guest)
        allowed = self.transaction(mine, "2026-09-06", 100, kind="installment")
        self.transaction(mine, "2026-09-06", 500)
        guest_selected = self.transaction(theirs, "2026-09-02", 200, owner=guest)
        guest_canonical = self.transaction(theirs, "2026-09-07", 300, owner=guest, estimated=True)
        self.transaction(theirs, "2026-08-04", 400, owner=guest)
        self.existing_filter(group_id, self.owner, {"op": "and", "children": [
            {"field": "card", "values": [mine]}, {"field": "type", "values": ["installment"]},
        ]})
        self.existing_filter(group_id, guest, {
            "field": "transaction", "values": [guest_selected],
        })
        with self.db.write() as connection:
            connection.execute("DELETE FROM transactions WHERE id = ?", (guest_selected,))
            connection.execute("INSERT INTO transaction_aliases VALUES (?, ?)", (guest_selected, guest_canonical))

        dashboard = self.dashboard(self.guest, url)
        total = {"currency": "KRW", "net_minor": 400, "estimated_count": 1, "count": 2}
        assert [row["id"] for row in dashboard["transactions"]] == [guest_canonical, allowed]
        assert [row["owner_name"] for row in dashboard["transactions"]] == ["동거인", "소유자"]
        assert dashboard["totals"] == dashboard["categories"][0]["totals"] == [total]
        assert dashboard["total"] == dashboard["review_count"] == 2
        assert dashboard["previous_totals"] == []
        assert [(member["id"], member["totals"][0]["net_minor"]) for member in dashboard["members"]] == [
            (self.owner["id"], 100), (guest["id"], 300),
        ]
        assert all("email" not in member for member in dashboard["members"])
        assert dashboard["daily"][6]["totals"][0]["net_minor"] == 300
        assert self.dashboard(self.guest, url, member_id=self.owner["id"])["totals"][0]["net_minor"] == 100

        assert self.guest.delete(f"{group}/filter").status_code == 200
        assert self.dashboard(self.guest, url)["total"] == 1
        self.existing_filter(group_id, guest, {"op": "all"}, mode="sandbox")
        assert self.dashboard(self.guest, url)["total"] == 1
        assert self.dashboard(self.guest, url)["previous_totals"] == []
        share_transactions(self.guest, group, "모든 거래를 공유해 주세요")
        assert self.dashboard(self.guest, url)["previous_totals"][0]["net_minor"] == 400
        assert self.client.delete(f"{group}/members/{guest['id']}").status_code == 200
        assert self.guest.get(url).status_code == 404
        dashboard = self.dashboard(url=url)
        assert dashboard["total"] == 1
        assert dashboard["previous_totals"] == []
        assert [row["id"] for row in dashboard["members"]] == [self.owner["id"]]

    def test_custom_period_search_and_sort_use_currency_minor_units(self):
        card = self.card()
        older = self.transaction(card, "2026-08-30", 54500)
        newer = self.transaction(card, "2026-09-02", 1500, currency="USD")
        self.transaction(card, "2026-09-09", 6000)
        outside = self.card(label="제외 카드")
        self.transaction(outside, "2026-09-01", 54500)
        for item in (older, newer):
            assert self.client.put(f"/api/transactions/{item}/category",
                                   json={"major_id": "food", "minor_id": None}).status_code == 200
        scoped = {"from": "2026-08-29", "to": "2026-09-08", "card_ids": str(card)}
        report = self.dashboard(**scoped, q="식비", minor_id="unspecified", sort="oldest")
        assert report["period"] == {"from": "2026-08-29", "to": "2026-09-08"}
        assert [row["id"] for row in report["transactions"]] == [older, newer]
        assert [row["id"] for row in self.dashboard(**scoped, q="54,500원")["transactions"]] == [older]
        assert [row["id"] for row in self.dashboard(**scoped, q="US$15.00")["transactions"]] == [newer]
        assert [row["id"] for row in self.dashboard(**scoped, amount_min="10000")["transactions"]] == [older]

    def test_amount_search_accepts_the_displayed_sign_before_a_foreign_currency_symbol(self):
        card = self.card()
        refund = self.transaction(card, "2026-09-02", -1500, currency="USD", status="canceled")
        self.transaction(card, "2026-09-03", -15, currency="KRW", status="canceled")
        self.transaction(card, "2026-09-04", 1500, currency="USD")
        for text in ("-US$15.00", "−US$15.00", "US$-15.00"):
            assert [row["id"] for row in self.dashboard(q=text)["transactions"]] == [refund]

    def test_csv_matches_filtered_results_across_pages_and_neutralizes_formula_cells(self):
        card = self.card()
        self.transaction(card, "2026-09-03", 1000, merchant="=SUM(1,1)")
        self.transaction(card, "2026-09-02", 700, merchant="카페")
        self.transaction(card, "2026-09-08", 500, merchant="제외")
        response = self.client.get(PERSONAL + "/export", params={"from": "2026-09-01", "to": "2026-09-04", "limit": 1, "offset": 1})
        assert response.status_code == 200
        assert response.headers["content-disposition"] == "attachment; filename=cardy-transactions.csv"
        import csv
        from io import StringIO
        rows = list(csv.DictReader(StringIO(response.content.decode("utf-8-sig"))))
        assert [(row["merchant"], row["currency"], row["net_minor"]) for row in rows] == [("'=SUM(1,1)", "KRW", "1000"), ("카페", "KRW", "700")]
        assert TestClient(self.client.app).get(PERSONAL + "/export").status_code == 401

    def test_retry_only_queues_filtered_errors_in_visible_period(self):
        matching = self.card()
        outside = self.card(label="제외 카드")
        current = self.transaction(matching, "2026-09-02", 1000)
        other_month = self.transaction(matching, "2026-08-02", 1000)
        other_card = self.transaction(outside, "2026-09-02", 1000)
        with self.db.write() as connection:
            connection.executemany("INSERT INTO transaction_categories(transaction_id,merchant_key,state) VALUES (?,'fixture','failed')", [(item,) for item in (current, other_month, other_card)])
        response = self.client.post(PERSONAL + "/categories/retry", params={"month": "2026-09", "card_id": matching})
        assert response.status_code == 200
        assert response.json() == {"queued": 1}
        assert self.dashboard(category_state="failed", card_id=outside)["total"] == 1
        assert self.dashboard(category_state="failed", card_id=matching, month="2026-08")["total"] == 1

    def test_confirmed_uncategorized_leaves_review_queue_and_can_be_reopened(self):
        row = self.transaction(self.card(), "2026-09-02", 1000)
        url = f"/api/transactions/{row}/category"
        uncategorized = {"major_id": None, "minor_id": None}
        assert self.client.put(url, json={**uncategorized, "disposition": "confirmed"}).status_code == 200
        assert self.dashboard(review_only=True)["total"] == 0
        assert self.dashboard()["transactions"][0]["category"]["reviewed"] is True
        assert self.client.put(url, json={**uncategorized, "disposition": "later"}).status_code == 200
        assert self.dashboard(review_only=True)["total"] == 1

    def test_review_queue_ignores_pagination_and_batch_confirms_only_unchanged_proposals(self):
        card = self.card()
        valid = self.transaction(card, "2026-09-02", 1000)
        stale = self.transaction(card, "2026-09-03", 1000)
        with self.db.write() as connection:
            connection.executemany("""INSERT INTO transaction_categories
                (transaction_id, merchant_key, major_id, minor_id, source, state, needs_review)
                VALUES (?,'fixture','food','cafe','model','classified',1)""", [(valid,), (stale,)])
        queue = self.client.get(PERSONAL + "/review", params={"needs_review": True, "limit": 1}).json()
        assert queue["ids"] == [stale, valid]
        body = {"proposals": [{"id": valid, "major_id": "food", "minor_id": "cafe"},
                              {"id": stale, "major_id": "transport", "minor_id": "taxi"}]}
        result = self.client.post(PERSONAL + "/review", json=body)
        assert result.status_code == 200 and result.json() == {"confirmed": 1}
        assert [row["id"] for row in self.dashboard(needs_review=True)["transactions"]] == [stale]

    def test_private_metadata_seen_and_searched_only_in_personal_ledger(self):
        guest = register(self.guest, "transaction-private@example.com", "친구")
        group_id = create_group(self.client)
        assert redeem(self.guest, invite(self.client, group_id, guest["email"])["token"]).status_code == 200
        self.existing_filter(group_id, self.owner, {"op": "all"})
        row = self.transaction(self.card(), "2026-09-02", 1000)
        group = f"/api/dashboard/groups/{group_id}"
        detail = f"{PERSONAL}/transactions/{row}"
        private = {"note": "개인 여행", "tags": ["가을"]}
        assert self.client.put(detail + "/private", json=private).status_code == 200
        assert self.guest.put(detail + "/private", json=private).status_code == 404
        assert self.client.get(detail).json()["transaction"]["private"] == private
        assert self.dashboard(q="가을")["total"] == 1
        assert self.dashboard(self.guest, group, q="가을")["total"] == 0
        for client in (self.client, self.guest):
            assert "private" not in client.get(f"{group}/transactions/{row}").json()["transaction"]

    def test_reversal_detail_and_comparison_use_recorded_dates(self):
        card = self.card()
        row = self.transaction(card, "2026-09-02", 8500, status="partially_canceled")
        self.transaction(card, "2026-08-03", -500, currency="JPY")
        with self.db.write() as connection:
            connection.execute("""INSERT INTO card_reversals (card_id, fingerprint, occurrence, approval_key,
                               occurred_on, occurred_at, merchant, currency, amount_minor, net_minor, status,
                               net_estimated, transaction_id) VALUES (?, 'fixture', 1, '', '2026-09-08', '14:10:00',
                               '동네 상점', 'KRW', 1500, -1500, 'partially_canceled', 0, ?)""", (card, row))
        detail = self.client.get(f"{PERSONAL}/transactions/{row}").json()["transaction"]
        assert detail["reversals"] == [{"occurred_on": "2026-09-08", "occurred_at": "14:10:00", "net_minor": -1500,
                                       "currency": "KRW", "status": "partially_canceled", "net_estimated": 0}]
        report = self.dashboard()
        assert report["comparison_daily"] == [{"date": "2026-08-03", "totals": [
            {"currency": "JPY", "net_minor": -500, "estimated_count": 0, "count": 1}]}]
        assert report["calendar_adjustments"]["2026-09-02"] == 1

    def test_merchant_rule_is_opt_in_for_future_transactions_of_the_same_owner_and_mode(self):
        from types import SimpleNamespace
        from ledger.categories import process_category_job

        card = self.card()
        source = self.transaction(card, "2026-09-02", 1000, merchant="규칙 테스트 가맹점")
        historical = self.transaction(card, "2026-09-01", 2000, merchant="규칙 테스트 가맹점")
        url = f"/api/transactions/{source}/category"
        category = {"major_id": "food", "minor_id": "cafe"}
        assert self.client.put(url, json={**category, "apply_to_merchant": True}).status_code == 200
        future = self.transaction(card, "2026-09-03", 3000, merchant="규칙 테스트 가맹점")
        while process_category_job(self.db, SimpleNamespace(available=False)):
            pass
        result = {row["id"]: row["category"] for row in self.dashboard()["transactions"]}
        assert result[historical]["major_id"] is None
        assert result[future]["major_id"] == "food"
        assert result[future]["reason_code"] == "merchant_rule"
        assert self.client.delete(url + "/merchant-rule").status_code == 204

    def test_invalid_group_filter_uses_authorized_members_and_member_counts(self):
        guest = register(self.guest, "stale-member@example.com", "은비")
        group_id = create_group(self.client)
        assert redeem(self.guest, invite(self.client, group_id, guest["email"])["token"]).status_code == 200
        self.existing_filter(group_id, self.owner, {"op": "all"})
        self.transaction(self.card(), "2026-09-02", 1000)
        url = f"/api/dashboard/groups/{group_id}"
        stale = self.dashboard(url=url, member_id=999, offset=75)
        assert stale["invalid_member"] is True and stale["total"] == 1 and stale["offset"] == 0
        filtered = self.dashboard(url=url, member_id=guest["id"])
        assert filtered["total"] == 0 and filtered["all_members_total"] == 1
        assert {row["id"]: row["shared_count"] for row in filtered["members"]} == {self.owner["id"]: 1, guest["id"]: 0}
