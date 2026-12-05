import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient
from test_identity import mailbox_token, register_verified


PASSWORD = "a-long-test-password"


def register(client, email, name=None):
    return register_verified(client, email, name)


def create_group(owner):
    response = owner.post("/api/groups", json={"name": "가족 장부"})
    assert response.status_code in (200, 201), response.text
    return response.json()["group"]["id"]


def invite(owner, group_id, email):
    response = owner.post(f"/api/groups/{group_id}/invitations", json={"email": email})
    assert response.status_code in (200, 201), response.text
    invitation = response.json()["invitation"]
    assert "token" not in invitation
    token, _ = mailbox_token(owner, invitation["email"], "invite")
    return {**invitation, "token": token}


def redeem(client, token):
    return client.post("/api/groups/invitations/redeem", json={"token": token})


def draft_filter(client, group_url, prompt, previous_draft_token=None):
    body = {"prompt": prompt}
    if previous_draft_token is not None:
        body["previous_draft_token"] = previous_draft_token
    return client.post(f"{group_url}/filter/draft", json=body)


def confirm_filter(client, group_url, draft):
    return client.post(f"{group_url}/filter/confirm", json={"draft_token": draft["draft_token"]})


def share_transactions(client, group_url, prompt):
    response = draft_filter(client, group_url, prompt)
    assert response.status_code == 200, response.text
    response = confirm_filter(client, group_url, response.json())
    assert response.status_code == 200, response.text


class GroupApiTests(unittest.TestCase):
    def setUp(self):
        from ledger.config import Settings
        from ledger.main import create_app

        directory = self.enterContext(TemporaryDirectory())
        app = create_app(Settings(db_path=Path(directory) / "groups.sqlite3", sync_enabled=False))
        owner = self.enterContext(TestClient(app))
        guest, outsider = TestClient(app), TestClient(app)
        self.addCleanup(guest.close)
        self.addCleanup(outsider.close)
        self.clients = owner, guest, outsider

    def test_session_logout_and_expiry_reject_old_tokens(self):
        first, second, _ = self.clients
        user = register(first, " ALICE@EXAMPLE.COM ", "앨리스")
        assert user["email"] == "alice@example.com"
        assert first.get("/api/auth/me").json() == {"user": user}
        response = first.post("/api/auth/login", json={"email": user["email"], "password": PASSWORD})
        assert response.status_code == 200
        cookie = response.headers["set-cookie"].lower()
        assert "httponly" in cookie
        assert "samesite=lax" in cookie
        assert "path=/" in cookie
        second.cookies.update(first.cookies)
        assert second.get("/api/auth/me").json() == {"user": user}
        assert first.post("/api/auth/logout").status_code == 200
        assert second.get("/api/auth/me").json() == {"user": None}
        assert second.get("/api/groups").status_code == 401
        assert second.post(
            "/api/auth/login", json={"email": user["email"], "password": "invalid-password"}
        ).status_code == 401
        assert second.post(
            "/api/auth/login", json={"email": user["email"], "password": PASSWORD}
        ).status_code == 200
        with second.app.state.db.write() as connection:
            connection.execute("UPDATE sessions SET expires_at = 0")
        assert second.get("/api/auth/me").json() == {"user": None}

    def test_invitations_require_one_time_proof_and_matching_email(self):
        owner, guest, outsider = self.clients
        register(owner, "owner@example.com", "주인")
        register(guest, "guest@example.com")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        original = invite(owner, group_id, " GUEST@EXAMPLE.COM ")
        replacement = invite(owner, group_id, "guest@example.com")
        assert original["id"] == replacement["id"]
        assert original["token"] != replacement["token"]
        with owner.app.state.db.read() as connection:
            assert replacement["token"] not in "\n".join(connection.iterdump())
        assert redeem(guest, original["token"]).status_code == 404
        assert redeem(outsider, replacement["token"]).status_code == 404
        assert outsider.get("/api/groups").json() == {"groups": [], "invitations": []}
        assert guest.get(group_url).status_code == 404
        assert guest.get("/api/groups").json() == {"groups": [], "invitations": []}
        assert owner.get(group_url).json()["invitations"] == [{key: value for key, value in replacement.items()
                                                              if key != "token"}]
        assert redeem(guest, replacement["token"]).status_code == 200
        assert redeem(guest, replacement["token"]).status_code == 404
        assert owner.get(group_url).json()["invitations"][0]["status"] == "accepted"
        detail = guest.get(group_url).json()
        assert detail["group"]["role"] == "member"
        assert "invitations" not in detail
        assert guest.post(
            f"{group_url}/invitations", json={"email": "outsider@example.com"}
        ).status_code == 403

    def test_invitation_expiry_and_revocation(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        guest_profile = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        expired = invite(owner, group_id, guest_profile["email"])
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_invitations SET expires_at = 0 WHERE id = ?", (expired["id"],))
        assert redeem(guest, expired["token"]).status_code == 404
        assert owner.get(group_url).json()["invitations"][0]["status"] == "expired"
        current = invite(owner, group_id, guest_profile["email"])
        invitation_url = f"{group_url}/invitations/{current['id']}"
        assert guest.delete(invitation_url).status_code == 404
        assert owner.delete(invitation_url).status_code == 200
        assert owner.get(group_url).json()["invitations"][0]["status"] == "canceled"
        assert redeem(guest, current["token"]).status_code == 404

        new = invite(owner, group_id, guest_profile["email"])
        token = {"token": new["token"]}
        assert guest.post("/api/groups/invitations/decline", json=token).status_code == 200
        assert owner.get(group_url).json()["invitations"][0]["status"] == "declined"
        assert redeem(guest, new["token"]).status_code == 404

    def test_failed_resend_keeps_the_previously_delivered_link(self):
        from ledger.mail import DisabledMailer

        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        recipient = register(guest, "guest@example.com")
        group_id = create_group(owner)
        original = invite(owner, group_id, recipient["email"])
        resend = f"/api/groups/{group_id}/invitations/{original['id']}/resend"
        mailbox = owner.app.state.mailer
        try:
            owner.app.state.mailer = DisabledMailer()
            result = owner.post(resend)
            assert result.status_code == 200, result.text
        finally:
            owner.app.state.mailer = mailbox
        assert guest.post("/api/groups/invitations/preview", json={"token": original["token"]}).status_code == 200
        invitation = result.json()["invitation"]
        assert (invitation["status"], invitation["delivery_status"]) == ("pending", "sent")
        assert invitation["last_attempt_status"] == "unavailable"
        assert invitation["sent_at"] == original["sent_at"]
        assert invitation["expires_at"] == original["expires_at"]
        assert redeem(guest, original["token"]).status_code == 200

    def test_accepting_previous_link_during_resend_does_not_reopen_the_invitation(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event

        owner, guest, outsider = self.clients
        register(owner, "owner@example.com")
        recipient = register(guest, "guest@example.com")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        original = invite(owner, group_id, recipient["email"])
        resend = f"/api/groups/{group_id}/invitations/{original['id']}/resend"
        preview = "/api/groups/invitations/preview"
        mailbox = owner.app.state.mailer
        delivered, release = Event(), Event()

        class HeldMailer:
            directory = mailbox.directory

            def deliver(self, message):
                status = mailbox.deliver(message)
                delivered.set()
                assert release.wait(10), "test did not resume delivery"
                return status

        companion = TestClient(owner.app)
        self.addCleanup(companion.close)
        companion.cookies.update(owner.cookies)
        with ThreadPoolExecutor() as pool:
            owner.app.state.mailer = HeldMailer()
            in_progress = pool.submit(companion.post, resend)
            try:
                assert delivered.wait(10), "resend did not reach the test mailbox"
                replacement, _ = mailbox_token(owner, recipient["email"], "invite")
                assert replacement != original["token"]
                prepared = guest.post(preview, json={"token": replacement})
                assert prepared.status_code == 409 and prepared.json()["detail"]["code"] == "sending"
                denied = outsider.post(preview, json={"token": replacement})
                assert denied.status_code == 404 and "가족 장부" not in denied.text
                assert owner.post(resend).status_code == 409
                assert redeem(guest, original["token"]).status_code == 200
            finally:
                release.set()
                owner.app.state.mailer = mailbox
            assert in_progress.result(timeout=10).json()["invitation"]["status"] == "accepted"
        assert redeem(guest, replacement).status_code == 404

    def test_invitation_preview_discloses_target_only_to_verified_recipient(self):
        owner, guest, outsider = self.clients
        register(owner, "owner@example.com", "초대한 사람")
        invited = register(guest, "guest@example.com", "참여자")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        invitation = invite(owner, group_id, invited["email"])
        preview = "/api/groups/invitations/preview"
        body = {"token": invitation["token"]}
        assert invitation["sent_at"] < invitation["expires_at"]
        denied = outsider.post(preview, json=body)
        assert denied.status_code == 404
        assert denied.json()["detail"]["code"] == "wrong_account"
        assert "가족 장부" not in denied.text and invited["email"] not in denied.text
        assert guest.post(preview, json=body).json() == {
            "group": {"id": group_id, "name": "가족 장부"}, "inviter_name": "초대한 사람", "email": invited["email"],
        }
        assert redeem(guest, invitation["token"]).status_code == 200
        assert guest.post(preview, json=body).json()["detail"]["code"] == "already_used"
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_invitations SET expires_at = 0 WHERE id = ?", (invitation["id"],))
        assert outsider.post(preview, json=body).json()["detail"]["code"] == "wrong_account"
        expired = invite(owner, group_id, "a-new-guest@example.com")
        register(outsider, "a-new-guest@example.com")
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_invitations SET expires_at = 0 WHERE id = ?", (expired["id"],))
        assert outsider.post(preview, json={"token": expired["token"]}).json()["detail"]["code"] == "expired"

    def test_group_rename_preserves_access_and_member_alias_does_not_need_email(self):
        owner, guest, outsider = self.clients
        first = register(owner, "owner@example.com", "김지민")
        second = register(guest, "guest@example.com", "김지민")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        path = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, second["email"])["token"]).status_code == 200
        assert guest.patch(path, json={"name": "다른 장부"}).status_code == 403
        assert owner.patch(path, json={"name": "  새 장부  "}).json()["group"]["id"] == group_id
        original = guest.get(path).json()
        assert original["group"]["name"] == "새 장부"
        assert len({member["display_name"] for member in original["members"]}) == 2
        assert guest.patch(path + "/members/me", json={"alias": "막내"}).status_code == 200
        assert owner.patch(path + "/members/me", json={"alias": "막내"}).status_code == 409
        assert outsider.patch(path + "/members/me", json={"alias": "막내"}).status_code == 404
        members = {member["id"]: member for member in guest.get(path).json()["members"]}
        assert members[second["id"]]["display_name"] == "막내"
        assert "email" not in members[first["id"]]

    def test_canonically_equivalent_profile_names_have_distinct_group_labels(self):
        import unicodedata

        owner, guest, _ = self.clients
        first = register(owner, "owner@example.com", "Café")
        second = register(guest, "guest@example.com", "Cafe\u0301")
        group_id = create_group(owner)
        path = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, second["email"])["token"]).status_code == 200
        members = guest.get(path).json()["members"]
        assert {unicodedata.normalize("NFC", member["display_name"]) for member in members} == {"Café · 1", "Café · 2"}
        assert "email" not in next(member for member in members if member["id"] == first["id"])

    def test_group_alias_rejects_invisible_formatting_and_compatibility_duplicates(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        second = register(guest, "guest@example.com")
        group_id = create_group(owner)
        alias = f"/api/groups/{group_id}/members/me"
        assert redeem(guest, invite(owner, group_id, second["email"])["token"]).status_code == 200
        assert owner.patch(alias, json={"alias": "Ca\u200bfe"}).status_code == 422
        assert owner.patch(alias, json={"alias": "Ｃａｆｅ"}).status_code == 200
        assert guest.patch(alias, json={"alias": "Cafe"}).status_code == 409

    def test_activity_notifies_existing_members_and_keeps_rule_events_private(self):
        owner, guest, outsider = self.clients
        register(owner, "owner@example.com")
        second = register(guest, "guest@example.com")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        path = f"/api/groups/{group_id}"
        rows = register_mock_card(owner)
        share_transactions(owner, path, "모든 거래를 공유해 주세요")
        assert redeem(guest, invite(owner, group_id, second["email"])["token"]).status_code == 200
        owner_activity = owner.get(path + "/activity").json()
        assert owner_activity["new_member_count"] == 1
        assert {item["kind"] for item in owner_activity["events"]} == {"invite_sent", "member_joined", "sharing_saved"}
        saved = next(item for item in owner_activity["events"] if item["kind"] == "sharing_saved")
        assert (saved["before_count"], saved["after_count"]) == (0, len(rows))
        assert guest.get(path + "/activity").json()["events"] == []
        assert guest.post(path + "/activity/seen", json={"event_id": owner_activity["new_member_event_id"]}).status_code == 404
        assert owner.post(path + "/activity/seen", json={"event_id": owner_activity["new_member_event_id"]}).status_code == 200
        assert owner.get(path + "/activity").json()["new_member_count"] == 0
        assert owner.delete(path + "/filter").status_code == 200
        assert outsider.get(path + "/activity").status_code == 404
        assert guest.get(path + "/activity").json()["events"] == []
        assert owner.delete(path + f"/members/{second['id']}").status_code == 200
        latest = owner.get(path + "/activity").json()["events"]
        assert [item["kind"] for item in latest[:2]] == ["member_left", "sharing_stopped"]
        assert (latest[1]["before_count"], latest[1]["after_count"]) == (len(rows), 0)
        assert all("email" not in item and "filter" not in item for item in latest)

    def test_owner_leaving_transfers_to_earliest_member(self):
        owner, earlier, later = self.clients
        register(owner, "owner@example.com")
        first = register(earlier, "early@example.com")
        second = register(later, "late@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        for member, profile in ((earlier, first), (later, second)):
            invitation = invite(owner, group_id, profile["email"])
            assert redeem(member, invitation["token"]).status_code == 200

        assert later.delete(f"{group_url}/members/{first['id']}").status_code == 403
        assert owner.post(f"{group_url}/leave").status_code == 200
        assert owner.get(group_url).status_code == 404
        assert earlier.get(group_url).json()["group"]["role"] == "owner"
        assert earlier.delete(f"{group_url}/members/{second['id']}").status_code == 200
        assert later.get(group_url).status_code == 404
        assert earlier.post(f"{group_url}/leave").status_code == 200
        assert earlier.get("/api/groups").json() == {"groups": [], "invitations": []}

    def test_group_data_follows_each_members_active_filter(self):
        owner, guest, _ = self.clients
        owner_profile = register(owner, "owner@example.com", "주인")
        guest_profile = register(guest, "guest@example.com", "구성원")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        invitation = invite(owner, group_id, guest_profile["email"])
        assert redeem(guest, invitation["token"]).status_code == 200

        owner_rows = register_mock_card(owner)
        guest_rows = register_mock_card(guest)
        assert guest.get(group_url).json()["transactions"] == []

        share_transactions(owner, group_url, "모든 거래를 공유해 주세요")
        estimated = owner_rows[-1]
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE transactions SET net_estimated = 1 WHERE id = ?", (estimated["id"],))
        page = guest.get(group_url, params={"limit": 1}).json()
        assert len(page["transactions"]) == 1
        assert page["total"] == len(owner_rows)
        assert page["filter"] is None
        assert page["transactions"][0]["owner_name"] == owner_profile["name"]
        assert all("email" not in member for member in page["members"] if member["id"] != guest_profile["id"])
        expected_totals = {}
        for transaction in owner_rows:
            currency = transaction["currency"]
            expected_totals[currency] = expected_totals.get(currency, 0) + transaction["net_minor"]
        assert {row["currency"]: row["net_minor"] for row in page["totals"]} == expected_totals
        assert {row["currency"]: row["estimated_count"] for row in page["totals"]} == {
            currency: int(currency == estimated["currency"]) for currency in expected_totals
        }

        share_transactions(guest, group_url, "모든 거래를 공유해 주세요")
        register_next_card(owner)
        matches = owner.get(group_url, params={"limit": 200}).json()["transactions"]
        assert len([row for row in matches if row["owner_name"] == owner_profile["name"]]) > len(owner_rows)
        assert [row["id"] for row in matches if row["owner_name"] == guest_profile["name"]] == [
            row["id"] for row in guest_rows
        ]
        assert owner.delete(f"{group_url}/filter").status_code == 200
        assert owner.get(group_url).json()["total"] == len(guest_rows)
        assert owner.delete(f"{group_url}/members/{guest_profile['id']}").status_code == 200
        assert owner.get(group_url).json()["transactions"] == []

    def test_a_saved_individual_filter_follows_a_reconciled_transaction(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        profile = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, profile["email"])["token"]).status_code == 200
        rows = register_mock_card(owner)
        selected, canonical = rows[:2]
        tree = {"field": "transaction", "values": [selected["id"]]}
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_members SET filter_mode = 'mock', filter_json = ? WHERE role = 'owner'",
                               (json.dumps(tree),))
            connection.execute("DELETE FROM transactions WHERE id = ?", (selected["id"],))
            connection.execute("INSERT INTO transaction_aliases(alias_id, transaction_id) VALUES (?, ?)",
                               (selected["id"], canonical["id"]))
        assert [row["id"] for row in guest.get(group_url).json()["transactions"]] == [canonical["id"]]

    def test_group_history_and_sharing_consent_are_scoped_to_current_mode(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        guest_profile = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        invitation = invite(owner, group_id, guest_profile["email"])
        assert redeem(guest, invitation["token"]).status_code == 200
        owner_rows = register_mock_card(owner)
        share_transactions(owner, group_url, "모든 거래를 공유해 주세요")

        db = owner.app.state.db
        card_id = owner_rows[0]["card_id"]
        with db.write() as connection:
            connection.execute("UPDATE cards SET mode = 'sandbox' WHERE id = ?", (card_id,))
        assert guest.get(group_url).json()["transactions"] == []

        with db.write() as connection:
            connection.execute("UPDATE cards SET mode = 'mock' WHERE id = ?", (card_id,))
            connection.execute("UPDATE group_members SET filter_mode = 'sandbox' WHERE role = 'owner'")
        assert guest.get(group_url).json()["transactions"] == []
        assert owner.get(f"{group_url}/filter").json() == {"filter": None}

    def test_draft_is_private_and_confirmation_can_only_save_the_reviewed_scope(self):
        owner, guest, outsider = self.clients
        register(owner, "owner@example.com")
        guest_profile = register(guest, "guest@example.com")
        register(outsider, "outsider@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, guest_profile["email"])["token"]).status_code == 200
        rows = register_mock_card(owner)
        assert draft_filter(outsider, group_url, "모든 거래 공유").status_code == 404
        response = draft_filter(owner, group_url, "NH농협카드의 거래만 공유")
        assert response.status_code == 200, response.text
        draft = response.json()
        label = next(card["label"] for card in owner.get("/api/cards").json()["cards"] if card["registered"])
        assert label in draft["summary"]
        assert draft["match_count"] == len(rows)
        assert guest.get(group_url).json()["transactions"] == []
        assert confirm_filter(guest, group_url, draft).status_code == 409
        assert confirm_filter(owner, f"/api/groups/{create_group(owner)}", draft).status_code == 409
        assert owner.put(f"{group_url}/filter", json={"filter": {"op": "all"}}).status_code == 405
        changed = owner.post(f"{group_url}/filter/confirm",
                             json={"draft_token": draft["draft_token"], "filter": {"op": "all"}})
        assert changed.status_code == 422
        assert confirm_filter(owner, group_url, draft).status_code == 200
        assert confirm_filter(owner, group_url, draft).status_code == 409
        assert guest.get(group_url).json()["total"] == len(rows)
        register_next_card(owner)
        assert guest.get(group_url).json()["total"] == len(rows)

    def test_active_filter_and_membership_changes_invalidate_earlier_drafts(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        profile = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        register_mock_card(owner)
        first = draft_filter(owner, group_url, "할부 거래 공유").json()
        next_draft = draft_filter(owner, group_url, "모든 거래 공유").json()
        assert confirm_filter(owner, group_url, next_draft).status_code == 200
        assert confirm_filter(owner, group_url, first).status_code == 409
        stopped = draft_filter(owner, group_url, "모든 거래 공유").json()
        assert owner.delete(f"{group_url}/filter").status_code == 200
        assert confirm_filter(owner, group_url, stopped).status_code == 409

        changed_audience = draft_filter(owner, group_url, "모든 거래 공유").json()
        assert redeem(guest, invite(owner, group_id, profile["email"])["token"]).status_code == 200
        assert confirm_filter(owner, group_url, changed_audience).status_code == 409
        assert guest.get(group_url).json()["transactions"] == []

    def test_expired_draft_cannot_activate_sharing(self):
        owner, _, _ = self.clients
        register(owner, "owner@example.com")
        group_url = f"/api/groups/{create_group(owner)}"
        draft = draft_filter(owner, group_url, "모든 거래 공유").json()
        with owner.app.state.db.write() as connection:
            connection.execute("UPDATE group_filter_drafts SET expires_at = 0")
        assert confirm_filter(owner, group_url, draft).status_code == 409
        assert owner.get(f"{group_url}/filter").json() == {"filter": None}

    def test_gateway_cannot_broaden_a_scope_or_activate_a_draft(self):
        class BroadeningGateway:
            available = True

            def complete(self, messages):
                user_context = json.loads(messages[1]["content"])
                assert all(set(card) == {"id", "label", "issuer"} for card in user_context["cards"])
                return {"content": '{"status":"ready","filter":{"op":"all"}}', "tool_calls": []}

        owner, _, _ = self.clients
        register(owner, "owner@example.com")
        group_url = f"/api/groups/{create_group(owner)}"
        rows = register_mock_card(owner)
        owner.app.state.gateway = BroadeningGateway()
        unsupported = draft_filter(owner, group_url, "농협카드로 쓴 스타벅스 결제만 공유")
        assert unsupported.status_code == 422
        assert "가맹점" in unsupported.json()["detail"]
        result = draft_filter(owner, group_url, "농협카드 할부만 공유")
        assert result.status_code == 200, result.text
        draft = result.json()
        assert draft["match_count"] == sum(row["kind"] == "installment" for row in rows)
        assert "할부" in draft["summary"]
        assert owner.get(f"{group_url}/filter").json() == {"filter": None}
        assert confirm_filter(owner, group_url, draft).json()["filter"]["op"] == "and"

    def test_audience_change_during_model_call_cancels_the_preview(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        profile = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        invitation = invite(owner, group_id, profile["email"])

        class JoiningGateway:
            available = True

            def complete(self, messages):
                result = redeem(guest, invitation["token"])
                assert result.status_code == 200, result.text
                return {"content": '{"status":"ready","filter":{"field":"type","values":["installment"]}}',
                        "tool_calls": []}

        owner.app.state.gateway = JoiningGateway()
        assert draft_filter(owner, group_url, "할부 거래만 공유").status_code == 409
        assert guest.get(group_url).json()["transactions"] == []


    def test_sharing_refinements_remain_private_until_the_new_draft_is_confirmed(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        guest_account = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, guest_account["email"])["token"]).status_code == 200
        register_mock_card(owner)

        proxy = draft_filter(owner, group_url, "커플 관련된 거래를 자동으로 판단해서 공유해줘")
        assert proxy.status_code == 200, proxy.text
        initial = proxy.json()
        assert initial["category_based"] and initial["assumptions"]
        token = initial["draft_token"]
        assert draft_filter(guest, group_url, "카페는 빼줘", token).status_code == 409
        assert draft_filter(owner, f"/api/groups/{create_group(owner)}", "카페는 빼줘", token).status_code == 409

        refined = draft_filter(owner, group_url, "카페는 빼줘", token)
        assert refined.status_code == 200, refined.text
        review = refined.json()
        assert "제외" in review["summary"] and review["category_based"]
        assert owner.get(group_url).json()["filter"] is None
        assert guest.get(group_url).json()["transactions"] == []
        assert confirm_filter(owner, group_url, initial).status_code == 409
        assert confirm_filter(owner, group_url, review).status_code == 200
        assert owner.get(group_url).json()["filter_summary"] == review["summary"]
        assert guest.get(group_url).json()["filter_summary"] is None

    def test_confirmed_category_rule_follows_manual_classification_and_archived_history(self):
        owner, guest, _ = self.clients
        register(owner, "owner@example.com")
        guest_account = register(guest, "guest@example.com")
        group_id = create_group(owner)
        group_url = f"/api/groups/{group_id}"
        assert redeem(guest, invite(owner, group_id, guest_account["email"])["token"]).status_code == 200
        item = register_mock_card(owner)[0]
        category_path = f"/api/transactions/{item['id']}/category"
        assert owner.put(category_path, json={"major_id": "food", "minor_id": "cafe"}).status_code == 200
        response = draft_filter(owner, group_url, f"카페 그리고 {item['occurred_on']} 그리고 {item['amount_minor']}원")
        assert response.status_code == 200, response.text
        review = response.json()
        assert review["match_count"] == 1
        assert confirm_filter(owner, group_url, review).status_code == 200
        assert [row["id"] for row in guest.get(group_url).json()["transactions"]] == [item["id"]]

        assert guest.delete("/api/cards/connections/0304").status_code == 200
        assert owner.get("/api/cards").json()["connections"][0]["issuer"] == "0304"
        disconnected = owner.delete("/api/cards/connections/0304")
        assert disconnected.status_code == 200, disconnected.text
        assert disconnected.json()["connections"] == []
        assert [row["id"] for row in guest.get(group_url).json()["transactions"]] == [item["id"]]
        proposed = {"major_id": "food", "minor_id": "dining"}
        assert owner.put(category_path, json=proposed).status_code == 409
        impact = owner.post(f"{category_path}/impact", json=proposed)
        assert impact.status_code == 200, impact.text
        assert impact.json()["lose"] == [{"id": group_id, "name": "가족 장부"}]
        assert owner.put(category_path, json={**proposed, "confirmation_token": impact.json()["confirmation_token"]}).status_code == 200
        assert guest.get(group_url).json()["transactions"] == []


def register_mock_card(client):
    response = client.post(
        "/api/cards/connections", json={"issuer": "0304", "username": "demo", "password": "demo"}
    )
    assert response.status_code in (200, 201), response.text
    register_next_card(client)
    rows = client.get("/api/transactions", params={"limit": 200}).json()["transactions"]
    assert len(rows) >= 2
    return rows


def register_next_card(client):
    cards = client.get("/api/cards").json()["cards"]
    card = next(card for card in cards if not card["registered"])
    response = client.post("/api/cards/register", json={"card_ids": [card["id"]]})
    assert response.status_code in (200, 201), response.text
