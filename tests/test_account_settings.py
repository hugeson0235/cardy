from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event
import unittest

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app
from ledger.mail import DisabledMailer
from test_identity import PASSWORD, mailbox_token, register_verified


class AccountSettingsTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.app = create_app(Settings(db_path=directory / "account.sqlite", sync_enabled=False))
        self.owner = self.enterContext(TestClient(self.app))
        self.other = TestClient(self.app)
        self.addCleanup(self.other.close)
        self.owner_id = register_verified(self.owner, "owner@example.test", "기존 이름")["id"]
        self.other_id = register_verified(self.other, "other@example.test", "다른 사용자")["id"]

    def test_name_is_trimmed_and_reflected_in_my_account_and_group(self):
        group = self.create_group_with_peer()
        saved = self.owner.patch("/api/account/profile", json={"name": "  새 표시 이름  "})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["user"]["name"], "새 표시 이름")
        self.assertEqual(self.owner.get("/api/auth/me").json()["user"]["name"], "새 표시 이름")
        self.assertEqual(self.other.get("/api/auth/me").json()["user"]["name"], "다른 사용자")
        members = self.other.get(f"/api/groups/{group}").json()["members"]
        self.assertIn("새 표시 이름", [member["name"] for member in members])
        self.assertEqual(self.owner.patch("/api/account/profile", json={"name": "  "}).status_code, 422)

    def test_email_rotation_requires_account_password_and_one_use_proof_for_this_user(self):
        path = "/api/account/email"
        rejected = self.owner.post(path, json={"email": "next@example.test", "password": "incorrect"})
        self.assertEqual(rejected.status_code, 403, rejected.text)
        result = self.owner.post(path, json={"email": "Next@example.test", "password": PASSWORD})
        self.assertEqual(result.status_code, 202, result.text)
        token, _ = mailbox_token(self.owner, "next@example.test", "settings/email")
        self.assertNotIn(token, result.text)
        self.assertEqual(self.owner.get("/api/auth/me").json()["user"]["email"], "owner@example.test")
        other_session = self.other.post(path + "/confirm", json={"token": token})
        self.assertEqual(other_session.status_code, 410, other_session.text)
        old_session = TestClient(self.app)
        self.addCleanup(old_session.close)
        self.assertEqual(old_session.post("/api/auth/login", json={"email": "owner@example.test", "password": PASSWORD}).status_code, 200)
        saved = self.owner.post(path + "/confirm", json={"token": token})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(saved.json()["user"]["email"], "next@example.test")
        self.assertTrue(saved.json()["user"]["email_verified"])
        self.assertIsNone(old_session.get("/api/auth/me").json()["user"])
        self.assertEqual(self.owner.post(path + "/confirm", json={"token": token}).status_code, 410)

    def test_pending_email_change_can_be_reviewed_owned_and_cancelled(self):
        path = "/api/account/email"
        self.assertIsNone(self.owner.get(path).json()["pending"])
        self.assertEqual(self.owner.post(path, json={"email": "next@example.test", "password": PASSWORD}).status_code, 202)
        token, _ = mailbox_token(self.owner, "next@example.test", "settings/email")

        pending = self.owner.get(path)
        self.assertEqual(pending.status_code, 200, pending.text)
        change = pending.json()["pending"]
        self.assertEqual(change["email"], "next@example.test")
        self.assertIsInstance(change["expires_at"], int)
        self.assertNotIn(token, pending.text)
        self.assertIsNone(self.other.get(path).json()["pending"])
        self.assertEqual(self.other.post(path + "/preview", json={"token": token}).status_code, 410)
        preview = self.owner.post(path + "/preview", json={"token": token})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json(), {"current_email": "owner@example.test", "pending": change})
        self.assertEqual(self.owner.get("/api/auth/me").json()["user"]["email"], "owner@example.test")

        older = {**change, "email": "older@example.test"}
        self.assertEqual(self.owner.request("DELETE", path, json=older).status_code, 409)
        self.assertEqual(self.owner.request("DELETE", path, json=change).status_code, 204)
        self.assertIsNone(self.owner.get(path).json()["pending"])
        self.assertEqual(self.owner.post(path + "/preview", json={"token": token}).status_code, 410)
        self.assertEqual(self.owner.post(path + "/confirm", json={"token": token}).status_code, 410)

    def test_history_scope_is_opaque_and_does_not_follow_a_reused_account_id(self):
        old = self.other.get("/api/auth/me").json()["user"]
        self.assertRegex(old["history_scope"], r"^[0-9a-f]{32}$")
        saved = self.other.patch("/api/account/profile", json={"name": "표시 이름 변경"}).json()["user"]
        self.assertEqual(old["history_scope"], saved["history_scope"])
        result = self.other.request("DELETE", "/api/account", json={"password": PASSWORD, "confirmation": "계정 삭제"})
        self.assertEqual(result.status_code, 204, result.text)
        new = register_verified(self.other, "new-account@example.test")
        self.assertEqual(new["id"], old["id"])
        self.assertNotEqual(new["history_scope"], old["history_scope"])

    def test_download_and_removal_use_only_my_owned_data_and_leave_first_owner(self):
        group = self.create_group_with_peer()
        wrong = self.owner.request("DELETE", "/api/account", json={"password": "incorrect", "confirmation": "계정 삭제"})
        self.assertEqual(wrong.status_code, 403, wrong.text)
        data = self.owner.get("/api/account/export")
        self.assertEqual(data.status_code, 200, data.text)
        self.assertIn("attachment", data.headers["content-disposition"])
        self.assertIn('filename="cardy-account.json"', data.headers["content-disposition"])
        self.assertEqual(data.json()["profile"]["name"], "기존 이름")
        self.assertEqual(data.json()["groups"][0]["name"], "공동 장부")
        for private in ("password_hash", "token_hash", "other@example.test", "connected_id"):
            self.assertNotIn(private, data.text)
        removed = self.owner.request("DELETE", "/api/account", json={"password": PASSWORD, "confirmation": "계정 삭제"})
        self.assertEqual(removed.status_code, 204, removed.text)
        self.assertIsNone(self.owner.get("/api/auth/me").json()["user"])
        self.assertEqual(self.other.get(f"/api/groups/{group}").json()["group"]["role"], "owner")

    def test_mail_failure_does_not_invalidate_the_previous_email_change_link(self):
        path = "/api/account/email"
        sent = self.owner.post(path, json={"email": "next@example.test", "password": PASSWORD})
        self.assertEqual(sent.status_code, 202, sent.text)
        token, _ = mailbox_token(self.owner, "next@example.test", "settings/email")
        mailbox = self.app.state.mailer
        self.app.state.mailer = DisabledMailer()
        failed = self.owner.post(path, json={"email": "later@example.test", "password": PASSWORD})
        self.app.state.mailer = mailbox
        self.assertEqual(failed.status_code, 503, failed.text)
        confirmed = self.owner.post(path + "/confirm", json={"token": token})
        self.assertEqual(confirmed.status_code, 200, confirmed.text)
        self.assertEqual(confirmed.json()["user"]["email"], "next@example.test")

    def test_simultaneous_email_changes_send_one_link(self):
        started, release = Event(), Event()
        mailbox = self.app.state.mailer
        staged = []

        class HeldMailer:
            def deliver(self, message):
                if str(message["To"]) == "first@example.test":
                    staged.append(re.search(r"/settings/email/([A-Za-z0-9_-]{43})", message.get_content())[1])
                    started.set()
                    if not release.wait(timeout=5):
                        raise RuntimeError("Test did not release the queued delivery")
                return mailbox.deliver(message)

        self.app.state.mailer = HeldMailer()
        path = "/api/account/email"
        with ThreadPoolExecutor(max_workers=2) as workers:
            first = workers.submit(self.owner.post, path, json={"email": "first@example.test", "password": PASSWORD})
            try:
                self.assertTrue(started.wait(timeout=5))
                pending = self.owner.post(path + "/confirm", json={"token": staged[0]})
                self.assertEqual(pending.status_code, 409, pending.text)
                second = self.owner.post(path, json={"email": "second@example.test", "password": PASSWORD})
                self.assertEqual(second.status_code, 409, second.text)
            finally:
                release.set()
            self.assertEqual(first.result(timeout=6).status_code, 202)
        self.app.state.mailer = mailbox
        token, _ = mailbox_token(self.owner, "first@example.test", "settings/email")
        confirmed = self.owner.post(path + "/confirm", json={"token": token})
        self.assertEqual(confirmed.status_code, 200, confirmed.text)
        with self.assertRaises(AssertionError):
            mailbox_token(self.owner, "second@example.test", "settings/email")

    def test_removal_requires_disconnecting_cards_and_preserves_data_while_blocked(self):
        response = self.owner.post("/api/cards/connections", json={"issuer": "0304", "username": "demo", "password": "demo"})
        self.assertEqual(response.status_code, 200, response.text)
        data = self.owner.get("/api/account/export").json()
        self.assertEqual(data["cards"][0]["issuer"], "0304")
        self.assertNotIn("source_number", str(data))
        pending = self.owner.request("DELETE", "/api/account", json={"password": PASSWORD, "confirmation": "계정 삭제"})
        self.assertEqual(pending.status_code, 409, pending.text)
        self.assertIsNotNone(self.owner.get("/api/auth/me").json()["user"])
        self.assertEqual(self.owner.delete("/api/cards/connections/0304").status_code, 200)
        removed = self.owner.request("DELETE", "/api/account", json={"password": PASSWORD, "confirmation": "계정 삭제"})
        self.assertEqual(removed.status_code, 204, removed.text)

    def test_legacy_account_can_confirm_its_existing_address(self):
        with self.app.state.db.write() as connection:
            connection.execute("DELETE FROM user_email_verification WHERE user_id=?", (self.owner_id,))
        self.assertEqual(self.owner.get("/api/auth/me").json()["user"]["verification_status"], "legacy")
        changed = self.owner.post("/api/account/email", json={"email": "owner@example.test", "password": PASSWORD})
        self.assertEqual(changed.status_code, 202, changed.text)
        token, _ = mailbox_token(self.owner, "owner@example.test", "settings/email")
        response = self.owner.post("/api/account/email/confirm", json={"token": token})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["user"]["verification_status"], "verified")

    def test_own_private_note_and_alias_in_export(self):
        group = self.create_group_with_peer()
        wallet = self.owner.post("/api/cards/connections", json={"issuer": "0304", "username": "demo", "password": "demo"})
        selected = wallet.json()["cards"][0]["id"]
        result = self.owner.post("/api/cards/register", json={"card_ids": [selected]})
        self.assertEqual(result.status_code, 200, result.text)
        with self.app.state.db.write() as connection:
            transaction = connection.execute("SELECT id FROM transactions WHERE card_id=? LIMIT 1", (selected,)).fetchone()
            connection.execute("INSERT INTO transaction_private VALUES (?, ?, ?)",
                               (transaction["id"], "내 개인 메모", '["개인"]'))
            connection.execute("INSERT INTO group_member_aliases VALUES (?, ?, ?)", (group, self.owner_id, "내 별명"))
            connection.execute("INSERT INTO group_member_aliases VALUES (?, ?, ?)", (group, self.other_id, "다른 별명"))
        exported = self.owner.get("/api/account/export")
        self.assertEqual(exported.status_code, 200, exported.text)
        row = next(row for row in exported.json()["transactions"] if row["id"] == transaction["id"])
        self.assertEqual((row["note"], row["tags"]), ("내 개인 메모", ["개인"]))
        self.assertEqual(exported.json()["groups"][0]["alias"], "내 별명")
        self.assertNotIn("다른 별명", exported.text)
        self.assertNotIn("내 개인 메모", self.other.get("/api/account/export").text)

    def create_group_with_peer(self):
        group = self.owner.post("/api/groups", json={"name": "공동 장부"}).json()["group"]["id"]
        invited = self.owner.post(f"/api/groups/{group}/invitations", json={"email": "other@example.test"})
        self.assertEqual(invited.status_code, 201, invited.text)
        token, _ = mailbox_token(self.owner, "other@example.test", "invite")
        self.assertEqual(self.other.post("/api/groups/invitations/redeem", json={"token": token}).status_code, 200)
        return group
