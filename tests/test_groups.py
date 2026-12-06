from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.db import Database
from ledger.identity import SCHEMA as IDENTITY_SCHEMA, register_user
from ledger.main import create_app


PASSWORD = "a-long-test-password"


def register(client, name):
    response = client.post(
        "/api/auth/register",
        json={"email": f"{name}@example.test", "password": PASSWORD, "name": name},
    )
    assert response.status_code == 201, response.text
    return response.json()["user"]


def create_group(client):
    response = client.post("/api/groups", json={"name": " 가족 "})
    assert response.status_code == 201, response.text
    return response.json()["group"]


def issue_code(client, group_id):
    response = client.post(f"/api/groups/{group_id}/invite-code")
    assert response.status_code == 200, response.text
    assert response.json()["group_id"] == group_id
    return response.json()["invite_code"]


def join(client, invite_code):
    return client.post("/api/groups/join", json={"invite_code": invite_code})


class GroupTest(unittest.TestCase):
    def setUp(self):
        tmp = Path(self.enterContext(TemporaryDirectory()))
        app = create_app(Settings(db_path=tmp / "groups.sqlite3", sync_enabled=False))
        self.owner = self.enterContext(TestClient(app))
        self.guest = TestClient(app)
        self.other = TestClient(app)
        self.addCleanup(self.guest.close)
        self.addCleanup(self.other.close)

    def test_group_creation_and_listing_require_authentication(self):
        self.assertEqual(self.owner.get("/api/groups").status_code, 401)
        self.assertEqual(self.owner.post("/api/groups", json={"name": "가족"}).status_code, 401)
        register(self.owner, "owner")
        self.assertEqual(self.owner.get("/api/groups").json(), {"groups": []})
        self.assertEqual(self.owner.post("/api/groups", json={"name": " "}).status_code, 422)
        group = create_group(self.owner)
        self.assertEqual(group, {"id": group["id"], "name": "가족", "role": "owner", "member_count": 1})
        self.assertEqual(self.owner.get("/api/groups").json(), {"groups": [group]})

    def test_reissue_replaces_code_and_join_is_normalized_and_idempotent(self):
        register(self.owner, "owner")
        register(self.guest, "guest")
        group_id = create_group(self.owner)["id"]
        first = issue_code(self.owner, group_id)
        second = issue_code(self.owner, group_id)
        self.assertRegex(second, r"^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$")
        self.assertNotEqual(first, second)
        self.assertEqual(join(self.guest, first).status_code, 404)
        self.assertEqual(join(self.guest, "0000-1111").status_code, 404)
        normalized = "  " + second.lower().replace("-", " \t ")
        result = join(self.guest, normalized)
        self.assertEqual(result.status_code, 200, result.text)
        expected = {"id": group_id, "name": "가족", "role": "member", "member_count": 2}
        self.assertEqual(result.json(), {"group": expected, "already_member": False})
        self.assertEqual(join(self.guest, second).json(), {"group": expected, "already_member": True})
        self.assertEqual(self.guest.get("/api/groups").json(), {"groups": [expected]})

    def test_group_detail_keeps_invite_code_and_peer_email_private(self):
        owner = register(self.owner, "owner")
        guest = register(self.guest, "guest")
        register(self.other, "other")
        group_id = create_group(self.owner)["id"]
        group_url = f"/api/groups/{group_id}"
        self.assertIsNone(self.owner.get(group_url).json()["group"]["invite_code"])
        self.assertEqual(self.other.get(group_url).status_code, 404)
        code = issue_code(self.owner, group_id)
        self.assertEqual(join(self.guest, code).status_code, 200)
        owner_detail = self.owner.get(group_url).json()
        self.assertEqual(owner_detail, {
            "group": {"id": group_id, "name": "가족", "role": "owner", "invite_code": code},
            "members": [{**owner, "role": "owner"}, {**guest, "role": "member"}],
        })
        guest_detail = self.guest.get(group_url).json()
        self.assertEqual(guest_detail, {
            "group": {"id": group_id, "name": "가족", "role": "member", "invite_code": None},
            "members": [
                {"id": owner["id"], "name": "owner", "role": "owner"},
                {**guest, "role": "member"},
            ],
        })
        self.assertEqual(self.guest.post(f"{group_url}/invite-code").status_code, 403)
        self.assertEqual(self.guest.delete(f"{group_url}/members/{owner['id']}").status_code, 403)

    def test_owner_removal_revokes_current_code(self):
        owner = register(self.owner, "owner")
        guest = register(self.guest, "guest")
        group_id = create_group(self.owner)["id"]
        group_url = f"/api/groups/{group_id}"
        code = issue_code(self.owner, group_id)
        self.assertEqual(join(self.guest, code).status_code, 200)
        self.assertEqual(self.owner.delete(f"{group_url}/members/{owner['id']}").status_code, 409)
        result = self.owner.delete(f"{group_url}/members/{guest['id']}")
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {"ok": True, "group_id": group_id, "user_id": guest["id"]})
        self.assertEqual(self.guest.get(group_url).status_code, 404)
        self.assertEqual(self.guest.get("/api/groups").json(), {"groups": []})
        self.assertIsNone(self.owner.get(group_url).json()["group"]["invite_code"])
        self.assertEqual(join(self.guest, code).status_code, 404)

    def test_owner_departure_promotes_the_first_joiner_and_revokes_code(self):
        register(self.owner, "owner")
        register(self.guest, "guest")
        register(self.other, "other")
        group_id = create_group(self.owner)["id"]
        group_url = f"/api/groups/{group_id}"
        code = issue_code(self.owner, group_id)
        self.assertEqual(join(self.other, code).status_code, 200)
        self.assertEqual(join(self.guest, code).status_code, 200)
        result = self.owner.post(f"{group_url}/leave")
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {"ok": True, "group_id": group_id})
        self.assertEqual(self.other.get(group_url).json()["group"], {
            "id": group_id, "name": "가족", "role": "owner", "invite_code": None,
        })
        self.assertEqual(self.guest.get(group_url).json()["group"]["role"], "member")
        self.assertEqual(join(self.owner, code).status_code, 404)

    def test_departure_of_last_member_deletes_group_and_code(self):
        register(self.owner, "owner")
        register(self.guest, "guest")
        group_id = create_group(self.owner)["id"]
        code = issue_code(self.owner, group_id)
        self.assertEqual(self.owner.post(f"/api/groups/{group_id}/leave").status_code, 200)
        self.assertEqual(self.owner.get("/api/groups").json(), {"groups": []})
        self.assertEqual(join(self.guest, code).status_code, 404)
        with self.owner.app.state.db.read() as connection:
            self.assertIsNone(connection.execute("SELECT id FROM ledger_groups WHERE id = ?", (group_id,)).fetchone())


class LegacyGroupMigrationTest(unittest.TestCase):
    def test_lifespan_removes_legacy_membership_triggers_and_preserves_tables(self):
        tmp = Path(self.enterContext(TemporaryDirectory()))
        settings = Settings(db_path=tmp / "legacy.sqlite3", sync_enabled=False)
        db = Database(settings.db_path)
        db.initialize(IDENTITY_SCHEMA)
        profile, _ = register_user(db, "owner@example.test", PASSWORD, "owner")
        connection = sqlite3.connect(settings.db_path)
        try:
            connection.executescript("""
                CREATE TABLE ledger_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
                CREATE TABLE group_members (
                    id INTEGER PRIMARY KEY,
                    group_id INTEGER NOT NULL REFERENCES ledger_groups(id) ON DELETE CASCADE,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
                    filter_mode TEXT,
                    filter_json TEXT,
                    CHECK ((filter_mode IS NULL) = (filter_json IS NULL)),
                    UNIQUE (group_id, user_id)
                );
                CREATE TABLE group_activity (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    group_id INTEGER NOT NULL REFERENCES ledger_groups(id) ON DELETE CASCADE,
                    kind TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    viewer_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                    mode TEXT,
                    before_count INTEGER,
                    after_count INTEGER
                );
                CREATE TABLE group_filter_drafts (
                    token_hash BLOB PRIMARY KEY NOT NULL,
                    group_id INTEGER NOT NULL,
                    user_id INTEGER NOT NULL,
                    mode TEXT NOT NULL,
                    expires_at INTEGER NOT NULL,
                    filter_json TEXT,
                    summary TEXT,
                    FOREIGN KEY (group_id, user_id) REFERENCES group_members(group_id, user_id) ON DELETE CASCADE
                );
            """)
            group_id = connection.execute("INSERT INTO ledger_groups (name) VALUES ('기존 가계부')").lastrowid
            connection.execute(
                """INSERT INTO group_members (group_id, user_id, role, filter_mode, filter_json)
                   VALUES (?, ?, 'owner', 'mock', '{}')""",
                (group_id, profile["id"]),
            )
            connection.execute(
                "INSERT INTO group_activity (group_id, kind, created_at) VALUES (?, 'invite_sent', 1)",
                (group_id,),
            )
            connection.execute(
                "INSERT INTO group_filter_drafts (token_hash, group_id, user_id, mode, expires_at) "
                "VALUES (x'01', ?, ?, 'mock', 1)", (group_id, profile["id"]),
            )
            connection.executescript("""
                CREATE TRIGGER group_activity_member_joined AFTER INSERT ON group_members
                WHEN NEW.role = 'member' BEGIN
                    INSERT INTO group_activity (group_id, kind, created_at)
                    VALUES (NEW.group_id, 'member_joined', unixepoch());
                    INSERT INTO group_activity_views (group_id, user_id, joined_event_id, seen_member_event_id)
                    VALUES (NEW.group_id, NEW.user_id, last_insert_rowid(), last_insert_rowid());
                END;
                CREATE TRIGGER group_filter_drafts_member_left AFTER DELETE ON group_members BEGIN
                    DELETE FROM group_filter_drafts WHERE group_id = OLD.group_id;
                END;
            """)
        finally:
            connection.close()

        app = create_app(settings)
        with TestClient(app) as owner:
            guest = TestClient(app)
            self.addCleanup(guest.close)
            login = owner.post("/api/auth/login", json={"email": "owner@example.test", "password": PASSWORD})
            self.assertEqual(login.status_code, 200, login.text)
            register(guest, "guest")
            self.assertEqual(owner.get(f"/api/groups/{group_id}").json()["group"]["name"], "기존 가계부")
            self.assertEqual(join(guest, issue_code(owner, group_id)).status_code, 200)
            self.assertEqual(guest.post(f"/api/groups/{group_id}/leave").status_code, 200)
            with app.state.db.read() as connection:
                legacy = connection.execute("""
                    SELECT name FROM sqlite_master WHERE type = 'trigger'
                    AND (name GLOB 'group_activity_*' OR name GLOB 'group_filter_drafts_*')
                """).fetchall()
                self.assertEqual(legacy, [])
                self.assertEqual(connection.execute("SELECT kind FROM group_activity").fetchone()["kind"], "invite_sent")
                self.assertEqual(connection.execute("SELECT count(*) FROM group_filter_drafts").fetchone()[0], 1)
