import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app
from test_identity import register_verified


async def idle_worker(_db, _gateway, stopped, *, mode):
    await stopped.wait()


class CategoryImpactTests(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch("ledger.categories.category_worker", idle_worker))
        app = create_app(Settings(db_path=directory / "impact.sqlite3", sync_enabled=False))
        self.owner = self.enterContext(TestClient(app))
        self.other = TestClient(app)
        self.addCleanup(self.other.close)
        self.user = register_verified(self.owner, "owner@example.test")
        register_verified(self.other, "unrelated@example.test")
        self.db = app.state.db
        with self.db.write() as connection:
            card = connection.execute("""
                INSERT INTO cards (user_id, issuer, label, masked_number, source_key, source_number,
                                   duplicate_index, registered, unregistered_at)
                VALUES (?, '0301', '보관 카드', '•••• 1111', 'fixture-card', x'01', 0, 0, '2026-11-30')
            """, (self.user["id"],)).lastrowid
            self.transaction = connection.execute("""
                INSERT INTO transactions (user_id, card_id, occurred_on, occurred_at, merchant, currency,
                     amount_minor, net_minor, status, kind, fingerprint, occurrence, approval_key, snapshot_net,
                     snapshot_status) VALUES (?, ?, '2026-11-30', '10:00:00', '테스트 가맹점', 'KRW', 9000, 9000,
                     'approved', 'purchase', 'fixture-1', 1, 'fixture-approval', 9000, 'approved')
            """, (self.user["id"], card)).lastrowid
            connection.execute("INSERT INTO transaction_aliases VALUES (99, ?)", (self.transaction,))
        self.url = f"/api/transactions/{self.transaction}/category"
        self.food = {"major_id": "food", "minor_id": "cafe"}
        self.transport = {"major_id": "transport", "minor_id": "taxi"}

    def group(self, name, tree, mode="mock"):
        with self.db.write() as connection:
            group_id = connection.execute("INSERT INTO ledger_groups (name) VALUES (?)", (name,)).lastrowid
            connection.execute("INSERT INTO group_members (group_id,user_id,role,filter_mode,filter_json) "
                               "VALUES (?,?,'owner',?,?)", (group_id, self.user["id"], mode, json.dumps(tree)))
        return {"id": group_id, "name": name}

    def test_preview_lists_only_changed_groups_and_commit_requires_confirmation(self):
        assert self.owner.put(self.url, json=self.food).status_code == 200
        food = self.group("식비 그룹", {"field": "major", "values": ["food"]})
        travel = self.group("교통 그룹", {"field": "minor", "values": ["taxi"]})
        alias = self.group("별칭으로 계속 공유", {"op": "or", "children": [
            {"field": "transaction", "values": [99]}, {"field": "major", "values": ["food"]},
        ]})
        self.group("다른 모드 비공개", {"field": "major", "values": ["transport"]}, "demo")
        assert self.other.post(self.url + "/impact", json=self.transport).status_code == 404
        assert self.other.put(self.url, json=self.transport).status_code == 404
        preview = self.owner.post(self.url + "/impact", json=self.transport)
        assert preview.status_code == 200
        impact = preview.json()
        assert impact["gain"] == [travel] and impact["lose"] == [food]
        assert impact["confirmation_token"]
        assert self.owner.put(self.url, json=self.transport).status_code == 409
        result = self.owner.put(self.url, json={**self.transport, "confirmation_token": impact["confirmation_token"]})
        assert result.status_code == 200
        assert self.owner.get(f"/api/groups/{travel['id']}").json()["total"] == 1
        assert self.owner.get(f"/api/groups/{food['id']}").json()["total"] == 0
        assert self.owner.get(f"/api/groups/{alias['id']}").json()["total"] == 1
        assert self.owner.put(self.url, json={**self.transport, "confirmation_token": impact["confirmation_token"]}).status_code == 409

    def test_confirmation_is_rejected_after_filters_change_and_legacy_no_impact_still_saves(self):
        group = self.group("교통 그룹", {"field": "major", "values": ["transport"]})
        preview = self.owner.post(self.url + "/impact", json=self.transport).json()
        assert preview["gain"] == [group]
        with self.db.write() as connection:
            connection.execute("UPDATE group_members SET filter_mode=NULL, filter_json=NULL WHERE group_id=?", (group["id"],))
        body = {**self.transport, "confirmation_token": preview["confirmation_token"]}
        assert self.owner.put(self.url, json=body).status_code == 409
        with self.db.read() as connection:
            assert connection.execute("SELECT 1 FROM transaction_categories").fetchone() is None
        assert self.owner.put(self.url, json=self.transport).status_code == 200

    def test_unresolved_category_does_not_act_as_a_match_under_negation(self):
        group = self.group("식비를 제외한 그룹", {"op": "not", "child": {"field": "major", "values": ["food"]}})
        preview = self.owner.post(self.url + "/impact", json=self.transport).json()
        assert preview["gain"] == [group]
        assert preview["lose"] == []

    def test_confirm_review_rejects_stale_proposal_and_preserves_classifier_source(self):
        with self.db.write() as connection:
            connection.execute("""
               INSERT INTO transaction_categories (transaction_id, merchant_key, major_id, minor_id,
                 source, reason, reason_code, state, needs_review, lease_token)
               VALUES (?, '테스트 가맹점', 'food', 'cafe', 'model', '모델 판단', 'model_evidence', 'classified', 1, 'stale')
            """, (self.transaction,))
        assert self.other.post(self.url + "/review", json=self.food).status_code == 404
        assert self.owner.post(self.url + "/review", json=self.transport).status_code == 409
        response = self.owner.post(self.url + "/review", json=self.food)
        assert response.status_code == 200
        assert response.json()["category"] == {**self.food, "source": "model", "reason": "모델 판단",
                                               "reason_code": "model_evidence", "state": "classified", "needs_review": False}
        with self.db.read() as connection:
            row = connection.execute("SELECT source, needs_review, lease_token FROM transaction_categories").fetchone()
            assert tuple(row) == ("model", 0, None)

    def test_manual_save_rejects_a_stale_category_revision_even_without_sharing_changes(self):
        detail_url = f"/api/dashboard/personal/transactions/{self.transaction}"
        first_revision = self.owner.get(detail_url).json()["transaction"]["category"].get("revision")
        assert first_revision
        within_scope = self.owner.put(self.url, json=self.food)
        assert within_scope.status_code == 200
        stale = self.owner.put(self.url, json={**self.transport, "expected_revision": first_revision})
        assert stale.status_code == 409
        category = self.owner.get(detail_url).json()["transaction"]["category"]
        assert category["major_id"] == "food"
        assert category["revision"] != first_revision
        accepted = self.owner.put(self.url, json={**self.transport, "expected_revision": category["revision"]})
        assert accepted.status_code == 200
