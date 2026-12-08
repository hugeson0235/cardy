"""Connect browser sessions for the demo account to the hosted Cardy ledger."""

from collections import defaultdict
from collections.abc import Iterator
import json
import secrets
import time

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request
import httpx

from . import dashboard, identity, mcp
from .config import Settings
from .db import Database


SCHEMA = """
CREATE TABLE IF NOT EXISTS demo_remote_sessions (
    token_hash BLOB PRIMARY KEY,
    remote_token BLOB NOT NULL,
    user_id INTEGER NOT NULL,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
"""

_LOGIN_REQUIRED = "로그인이 필요해요."
_MCP_UNAVAILABLE = "데모 가계부 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요."
_MCP_BAD_RESPONSE = "데모 가계부 서버의 응답을 처리할 수 없어요. 잠시 후 다시 시도해 주세요."
_PAGE_SIZE = 200


class _DashboardChanged(Exception):
    pass


def _tool_status(text: str) -> int:
    if text == mcp.LOGIN_REQUIRED or any(
        phrase in text for phrase in ("유효한 인증 세션이 없습니다", "로그인이 필요해요")
    ):
        return 401
    if "CF-03002" in text or "아이디 또는 비밀번호가 일치하지 않습니다" in text:
        return 400
    if "요청 횟수 제한을 초과" in text or "요청이 너무 많아요" in text:
        return 429
    if "찾을 수 없" in text:
        return 404
    if text == "그룹 소유자만 할 수 있어요.":
        return 403
    if any(phrase in text for phrase in ("진행 중", "소유자", "이미")):
        return 409
    if any(phrase in text for phrase in (
        "형식", "입력값", "올바르지", "허용 길이", "허용 범위", "일치하지 않", "여야 해요",
        "대분류가 필요", "알 수 없는 대분류", "속하지 않는 소분류",
    )):
        return 422
    return 400


def _rpc_message(response: httpx.Response, request_id: str) -> dict:
    media_type = response.headers.get("content-type", "").partition(";")[0].strip().lower()
    if media_type == "text/event-stream":
        for line in response.iter_lines():
            if not line.startswith("data:"):
                continue
            try:
                message = json.loads(line[5:])
            except ValueError:
                continue
            if isinstance(message, dict) and message.get("id") == request_id:
                return message
    else:
        response.read()
        message = response.json()
        if isinstance(message, dict) and message.get("id") == request_id:
            return message
    raise ValueError("Missing MCP response for the request ID")


class DemoMcpProxy:
    def __init__(self, db: Database, settings: Settings, cipher: Fernet):
        self.db = db
        self.settings = settings
        self.cipher = cipher
        self.email = identity.normalize_email(settings.demo_account_email)

    def is_demo_email(self, email: str) -> bool:
        try:
            return identity.normalize_email(email) == self.email
        except HTTPException:
            return False

    def _call(self, tool_name: str, arguments: dict) -> dict:
        request_id = secrets.token_hex(16)
        payload = {
            "jsonrpc": "2.0", "id": request_id, "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        }
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "x-api-key": self.settings.demo_mcp_api_key,
        }
        try:
            with httpx.Client(timeout=30.0, follow_redirects=False) as client:
                with client.stream("POST", self.settings.demo_mcp_url, headers=headers, json=payload) as response:
                    if response.status_code != 200:
                        raise HTTPException(502, _MCP_UNAVAILABLE)
                    message = _rpc_message(response, request_id)
            result = message["result"]
            text = result["content"][0]["text"]
            if not isinstance(text, str):
                raise ValueError("Invalid MCP text content")
            if result.get("isError") is True:
                status = _tool_status(text)
                if tool_name == "auth_login" and status != 429:
                    raise HTTPException(401, identity.INVALID_LOGIN)
                if status == 401:
                    raise HTTPException(401, _LOGIN_REQUIRED)
                for secret in (arguments.get("session_token"), self.settings.demo_mcp_api_key):
                    if secret:
                        text = text.replace(secret, "[숨김]")
                raise HTTPException(status, text)
            data = json.loads(text)
            if not isinstance(data, dict):
                raise ValueError("Invalid MCP result payload")
            return data
        except httpx.TimeoutException:
            raise HTTPException(504, "데모 가계부 서버의 응답 시간이 초과됐어요. 다시 시도해 주세요.") from None
        except (httpx.HTTPError, httpx.InvalidURL):
            raise HTTPException(502, _MCP_UNAVAILABLE) from None
        except (KeyError, IndexError, TypeError, ValueError):
            raise HTTPException(502, _MCP_BAD_RESPONSE) from None

    def _user(self, data: object) -> dict:
        if (
            not isinstance(data, dict) or type(data.get("id")) is not int
            or not 1 <= data["id"] <= 2**63 - 1
            or not isinstance(data.get("email"), str) or not self.is_demo_email(data["email"])
            or not isinstance(data.get("name"), str)
        ):
            raise HTTPException(502, _MCP_BAD_RESPONSE)
        return {key: data[key] for key in ("id", "email", "name")}

    def login(self, db: Database, email: str, password: str) -> tuple[dict, str]:
        if not self.is_demo_email(email):
            raise HTTPException(401, identity.INVALID_LOGIN)
        data = self._call("auth_login", {"email": self.email, "password": password})
        user = self._user(data.get("user"))
        remote_token = data.get("session_token")
        if not isinstance(remote_token, str) or not remote_token:
            raise HTTPException(502, _MCP_BAD_RESPONSE)
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        with db.write() as connection:
            connection.execute("DELETE FROM demo_remote_sessions WHERE expires_at <= ?", (now,))
            connection.execute(
                """INSERT INTO demo_remote_sessions (token_hash, remote_token, user_id, email, name, expires_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (identity._token_hash(token), self.cipher.encrypt(remote_token.encode()),
                 user["id"], user["email"], user["name"], now + identity.SESSION_MAX_AGE),
            )
        return user, token

    @staticmethod
    def _browser_hash(request: Request) -> bytes | None:
        token = request.cookies.get(identity.SESSION_COOKIE)
        return identity._token_hash(token) if token and identity.TOKEN_PATTERN.fullmatch(token) else None

    def get_session(self, request: Request) -> tuple[dict, str] | None:
        token_hash = self._browser_hash(request)
        if token_hash is None:
            return None
        with self.db.read() as connection:
            row = connection.execute(
                """SELECT remote_token, user_id, email, name FROM demo_remote_sessions
                   WHERE token_hash = ? AND expires_at > ?""",
                (token_hash, int(time.time())),
            ).fetchone()
        if row is None:
            return None
        if not self.is_demo_email(row["email"]):
            self.forget_session(request, self.db)
            return None
        try:
            remote_token = self.cipher.decrypt(row["remote_token"]).decode()
        except (InvalidToken, TypeError, UnicodeError):
            self.forget_session(request, self.db)
            return None
        return {"id": row["user_id"], "email": row["email"], "name": row["name"]}, remote_token

    def forget_session(self, request: Request, db: Database) -> None:
        token_hash = self._browser_hash(request)
        if token_hash is None:
            return
        with db.write() as connection:
            deleted = connection.execute("DELETE FROM demo_remote_sessions WHERE token_hash = ?", (token_hash,)).rowcount
        if deleted:
            request.app.state.chat_store.close_browser_session(token_hash)

    def logout(self, request: Request, db: Database) -> bool:
        session = self.get_session(request)
        if session is None:
            return False
        # Keep the mapping available to retry if the logout request fails in transit.
        try:
            result = self._call("auth_logout", {"session_token": session[1]})
            if result.get("ok") is not True:
                raise HTTPException(502, _MCP_BAD_RESPONSE)
        except HTTPException as error:
            if error.status_code != 401:
                raise
        self.forget_session(request, db)
        return True

    def call_tool(self, request: Request, tool_name: str, arguments: dict) -> dict:
        session = self.get_session(request)
        if session is None:
            raise HTTPException(401, _LOGIN_REQUIRED)
        try:
            data = self._call(tool_name, {**arguments, "session_token": session[1]})
        except HTTPException as error:
            if error.status_code == 401:
                self.forget_session(request, self.db)
            raise
        if tool_name == "auth_me":
            if "user" in data and data["user"] is None:
                self.forget_session(request, self.db)
                return {"user": None}
            return {"user": self._user(data.get("user"))}
        return data

    def _group_transactions(self, request: Request, arguments: dict, page: dict) -> Iterator[dict]:
        total = page["total"]
        offset = 0
        seen = set()
        while offset < total:
            rows = page["transactions"]
            if page["total"] != total or not rows or offset + len(rows) > total:
                raise _DashboardChanged
            for tx in rows:
                if tx["id"] in seen:
                    raise _DashboardChanged
                seen.add(tx["id"])
                yield tx
            offset += len(rows)
            if offset == total:
                return
            page = self.call_tool(request, "dashboard_group", {**arguments, "offset": offset})

    def group_dashboard(self, request: Request, group_id: int, query: dashboard.GroupDashboardQuery) -> dict:
        arguments = {
            key: value for key, value in query.model_dump(
                mode="json", by_alias=True, exclude_none=True, exclude={"member_id"},
            ).items() if value != ""
        }
        arguments["group_id"] = group_id
        if query.member_id is None:
            return self.call_tool(request, "dashboard_group", arguments)

        arguments.update(limit=_PAGE_SIZE, offset=0)
        for _ in range(2):
            try:
                return self._group_dashboard_for_member(request, arguments, query)
            except _DashboardChanged:
                continue
        raise HTTPException(409, "조회 중에 거래 내역이 변경됐어요. 다시 조회해 주세요.")

    def _group_dashboard_for_member(self, request: Request, arguments: dict, query: dashboard.GroupDashboardQuery) -> dict:
        page = self.call_tool(request, "dashboard_group", arguments)
        totals, previous_totals = {}, {}
        by_day, previous_by_day, by_category = defaultdict(dict), defaultdict(dict), defaultdict(dict)
        transactions = []
        total = 0
        for tx in self._group_transactions(request, arguments, page):
            if tx["owner_id"] != query.member_id:
                continue
            dashboard._count(totals, tx)
            dashboard._count(by_day[tx["occurred_on"]], tx)
            dashboard._count(by_category[tx["major_id"], tx["minor_id"]], tx)
            if query.offset <= total < query.offset + query.limit:
                transactions.append(tx)
            total += 1

        start = page["comparison_period"]["from"]
        end = page["comparison_period"]["to"]
        if start and end and page["previous_totals"]:
            # The MCP tool puts only the requested month in transactions, even when it reports comparison totals.
            previous_args = {key: value for key, value in arguments.items() if key != "date"}
            previous_args["month"] = start[:7]
            if start == end:
                previous_args["date"] = start
            previous = self.call_tool(request, "dashboard_group", previous_args)
            for tx in self._group_transactions(request, previous_args, previous):
                day = tx["occurred_on"]
                if tx["owner_id"] == query.member_id and start <= day <= end:
                    dashboard._count(previous_totals, tx)
                    dashboard._count(previous_by_day[day], tx)

        sorted_totals = dashboard._sorted_totals(totals)
        return {
            **page,
            "members": [
                {**member, "totals": sorted_totals if member["id"] == query.member_id else [],
                 "transaction_count": total if member["id"] == query.member_id else 0}
                for member in page["members"]
            ],
            "totals": sorted_totals,
            "previous_totals": dashboard._sorted_totals(previous_totals),
            "daily": [
                {"date": day["date"], "totals": dashboard._sorted_totals(by_day[day["date"]])}
                for day in page["daily"]
            ],
            "comparison_daily": [
                {"date": day, "totals": dashboard._sorted_totals(previous_by_day[day])}
                for day in sorted(previous_by_day)
            ],
            "categories": [
                {"major_id": major, "minor_id": minor, "totals": dashboard._sorted_totals(by_category[major, minor])}
                for major, minor in sorted(by_category, key=lambda key: (key[0] or "", key[1] or ""))
            ],
            "transactions": transactions,
            "total": total,
            "limit": query.limit,
            "offset": query.offset,
        }
