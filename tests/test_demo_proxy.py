from datetime import UTC, datetime
from functools import partial
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from ledger import identity, mcp
from ledger.config import Settings
from ledger.main import create_app


HOSTED_MCP = "https://hosted-cardy.example.test/mcp"
HOSTED_KEY = "hosted-mcp-key-for-tests"
DEMO_AGENT = "https://demo-agent.example.test/agent/v1/run"
DEMO_AGENT_KEY = "demo-agent-key-for-tests"
DEFAULT_AGENT_KEY = "default-agent-key-for-tests"
LOCAL_MCP_KEY = "local-mcp-key-for-tests"
DEMO_LOGIN = {"email": "reviewer@example.test", "password": "hosted-reviewer-password"}
NORMAL_LOGIN = {"email": "normal@example.test", "password": "normal-local-password"}
NOW = datetime(2026, 12, 8, 3, tzinfo=UTC)


def tool_request(name, arguments):
    return {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": name, "arguments": arguments},
    }


class DemoProxyTests(unittest.TestCase):
    def setUp(self):
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.local_path = self.directory / "local.sqlite3"
        self.hosted_path = self.directory / "hosted.sqlite3"
        self.calls = []
        self.issued_tokens = []
        self.agent_requests = []
        self.agent_session_count = 0
        self.agent_reply = "가계부를 확인했어요."
        self.sse = False
        self.hosted_failure = None

        async def wait_for_stop(db, gateway, stopped, *, mode):
            await stopped.wait()

        self.enterContext(patch("ledger.main.categories.category_worker", wait_for_stop))
        self.hosted_app, self.hosted = self.start_app(Settings(
            db_path=self.hosted_path,
            sync_enabled=False,
            mcp_api_key=HOSTED_KEY,
            demo_account_email=DEMO_LOGIN["email"],
            demo_account_password=DEMO_LOGIN["password"],
            demo_account_name="호스팅 심사위원",
        ), base_url="https://hosted-cardy.example.test")

        sync_client = httpx.Client
        async_client = httpx.AsyncClient
        self.enterContext(patch.object(httpx, "Client", partial(
            sync_client, transport=httpx.MockTransport(self.hosted_request),
        )))
        self.enterContext(patch.object(httpx, "AsyncClient", partial(
            async_client, transport=httpx.MockTransport(self.agent_request),
        )))
        self.app, self.client = self.start_app(self.local_settings(), base_url="https://local-cardy.example.test")
        self.local_ledger_before = self.local_ledger_snapshot()

    def start_app(self, settings, *, base_url):
        app = create_app(settings)
        with patch("ledger.cards.datetime", wraps=datetime) as card_datetime:
            card_datetime.now.return_value = NOW
            client = self.enterContext(TestClient(app, base_url=base_url))
        app.state.card_service.clock = lambda: NOW
        return app, client

    def local_settings(self, **overrides):
        settings = dict(
            db_path=self.local_path,
            sync_enabled=False,
            secure_cookie=True,
            demo_account_email=DEMO_LOGIN["email"],
            demo_account_password=DEMO_LOGIN["password"],
            demo_account_name="로컬 심사위원",
            demo_mcp_url=HOSTED_MCP,
            demo_mcp_api_key=HOSTED_KEY,
            demo_bma_agent_url=DEMO_AGENT,
            demo_bma_api_key=DEMO_AGENT_KEY,
            bma_api_key=DEFAULT_AGENT_KEY,
            mcp_api_key=LOCAL_MCP_KEY,
        )
        return Settings(**(settings | overrides))

    def hosted_request(self, request):
        self.assertEqual(str(request.url), HOSTED_MCP)
        self.assertEqual(request.method, "POST")
        payload = json.loads(request.content)
        name = payload["params"]["name"]
        arguments = payload["params"]["arguments"]
        headers = dict(request.headers)
        self.calls.append((name, arguments))
        self.assertEqual(headers.get("x-api-key"), HOSTED_KEY)
        headers["x-mcp-api-key"] = HOSTED_KEY
        if self.hosted_failure:
            return self.hosted_failure(request)

        # Release 2 rejects member_id because it is absent from the tool schema.
        # Other tool calls go through the hosted app's actual authentication and data services.
        if name == "dashboard_group" and "member_id" in arguments:
            body = {
                "jsonrpc": "2.0", "id": payload["id"],
                "result": {"content": [{"type": "text", "text": mcp.INVALID_ARGUMENTS}], "isError": True},
            }
        else:
            response = self.hosted.post(request.url.path, headers=headers, json=payload)
            body = response.json()
            if response.status_code != 200:
                return httpx.Response(response.status_code, json=body)

        if name == "auth_login" and not body["result"].get("isError"):
            self.issued_tokens.append(json.loads(body["result"]["content"][0]["text"])["session_token"])
        if self.sse:
            stream = f": heartbeat\n\nevent: message\nid: 42\ndata: {json.dumps(body)}\n\n"
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=stream)
        return httpx.Response(200, json=body)

    def agent_request(self, request):
        self.assertEqual(str(request.url), DEMO_AGENT)
        self.assertEqual(request.headers.get("x-api-key"), DEMO_AGENT_KEY)
        self.assertEqual(request.method, "POST")
        body = json.loads(request.content)
        self.agent_requests.append(body)
        session_id = body.get("session_id")
        if not session_id:
            self.agent_session_count += 1
            session_id = f"agent-session-{self.agent_session_count}"
        return httpx.Response(200, json={
            "session_id": session_id,
            "outputs": [{"outputs": [{"results": {"message": {"text": self.agent_reply}}}]}],
        })

    def json(self, response, status=200):
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def hosted_call(self, name, *, error=False, **args):
        response = self.hosted.post(
            "/mcp", headers={"x-mcp-api-key": HOSTED_KEY}, json=tool_request(name, args),
        )
        result = self.json(response)["result"]
        self.assertEqual(result.get("isError", False), error, result)
        text = result["content"][0]["text"]
        return text if error else json.loads(text)

    def login(self, **credentials):
        return self.client.post("/api/auth/login", json=credentials or DEMO_LOGIN)

    def personal(self, **params):
        return self.json(self.client.get("/api/dashboard/personal", params=params))

    def local_ledger_snapshot(self):
        with self.app.state.db.read() as db:
            return {
                table: [tuple(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY rowid")]
                for table in (
                    "transactions", "transaction_categories", "cards", "card_connections",
                    "ledger_groups", "group_members", "group_invite_codes", "demo_sandbox_state",
                )
            }

    def assert_local_ledger_unchanged(self):
        self.assertEqual(self.local_ledger_snapshot(), self.local_ledger_before)

    def transaction(self, merchant, *, amount=9300, occurred_on="2026-12-06"):
        return {
            "merchant": merchant, "amount": amount, "occurred_on": occurred_on,
            "major_id": "food", "minor_id": "dining",
        }

    def test_browser_login_keeps_hosted_token_out_of_response_and_plaintext_database(self):
        self.assertEqual(self.json(self.client.get("/api/auth/me")), {"user": None})
        self.json(self.client.post("/api/auth/register", json=DEMO_LOGIN), 409)
        self.json(self.login(**(DEMO_LOGIN | {"password": "wrong-demo-password"})), 401)
        self.assertNotIn(identity.SESSION_COOKIE, self.client.cookies)

        response = self.login()
        user = self.json(response)["user"]
        self.assertEqual(user["email"], DEMO_LOGIN["email"])
        self.assertEqual(user["name"], "호스팅 심사위원")
        self.assertIn("httponly", response.headers["set-cookie"].lower())
        self.assertIn("secure", response.headers["set-cookie"].lower())
        self.assertEqual(self.json(self.client.get("/api/auth/me")), {"user": user})
        token = self.issued_tokens[-1]
        cookie = self.client.cookies[identity.SESSION_COOKIE]
        self.assertNotEqual(cookie, token)
        self.assertEqual(self.hosted_call("auth_me", session_token=token), {"user": user})
        with self.app.state.db.read() as db:
            dump = "\n".join(db.iterdump())
        for secret in (token, HOSTED_KEY, DEMO_LOGIN["password"]):
            self.assertNotIn(secret, response.text)
            self.assertNotIn(secret, response.headers["set-cookie"])
            self.assertNotIn(secret, dump)
            for file in self.directory.glob("local.sqlite3*"):
                self.assertNotIn(secret.encode(), file.read_bytes())
        self.assert_local_ledger_unchanged()

    def test_demo_cards_use_hosted_mock_credentials_and_sync_remote_cards(self):
        self.json(self.login())
        token = self.issued_tokens[-1]
        overview = self.json(self.client.get("/api/cards"))
        self.assertEqual(overview["mode"], "mock")
        self.assertEqual({row["issuer"] for row in overview["connections"]}, {"0303", "0306"})
        self.assertEqual(overview, self.hosted_call("cards_list", session_token=token))

        invalid = self.client.post("/api/cards/connections", json={
            "issuer": "0304", "username": "bad-issuer-username", "password": "bad-issuer-password",
        })
        detail = self.json(invalid, 400)["detail"]
        self.assertIn("CF-03002", detail)
        self.assertIn("카드사", detail)
        self.assertIn("비밀번호", detail)
        self.assertNotIn("bad-issuer-", invalid.text)

        linked = self.json(self.client.post("/api/cards/connections", json={
            "issuer": "0304", "username": "test", "password": "test",
        }))
        selected = next(row for row in linked["cards"] if row["label"] == "NH 올바른 FLEX")
        card_id = selected["id"]
        self.assertFalse(selected["registered"])
        self.json(self.client.post("/api/cards/register", json={"card_ids": [card_id]}))
        remote_cards = self.hosted_call("cards_list", session_token=token)["cards"]
        self.assertTrue(next(row for row in remote_cards if row["id"] == card_id)["registered"])
        refreshed = self.json(self.client.post("/api/cards/refresh", params={"issuer": "0304"}))
        self.assertEqual([(row["issuer"], row["ok"]) for row in refreshed["results"]], [("0304", True)])
        self.json(self.client.delete(f"/api/cards/{card_id}/registration"))
        self.json(self.client.delete("/api/cards/connections/0304"))
        links = self.hosted_call("cards_list", session_token=token)["connections"]
        self.assertEqual({row["issuer"] for row in links}, {"0303", "0306"})
        self.assert_local_ledger_unchanged()

    def test_demo_transactions_and_categories_share_the_hosted_ledger_with_direct_mcp(self):
        self.json(self.login())
        token = self.issued_tokens[-1]
        seeded = self.personal(q="블루보틀 성수")
        coffee, = seeded["transactions"]
        self.assertEqual((coffee["merchant"], coffee["amount_minor"], coffee["major_id"]),
                         ("블루보틀 성수", 13500, None))

        catalog = self.json(self.client.get("/api/categories"))
        self.assertEqual(catalog, self.hosted_call("categories_list", session_token=token))
        self.assertIn("food", {row["id"] for row in catalog["categories"]})
        self.json(self.client.put(f"/api/transactions/{coffee['id']}/category", json={
            "major_id": "food", "minor_id": "cafe",
        }))
        corrected = self.hosted_call("dashboard_personal", q="블루보틀 성수", session_token=token)
        coffee, = corrected["transactions"]
        self.assertEqual((coffee["major_id"], coffee["minor_id"], coffee["category_source"]),
                         ("food", "cafe", "manual"))

        created = self.json(self.client.post(
            "/api/transactions", json=self.transaction("웹에서 입력한 식사"),
        ), 201)["transaction"]
        remote = self.hosted_call("dashboard_personal", session_token=token, q=created["merchant"])
        self.assertEqual([row["id"] for row in remote["transactions"]], [created["id"]])

        direct_token = self.hosted_call("auth_login", **DEMO_LOGIN)["session_token"]
        direct = self.hosted_call(
            "transaction_create", session_token=direct_token, **self.transaction("MCP에서 입력한 식사"),
        )["transaction"]
        browser = self.personal(q="입력한 식사", date="2026-12-06")
        self.assertEqual([row["id"] for row in browser["transactions"]], [direct["id"], created["id"]])
        self.json(self.client.delete(f"/api/transactions/{direct['id']}"))
        remote = self.hosted_call("dashboard_personal", session_token=direct_token, q=direct["merchant"])
        self.assertEqual(remote["total"], 0)
        self.assert_local_ledger_unchanged()

    def test_demo_group_rest_reads_and_writes_hosted_memberships(self):
        self.json(self.login())
        token = self.issued_tokens[-1]
        groups = self.json(self.client.get("/api/groups"))["groups"]
        self.assertEqual({group["name"] for group in groups}, {"우리집 가계부", "제주 여행 가계부"})
        created = self.json(self.client.post("/api/groups", json={"name": "브라우저 공유 그룹"}), 201)["group"]
        group_id = created["id"]
        path = f"/api/groups/{group_id}"
        remote_detail = self.hosted_call("groups_detail", session_token=token, group_id=group_id)
        self.assertEqual(remote_detail, self.json(self.client.get(path)))

        code = self.json(self.client.post(f"{path}/invite-code"))["invite_code"]
        guest = self.hosted_call("auth_register", email="hosted-guest@example.test", password="guest-password")
        self.hosted_call("groups_join", session_token=guest["session_token"], invite_code=code)
        guest_id = guest["user"]["id"]
        detail = self.json(self.client.get(path))
        self.assertEqual([(member["id"], member["role"]) for member in detail["members"]],
                         [(remote_detail["members"][0]["id"], "owner"), (guest_id, "member")])
        self.json(self.client.delete(f"{path}/members/{guest_id}"))
        self.assertEqual(self.hosted_call("groups_list", session_token=guest["session_token"]), {"groups": []})

        joined = self.json(self.client.post("/api/groups/join", json={"invite_code": "TEST-TEST"}))["group"]
        self.assertEqual(joined["name"], "팀 점심 모임")
        self.assertIn(joined, self.hosted_call("groups_list", session_token=token)["groups"])
        self.json(self.client.post(f"/api/groups/{joined['id']}/leave"))
        self.assertNotIn(joined, self.hosted_call("groups_list", session_token=token)["groups"])
        self.assert_local_ledger_unchanged()

    def test_release_two_group_dashboard_filters_before_pagination_and_rebuilds_totals(self):
        owner = self.json(self.login())["user"]
        token = self.issued_tokens[-1]
        groups = self.json(self.client.get("/api/groups"))["groups"]
        home = next(group for group in groups if group["name"] == "우리집 가계부")
        group_id = home["id"]
        detail = self.json(self.client.get(f"/api/groups/{group_id}"))
        partner = next(member for member in detail["members"] if member["name"] == "김하늘")
        partner_token = identity.create_session_token(self.hosted_app.state.db, partner["id"])
        for day, member_token, amount, label in (
            ("2026-12-07", token, 4800, "보호자"),
            ("2026-12-06", partner_token, 3200, "첫째"),
            ("2026-12-05", partner_token, 2100, "둘째"),
            ("2026-11-06", partner_token, 1300, "전월"),
            ("2026-11-05", token, 1400, "보호자 전월"),
            ("2026-11-29", partner_token, 1500, "전월 말"),
        ):
            self.hosted_call("transaction_create", session_token=member_token, **self.transaction(
                f"필터 검증 {label}", amount=amount, occurred_on=day,
            ))
        # Put both matching partner rows beyond the largest hosted tool page.
        service = self.hosted_app.state.card_service
        for index in range(200):
            service.create_manual_transaction(owner["id"], **self.transaction(
                f"필터 검증 추가 거래 {index}", amount=10, occurred_on="2026-12-07",
            ))

        path = f"/api/dashboard/groups/{group_id}"
        query = {"month": "2026-12", "q": "필터 검증", "major_id": "food", "minor_id": "dining"}
        unfiltered = self.json(self.client.get(path, params=query))
        self.assertEqual((unfiltered["total"], unfiltered["totals"][0]["net_minor"]), (203, 12100))

        filtered = self.json(self.client.get(path, params=query | {"member_id": partner["id"], "limit": 1, "offset": 1}))
        self.assertEqual((filtered["total"], filtered["limit"], filtered["offset"]), (2, 1, 1))
        self.assertEqual([(row["owner_id"], row["merchant"]) for row in filtered["transactions"]],
                         [(partner["id"], "필터 검증 둘째")])
        current = {"currency": "KRW", "net_minor": 5300, "estimated_count": 0, "count": 2}
        previous = {"currency": "KRW", "net_minor": 1300, "estimated_count": 0, "count": 1}
        self.assertEqual(filtered["totals"], [current])
        self.assertEqual(filtered["previous_totals"], [previous])
        self.assertEqual(filtered["comparison_daily"], [{"date": "2026-11-06", "totals": [previous]}])
        self.assertEqual(filtered["categories"], [{"major_id": "food", "minor_id": "dining", "totals": [current]}])
        self.assertEqual([(day["date"], day["totals"][0]["net_minor"]) for day in filtered["daily"] if day["totals"]],
                         [("2026-12-05", 2100), ("2026-12-06", 3200)])
        self.assertEqual(filtered["cards"], unfiltered["cards"])
        self.assertEqual({member["id"]: member["transaction_count"] for member in filtered["members"]},
                         {owner["id"]: 0, partner["id"]: 2})

        day = self.json(self.client.get(path, params=query | {"member_id": partner["id"], "date": "2026-12-06"}))
        self.assertEqual((day["total"], day["totals"][0]["net_minor"]), (1, 3200))
        self.assertEqual(day["previous_totals"], [previous])
        self.assert_local_ledger_unchanged()

    def test_demo_chat_uses_a_hosted_tool_token_and_resets_only_conversation_memory(self):
        self.json(self.login())
        self.assertEqual(self.json(self.client.get("/api/chat/status")), {"configured": True})
        self.json(self.client.post("/api/transactions", json=self.transaction("채팅지우기 테스트")), 201)

        first = self.json(self.client.post("/api/chat", json={"message": "이번 달 식비 알려 줘"}))
        self.assertEqual(first["reply"], "가계부를 확인했어요.")
        conversation_id = first["conversation_id"]
        tool_token = re.search(r"session_token:\s*(\S+)", self.agent_requests[0]["input_value"]).group(1)
        browser_cookie = self.client.cookies[identity.SESSION_COOKIE]
        self.assertNotEqual(tool_token, browser_cookie)
        self.assertNotIn(browser_cookie, self.agent_requests[0]["input_value"])
        self.assertIsNone(identity.get_user_by_token(self.app.state.db, tool_token))
        who = self.hosted_call("auth_me", session_token=tool_token)
        self.assertEqual(who["user"]["email"], DEMO_LOGIN["email"])

        for secret in (tool_token, DEMO_AGENT_KEY, HOSTED_KEY, DEFAULT_AGENT_KEY, LOCAL_MCP_KEY, browser_cookie):
            self.agent_reply = f"인증 정보 {secret}"
            response = self.client.post("/api/chat", json={"message": "다시 확인해 줘", "conversation_id": conversation_id})
            self.assertEqual(self.json(response)["conversation_id"], conversation_id)
            self.assertEqual(self.agent_requests[-1]["session_id"], "agent-session-1")
            self.assertNotIn(secret, response.text)

        self.assertEqual(self.json(self.client.delete(f"/api/chat/{conversation_id}")), {"ok": True})
        self.assertNotIn("auth_logout", [name for name, args in self.calls])
        logged_in = self.json(self.client.get("/api/auth/me"))["user"]
        self.assertEqual(logged_in["email"], DEMO_LOGIN["email"])
        self.assertEqual(self.personal(q="채팅지우기 테스트")["total"], 1)
        self.json(self.client.post("/api/chat", json={"message": "다시 알려 줘", "conversation_id": conversation_id}))
        self.assertNotIn("session_id", self.agent_requests[-1])
        self.assertEqual(self.agent_session_count, 2)

    def test_browser_logout_revokes_hosted_session_and_resets_sandbox(self):
        self.json(self.login())
        token = self.issued_tokens[-1]
        self.json(self.client.post("/api/transactions", json=self.transaction("로그아웃 후 사라질 기록")), 201)
        previous = self.hosted_call("dashboard_personal", session_token=token, q="로그아웃 후 사라질 기록")
        self.assertEqual(previous["total"], 1)

        cookie = self.client.cookies[identity.SESSION_COOKIE]
        self.hosted_failure = lambda request: httpx.Response(502)
        self.json(self.client.post("/api/auth/logout"), 502)
        self.assertEqual(self.client.cookies[identity.SESSION_COOKIE], cookie)
        self.hosted_failure = None

        self.assertEqual(self.json(self.client.post("/api/auth/logout")), {"ok": True})
        self.assertIn(("auth_logout", {"session_token": token}), self.calls)
        self.assertNotIn(identity.SESSION_COOKIE, self.client.cookies)
        self.assertEqual(self.json(self.client.get("/api/auth/me")), {"user": None})
        self.hosted_call("auth_me", session_token=token, error=True)
        self.json(self.client.get("/api/cards"), 401)
        self.json(self.login())
        self.assertEqual(self.personal(q="로그아웃 후 사라질 기록")["total"], 0)
        self.assertEqual(self.personal(q="블루보틀 성수")["total"], 1)

    def test_normal_accounts_keep_local_data_and_default_chat_configuration(self):
        normal = self.json(self.client.post("/api/auth/register", json=NORMAL_LOGIN), 201)["user"]
        self.assertEqual(normal["email"], NORMAL_LOGIN["email"])
        self.json(self.client.post("/api/auth/logout"))
        self.assertEqual(self.json(self.login(**NORMAL_LOGIN)), {"user": normal})
        self.assertEqual(self.json(self.client.get("/api/chat/status")), {"configured": False})
        self.json(self.client.post("/api/chat", json={"message": "안녕"}), 503)
        self.assertEqual(self.json(self.client.get("/api/cards"))["cards"], [])
        self.json(self.client.post("/api/transactions", json=self.transaction("로컬 사용자 기록")), 201)
        self.assertEqual(self.personal(q="로컬 사용자 기록")["total"], 1)
        self.assertEqual(self.calls, [])
        self.assertEqual(self.agent_requests, [])
        with self.app.state.db.read() as db:
            self.assertEqual(db.execute(
                "SELECT user_id FROM transactions WHERE merchant = '로컬 사용자 기록'",
            ).fetchone()[0], normal["id"])
        with self.hosted_app.state.db.read() as db:
            self.assertIsNone(db.execute(
                "SELECT user_id FROM transactions WHERE merchant = '로컬 사용자 기록'",
            ).fetchone())

    def test_without_remote_mcp_url_the_demo_still_uses_local_sandbox(self):
        fallback_app, fallback = self.start_app(self.local_settings(
            db_path=self.directory / "fallback.sqlite3",
            demo_mcp_url="", demo_mcp_api_key="", demo_bma_agent_url="", demo_bma_api_key="",
        ), base_url="https://fallback-cardy.example.test")
        user = self.json(fallback.post("/api/auth/login", json=DEMO_LOGIN))["user"]
        self.assertEqual(user["name"], "로컬 심사위원")
        self.json(fallback.post("/api/transactions", json=self.transaction("기존 로컬 데모 기록")), 201)
        with fallback_app.state.db.read() as db:
            self.assertEqual(db.execute(
                "SELECT user_id FROM transactions WHERE merchant = '기존 로컬 데모 기록'",
            ).fetchone()[0], user["id"])
        self.assertEqual(self.calls, [])

    def test_sse_mcp_response_and_revoked_hosted_session(self):
        self.sse = True
        user = self.json(self.login())["user"]
        token = self.issued_tokens[-1]
        self.assertEqual(self.json(self.client.get("/api/auth/me")), {"user": user})
        self.assertEqual(self.json(self.client.get("/api/cards"))["mode"], "mock")
        identity.logout_session(self.hosted_app.state.db, token)
        self.assertEqual(self.json(self.client.get("/api/auth/me")), {"user": None})
        self.json(self.client.get("/api/cards"), 401)

    def test_hosted_mcp_failure_hides_upstream_body_and_does_not_use_local_demo(self):
        def unavailable(request):
            return httpx.Response(502, json={"error": HOSTED_KEY, "request": request.content.decode()})

        self.hosted_failure = unavailable
        response = self.login()
        self.json(response, 502)
        self.assertNotIn(HOSTED_KEY, response.text)
        self.assertNotIn(DEMO_LOGIN["password"], response.text)
        self.assertNotIn(identity.SESSION_COOKIE, self.client.cookies)


class DemoProxySettingsTests(unittest.TestCase):
    def test_demo_urls_and_secrets_are_loaded_from_environment(self):
        env = {
            "DEMO_ACCOUNT_EMAIL": DEMO_LOGIN["email"],
            "DEMO_ACCOUNT_PASSWORD": DEMO_LOGIN["password"],
            "DEMO_MCP_URL": HOSTED_MCP,
            "DEMO_MCP_API_KEY": HOSTED_KEY,
            "DEMO_BMA_AGENT_URL": DEMO_AGENT,
            "DEMO_BMA_API_KEY": DEMO_AGENT_KEY,
        }
        with patch.dict("os.environ", env, clear=True), patch("ledger.config.load_dotenv"):
            settings = Settings.from_env()
        settings.validate()
        self.assertEqual((settings.demo_mcp_url, settings.demo_mcp_api_key), (HOSTED_MCP, HOSTED_KEY))
        self.assertEqual((settings.demo_bma_agent_url, settings.demo_bma_api_key), (DEMO_AGENT, DEMO_AGENT_KEY))
        self.assertNotIn(HOSTED_KEY, repr(settings))
        self.assertNotIn(DEMO_AGENT_KEY, repr(settings))

    def test_rejects_insecure_or_credentialed_remote_demo_urls(self):
        for field in ("demo_mcp_url", "demo_bma_agent_url"):
            for url in ("http://public.example.test/api", "https://user:password@example.test/api"):
                with self.subTest(field=field, url=url), self.assertRaisesRegex(ValueError, field.upper()):
                    Settings(**{field: url}).validate()
