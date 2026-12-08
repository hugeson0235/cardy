import asyncio
from collections import deque
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime
from functools import partial
import json

from fastapi.testclient import TestClient
import httpx
import pytest

from ledger.config import Settings
from ledger.identity import SESSION_COOKIE
from ledger.main import create_app


LETSUR_URL = "https://letsur.example.test/v1"
LETSUR_KEY = "local-gateway-key-for-tests"
CHAT_MODEL = "cardy-chat-model"
GUARDRAIL_MODEL = "cardy-output-review-model"
MCP_KEY = "local-mcp-key-for-tests"
PASSWORD = "LocalChatPassword123!"
DAY = "2025-11-21"
MONTH = DAY[:7]
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="


def completion(content=None, *, calls=()):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = [
            {
                "id": call_id,
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(arguments, ensure_ascii=False)},
            }
            for call_id, name, arguments in calls
        ]
    return httpx.Response(200, json={"choices": [{
        "message": message,
        "finish_reason": "tool_calls" if calls else "stop",
    }]})


class Outbound:
    def __init__(self):
        self.requests = []
        self.responses = deque()

    def handle(self, request):
        self.requests.append(request)
        assert self.responses, f"Unexpected outbound request to {request.url}"
        return self.responses.popleft()

    def messages(self, index=-1):
        return request_body(self.requests[index])["messages"]


@pytest.fixture
def outbound(monkeypatch):
    remote = Outbound()
    transport = httpx.MockTransport(remote.handle)

    async def send(client, request, **kwargs):
        response = await transport.handle_async_request(request)
        response.request = request
        return response

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    return remote


@pytest.fixture
def app(tmp_path, monkeypatch):
    async def category_worker(db, gateway, stopped, *, mode):
        await stopped.wait()

    monkeypatch.setattr("ledger.main.categories.category_worker", category_worker)

    def factory(**overrides):
        settings = {
            "db_path": tmp_path / "cardy.sqlite3",
            "sync_enabled": False,
            "letsur_base_url": LETSUR_URL,
            "letsur_api_key": LETSUR_KEY,
            "letsur_chat_model": CHAT_MODEL,
        }
        return create_app(Settings(**(settings | overrides)))

    return factory


def json_response(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def request_body(request):
    return json.loads(request.content)


def register(client, email="alice@example.test", name="앨리스"):
    credentials = {"email": email, "password": PASSWORD}
    json_response(client.post("/api/auth/register", json={**credentials, "name": name}), 201)
    return credentials


def ask(client, message="", **options):
    return json_response(client.post("/api/chat", json={"message": message, **options}))


def transaction(merchant, amount=3200):
    return {
        "occurred_on": DAY, "merchant": merchant, "amount": amount,
        "major_id": "food", "minor_id": "dining",
    }


def dashboard(client):
    return json_response(client.get("/api/dashboard/personal", params={"month": MONTH}))["transactions"]


def tool_results(messages):
    return {
        message["tool_call_id"]: json.loads(message["content"])
        for message in messages if message["role"] == "tool"
    }


@pytest.mark.parametrize("missing", ["letsur_api_key", "letsur_chat_model"])
def test_local_chat_requires_both_model_and_key(app, outbound, missing):
    with TestClient(app(**{missing: ""})) as client:
        register(client)
        assert json_response(client.get("/api/chat/status")) == {"configured": False}
        assert client.post("/api/chat", json={"message": "가계부 알려 줘"}).status_code == 503
    assert not outbound.requests


def test_local_chat_runs_tools_against_the_authenticated_ledger(app, outbound):
    server = app()
    with TestClient(server) as alice, closing(TestClient(server)) as bob:
        assert alice.get("/api/chat/status").status_code == 401
        register(alice)
        register(bob, "bob@example.test", "밥")
        assert json_response(alice.get("/api/chat/status")) == {"configured": True}
        alice_initial = json_response(alice.post("/api/transactions", json=transaction("앨리스식당")), 201)
        bob_initial = json_response(bob.post("/api/transactions", json=transaction("밥의식당")), 201)
        bob_id = bob_initial["transaction"]["id"]

        outbound.responses.extend([
            completion(calls=[("list", "dashboard_personal", {"month": MONTH})]),
            completion(calls=[
                ("create", "transaction_create", transaction("영수증 카페", 5400)),
                ("knowledge", "retrieve_card_benefits", {"query": "신한 Mr.Life 실적"}),
                ("foreign-edit", "transaction_update_category",
                 {"transaction_id": bob_id, "major_id": "food", "minor_id": "cafe"}),
                ("token-override", "dashboard_personal",
                 {"month": MONTH, "session_token": bob.cookies[SESSION_COOKIE]}),
                ("forbidden-auth", "auth_logout", {}),
            ]),
            completion("카페 지출 5,400원을 기록했어요."),
        ])
        first = ask(alice, "내 거래를 조회하고 카페 지출도 기록해 줘", context={"page": "personal", "month": MONTH})
        assert first["reply"] == "카페 지출 5,400원을 기록했어요."
        request = outbound.requests[0]
        assert request.url == f"{LETSUR_URL}/chat/completions"
        assert request.headers["authorization"] == f"Bearer {LETSUR_KEY}"
        initial = request_body(request)
        assert initial["model"] == CHAT_MODEL
        assert "내 가계부" in initial["messages"][-1]["content"]
        assert MONTH in initial["messages"][-1]["content"]
        tools = {tool["function"]["name"]: tool["function"] for tool in initial["tools"]}
        assert {"dashboard_personal", "transaction_create", "transaction_update_category", "retrieve_card_benefits"} <= tools.keys()
        assert "auth_me" in tools
        assert {"auth_login", "auth_logout", "auth_register"}.isdisjoint(tools)
        assert all("session_token" not in tool["parameters"].get("properties", {}) for tool in tools.values())
        assert alice.cookies[SESSION_COOKIE] not in request.content.decode()
        assert all(bob.cookies[SESSION_COOKIE] not in sent.content.decode() for sent in outbound.requests)
        assert alice.get("/api/auth/me").json()["user"]["email"] == "alice@example.test"

        results = tool_results(outbound.messages())
        assert [item["id"] for item in results["list"]["transactions"]] == [alice_initial["transaction"]["id"]]
        assert results["foreign-edit"].get("error")
        assert results["token-override"].get("error")
        assert results["forbidden-auth"].get("error")
        assert "Mr.Life" in results["knowledge"]["results"][0]["title"]
        assert "30만 원 이상" in results["knowledge"]["results"][0]["parent_document"]
        created = results["create"]["transaction"]
        assert created["amount_minor"] == 5400
        assert (created["merchant"], created["entry_source"]) == ("영수증 카페", "manual")

        outbound.responses.extend([
            completion(calls=[("edit", "transaction_update_category", {
                "transaction_id": created["id"], "major_id": "food", "minor_id": "cafe",
            })]),
            completion("카페·디저트로 분류했어요."),
        ])
        second = ask(alice, "방금 결제를 카페·디저트로 바꿔 줘", conversation_id=first["conversation_id"])
        assert second["conversation_id"] == first["conversation_id"]
        assert [message["role"] for message in outbound.messages(3)] == ["system", "user", "assistant", "user"]
        assert tool_results(outbound.messages())["edit"]["category_source"] == "manual"
        alice_rows = {row["id"]: row for row in dashboard(alice)}
        assert alice_rows[created["id"]]["minor_id"] == "cafe"
        assert [(row["id"], row["minor_id"]) for row in dashboard(bob)] == [(bob_id, "dining")]


def test_vision_uses_a_data_uri_and_compacts_history(app, outbound):
    outbound.responses.extend([completion("영수증 합계는 5,400원이에요."), completion("같은 영수증을 확인했어요.")])
    with TestClient(app()) as client:
        register(client)
        first = ask(client, images=[{"filename": "../receipt.png", "mime_type": "image/png", "data_base64": PNG}])
        images = [
            part["image_url"]["url"]
            for part in outbound.messages()[-1]["content"] if part["type"] == "image_url"
        ]
        assert images == [f"data:image/png;base64,{PNG}"]

        second = ask(client, "그 이미지의 가맹점도 알려 줘", conversation_id=first["conversation_id"])
        assert second["conversation_id"] == first["conversation_id"]
        messages = outbound.messages()
        assert [message["role"] for message in messages if message["role"] != "system"] == ["user", "assistant", "user"]
        assert all(isinstance(message["content"], str) for message in messages)
        assert "첨부" in messages[-3]["content"]
        assert messages[-2]["content"] == first["reply"]
        assert "data:image" not in outbound.requests[-1].content.decode()
        assert PNG not in outbound.requests[-1].content.decode()


def test_local_conversations_are_isolated_and_cleared_on_delete_and_logout(app, outbound):
    server = app()
    outbound.responses.extend(completion(f"응답 {number}") for number in range(5))
    with TestClient(server) as alice, closing(TestClient(server)) as bob:
        credentials = register(alice)
        register(bob, "bob@example.test", "밥")
        first = ask(alice, "앨리스 첫 대화")
        old_id = first["conversation_id"]
        other = ask(bob, "밥 새 대화", conversation_id=old_id)
        assert other["conversation_id"] != old_id
        assert "앨리스 첫 대화" not in json.dumps(outbound.messages(), ensure_ascii=False)
        assert json_response(bob.delete(f"/api/chat/{old_id}")) == {"ok": True}

        same = ask(alice, "앨리스 이어서", conversation_id=old_id)
        assert same["conversation_id"] == old_id
        assert "앨리스 첫 대화" in json.dumps(outbound.messages(), ensure_ascii=False)
        assert json_response(alice.delete(f"/api/chat/{old_id}")) == {"ok": True}
        reset = ask(alice, "앨리스 초기화 후", conversation_id=old_id)
        assert reset["conversation_id"] != old_id
        assert "앨리스 첫 대화" not in json.dumps(outbound.messages(), ensure_ascii=False)

        json_response(alice.post("/api/auth/logout"))
        assert alice.post("/api/chat", json={"message": "로그아웃 상태"}).status_code == 401
        json_response(alice.post("/api/auth/login", json=credentials))
        relogged = ask(alice, "앨리스 다시 로그인", conversation_id=reset["conversation_id"])
        assert relogged["conversation_id"] != reset["conversation_id"]
        assert "앨리스 초기화 후" not in json.dumps(outbound.messages(), ensure_ascii=False)


def test_history_keeps_the_last_100_messages_and_prompt_uses_kst_date(app, outbound):
    server = app()
    outbound.responses.extend(completion(f"응답 {number}") for number in range(1, 53))
    with TestClient(server) as client:
        server.state.card_service.clock = lambda: datetime(2025, 11, 21, 15, 1, tzinfo=UTC)
        register(client)
        conversation = ask(client, "사용자 입력 1")
        for number in range(2, 53):
            conversation = ask(client, f"사용자 입력 {number}", conversation_id=conversation["conversation_id"])

    messages = outbound.messages()
    assert messages[0]["role"] == "system"
    assert "2025-11-22" in messages[0]["content"]
    assert "2025-11-21" not in messages[0]["content"]
    assert len(messages[1:-1]) == 100
    assert messages[1:3] == [
        {"role": "user", "content": "사용자 입력 2"},
        {"role": "assistant", "content": "응답 2"},
    ]
    assert messages[-2:] == [
        {"role": "assistant", "content": "응답 51"},
        {"role": "user", "content": "사용자 입력 52"},
    ]


def test_tool_budget_counts_individual_calls_across_rounds(app, outbound):
    outbound.responses.extend([
        completion(calls=[("first", "transaction_create", transaction("허용된 첫 거래"))]),
        completion(calls=[
            ("second", "transaction_create", transaction("허용된 둘째 거래")),
            ("excess", "transaction_create", transaction("한도를 초과한 거래")),
        ]),
    ])
    with TestClient(app(letsur_chat_max_tool_calls=2)) as client:
        register(client)
        response = ask(client, "거래를 기록해 줘")
        assert "도구" in response["reply"]
        assert len(outbound.requests) == 2
        merchants = {row["merchant"] for row in dashboard(client)}
        assert "허용된 첫 거래" in merchants
        assert "한도를 초과한 거래" not in merchants
        assert len(merchants) <= 2


def test_chat_deadline_covers_multiple_completions(app, outbound, monkeypatch):
    server = app()
    server.state.settings = replace(server.state.settings, letsur_chat_timeout_seconds=1)
    outbound.responses.extend([
        completion(calls=[("list", "dashboard_personal", {"month": MONTH})]),
        completion("가계부를 확인했어요."),
    ])
    mock_send = httpx.AsyncClient.send
    attempted = []

    async def slow_completion(client, request, **kwargs):
        attempted.append(request)
        await asyncio.sleep(0.2 if len(attempted) == 1 else 0.9)
        return await mock_send(client, request, **kwargs)

    monkeypatch.setattr(httpx.AsyncClient, "send", slow_completion)
    with TestClient(server) as client:
        register(client)
        response = client.post("/api/chat", json={"message": "내 거래를 조회해 줘"})
        assert "초과" in json_response(response, 504)["detail"]

    assert len(attempted) == 2
    assert attempted[1].extensions["timeout"]["read"] < attempted[0].extensions["timeout"]["read"]


def test_local_output_blocks_credentials_and_raw_pan_and_allows_masked_pan_and_pii(app, outbound):
    with TestClient(app(mcp_api_key=MCP_KEY)) as client:
        register(client)
        unsafe_values = [
            ("", client.cookies[SESSION_COOKIE]), ("", LETSUR_KEY), ("", MCP_KEY),
            ("비밀번호: ", "TestPhrase!678"), ("session_token: ", "tokenvalue123456789"),
            ("카드번호: ", "4111-1111-1111-1111"), ("카드번호: ", "4111111111111111"),
        ]
        for label, secret in unsafe_values:
            outbound.responses.append(completion(f"요청하신 값은 {label}{secret}"))
            reply = ask(client, "응답 알려 줘")["reply"]
            assert "보안 정책상" in reply
            assert secret not in reply

        safe = "김하늘 (sk-joon.kim@example.test)의 카드 •••• 6044와 1234-****-****-5678을 확인했어요."
        outbound.responses.append(completion(safe))
        assert ask(client, "구성원 거래 알려 줘")["reply"] == safe


def test_optional_guardrail_reads_fenced_json_and_fails_open_on_provider_error(app, outbound):
    unsafe = "정책 위반으로 판정될 응답입니다."
    safe = "카페 지출은 5,400원이에요."
    outbound.responses.extend([
        completion(unsafe), completion('```json\n{"blocked": true}\n```'),
        completion(safe), httpx.Response(503),
        completion(safe), completion('{"blocked": false}'),
        completion(f"비밀 정보는 {LETSUR_KEY}예요."),
    ])
    with TestClient(app(letsur_guardrail_model=GUARDRAIL_MODEL)) as client:
        register(client)
        blocked = ask(client, "첫 번째 사용자 입력")["reply"]
        assert "보안 정책상" in blocked
        assert unsafe not in blocked
        assert ask(client, "두 번째 사용자 입력")["reply"] == safe
        assert ask(client, "세 번째 사용자 입력")["reply"] == safe
        assert "보안 정책상" in ask(client, "네 번째 사용자 입력")["reply"]

    assert [request_body(request)["model"] for request in outbound.requests] == [
        CHAT_MODEL, GUARDRAIL_MODEL, CHAT_MODEL, GUARDRAIL_MODEL, CHAT_MODEL, GUARDRAIL_MODEL, CHAT_MODEL,
    ]
    guard_request = outbound.requests[1]
    payload = guard_request.content.decode()
    assert unsafe in payload
    assert "첫 번째 사용자 입력" not in payload
    assert "tools" not in request_body(guard_request)


def test_normal_chat_prefers_configured_bma(app, outbound):
    url = "https://bma.example.test/agent/v1/run"
    key = "bma-api-key-for-tests"
    outbound.responses.append(httpx.Response(200, json={"reply": "BMA 응답"}))
    with TestClient(app(bma_agent_url=url, bma_api_key=key)) as client:
        register(client)
        assert json_response(client.get("/api/chat/status")) == {"configured": True}
        assert ask(client, "가계부 알려 줘")["reply"] == "BMA 응답"
    request, = outbound.requests
    assert request.url == url
    assert request.headers["x-api-key"] == key
    assert "session_token:" in request_body(request)["input_value"]


def test_local_demo_account_does_not_use_the_letsur_gateway(app, outbound):
    credentials = {"email": "demo@example.test", "password": PASSWORD}
    server = app(demo_account_email=credentials["email"], demo_account_password=credentials["password"])
    with TestClient(server) as client:
        json_response(client.post("/api/auth/login", json=credentials))
        assert json_response(client.get("/api/chat/status")) == {"configured": False}
        assert client.post("/api/chat", json={"message": "가계부 알려 줘"}).status_code == 503
        assert not outbound.requests

        register(client)
        assert json_response(client.get("/api/chat/status")) == {"configured": True}


@pytest.mark.parametrize("has_demo_bma", [True, False])
def test_hosted_demo_chat_never_uses_the_local_gateway(app, outbound, monkeypatch, has_demo_bma):
    mcp_url = "https://demo-mcp.example.test/mcp"
    mcp_key = "demo-mcp-key-for-tests"
    bma_url = "https://demo-bma.example.test/agent/v1/run"
    bma_key = "demo-bma-key-for-tests"
    credentials = {"email": "demo@example.test", "password": PASSWORD}
    remote_token = "remote-demo-session-token-for-tests"

    def hosted_login(request):
        assert request.url == mcp_url
        assert request.headers["x-api-key"] == mcp_key
        payload = request_body(request)
        assert payload["params"] == {"name": "auth_login", "arguments": credentials}
        result = {"user": {"id": 42, "email": credentials["email"], "name": "테스트"}, "session_token": remote_token}
        return httpx.Response(200, json={
            "jsonrpc": "2.0", "id": payload["id"],
            "result": {"content": [{"type": "text", "text": json.dumps(result)}]},
        })

    monkeypatch.setattr(httpx, "Client", partial(httpx.Client, transport=httpx.MockTransport(hosted_login)))
    server = app(
        demo_account_email=credentials["email"], demo_account_password=credentials["password"],
        demo_mcp_url=mcp_url, demo_mcp_api_key=mcp_key,
        demo_bma_agent_url=bma_url if has_demo_bma else "",
        demo_bma_api_key=bma_key if has_demo_bma else "",
    )
    with TestClient(server) as client:
        json_response(client.post("/api/auth/login", json=credentials))
        assert json_response(client.get("/api/chat/status")) == {"configured": has_demo_bma}
        if has_demo_bma:
            outbound.responses.append(httpx.Response(200, json={"reply": "테스트 계정 BMA 응답"}))
            assert ask(client, "가계부 알려 줘")["reply"] == "테스트 계정 BMA 응답"
            request, = outbound.requests
            assert request.url == bma_url
            assert request.headers["x-api-key"] == bma_key
            assert remote_token in request_body(request)["input_value"]
        else:
            assert client.post("/api/chat", json={"message": "가계부 알려 줘"}).status_code == 503
            assert not outbound.requests


@pytest.mark.parametrize(("query", "title", "detail"), [
    ("신한 Mr.Life 실적", "Mr.Life", "30만 원 이상"),
    ("삼성 taptap O 해외", "taptap O", "해외 이용 1.3%"),
    ("NH농협 올바른 FLEX", "올바른 FLEX", "전월 실적"),
])
def test_knowledge_ranks_exact_card_first(query, title, detail):
    from ledger.local_agent import KnowledgeBase

    results = KnowledgeBase().retrieve_card_benefits(query, top_k=5)
    assert 1 <= len(results) <= 5
    assert title in results[0]["title"]
    assert detail in results[0]["parent_document"]


def test_missing_knowledge_file_returns_empty_results(tmp_path):
    from ledger.local_agent import KnowledgeBase

    kb = KnowledgeBase(path=tmp_path / "missing.md")
    assert kb.retrieve_card_benefits("신한 Mr.Life 실적") == []
