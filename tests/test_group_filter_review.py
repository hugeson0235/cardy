import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app
from test_groups import create_group, invite, redeem, register, register_mock_card


class FilterReviewTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        app = create_app(Settings(db_path=directory / "drafts.sqlite3", sync_enabled=False))
        self.owner = self.enterContext(TestClient(app))
        self.peer = self.enterContext(TestClient(app))
        register(self.owner, "owner@example.com")
        peer = register(self.peer, "peer@example.com")
        group = create_group(self.owner)
        self.path = f"/api/groups/{group}/filter"
        assert redeem(self.peer, invite(self.owner, group, peer["email"])["token"]).status_code == 200
        self.rows = register_mock_card(self.owner)
        self.dining, self.cafe, self.other = self.rows[:3]
        for row in self.rows:
            self.classify(row, "transport", "transit")
        self.classify(self.dining, "food", "dining")
        self.classify(self.cafe, "food", "cafe")

    def classify(self, row, major, minor):
        response = self.owner.put(f"/api/transactions/{row['id']}/category",
                                  json={"major_id": major, "minor_id": minor})
        assert response.status_code == 200, response.text

    def draft(self, prompt, **options):
        response = self.owner.post(self.path + "/draft", json={"prompt": prompt, **options})
        assert response.status_code == 200, response.text
        return response.json()

    def confirm(self, draft):
        return self.owner.post(self.path + "/confirm", json={"draft_token": draft["draft_token"]})

    def page(self, draft, view, client=None, **options):
        return (client or self.owner).post(self.path + "/draft/transactions", json={
            "draft_token": draft["draft_token"], "view": view, **options,
        })

    def test_edit_exclusion_stays_within_active_rule_and_preview_is_private(self):
        saved = self.draft("외식만 공유")
        assert self.confirm(saved).status_code == 200
        edited = self.draft("카페는 빼줘", edit_active=True)
        assert (edited["match_count"], edited["added_count"], edited["removed_count"]) == (1, 0, 0)
        response = self.page(edited, "matches").json()
        assert [row["id"] for row in response["transactions"]] == [self.dining["id"]]
        assert self.page(edited, "matches", self.peer).status_code == 409
        assert response["transactions"][0]["merchant"] == self.dining["merchant"]
        assert self.confirm(edited).status_code == 200

    def test_replace_reviews_actual_added_and_removed_rows_with_pagination(self):
        assert self.confirm(self.draft("외식만 공유")).status_code == 200
        replacement = self.draft("교통 또는 카페만 공유")
        assert replacement["removed_count"] == 1
        assert replacement["added_count"] == len(self.rows) - 1
        removed = self.page(replacement, "removed").json()
        assert [row["id"] for row in removed["transactions"]] == [self.dining["id"]]
        first = self.page(replacement, "added", limit=1).json()
        second = self.page(replacement, "added", limit=1, offset=1).json()
        assert first["total"] == second["total"] == replacement["added_count"]
        assert first["transactions"][0]["id"] != second["transactions"][0]["id"]
        assert self.owner.get(self.path).json()["summary"] == "소분류 ‘외식·배달’"

    def test_membership_and_amount_identity_are_checked_again_at_confirmation(self):
        draft = self.draft("외식만 공유")
        self.classify(self.dining, "food", "cafe")
        self.classify(self.cafe, "food", "dining")
        assert self.page(draft, "matches").status_code == 409
        assert self.confirm(draft).status_code == 409
        assert self.owner.get(self.path).json() == {"filter": None}

        fresh = self.draft("외식만 공유")
        with self.owner.app.state.db.write() as connection:
            connection.execute("UPDATE transactions SET net_minor = net_minor + 1 WHERE id = ?", (self.cafe["id"],))
        assert self.confirm(fresh).status_code == 409

    def test_expired_preview_can_replay_all_refinements_and_review_categories(self):
        with self.owner.app.state.db.write() as connection:
            connection.execute("UPDATE transactions SET occurred_on = '2026-11-29' WHERE id = ?", (self.dining["id"],))
            connection.execute("UPDATE transactions SET occurred_on = '2026-11-29' WHERE id = ?", (self.cafe["id"],))
        first = self.draft("식비만 공유")
        refined = self.draft("카페는 빼줘", previous_draft_token=first["draft_token"])
        last = self.draft("주말만", previous_draft_token=refined["draft_token"])
        with self.owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_filter_drafts SET expires_at = 0")
        assert self.page(last, "matches").status_code == 409
        replay = self.draft("주말만", history=["식비만 공유", "카페는 빼줘"])
        assert replay["match_count"] == 1
        results = self.page(replay, "matches").json()["transactions"]
        assert [(row["id"], row["category_label"]) for row in results] == [(self.dining["id"], "외식·배달")]
        assert self.confirm(replay).status_code == 200
        assert self.owner.get(self.path + "/transactions").json()["transactions"] == results
        assert self.peer.get(self.path + "/transactions").json()["transactions"] == []

    def test_category_updates_refresh_preview_without_expiring_a_non_category_scope(self):
        draft = self.draft("모든 거래를 공유해 주세요")
        self.classify(self.dining, "health", "pharmacy")
        page = self.page(draft, "matches", limit=50)
        assert page.status_code == 200, page.text
        updated = next(row for row in page.json()["transactions"] if row["id"] == self.dining["id"])
        assert updated["category_label"] == "약국"
        assert self.confirm(draft).status_code == 200

    def test_edit_retains_previously_consented_legacy_selection_on_an_archived_card(self):
        legacy = {"field": "transaction", "values": [self.dining["id"]]}
        with self.owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_members SET filter_mode = 'mock', filter_json = ? WHERE role = 'owner'",
                               (json.dumps(legacy),))
            connection.execute("UPDATE cards SET registered = 0, unregistered_at = '2026-11-30' WHERE id = ?",
                               (self.dining["card_id"],))
        draft = self.draft("카페는 빼줘", edit_active=True)
        assert [row["id"] for row in self.page(draft, "matches").json()["transactions"]] == [self.dining["id"]]
        assert self.confirm(draft).status_code == 200
        assert self.owner.post(self.path + "/draft", json={"prompt": f"거래 #{self.other['id']} 공유"}).status_code == 422
