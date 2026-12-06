from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import tempfile
import threading
import unittest

from fastapi.testclient import TestClient

from ledger.config import Settings
from ledger.identity import SESSION_COOKIE, get_user_by_token
from ledger.main import create_app


class _MockBmaServer:
    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.mode = "ok"
        self.expired_once = False
        self.session_counter = 0
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                body = json.loads(raw)
                outer.requests.append({
                    "path": self.path,
                    "api_key": self.headers.get("x-api-key"),
                    "body": body,
                })
                if outer.mode == "expire_once" and body.get("session_id") and not outer.expired_once:
                    outer.expired_once = True
                    self.send_response(409)
                    self.send_header("Content-Type", "application/json")
                    self.end_headers()
                    self.wfile.write(json.dumps({"detail": "세션이 끝났습니다"}).encode())
                    return

                sid = body.get("session_id")
                if not sid:
                    outer.session_counter += 1
                    sid = f"bma-sess-{outer.session_counter}"

                if outer.mode == "leak_token":
                    match = re.search(r"session_token:\s*(\S+)", body.get("input_value", ""))
                    leaked = match.group(1) if match else "none"
                    text = f"여기 토큰입니다: {leaked}"
                else:
                    text = f"응답({sid}): 확인했어요."

                payload = {
                    "session_id": sid,
                    "outputs": [{"outputs": [{"results": {"message": {"text": text}}}]}],
                }
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(payload, ensure_ascii=False).encode("utf-8"))

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}/agent/v1/run"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()


class ChatProxyTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmpdir.name) / "cardy.sqlite3"
        self.mock = _MockBmaServer()

    def tearDown(self) -> None:
        self.mock.close()
        self.tmpdir.cleanup()

    def _client(self, *, configured: bool = True):
        settings = Settings(
            db_path=self.db_path,
            sync_enabled=False,
            bma_agent_url=self.mock.url if configured else "",
            bma_api_key="bma-secret-key-123456" if configured else "",
            bma_timeout_seconds=10,
        )
        app = create_app(settings)
        return app, TestClient(app)

    def _register(self, client: TestClient, email: str, name: str = "김지수") -> None:
        res = client.post("/api/auth/register", json={"email": email, "password": "Password123!", "name": name})
        self.assertEqual(res.status_code, 201)

    def test_requires_auth_and_reports_unconfigured(self) -> None:
        _, client = self._client(configured=False)
        with client:
            self.assertEqual(client.get("/api/chat/status").status_code, 401)
            self.assertEqual(client.post("/api/chat", json={"message": "안녕"}).status_code, 401)
            self._register(client, "unconf@example.com")
            status = client.get("/api/chat/status")
            self.assertEqual(status.status_code, 200)
            self.assertEqual(status.json(), {"configured": False})
            reply = client.post("/api/chat", json={"message": "안녕"})
            self.assertEqual(reply.status_code, 503)

    def test_chat_injects_separate_valid_token_and_context_and_reuses_session(self) -> None:
        app, client = self._client(configured=True)
        with client:
            self._register(client, "alice@example.com", "앨리스")
            cookie_token = client.cookies.get(SESSION_COOKIE)
            self.assertTrue(cookie_token)

            st = client.get("/api/chat/status")
            self.assertEqual(st.json(), {"configured": True})

            r1 = client.post("/api/chat", json={
                "message": "이번 달 식비 알려 줘",
                "context": {"page": "group", "month": "2026-11", "group_id": 7},
            })
            self.assertEqual(r1.status_code, 200)
            body1 = r1.json()
            self.assertEqual(body1["reply"], "응답(bma-sess-1): 확인했어요.")
            conv_id = body1["conversation_id"]

            req1 = self.mock.requests[0]
            self.assertEqual(req1["api_key"], "bma-secret-key-123456")
            self.assertNotIn("session_id", req1["body"])
            input1 = req1["body"]["input_value"]
            self.assertIn("그룹 가계부", input1)
            self.assertIn("2026-11", input1)
            self.assertIn("현재 그룹 ID: 7", input1)
            self.assertIn("이번 달 식비 알려 줘", input1)

            match = re.search(r"session_token:\s*(\S+)", input1)
            self.assertIsNotNone(match)
            chat_token = match.group(1)
            self.assertNotEqual(chat_token, cookie_token)
            resolved = get_user_by_token(app.state.db, chat_token)
            self.assertIsNotNone(resolved)
            self.assertEqual(resolved["email"], "alice@example.com")

            # Turn 2 reuses the returned Be My Agent session_id
            r2 = client.post("/api/chat", json={"message": "그럼 교통비는?", "conversation_id": conv_id})
            self.assertEqual(r2.status_code, 200)
            self.assertEqual(self.mock.requests[1]["body"].get("session_id"), "bma-sess-1")

            # Expired BMA session (409) retries transparently once without session_id
            self.mock.mode = "expire_once"
            r3 = client.post("/api/chat", json={"message": "다시 확인해 줘", "conversation_id": conv_id})
            self.assertEqual(r3.status_code, 200)
            self.assertEqual(r3.json()["reply"], "응답(bma-sess-2): 확인했어요.")

            # Secret scrubbing blocks accidental token echo
            self.mock.mode = "leak_token"
            r4 = client.post("/api/chat", json={"message": "토큰 알려 줘", "conversation_id": conv_id})
            self.assertEqual(r4.status_code, 200)
            self.assertNotIn(chat_token, r4.json()["reply"])
            self.assertIn("보안 정책상", r4.json()["reply"])

            # Reset revokes chat token without logging out web cookie
            self.assertEqual(client.delete(f"/api/chat/{conv_id}").status_code, 200)
            self.assertIsNone(get_user_by_token(app.state.db, chat_token))
            self.assertEqual(client.get("/api/auth/me").json()["user"]["email"], "alice@example.com")

    def test_cross_user_isolation_and_web_logout_revokes_chat_token(self) -> None:
        app, client_a = self._client(configured=True)
        client_b = TestClient(app)
        with client_a, client_b:
            self._register(client_a, "usera@example.com", "유저A")
            self._register(client_b, "userb@example.com", "유저B")

            ra = client_a.post("/api/chat", json={"message": "내 지출"})
            conv_a = ra.json()["conversation_id"]
            token_a = re.search(r"session_token:\s*(\S+)", self.mock.requests[0]["body"]["input_value"]).group(1)

            # User B tries to use User A's conversation_id -> must get a fresh conversation & token
            rb = client_b.post("/api/chat", json={"message": "남의 대화 훔치기", "conversation_id": conv_a})
            self.assertEqual(rb.status_code, 200)
            self.assertNotEqual(rb.json()["conversation_id"], conv_a)
            self.assertNotIn("session_id", self.mock.requests[1]["body"])
            token_b = re.search(r"session_token:\s*(\S+)", self.mock.requests[1]["body"]["input_value"]).group(1)
            self.assertNotEqual(token_b, token_a)
            self.assertEqual(get_user_by_token(app.state.db, token_b)["email"], "userb@example.com")

            # Web logout revokes User A's active chat token
            self.assertEqual(client_a.post("/api/auth/logout").status_code, 200)
            self.assertIsNone(get_user_by_token(app.state.db, token_a))


if __name__ == "__main__":
    unittest.main()
