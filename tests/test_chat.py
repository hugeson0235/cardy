import base64
from functools import partial
import json
from pathlib import Path
import re
import struct
import tempfile
import unittest
from unittest.mock import patch
import zlib

from fastapi.testclient import TestClient
import httpx

from ledger.config import Settings
from ledger.identity import SESSION_COOKIE, get_user_by_token
from ledger.main import create_app


def _make_png(side: int = 640) -> bytes:
    def chunk(kind: bytes, content: bytes) -> bytes:
        data = kind + content
        return struct.pack(">I", len(content)) + data + struct.pack(">I", zlib.crc32(data))

    header = struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)
    # Each RGB row begins with filter type 0. Store the pixels without compression.
    pixels = zlib.compress(bytes(side * (1 + 3 * side)), level=0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", pixels) + chunk(b"IEND", b"")


class _MockBma:
    url = "https://bma.example.test/agent/v1/run"

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.mode = "ok"
        self.reply_override: str | None = None
        self.expired_once = False
        self.session_counter = 0

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.requests.append({
            "path": request.url.path,
            "api_key": request.headers.get("x-api-key"),
            "body": body,
        })
        if self.mode == "expire_once" and body.get("session_id") and not self.expired_once:
            self.expired_once = True
            return httpx.Response(409, json={"detail": "세션이 끝났습니다"})

        sid = body.get("session_id")
        if not sid:
            self.session_counter += 1
            sid = f"bma-sess-{self.session_counter}"

        text = self.reply_override if self.reply_override is not None else f"응답({sid}): 확인했어요."

        return httpx.Response(200, json={
            "session_id": sid,
            "outputs": [{"outputs": [{"results": {"message": {"text": text}}}]}],
        })


class ChatProxyTests(unittest.TestCase):
    def setUp(self) -> None:
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.db_path = Path(directory) / "cardy.sqlite3"
        self.mock = _MockBma()
        transport = httpx.MockTransport(self.mock.handle_request)
        self.enterContext(patch("ledger.chat.httpx.AsyncClient", partial(httpx.AsyncClient, transport=transport)))

    def _client(self, *, configured: bool = True, root_path: str = ""):
        settings = Settings(
            db_path=self.db_path,
            sync_enabled=False,
            bma_agent_url=self.mock.url if configured else "",
            bma_api_key="bma-secret-key-123456" if configured else "",
            mcp_api_key="mcp-secret-key-123456" if configured else "",
            bma_timeout_seconds=10,
        )
        app = create_app(settings)
        return app, TestClient(app, base_url=f"http://testserver{root_path}", root_path=root_path)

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
                "message": "  이번 달 식비 알려 줘  ",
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

            match = re.search(r"session_token:\s*(\S+)", input1)
            self.assertIsNotNone(match)
            chat_token = match.group(1)
            self.assertEqual(
                input1,
                f"화면: 그룹 가계부, 월: 2026-11, 그룹 ID: 7, session_token: {chat_token}\n\n이번 달 식비 알려 줘",
            )
            self.assertNotIn("alice@example.com", input1)
            self.assertNotIn("앨리스", input1)
            self.assertNotIn("[Cardy 웹 로그인 컨텍스트]", input1)
            self.assertNotIn("절대 노출하지 마세요", input1)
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

            # Check each credential separately so one match cannot mask another.
            for secret_name, secret in (
                ("chat token", chat_token),
                ("Be My Agent API key", app.state.settings.bma_api_key),
                ("MCP API key", app.state.settings.mcp_api_key),
                ("browser cookie", cookie_token),
            ):
                with self.subTest(secret=secret_name):
                    self.mock.reply_override = f"인증 정보: {secret}"
                    r4 = client.post("/api/chat", json={"message": "토큰 알려 줘", "conversation_id": conv_id})
                    self.assertEqual(r4.status_code, 200)
                    self.assertNotIn(secret, r4.json()["reply"])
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

    def test_chat_forwards_validated_images_to_bma_files_payload(self) -> None:
        png_1x1 = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        )
        png_b64 = base64.b64encode(png_1x1).decode("ascii")
        _, client = self._client(configured=True)
        with client:
            self._register(client, "photo@example.com", "영수증")
            res = client.post("/api/chat", json={
                "message": "",
                "images": [{
                    "filename": "../receipt 01.png",
                    "mime_type": "image/png",
                    "data_base64": png_b64,
                }],
            })
            self.assertEqual(res.status_code, 200, res.text)
            sent_body = self.mock.requests[0]["body"]
            self.assertIn("files", sent_body)
            self.assertEqual(len(sent_body["files"]), 1)
            self.assertEqual(sent_body["files"][0]["filename"], "receipt 01.png")
            self.assertEqual(sent_body["files"][0]["mime_type"], "image/png")
            self.assertEqual(sent_body["files"][0]["data_base64"], png_b64)
            self.assertRegex(
                sent_body["input_value"],
                r"^화면: Cardy 웹, 월: 현재 월, session_token: \S+\n\n첨부한 이미지를 확인해 주세요\.$",
            )

    def test_mounted_chat_forwards_large_png_to_bma_intact(self) -> None:
        png = _make_png()
        self.assertGreater(len(png), 1024 * 1024)
        attachment = {
            "filename": "receipt.png",
            "mime_type": "image/png",
            "data_base64": base64.b64encode(png).decode("ascii"),
        }
        _, client = self._client(root_path="/cardy")
        with client:
            self._register(client, "large-photo@example.com")
            response = client.post("/api/chat", json={"images": [attachment]})
            self.assertEqual(response.status_code, 200, response.text)
            files = self.mock.requests[0]["body"]["files"]
            self.assertTrue(files == [attachment], "Be My Agent received a different attachment")

    def test_mounted_chat_enforces_22_mib_request_body_limit(self) -> None:
        _, client = self._client(root_path="/cardy")
        png_b64 = base64.b64encode(_make_png(side=1320)).decode("ascii")
        attachments = [
            {"filename": f"receipt-{index}.png", "mime_type": "image/png", "data_base64": png_b64}
            for index in range(1, 4)
        ]
        content = json.dumps({"images": attachments}).encode("ascii")
        self.assertGreater(len(content), 2 * 1024 * 1024)
        self.assertLess(len(content), 22 * 1024 * 1024)
        # JSON trailing whitespace lets the request reach the exact byte limit.
        content = content.ljust(22 * 1024 * 1024)
        headers = {"Content-Type": "application/json"}
        with client:
            self._register(client, "large-chat@example.com")
            response = client.post("/api/chat", content=content, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            response = client.post("/api/chat", content=content + b" ", headers=headers)
            self.assertEqual(response.status_code, 413, response.text)
            self.assertEqual(len(self.mock.requests), 1)
            files = self.mock.requests[0]["body"]["files"]
            self.assertTrue(files == attachments, "Be My Agent received different attachments")

    def test_mounted_other_api_routes_enforce_2_mib_request_body_limit(self) -> None:
        _, client = self._client(root_path="/cardy")
        content = b'{"email":"large-signup@example.com","password":"Password123!"}'.ljust(2 * 1024 * 1024)
        headers = {"Content-Type": "application/json"}
        with client:
            response = client.post("/api/auth/register", content=content + b" ", headers=headers)
            self.assertEqual(response.status_code, 413, response.text)
            response = client.post("/api/auth/register", content=content, headers=headers)
            self.assertEqual(response.status_code, 201, response.text)
            response = client.request(
                "DELETE",
                "/api/chat/unused-conversation",
                content=b"{}".ljust(len(content) + 1),
                headers=headers,
            )
            self.assertEqual(response.status_code, 413, response.text)

    def test_chat_rejects_spoofed_oversized_and_empty_image_requests(self) -> None:
        _, client = self._client(configured=True)
        png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        with client:
            self._register(client, "badphoto@example.com", "검증")
            # Empty message and no images -> 422
            self.assertEqual(client.post("/api/chat", json={"message": "   "}).status_code, 422)
            # Spoofed magic bytes (plain text pretending to be PNG) -> 422
            spoofed = base64.b64encode(b"not actually a png file").decode("ascii")
            res_spoof = client.post("/api/chat", json={
                "message": "봐줘",
                "images": [{"filename": "fake.png", "mime_type": "image/png", "data_base64": spoofed}],
            })
            self.assertEqual(res_spoof.status_code, 422)
            # >5 MiB image -> 413
            huge = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * (5 * 1024 * 1024 + 10)).decode("ascii")
            res_huge = client.post("/api/chat", json={
                "message": "큰 사진",
                "images": [{"filename": "big.png", "mime_type": "image/png", "data_base64": huge}],
            })
            self.assertEqual(res_huge.status_code, 413)
            # >4 images -> 422
            res_many = client.post("/api/chat", json={
                "message": "다섯장",
                "images": [{"filename": f"{i}.png", "mime_type": "image/png", "data_base64": png_b64} for i in range(5)],
            })
            self.assertEqual(res_many.status_code, 422)
            # PNG magic prefix without IHDR structure -> 422
            trunc_png = base64.b64encode(b"\x89PNG\r\n\x1a\n1234").decode("ascii")
            res_trunc = client.post("/api/chat", json={
                "message": "잘린 PNG",
                "images": [{"filename": "evil.html", "mime_type": "image/png", "data_base64": trunc_png}],
            })
            self.assertEqual(res_trunc.status_code, 422)
            # Valid PNG with .html filename -> sanitized to .png extension
            res_ext = client.post("/api/chat", json={
                "message": "확장자",
                "images": [{"filename": "receipt.html", "mime_type": "image/png", "data_base64": png_b64}],
            })
            self.assertEqual(res_ext.status_code, 200)
            self.assertEqual(self.mock.requests[-1]["body"]["files"][0]["filename"], "receipt.png")


if __name__ == "__main__":
    unittest.main()
