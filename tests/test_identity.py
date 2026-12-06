from dataclasses import replace
from email.message import EmailMessage
from email import policy
from email.parser import BytesParser
from io import BytesIO
from hashlib import sha256
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event, Thread
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.identity import AVATAR_MAX_BYTES, _password_hash
from ledger.main import create_app
from ledger.mail import DisabledMailer, SmtpMailer


PASSWORD = "a-long-test-password"


class BlockingMailer:
    def __init__(self, mailbox):
        self.mailbox = mailbox
        self.started = Event()
        self.release = Event()

    def deliver(self, message):
        self.started.set()
        if not self.release.wait(5):
            raise AssertionError("test did not release the mail delivery")
        return self.mailbox.deliver(message)


class DeliveredBeforeReturnMailer(BlockingMailer):
    @property
    def directory(self):
        return self.mailbox.directory

    def deliver(self, message):
        result = self.mailbox.deliver(message)
        self.started.set()
        if not self.release.wait(5):
            raise AssertionError("test did not release the mail delivery")
        return result


def register_unverified(client, email, name=None, **fields):
    response = client.post("/api/auth/register", json={"email": email, "password": PASSWORD, "name": name, **fields})
    assert response.status_code == 201, response.text
    return response.json()


def mailbox_token(client, email, route):
    folder = client.app.state.mailer.directory
    for path in sorted(folder.glob("*.eml"), key=lambda item: (item.stat().st_mtime_ns, item.name), reverse=True):
        message = BytesParser(policy=policy.default).parsebytes(path.read_bytes())
        if str(message["To"]) != email:
            continue
        token = re.search(rf"#/{route}/([A-Za-z0-9_-]{{43}})", message.get_content())
        if token:
            return token[1], message.get_content()
    raise AssertionError("Matching message was not delivered to the test mailbox")


def register_verified(client, email, name=None):
    profile = register_unverified(client, email, name)["user"]
    token, _ = mailbox_token(client, profile["email"], "verify")
    response = client.post("/api/auth/verify-email", json={"token": token})
    assert response.status_code == 200, response.text
    return response.json()["user"]


class AccountTest(unittest.TestCase):
    def setUp(self):
        temp = Path(self.enterContext(TemporaryDirectory()))
        self.app = create_app(Settings(db_path=temp / "account.sqlite3", sync_enabled=False))
        self.client = self.enterContext(TestClient(self.app))
        self.other = TestClient(self.app)
        self.addCleanup(self.other.close)

    def test_new_users_can_log_in_but_must_complete_their_own_verification(self):
        signup = register_unverified(self.client, "first@example.test")
        self.assertFalse(signup["user"]["email_verified"])
        self.assertEqual(signup["verification"]["status"], "sent")
        token, body = mailbox_token(self.client, "first@example.test", "verify")
        self.assertNotIn(token, str(signup))
        self.assertIn("http://testserver/#/verify/", body)
        register_unverified(self.other, "other@example.test")
        self.assertEqual(self.other.post("/api/auth/verify-email", json={"token": token}).status_code, 410)
        self.assertEqual(self.client.post("/api/groups", json={"name": "가족"}).status_code, 403)
        response = self.client.post("/api/auth/verify-email", json={"token": token})
        self.assertTrue(response.json()["user"]["email_verified"])
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": token}).status_code, 410)
        self.assertEqual(self.client.post("/api/groups", json={"name": "가족"}).status_code, 201)

    def test_expired_token_can_be_replaced_and_preserves_the_invitation_context(self):
        invite_token = "a" * 43
        register_unverified(self.client, "first@example.test", invite_token=invite_token)
        token, body = mailbox_token(self.client, "first@example.test", "verify")
        self.assertIn(f"?invite={invite_token}", body)
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_email_verification SET expires_at = 0, last_sent_at = 0")
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": token}).status_code, 410)
        result = self.client.post("/api/auth/verification/resend", json={"invite_token": invite_token})
        self.assertEqual(result.json()["verification"]["status"], "sent")
        new_token, body = mailbox_token(self.client, "first@example.test", "verify")
        self.assertNotEqual(new_token, token)
        self.assertIn(f"?invite={invite_token}", body)
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": token}).status_code, 410)
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": new_token}).status_code, 200)

    def test_password_reset_keeps_requests_neutral_and_revokes_old_sessions(self):
        account = register_verified(self.client, "reset@example.test")
        login = {"email": account["email"], "password": PASSWORD}
        self.assertEqual(self.other.post("/api/auth/login", json=login).status_code, 200)
        endpoint = "/api/auth/password-reset/request"
        known = self.client.post(endpoint, json={"email": account["email"]})
        unknown = self.client.post(endpoint, json={"email": "absent@example.test"})
        self.assertEqual((known.status_code, known.json()), (202, unknown.json()))
        self.assertEqual(unknown.status_code, 202)
        token, body = mailbox_token(self.client, account["email"], "reset")
        self.assertIn(f"http://testserver/#/reset/{token}", body)
        with self.app.state.db.read() as connection:
            row = connection.execute("SELECT token_hash, expires_at FROM user_password_reset").fetchone()
        self.assertEqual(row["token_hash"], sha256(token.encode()).digest())
        self.assertGreater(row["expires_at"], time.time())
        new_password = "reset-completed-password"
        confirmation = "/api/auth/password-reset/confirm"
        request = {"token": token, "password": new_password}
        self.assertEqual(self.client.post(confirmation, json=request).status_code, 200)
        self.assertIsNone(self.client.get("/api/auth/me").json()["user"])
        self.assertIsNone(self.other.get("/api/auth/me").json()["user"])
        self.assertEqual(self.client.post(confirmation, json=request).status_code, 410)
        self.assertEqual(self.client.post("/api/auth/login", json=login).status_code, 401)
        self.assertEqual(self.client.post("/api/auth/login", json={**login, "password": new_password}).status_code, 200)

    def test_password_reset_cooldown_replacement_and_expiry(self):
        account = register_verified(self.client, "reset@example.test")
        endpoint = "/api/auth/password-reset/request"
        payload = {"email": account["email"]}
        self.assertEqual(self.client.post(endpoint, json=payload).status_code, 202)
        original, _ = mailbox_token(self.client, account["email"], "reset")
        self.assertEqual(self.client.post(endpoint, json=payload).status_code, 202)
        self.assertEqual(mailbox_token(self.client, account["email"], "reset")[0], original)
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_password_reset SET requested_at=0")
        self.assertEqual(self.client.post(endpoint, json=payload).status_code, 202)
        replacement, _ = mailbox_token(self.client, account["email"], "reset")
        self.assertNotEqual(replacement, original)
        confirmation = "/api/auth/password-reset/confirm"
        self.assertEqual(self.client.post(confirmation, json={"token": original, "password": PASSWORD}).status_code, 410)
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_password_reset SET expires_at=0")
        self.assertEqual(self.client.post(confirmation, json={"token": replacement, "password": PASSWORD}).status_code, 410)

    def test_password_reset_never_sends_to_unverified_or_legacy_addresses(self):
        legacy_email = "old-unproven@example.test"
        pending_email = "new-unproven@example.test"
        salt = b"legacy fixture salt"
        with self.app.state.db.write() as connection:
            connection.execute("INSERT INTO users(email, name, password_salt, password_hash) VALUES (?,?,?,?)",
                               (legacy_email, "이전 장부 사용자", salt, _password_hash(PASSWORD, salt)))
        register_unverified(self.client, pending_email)
        endpoint = "/api/auth/password-reset/request"
        expected = self.client.post(endpoint, json={"email": "absent@example.test"}).json()
        for email in (legacy_email, pending_email):
            response = self.client.post(endpoint, json={"email": email})
            self.assertEqual((response.status_code, response.json()), (202, expected))
            with self.assertRaises(AssertionError):
                mailbox_token(self.client, email, "reset")

    def test_failed_reset_mail_does_not_replace_a_delivered_link(self):
        account = register_verified(self.client, "mail-error-reset@example.test")
        address = {"email": account["email"]}
        endpoint = "/api/auth/password-reset/request"
        self.assertEqual(self.client.post(endpoint, json=address).status_code, 202)
        token, _ = mailbox_token(self.client, account["email"], "reset")
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_password_reset SET requested_at=0")
        self.app.state.mailer = DisabledMailer()
        response = self.client.post(endpoint, json=address)
        self.assertEqual((response.status_code, response.json()), (202, {"ok": True}))
        confirmed = self.client.post("/api/auth/password-reset/confirm", json={"token": token, "password": "replacement-pass"})
        self.assertEqual(confirmed.status_code, 200)

    def test_received_reset_link_reports_pending_while_transport_is_finishing(self):
        email = register_verified(self.client, "transport-pending-reset@example.test")["email"]
        blocked = DeliveredBeforeReturnMailer(self.app.state.mailer)
        self.app.state.mailer = blocked
        requests = []
        reset = "/api/auth/password-reset/confirm"
        thread = Thread(target=lambda: requests.append(self.other.post("/api/auth/password-reset/request", json={"email": email}).status_code))
        thread.start()
        try:
            self.assertTrue(blocked.started.wait(5))
            token, _ = mailbox_token(self.client, email, "reset")
            change = {"token": token, "password": "replacement-pass"}
            self.assertEqual(self.client.post(reset, json=change).status_code, 409)
        finally:
            blocked.release.set()
            thread.join(5)
        self.assertEqual(requests, [202])
        self.assertEqual(self.client.post(reset, json=change).status_code, 200)

    def test_failed_verification_resend_keeps_the_latest_delivered_link_and_cooldown(self):
        email = "mail-error-verify@example.test"
        register_unverified(self.client, email)
        token, _ = mailbox_token(self.client, email, "verify")
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_email_verification SET last_sent_at=0")
        self.app.state.mailer = DisabledMailer()
        endpoint = "/api/auth/verification/resend"
        result = self.client.post(endpoint).json()["verification"]
        self.assertEqual(result["status"], "unavailable")
        self.assertGreater(result["retry_at"], result["last_sent_at"])
        self.assertEqual(self.client.post(endpoint).status_code, 429)
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": token}).status_code, 200)

    def test_received_verification_link_reports_pending_while_transport_is_finishing(self):
        email = "transport-pending-verify@example.test"
        register_unverified(self.client, email)
        original, _ = mailbox_token(self.client, email, "verify")
        self.other.cookies.update(self.client.cookies)
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_email_verification SET last_sent_at=0")
        blocked = DeliveredBeforeReturnMailer(self.app.state.mailer)
        self.app.state.mailer = blocked
        results = []
        verify = "/api/auth/verify-email"
        thread = Thread(target=lambda: results.append(self.other.post("/api/auth/verification/resend").status_code))
        thread.start()
        try:
            self.assertTrue(blocked.started.wait(5))
            newer, _ = mailbox_token(self.client, email, "verify")
            self.assertNotEqual(newer, original)
            self.assertEqual(self.client.post(verify, json={"token": newer}).status_code, 409)
        finally:
            blocked.release.set()
            thread.join(5)
        self.assertEqual(results, [200])
        self.assertEqual(self.client.post(verify, json={"token": newer}).status_code, 200)

    def test_consuming_a_delivered_reset_link_invalidates_an_inflight_resend(self):
        account = register_verified(self.client, "racing-reset@example.test")
        email = account["email"]
        endpoint = "/api/auth/password-reset/request"
        self.client.post(endpoint, json={"email": email})
        original, _ = mailbox_token(self.client, email, "reset")
        with self.app.state.db.write() as connection:
            connection.execute("UPDATE user_password_reset SET requested_at=0")
            connection.execute("INSERT INTO account_email_change_attempts VALUES (?,?,?)",
                               (account["id"], sha256(b"synthetic staged email change").digest(), int(time.time()) + 60))
        mailbox = self.app.state.mailer
        blocked = BlockingMailer(mailbox)
        self.app.state.mailer = blocked
        attempts = []
        thread = Thread(target=lambda: attempts.append(self.other.post(endpoint, json={"email": email}).status_code))
        thread.start()
        try:
            self.assertTrue(blocked.started.wait(5))
            confirm = "/api/auth/password-reset/confirm"
            self.assertEqual(self.client.post(confirm, json={"token": original, "password": "replacement-pass"}).status_code, 200)
        finally:
            blocked.release.set()
            thread.join(5)
        self.assertEqual(attempts, [202])
        self.app.state.mailer = mailbox
        later, _ = mailbox_token(self.client, email, "reset")
        self.assertNotEqual(later, original)
        self.assertEqual(self.client.post(confirm, json={"token": later, "password": "another-long-password"}).status_code, 410)
        with self.app.state.db.read() as connection:
            self.assertIsNone(connection.execute("SELECT 1 FROM account_email_change_attempts WHERE user_id=?", (account["id"],)).fetchone())

    def test_password_reset_checks_that_address_is_still_verified_on_confirmation(self):
        account = register_verified(self.client, "reset@example.test")
        self.client.post("/api/auth/password-reset/request", json={"email": account["email"]})
        token, _ = mailbox_token(self.client, account["email"], "reset")
        with self.app.state.db.write() as connection:
            connection.execute("DELETE FROM user_email_verification WHERE user_id=?", (account["id"],))
        response = self.client.post("/api/auth/password-reset/confirm", json={"token": token, "password": "replacement-pass"})
        self.assertEqual(response.status_code, 410)

    def test_pending_account_can_correct_email_and_see_resend_cooldown(self):
        old_email = "incorrect@example.test"
        new_email = "corrected@example.test"
        invite = "a" * 43
        signup = register_unverified(self.client, old_email)
        old_token, _ = mailbox_token(self.client, old_email, "verify")
        delivery = signup["verification"]
        self.assertEqual(delivery["email"], old_email)
        self.assertGreater(delivery["retry_at"], delivery["last_sent_at"])
        self.assertEqual(self.client.get("/api/auth/me").json()["user"]["verification"], delivery)
        update = "/api/auth/verification/email"
        self.assertEqual(self.other.patch(update, json={"email": new_email}).status_code, 401)
        response = self.client.patch(update, json={"email": new_email, "invite_token": invite})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["id"], signup["user"]["id"])
        self.assertEqual(response.json()["verification"]["email"], new_email)
        token, body = mailbox_token(self.client, new_email, "verify")
        self.assertIn(f"?invite={invite}", body)
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": old_token}).status_code, 410)
        self.assertEqual(self.client.post("/api/auth/verify-email", json={"token": token}).status_code, 200)
        self.assertEqual(self.client.patch(update, json={"email": old_email}).status_code, 409)

    def test_support_request_is_durable_and_has_a_reference(self):
        response = self.client.post("/api/auth/help", json={
            "email": "question@example.test", "message": "가입 메일이 오지 않아요.",
        })
        self.assertEqual(response.status_code, 201)
        reference = response.json()["reference"]
        with self.app.state.db.read() as connection:
            stored = connection.execute("SELECT email, message FROM support_requests WHERE reference=?", (reference,)).fetchone()
        self.assertEqual(tuple(stored), ("question@example.test", "가입 메일이 오지 않아요."))

    def test_mail_links_keep_the_public_origin_and_mount_prefix(self):
        settings = Settings(db_path=self.app.state.db.path.with_name("mounted.sqlite3"), sync_enabled=False,
                            public_origin="https://ledger.example.test", secure_cookie=True)
        with TestClient(create_app(settings), base_url=settings.public_origin, root_path="/agent") as mounted:
            result = mounted.post("/agent/api/auth/register",
                                  json={"email": "mounted@example.test", "password": PASSWORD})
            self.assertEqual(result.status_code, 201)
            token, body = mailbox_token(mounted, "mounted@example.test", "verify")
            self.assertIn(f"https://ledger.example.test/agent/#/verify/{token}", body)
            self.assertEqual(mounted.post("/agent/api/auth/verify-email", json={"token": token}).status_code, 200)

    def test_avatar_is_reencoded_and_only_visible_to_the_account_or_group_peers(self):
        from PIL import Image

        owner = register_verified(self.client, "owner@example.test")
        register_verified(self.other, "guest@example.test")
        unsafe_bytes = b'<svg xmlns="http://www.w3.org/2000/svg"><script>text</script></svg>'
        avatar_endpoint = "/api/auth/avatar"
        self.assertEqual(self.client.put(avatar_endpoint, content=unsafe_bytes,
                                        headers={"Content-Type": "image/svg+xml"}).status_code, 415)
        self.assertEqual(self.client.put(avatar_endpoint, content=unsafe_bytes,
                                        headers={"Content-Type": "image/png"}).status_code, 422)
        self.assertEqual(self.client.put(avatar_endpoint, content=b"x" * (AVATAR_MAX_BYTES + 1),
                                        headers={"Content-Type": "image/png"}).status_code, 413)
        raw = BytesIO()
        Image.new("RGB", (600, 400), "green").save(raw, "PNG")
        response = self.client.put(avatar_endpoint, content=raw.getvalue() + unsafe_bytes,
                                   headers={"Content-Type": "image/png"})
        self.assertEqual(response.status_code, 200)
        url = response.json()["user"]["avatar_url"]
        self.assertEqual(self.client.get("/api/auth/me").json()["user"]["avatar_url"], url)
        image = self.client.get(url)
        self.assertEqual(image.headers["content-type"], "image/webp")
        self.assertNotIn(unsafe_bytes, image.content)
        with Image.open(BytesIO(image.content)) as normalized:
            self.assertEqual(normalized.size, (320, 213))
        self.assertEqual(self.other.get(url).status_code, 404)
        group = self.client.post("/api/groups", json={"name": "사진 테스트"}).json()["group"]
        path = f"/api/groups/{group['id']}"
        self.assertEqual(self.client.post(path + "/invitations", json={"email": "guest@example.test"}).status_code, 201)
        token, _ = mailbox_token(self.client, "guest@example.test", "invite")
        self.assertEqual(self.other.post("/api/groups/invitations/redeem", json={"token": token}).status_code, 200)
        detail = self.other.get(path).json()
        self.assertEqual(next(member for member in detail["members"] if member["id"] == owner["id"])["avatar_url"], url)
        self.assertEqual(self.other.get(url).status_code, 200)
        self.assertIsNone(self.client.delete(avatar_endpoint).json()["user"]["avatar_url"])
        self.assertEqual(self.other.get(url).status_code, 404)

    def test_existing_users_without_a_verification_record_stay_trusted(self):
        salt = b"legacy fixture salt"
        with self.app.state.db.write() as connection:
            connection.execute("INSERT INTO users(email, name, password_salt, password_hash) VALUES (?,?,?,?)",
                               ("legacy@example.test", "장부 사용자", salt, _password_hash(PASSWORD, salt)))
        result = self.client.post("/api/auth/login", json={"email": "legacy@example.test", "password": PASSWORD})
        self.assertTrue(result.json()["user"]["email_verified"])
        self.assertEqual(result.json()["user"]["verification_status"], "legacy")
        self.assertEqual(self.client.post("/api/groups", json={"name": "가족"}).status_code, 201)

    def test_invited_account_must_verify_and_can_then_accept_the_same_invite(self):
        register_verified(self.client, "owner@example.test")
        group = self.client.post("/api/groups", json={"name": "이어지는 초대"}).json()["group"]
        path = f"/api/groups/{group['id']}"
        response = self.client.post(path + "/invitations", json={"email": "guest@example.test"})
        self.assertEqual(response.json()["invitation"]["status"], "pending")
        invite_token, _ = mailbox_token(self.client, "guest@example.test", "invite")
        self.assertNotIn(invite_token, response.text)
        register_unverified(self.other, "guest@example.test", invite_token=invite_token)
        redeem_path = "/api/groups/invitations/redeem"
        self.assertEqual(self.other.post(redeem_path, json={"token": invite_token}).status_code, 403)
        token, body = mailbox_token(self.other, "guest@example.test", "verify")
        self.assertIn(f"?invite={invite_token}", body)
        self.assertEqual(self.other.post("/api/auth/verify-email", json={"token": token}).status_code, 200)
        self.assertEqual(self.other.post(redeem_path, json={"token": invite_token}).status_code, 200)
        self.assertEqual(self.client.get(path).json()["invitations"][0]["status"], "accepted")

    def test_failed_invite_is_visible_and_resend_rotates_the_token(self):
        register_verified(self.client, "owner@example.test")
        group = self.client.post("/api/groups", json={"name": "다시 보내기"}).json()["group"]
        path = f"/api/groups/{group['id']}"
        mailbox = self.app.state.mailer
        self.app.state.mailer = DisabledMailer()
        result = self.client.post(path + "/invitations", json={"email": "guest@example.test"}).json()["invitation"]
        self.assertEqual((result["status"], result["delivery_status"]), ("failed", "unavailable"))
        self.assertEqual(self.client.get(path).json()["invitations"][0], result)
        self.app.state.mailer = mailbox
        url = f"{path}/invitations/{result['id']}/resend"
        self.assertEqual(self.client.post(url).json()["invitation"]["status"], "pending")
        original, _ = mailbox_token(self.client, "guest@example.test", "invite")
        self.assertEqual(self.client.post(url).status_code, 200)
        current, _ = mailbox_token(self.client, "guest@example.test", "invite")
        self.assertNotEqual(original, current)


class SmtpMailerTest(unittest.TestCase):
    def test_smtp_links_require_an_explicit_public_origin(self):
        value = replace(Settings(), mail_mode="smtp", smtp_host="example.test", mail_from="mail@example.test")
        with self.assertRaisesRegex(ValueError, "PUBLIC_ORIGIN"):
            value.validate()
        replace(value, public_origin="https://ledger.example.test").validate()

    def test_smtp_transport_negotiates_tls_before_sending_and_reports_rejection(self):
        settings = replace(Settings(), mail_mode="smtp", smtp_host="example.test", smtp_username="mailer",
                           smtp_password="test-secret", mail_from="mail@example.test")
        message = EmailMessage()
        message["From"] = settings.mail_from
        message["To"] = "guest@example.test"
        message.set_content("Synthetic invite")
        with patch("ledger.mail.smtplib.SMTP") as connect:
            server = connect.return_value
            server.send_message.return_value = {}
            self.assertEqual(SmtpMailer(settings).deliver(message), "sent")
            operations = [call[0] for call in server.mock_calls]
            self.assertLess(operations.index("starttls"), operations.index("login"))
            self.assertLess(operations.index("login"), operations.index("send_message"))
            server.send_message.return_value = {"guest@example.test": (550, b"Rejected")}
            self.assertEqual(SmtpMailer(settings).deliver(message), "failed")

    def test_cardy_defaults_and_support_email_env_fallback(self):
        self.assertEqual(Settings().mail_from, "cardy@localhost.invalid")
        with self.assertRaisesRegex(ValueError, "MAIL_FROM"):
            replace(Settings(), mail_mode="smtp", smtp_host="example.test",
                    public_origin="https://ledger.example.test").validate()
        with patch("ledger.config.load_dotenv"):
            with patch.dict("os.environ", {"CARDY_SUPPORT_EMAIL": "help@cardy.test"}, clear=True):
                self.assertEqual(Settings.from_env().support_email, "help@cardy.test")
            with patch.dict("os.environ", {"CARDNOTE_SUPPORT_EMAIL": "legacy@cardy.test"}, clear=True):
                self.assertEqual(Settings.from_env().support_email, "legacy@cardy.test")
            with patch.dict(
                "os.environ",
                {"CARDY_SUPPORT_EMAIL": "help@cardy.test", "CARDNOTE_SUPPORT_EMAIL": "legacy@cardy.test"},
                clear=True,
            ):
                self.assertEqual(Settings.from_env().support_email, "help@cardy.test")
        with TemporaryDirectory() as directory:
            app = create_app(Settings(db_path=Path(directory) / "brand.sqlite3", sync_enabled=False))
            self.assertEqual(app.title, "Cardy")
            with TestClient(app) as client:
                response = client.post("/api/auth/register",
                                       json={"email": "brand@example.test", "password": PASSWORD})
                self.assertEqual(response.status_code, 201)
                eml = next(app.state.mailer.directory.glob("*.eml"))
                message = BytesParser(policy=policy.default).parsebytes(eml.read_bytes())
                self.assertEqual(message["From"], "cardy@localhost.invalid")
                self.assertIn("[Cardy]", message["Subject"])
                self.assertIn("Cardy", message.get_content())
