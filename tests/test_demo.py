from dataclasses import replace
from datetime import UTC, datetime
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from ledger import cards, categories, identity
from ledger.codef import DemoMockProvider, ProviderError
from ledger.config import Settings
from ledger.main import create_app


DEMO_LOGIN = {"email": "test@test.com", "password": "test"}
NORMAL_LOGIN = {"email": "ordinary@example.test", "password": "test-ordinary-password"}
MOCK_LOGIN = {"username": "test", "password": "test"}
INVITE = "TEST-TEST"
NOW = datetime(2026, 12, 7, 3, tzinfo=UTC)
UNCLASSIFIED = {
    "블루보틀 성수": 13500,
    "올리브영 강남": 28400,
    "넷플릭스 구독": 13500,
}
SEEDED_CARDS = {
    ("0306", "신한 Mr.Life", "6044", True),
    ("0306", "신한 Deep Dream", "8927", False),
    ("0303", "삼성 taptap O", "3105", True),
    ("0303", "삼성 iD ON", "7312", False),
}
HOME = "우리집 가계부"
TRIP = "제주 여행 가계부"
TEAM = "팀 점심 모임"
NEW_GROUP = "심사 중 만든 가계부"
NEW_MERCHANT = "직접 입력한 식사"


class DemoSettingsTest(unittest.TestCase):
    def from_env(self, **values):
        with patch.dict(os.environ, values, clear=True), patch("ledger.config.load_dotenv"):
            return Settings.from_env()

    def test_defaults_and_configured_environment(self):
        defaults = self.from_env()
        defaults.validate()
        self.assertEqual(defaults.demo_account_email, "")
        self.assertEqual(defaults.demo_account_password, "")
        self.assertEqual(defaults.demo_account_name, "심사위원")
        self.assertEqual(defaults.demo_invite_code, INVITE)

        blank_optional = self.from_env(
            DEMO_ACCOUNT_EMAIL=DEMO_LOGIN["email"],
            DEMO_ACCOUNT_PASSWORD=DEMO_LOGIN["password"],
            DEMO_ACCOUNT_NAME="   ",
            DEMO_INVITE_CODE="",
        )
        blank_optional.validate()
        self.assertEqual(blank_optional.demo_account_name, "심사위원")
        self.assertEqual(blank_optional.demo_invite_code, INVITE)

        settings = self.from_env(
            DEMO_ACCOUNT_EMAIL=DEMO_LOGIN["email"],
            DEMO_ACCOUNT_PASSWORD="secret-reviewer-password",
            DEMO_ACCOUNT_NAME="테스트 심사위원",
            DEMO_INVITE_CODE="TE5T-A23Z",
        )
        settings.validate()
        self.assertEqual(settings.demo_account_email, DEMO_LOGIN["email"])
        self.assertEqual(settings.demo_account_password, "secret-reviewer-password")
        self.assertEqual(settings.demo_account_name, "테스트 심사위원")
        self.assertEqual(settings.demo_invite_code, "TE5T-A23Z")
        self.assertNotIn("demo_account_password", repr(settings))
        self.assertNotIn("secret-reviewer-password", repr(settings))

    def test_invalid_demo_configuration_fails_validation(self):
        valid = {
            "DEMO_ACCOUNT_EMAIL": DEMO_LOGIN["email"],
            "DEMO_ACCOUNT_PASSWORD": DEMO_LOGIN["password"],
        }
        for invalid in (
            {"DEMO_ACCOUNT_EMAIL": ""},
            {"DEMO_ACCOUNT_PASSWORD": ""},
            {"DEMO_ACCOUNT_EMAIL": "invalid-email"},
            {"DEMO_ACCOUNT_PASSWORD": "x" * 1025},
            {"DEMO_INVITE_CODE": "TEST-TES"},
            *({"DEMO_INVITE_CODE": f"TEST-TE2{character}"} for character in "0OI1"),
        ):
            with self.subTest(fields=invalid), self.assertRaises(ValueError):
                self.from_env(**(valid | invalid)).validate()


class DemoMockProviderTest(unittest.TestCase):
    def test_all_password_issuers_offer_the_demo_cards(self):
        expected = {
            "0301": (("KB국민 My WE:SH", "5219"), ("KB국민 노리2 체크", "1408")),
            "0303": (("삼성 taptap O", "3105"), ("삼성 iD ON", "7312")),
            "0304": (("NH 올바른 FLEX", "4618"), ("NH 올바른 POINT 체크", "2890")),
            "0305": (("케이뱅크 SIMPLE", "6120"), ("BC 바로 On&Off", "9453")),
            "0306": (("신한 Mr.Life", "6044"), ("신한 Deep Dream", "8927")),
            "0309": (("카드의정석2", "7741"), ("카드의정석2 SUPER", "3892")),
            "0315": (("전북 JB 1st", "4085"),),
        }
        self.assertEqual(set(expected), set(cards.PASSWORD_ISSUERS))
        provider = DemoMockProvider()
        connected_id = provider.link(None, "0301", " test ", "test", existing=False)
        self.assertTrue(connected_id.startswith("demo-"))
        for issuer, samples in expected.items():
            with self.subTest(issuer=issuer):
                self.assertEqual(provider.link(connected_id, issuer, "test", "test", existing=True), connected_id)
                self.assertEqual([(card.label, card.number) for card in provider.cards(connected_id, issuer)],
                                 [(label, f"0000-0000-{issuer}-{last_four}") for label, last_four in samples])
                with self.assertRaises(ProviderError) as rejected:
                    provider.link(connected_id, issuer, "test", "test ", existing=True)
                self.assertEqual(rejected.exception.code, "CF-03002")
                with self.assertRaises(ProviderError) as rejected_demo:
                    provider.link(connected_id, issuer, "demo", "demo", existing=True)
                self.assertEqual(rejected_demo.exception.code, "CF-03002")


class DemoAccountTest(unittest.TestCase):
    def setUp(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.settings = Settings(
            db_path=directory / "demo.sqlite3",
            sync_enabled=False,
            codef_mode="demo",
            codef_client_id="test-client",
            codef_client_secret="test-secret",
            codef_public_key="test-key",
            demo_account_email=DEMO_LOGIN["email"],
            demo_account_password=DEMO_LOGIN["password"],
        )
        self.enterContext(patch("ledger.main.categories.category_worker"))
        provider_class = self.enterContext(patch("ledger.codef.CodefProvider", autospec=True))
        self.codef = provider_class.return_value
        self.codef.mode = "demo"
        self.codef.timeout = 1.0
        for operation in ("link", "unlink", "cards", "approvals"):
            getattr(self.codef, operation).side_effect = AssertionError("Unexpected CODEF call")
        self.addCleanup(lambda: self.assertEqual(self.codef.method_calls, []))
        self.app, self.client = self.start_app(self.settings)

    def start_app(self, settings, *, now=NOW):
        app = create_app(settings)
        with patch("ledger.cards.datetime", wraps=datetime) as card_datetime:
            card_datetime.now.return_value = now
            client = self.enterContext(TestClient(app))
        app.state.card_service.clock = lambda: now
        return app, client

    def assert_json(self, response, status=200):
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def login(self, client=None, **credentials):
        client = client or self.client
        return self.assert_json(client.post("/api/auth/login", json=credentials or DEMO_LOGIN))["user"]

    def call(self, name, /, *, error=False, **arguments):
        response = self.client.post("/mcp", json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        })
        result = self.assert_json(response)["result"]
        self.assertEqual(result.get("isError", False), error, result)
        text = result["content"][0]["text"]
        return text if error else json.loads(text)

    def personal(self, client=None, **query):
        client = client or self.client
        return self.assert_json(client.get("/api/dashboard/personal", params={"limit": 200, **query}))

    def list_groups(self, client=None):
        client = client or self.client
        groups = self.assert_json(client.get("/api/groups"))["groups"]
        return {group["name"]: group for group in groups}

    def snapshot(self, client=None):
        client = client or self.client
        groups = self.list_groups(client)
        return {
            "cards": self.assert_json(client.get("/api/cards")),
            "personal": self.personal(client),
            "groups": groups,
            "details": {
                name: self.assert_json(client.get(f"/api/groups/{group['id']}"))
                for name, group in groups.items()
            },
        }

    def assert_seeded_state(self, snapshot):
        overview = snapshot["cards"]
        self.assertEqual(overview["mode"], "mock")
        self.assertEqual({link["issuer"] for link in overview["connections"]}, {"0303", "0306"})
        self.assertEqual({
            (card["issuer"], card["label"], card["masked_number"][-4:], card["registered"])
            for card in overview["cards"]
        }, SEEDED_CARDS)

        groups = snapshot["groups"]
        self.assertEqual({name: (group["role"], group["member_count"]) for name, group in groups.items()}, {
            HOME: ("owner", 2), TRIP: ("member", 2),
        })
        home_members = {member["name"]: member for member in snapshot["details"][HOME]["members"]}
        self.assertEqual(home_members["김하늘"]["email"], "partner@demo.cardy.invalid")
        trip_members = {member["name"]: member["role"] for member in snapshot["details"][TRIP]["members"]}
        self.assertEqual(trip_members["박서준"], "owner")

        transactions = snapshot["personal"]["transactions"]
        self.assertEqual({tx["merchant"]: tx["amount_minor"] for tx in transactions if tx["major_id"] is None},
                         UNCLASSIFIED)
        self.assertEqual(sum(tx["major_id"] is None for tx in transactions), len(UNCLASSIFIED))
        tokyo, = [tx for tx in transactions if tx["merchant"] == "BLUE BOTTLE TOKYO"]
        self.assertEqual(
            (tokyo["entry_source"], tokyo["currency"], tokyo["amount_minor"], tokyo["original_currency"],
             tokyo["original_amount_minor"], tokyo["fx_source"], tokyo["major_id"], tokyo["minor_id"]),
            ("manual", "KRW", 17205, "JPY", 1850, "frankfurter", "food", "cafe"),
        )
        self.assertEqual(tokyo["fx_rate"], 9.3)

    def test_rest_and_mcp_login_share_the_seeded_mock_ledger(self):
        wrong = self.client.post("/api/auth/login", json={**DEMO_LOGIN, "password": "wrong-password"})
        self.assert_json(wrong, 401)
        browser_user = self.login()
        self.assertEqual(browser_user["email"], DEMO_LOGIN["email"])
        self.assertEqual(browser_user["name"], "심사위원")
        self.assertEqual(self.assert_json(self.client.get("/api/auth/me"))["user"], browser_user)

        agent = self.call("auth_login", **DEMO_LOGIN)
        token = agent["session_token"]
        self.assertEqual(agent["user"], browser_user)
        self.assertEqual(self.call("auth_me", session_token=token)["user"], browser_user)
        seeded = self.snapshot()
        self.assert_seeded_state(seeded)
        self.assertEqual(self.call("cards_list", session_token=token), seeded["cards"])
        self.assertEqual(self.call("dashboard_personal", session_token=token, limit=200), seeded["personal"])
        unclassified = self.personal(major_id="unclassified")
        self.assertEqual(unclassified["total"], 3)
        for name in (HOME, TRIP):
            group_id = seeded["groups"][name]["id"]
            group = self.assert_json(self.client.get(f"/api/dashboard/groups/{group_id}"))
            self.assertEqual(group["group"]["name"], name)
            self.assertEqual(len(group["members"]), 2)
            self.assertTrue(all(member["transaction_count"] > 0 for member in group["members"]))

    def test_refresh_does_not_duplicate_seeded_transactions(self):
        self.login()
        before = self.personal()
        token = self.call("auth_login", **DEMO_LOGIN)["session_token"]
        for result in (
            self.assert_json(self.client.post("/api/cards/refresh")),
            self.call("cards_refresh", session_token=token),
        ):
            self.assertEqual(result["synced_count"], 0, result)
            self.assertEqual({item["issuer"] for item in result["results"]}, {"0303", "0306"})
            self.assertTrue(all(item["ok"] for item in result["results"]))
        self.assertEqual(self.personal(), before)
        self.assertEqual(len({tx["id"] for tx in before["transactions"]}), before["total"])

    def mutate(self):
        groups = self.list_groups()
        home_id, trip_id = (groups[name]["id"] for name in (HOME, TRIP))
        home = self.assert_json(self.client.get(f"/api/groups/{home_id}"))
        partner_id = next(member["id"] for member in home["members"] if member["name"] == "김하늘")
        coffee = self.personal(q="블루보틀 성수")["transactions"][0]

        response = self.client.post("/api/cards/connections", json={
            "issuer": "0304", "username": "wrong-card-user", "password": "wrong-card-password",
        })
        self.assertIn("CF-03002", self.assert_json(response, 400)["detail"])
        self.assertNotIn("wrong-card", response.text)
        token = self.call("auth_login", **DEMO_LOGIN)["session_token"]
        self.call("cards_connect", session_token=token, error=True, issuer="0304", username="test",
                  password="wrong-card-password")
        self.assertEqual({link["issuer"] for link in self.call("cards_list", session_token=token)["connections"]},
                         {"0303", "0306"})

        connection = self.call("cards_connect", session_token=token, issuer="0304", **MOCK_LOGIN)
        self.assertEqual({(card["label"], card["masked_number"][-4:]) for card in connection["cards"]}, {
            ("NH 올바른 FLEX", "4618"), ("NH 올바른 POINT 체크", "2890"),
        })
        selected = next(card for card in connection["cards"] if card["label"] == "NH 올바른 FLEX")
        self.assert_json(self.client.post("/api/cards/register", json={"card_ids": [selected["id"]]}))
        self.call("cards_disconnect", session_token=token, issuer="0306")
        self.call("transaction_create", session_token=token, occurred_on="2026-12-07", merchant=NEW_MERCHANT,
                  amount=9300, major_id="food", minor_id="dining")
        self.assert_json(self.client.put(f"/api/transactions/{coffee['id']}/category",
                                         json={"major_id": "food", "minor_id": "cafe"}))
        self.call("groups_create", session_token=token, name=NEW_GROUP)
        self.assert_json(self.client.post(f"/api/groups/{trip_id}/leave"))
        joined = self.call("groups_join", session_token=token, invite_code=INVITE)
        self.assertEqual((joined["group"]["name"], joined["group"]["member_count"]), (TEAM, 3))
        self.assert_json(self.client.delete(f"/api/groups/{home_id}/members/{partner_id}"))
        return token

    def test_mutations_survive_relogin_and_chat_close_and_reset_on_either_explicit_logout(self):
        for logout_surface in ("rest", "mcp"):
            with self.subTest(logout_surface=logout_surface):
                user = self.login()
                self.assert_seeded_state(self.snapshot())
                token = self.mutate()
                changed = self.snapshot()
                self.assertEqual({link["issuer"] for link in changed["cards"]["connections"]}, {"0303", "0304"})
                nh_cards = [card for card in changed["cards"]["cards"] if card["issuer"] == "0304"]
                self.assertEqual([card["label"] for card in nh_cards if card["registered"]], ["NH 올바른 FLEX"])
                self.assertIn(NEW_MERCHANT, {tx["merchant"] for tx in changed["personal"]["transactions"]})
                coffee = next(tx for tx in changed["personal"]["transactions"] if tx["merchant"] == "블루보틀 성수")
                self.assertEqual((coffee["major_id"], coffee["minor_id"], coffee["category_source"]),
                                 ("food", "cafe", "manual"))
                self.assertEqual(set(changed["groups"]), {HOME, TEAM, NEW_GROUP})
                self.assertEqual(changed["groups"][HOME]["member_count"], 1)

                self.assertEqual(self.login(), user)
                again = self.call("auth_login", **DEMO_LOGIN)
                self.assertEqual(again["user"], user)
                self.assertEqual(self.call("dashboard_personal", session_token=again["session_token"], limit=200),
                                 changed["personal"])
                db = self.app.state.db
                conversation, chat_token, _ = self.app.state.chat_store.acquire(db, user["id"], None)
                self.assert_json(self.client.delete(f"/api/chat/{conversation}"))
                self.assertIsNone(identity.get_user_by_token(db, chat_token))
                self.assertEqual(self.snapshot(), changed)

                anonymous = TestClient(self.app)
                self.addCleanup(anonymous.close)
                self.assertEqual(self.assert_json(anonymous.post("/api/auth/logout")), {"ok": True})
                self.assertEqual(self.assert_json(anonymous.get("/api/auth/me")), {"user": None})
                self.call("auth_logout", session_token="invalid", error=True)
                self.assertEqual(self.snapshot(), changed)

                if logout_surface == "rest":
                    self.assertEqual(self.assert_json(self.client.post("/api/auth/logout")), {"ok": True})
                    self.assertEqual(self.assert_json(self.client.get("/api/auth/me")), {"user": None})
                else:
                    self.assertEqual(self.call("auth_logout", session_token=token), {
                        "ok": True,
                        "all_sessions_revoked": True,
                        "demo_reset": True,
                        "message": "모든 인증 세션이 종료되었으며, 테스트 계정의 카드·거래·그룹 데이터가 초기 상태로 복구되었습니다.",
                    })
                    self.call("auth_me", session_token=token, error=True)

                self.assertEqual(self.login(), user)
                reset = self.snapshot()
                self.assert_seeded_state(reset)
                self.assertNotIn(NEW_MERCHANT, {tx["merchant"] for tx in reset["personal"]["transactions"]})

    def test_restart_updates_demo_credentials_without_reseeding(self):
        user = self.login()
        self.assert_json(self.client.post("/api/groups", json={"name": NEW_GROUP}), 201)
        before = self.snapshot()

        password = "test-rotated-reviewer-password"
        settings = replace(self.settings, demo_account_password=password, demo_account_name="새 심사위원")
        _, restarted = self.start_app(settings)
        self.assert_json(restarted.post("/api/auth/login", json=DEMO_LOGIN), 401)
        current_user = self.login(restarted, **(DEMO_LOGIN | {"password": password}))
        self.assertEqual(current_user["id"], user["id"])
        self.assertEqual(current_user["name"], "새 심사위원")
        after = self.snapshot(restarted)
        for key in ("cards", "personal", "groups"):
            self.assertEqual(after[key], before[key])

    def test_failed_reset_rolls_back_card_transaction_and_group_changes(self):
        self.login()
        self.mutate()
        before = self.snapshot()
        demo = self.app.state.demo_service
        with patch.object(demo, "_seed_groups", side_effect=RuntimeError("seed failed")):
            with self.assertRaisesRegex(RuntimeError, "seed failed"):
                demo.reset()
        self.assertEqual(self.snapshot(), before)
        demo.reset()
        self.assert_seeded_state(self.snapshot())

    def test_normal_account_keeps_its_mode_transactions_and_groups_after_demo_logout(self):
        other = TestClient(self.app)
        self.addCleanup(other.close)
        normal_user = self.assert_json(other.post("/api/auth/register", json=NORMAL_LOGIN), 201)["user"]
        overview = self.assert_json(other.get("/api/cards"))
        self.assertEqual((overview["mode"], overview["cards"], overview["connections"]), ("demo", [], []))
        self.assertEqual(self.personal(other)["total"], 0)
        self.assertEqual(self.list_groups(other), {})
        self.assert_json(other.post("/api/transactions", json={
            "occurred_on": "2026-12-06", "merchant": "일반 사용자 수동 거래", "amount": 7500,
            "major_id": "food", "minor_id": "cafe",
        }), 201)
        group_id = self.assert_json(other.post("/api/groups", json={"name": "일반 사용자 그룹"}), 201)["group"]["id"]
        path = f"/api/groups/{group_id}"
        invite = self.assert_json(other.post(f"{path}/invite-code"))["invite_code"]
        normal_before = self.snapshot(other)

        self.login()
        self.assertEqual(self.personal(q="일반 사용자 수동 거래")["total"], 0)
        self.assert_json(self.client.post("/api/groups/join", json={"invite_code": invite}))
        self.assertEqual(len(self.assert_json(other.get(path))["members"]), 2)
        self.assert_json(self.client.post("/api/auth/logout"))

        self.assertEqual(self.assert_json(other.get("/api/auth/me"))["user"], normal_user)
        self.assertEqual(self.snapshot(other), normal_before)
        self.login()
        self.assert_seeded_state(self.snapshot())

    def test_reset_promotes_earliest_real_member_of_a_sandbox_owned_group(self):
        self.login()
        home_id = self.list_groups()[HOME]["id"]
        path = f"/api/groups/{home_id}"
        code = self.assert_json(self.client.post(f"{path}/invite-code"))["invite_code"]
        real_clients = []
        for index in range(2):
            client = TestClient(self.app)
            self.addCleanup(client.close)
            user = self.assert_json(client.post("/api/auth/register", json={
                **NORMAL_LOGIN, "email": f"member-{index}@example.test",
            }), 201)["user"]
            self.assert_json(client.post("/api/groups/join", json={"invite_code": code}))
            real_clients.append((client, user["id"]))

        self.assert_json(self.client.post("/api/auth/logout"))

        owner_client, owner_id = real_clients[0]
        detail = self.assert_json(owner_client.get(path))
        self.assertEqual(detail["group"], {"id": home_id, "name": HOME, "role": "owner", "invite_code": None})
        self.assertEqual([(member["id"], member["role"]) for member in detail["members"]],
                         [(owner_id, "owner"), (real_clients[1][1], "member")])
        self.assert_json(owner_client.post("/api/groups/join", json={"invite_code": code}), 404)

    def test_first_day_of_month_carries_all_walkthrough_transactions(self):
        first_day = datetime(2026, 11, 30, 15, 10, tzinfo=UTC)
        self.app.state.card_service.clock = lambda: first_day
        self.app.state.demo_service.reset()
        self.login()
        seeded = self.snapshot()
        self.assert_seeded_state(seeded)
        personal = seeded["personal"]
        self.assertEqual(personal["period"], {"from": "2026-12-01", "to": "2026-12-01"})
        self.assertEqual({tx["occurred_on"] for tx in personal["transactions"]}, {"2026-12-01"})
        self.assertGreater(self.personal(month="2026-11")["total"], 0)

    def test_mock_category_worker_leaves_pinned_transactions_unclassified(self):
        self.login()
        gateway = Mock(available=True)
        gateway.complete.return_value = {"content": json.dumps({
            "major_id": "food", "minor_id": "cafe", "confidence": "high", "reason": "테스트 분류",
        }), "tool_calls": []}
        db = self.app.state.db
        for _ in range(200):
            if not categories.process_category_job(db, gateway, mode="mock"):
                break
        else:
            self.fail("Demo category jobs failed to drain")
        classified_merchants = {
            json.loads(call.args[0][-1]["content"])["merchant"] for call in gateway.complete.call_args_list
        }
        self.assertFalse(classified_merchants.intersection(UNCLASSIFIED))
        self.assert_seeded_state(self.snapshot())

    def test_scheduler_skips_all_sandbox_accounts_in_mock_mode(self):
        settings = replace(self.settings, db_path=self.settings.db_path.with_name("mock.sqlite3"), codef_mode="mock")
        app, client = self.start_app(settings)
        normal = self.assert_json(client.post("/api/auth/register", json=NORMAL_LOGIN), 201)["user"]
        connection = self.assert_json(client.post("/api/cards/connections", json={"issuer": "0301", **MOCK_LOGIN}))
        card_id = connection["cards"][0]["id"]
        self.assert_json(client.post("/api/cards/register", json={"card_ids": [card_id]}))

        service = app.state.card_service
        with patch.object(service, "_scheduled_sync", return_value=True) as sync:
            self.assertEqual(cards.run_due_syncs(service, 0, now=NOW), 1)
        sync.assert_called_once_with(normal["id"], NOW, "2026-12-07")


if __name__ == "__main__":
    unittest.main()
