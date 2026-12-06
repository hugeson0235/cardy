from dataclasses import replace
from http.cookies import SimpleCookie
import os
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch
from urllib.parse import urljoin

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.main import create_app


class AppSecurityTest(unittest.TestCase):
    def setUp(self):
        self.directory = self.enterContext(TemporaryDirectory())
        self.settings = Settings(db_path=Path(self.directory) / "test.sqlite3", sync_enabled=False)
        self.client = self.enterContext(TestClient(create_app(self.settings)))

    def test_browser_cross_origin_cannot_change_session_or_user_data(self):
        credentials = {"email": "owner@example.com", "password": "sufficient-length-password"}
        self.assertEqual(self.client.post("/api/auth/register", json=credentials,
                                         headers={"Origin": "https://different.example"}).status_code, 403)
        response = self.client.post("/api/auth/register", json=credentials, headers={"Origin": "http://testserver"})
        self.assertEqual(response.status_code, 201)
        self.assertIn("httponly", response.headers["set-cookie"].lower())
        self.assertEqual(self.client.post("/api/auth/logout", headers={"Sec-Fetch-Site": "cross-site"}).status_code, 403)
        self.assertIsNotNone(self.client.get("/api/auth/me").json()["user"])

    def test_prefixed_api_retains_request_protection_and_scoped_sessions(self):
        origin = "https://ledger.example"
        settings = replace(self.settings, public_origin=origin, secure_cookie=True)
        credentials = {"email": "member@example.com", "password": "sufficient-length-password"}
        with TestClient(create_app(settings), base_url=origin, root_path="/agent") as client:
            response = client.post("/agent/api/auth/register", json=credentials,
                                   headers={"Origin": "https://different.example"})
            self.assertEqual(response.status_code, 403)
            self.assertEqual(response.headers["cache-control"], "no-store")

            response = client.post("/agent/api/auth/register", json=credentials, headers={"Origin": origin})
            self.assertEqual(response.status_code, 201)
            cookie = SimpleCookie(response.headers["set-cookie"])["ledger_session"]
            self.assertEqual(cookie["path"], "/agent")
            self.assertEqual(cookie["samesite"], "lax")
            self.assertTrue(cookie["secure"])
            self.assertTrue(cookie["httponly"])
            self.assertEqual(client.get("/agent/api/auth/me").json()["user"]["email"], credentials["email"])
            response = client.get("/agent/api/groups")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["cache-control"], "no-store")

            response = client.post("/agent/api/auth/logout", headers={"Sec-Fetch-Site": "cross-site"})
            self.assertEqual(response.status_code, 403)
            response = client.post("/agent/api/auth/logout", headers={"Origin": origin})
            self.assertEqual(response.status_code, 200)
            cookie = SimpleCookie(response.headers["set-cookie"])["ledger_session"]
            self.assertEqual((cookie["path"], cookie["max-age"]), ("/agent", "0"))
            self.assertIsNone(client.cookies.get("ledger_session"))
            self.assertIsNone(client.get("/agent/api/auth/me").json()["user"])

    def test_prefixed_homepage_loads_assets_from_the_mount(self):
        static = Path(self.directory) / "static"
        (static / "ui").mkdir(parents=True)
        (static / "ui-index.html").write_text(
            '<link rel="stylesheet" href="./static/ui/index-style.css">'
            '<script type="module" src="./static/ui/index-script.js"></script>',
            encoding="utf-8",
        )
        for name in ("index-style.css", "index-script.js"):
            (static / "ui" / name).write_text("", encoding="utf-8")
        with patch("ledger.main._STATIC", static):
            with TestClient(create_app(self.settings), root_path="/agent") as client:
                response = client.get("/agent/")
                self.assertEqual(response.status_code, 200)
                self.assertIn("frame-ancestors 'none'", response.headers["content-security-policy"])
                self.assertEqual(response.headers["x-frame-options"], "DENY")
                self.assertEqual(response.headers["referrer-policy"], "no-referrer")
                self.assertEqual(response.headers["x-content-type-options"], "nosniff")
                assets = re.findall(r'(?:href|src)="([^"]+\.(?:css|js))"', response.text)
                urls = [urljoin(str(response.url), asset) for asset in assets]
                self.assertEqual(urls, ["http://testserver/agent/static/ui/index-style.css",
                                        "http://testserver/agent/static/ui/index-script.js"])
                for url in urls:
                    self.assertEqual(client.get(url).status_code, 200)

    def test_validation_response_does_not_echo_submitted_password(self):
        secret = "not-for-the-response" * 200
        response = self.client.post("/api/auth/register", json={"email": "x@y.test", "password": secret})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("not-for-the-response", response.text)
        self.assertEqual(response.headers["cache-control"], "no-store")

    def test_card_connection_accepts_only_eligible_password_credentials(self):
        account = {"email": "owner@example.test", "password": "app-test-password"}
        self.assertEqual(self.client.post("/api/auth/register", json=account).status_code, 201)
        path = "/api/cards/connections"
        credentials = {"issuer": "0301", "username": "card-account", "password": "card-password"}
        response = self.client.post(path, json={**credentials, "issuer": "0002"})
        self.assertEqual(response.status_code, 400)

        file_data = "dGVzdC1jZXJ0aWZpY2F0ZQ=="
        for extra in ({"login_method": "certificate", "pfx_file": file_data},
                      {"der_file": file_data, "key_file": file_data}):
            with self.subTest(fields=list(extra)):
                response = self.client.post(path, json={**credentials, **extra})
                self.assertEqual(response.status_code, 422)
                self.assertNotIn(file_data, response.text)
                self.assertNotIn(credentials["password"], response.text)
        self.assertEqual(self.client.get("/api/cards").json()["connections"], [])

        response = self.client.post(path, json=credentials)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["cards"][0]["issuer_name"], "KB국민카드")
        self.assertEqual(self.client.post(path, json={**credentials, "login_method": "password"}).status_code, 200)

    def test_local_encryption_key_survives_app_restart(self):
        ciphertext = self.settings.cipher().encrypt(b"connection identifier")
        self.assertEqual(self.settings.cipher().decrypt(ciphertext), b"connection identifier")

    def test_mcp_api_key_loads_from_env_without_appearing_in_settings_repr(self):
        with patch.dict(os.environ, {"MCP_API_KEY": " test-only-key "}), patch("ledger.config.load_dotenv"):
            settings = Settings.from_env()
        self.assertEqual(settings.mcp_api_key, "test-only-key")
        self.assertNotIn("test-only-key", repr(settings))

    def test_scheduler_polls_without_a_browser_request(self):
        called = Event()
        settings = replace(self.settings, sync_enabled=True, sync_hour_kst=8)
        with patch("ledger.main.cards.run_due_syncs", side_effect=lambda *_: called.set()) as poll:
            with TestClient(create_app(settings)):
                self.assertTrue(called.wait(timeout=5))
                self.assertEqual(poll.call_args.args[1], 8)


if __name__ == "__main__":
    unittest.main()
