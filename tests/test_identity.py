from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient

from ledger import identity
from ledger.config import Settings
from ledger.main import create_app


class IdentityTest(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.app = create_app(Settings(db_path=Path(directory) / "identity.db", sync_enabled=False))
        self.client = self.enterContext(TestClient(self.app))
        self.db = self.app.state.db
        self.credentials = {"email": "  Alice@Example.TEST  ", "password": "sufficient-password"}

    def test_register_login_logout_and_me_share_sessions(self):
        self.assertEqual(self.client.get("/api/auth/me").json(), {"user": None})
        response = self.client.post("/api/auth/register", json=self.credentials)
        self.assertEqual(response.status_code, 201)
        user = {"id": 1, "email": "alice@example.test", "name": "alice"}
        self.assertEqual(response.json(), {"user": user})
        first_token = self.client.cookies["ledger_session"]
        self.assertEqual(identity.get_user_by_token(self.db, first_token), user)
        self.assertEqual(self.client.get("/api/auth/me").json(), {"user": user})
        self.assertEqual(self.client.get("/api/cards").status_code, 200)
        self.assertEqual(self.client.post("/api/auth/register", json=self.credentials).status_code, 409)

        wrong = self.client.post("/api/auth/login", json={**self.credentials, "password": "incorrect"})
        self.assertEqual(wrong.status_code, 401)
        response = self.client.post("/api/auth/login", json=self.credentials)
        self.assertEqual((response.status_code, response.json()), (200, {"user": user}))
        second_token = self.client.cookies["ledger_session"]
        self.assertNotEqual(first_token, second_token)
        self.assertIsNone(identity.get_user_by_token(self.db, first_token))

        response = self.client.post("/api/auth/logout")
        self.assertEqual((response.status_code, response.json()), (200, {"ok": True}))
        self.assertIsNone(identity.get_user_by_token(self.db, second_token))
        self.assertEqual(self.client.get("/api/auth/me").json(), {"user": None})

    def test_direct_service_sessions_are_hashed_independent_and_expire(self):
        user, first = identity.register_user(self.db, **self.credentials, name=" Alice Kim ")
        logged_in, second = identity.login_user(self.db, **self.credentials)
        self.assertEqual(user, {"id": 1, "email": "alice@example.test", "name": "Alice Kim"})
        self.assertEqual(user, logged_in)
        self.assertIsNone(identity.get_user_by_token(self.db, "invalid-token"))
        with self.db.read() as conn:
            self.assertEqual({row["token_hash"] for row in conn.execute("SELECT token_hash FROM sessions")},
                             {sha256(token.encode()).digest() for token in (first, second)})
        identity.logout_session(self.db, first)
        identity.logout_session(self.db, None)
        self.assertIsNone(identity.get_user_by_token(self.db, first))
        self.assertEqual(identity.get_user_by_token(self.db, second), user)
        with self.db.write() as conn:
            conn.execute("UPDATE sessions SET expires_at = 0")
        self.assertIsNone(identity.get_user_by_token(self.db, second))

    def test_existing_passwords_work_with_legacy_unverified_accounts(self):
        salt = b"legacy-cardy-salt"
        with self.db.write() as conn:
            conn.execute("""CREATE TABLE user_email_verification (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                token_hash BLOB UNIQUE,
                expires_at INTEGER NOT NULL,
                last_sent_at INTEGER NOT NULL,
                delivery_status TEXT NOT NULL,
                verified_at INTEGER
            )""")
            conn.execute("INSERT INTO users VALUES (?, ?, ?, ?, ?)",
                         (19, "legacy@example.test", "Legacy", salt,
                          identity._password_hash(self.credentials["password"], salt)))
            conn.execute(
                """INSERT INTO user_email_verification (user_id, expires_at, last_sent_at, delivery_status)
                   VALUES (19, 0, 0, 'sent')"""
            )
        response = self.client.post("/api/auth/login", json={**self.credentials, "email": "legacy@example.test"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"user": {"id": 19, "email": "legacy@example.test", "name": "Legacy"}})
        self.assertEqual(self.client.get("/api/categories").status_code, 200)

    def test_validation_and_login_rate_limit(self):
        with self.assertRaises(HTTPException) as invalid:
            identity.register_user(self.db, "alice@example.test", "short")
        self.assertEqual(invalid.exception.status_code, 422)
        self.assertEqual(self.client.post("/api/auth/login", json={**self.credentials, "email": "invalid"}).status_code,
                         422)
        with patch("ledger.identity._password_hash", return_value=b"fake-hash"):
            for _ in range(30):
                self.assertEqual(self.client.post("/api/auth/login", json=self.credentials).status_code, 401)
            response = self.client.post("/api/auth/login", json=self.credentials)
        self.assertEqual(response.status_code, 429)
        self.assertGreater(int(response.headers["retry-after"]), 0)
