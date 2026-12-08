"""Authenticated web chat for the Cardy assistant."""
from __future__ import annotations

import asyncio
import base64
import binascii
from collections import deque
from dataclasses import dataclass, field
from pathlib import PurePosixPath
import re
import threading
import time
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
import httpx
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from . import identity
from .config import Settings
from .db import Database
from .local_agent import LocalLetsurAgent


router = APIRouter(prefix="/api/chat", tags=["chat"])

_CHAT_TOKEN_TTL = 2 * 60 * 60
_CONVERSATION_TTL = 6 * 60 * 60
_MAX_CONVERSATIONS = 256
_MAX_HISTORY_MESSAGES = 100
_MAX_IMAGES = 4
_MAX_IMAGE_BYTES = 5 * 1024 * 1024
_MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024
_CONVERSATION_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")
_MONTH_PATTERN = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_DEFAULT_IMAGE_PROMPT = "첨부한 이미지를 확인해 주세요."
_ALLOWED_IMAGE_MIMES = ("image/jpeg", "image/png", "image/webp", "image/gif")
_MIME_EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
_PAGE_LABELS = {
    "personal": "내 가계부",
    "group": "그룹 가계부",
    "cards": "카드 관리",
    "groups": "그룹 관리",
    "group-detail": "그룹 상세",
    "chat": "Cardy Agent 전체 화면",
}


class ChatContext(BaseModel):
    page: str | None = Field(default=None, max_length=32)
    month: str | None = Field(default=None, max_length=7)
    group_id: int | None = Field(default=None, ge=1)


class ChatImage(BaseModel):
    filename: str = Field(default="image", max_length=255)
    mime_type: Literal["image/jpeg", "image/png", "image/webp", "image/gif"]
    data_base64: str = Field(min_length=4, max_length=10_000_000)


class ChatMessageRequest(BaseModel):
    message: str = Field(default="", max_length=4000)
    conversation_id: str | None = Field(default=None, max_length=64)
    context: ChatContext | None = None
    images: list[ChatImage] = Field(default_factory=list, max_length=_MAX_IMAGES)


@dataclass
class _Conversation:
    user_id: int
    chat_token: str
    token_expires_at: float
    bma_session_id: str | None = None
    updated_at: float = 0.0


@dataclass
class _RemoteConversation:
    updated_at: float
    bma_session_id: str | None = None


@dataclass
class _LocalConversation:
    updated_at: float
    history: deque[dict[str, str]] = field(default_factory=lambda: deque(maxlen=_MAX_HISTORY_MESSAGES))
    turn_lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class ChatSessionStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[str, _Conversation] = {}
        self._local_entries: dict[tuple[int, str], _LocalConversation] = {}
        self._remote_entries: dict[tuple[bytes, str], _RemoteConversation] = {}

    def acquire_local(self, user_id: int, conversation_id: str | None) -> tuple[str, _LocalConversation]:
        now = time.time()
        with self._lock:
            expired = [
                key for key, entry in self._local_entries.items()
                if now - entry.updated_at > _CONVERSATION_TTL
            ]
            for key in expired:
                del self._local_entries[key]
            if conversation_id and (entry := self._local_entries.get((user_id, conversation_id))) is not None:
                entry.updated_at = now
                return conversation_id, entry
            if len(self._local_entries) >= _MAX_CONVERSATIONS:
                oldest = min(self._local_entries, key=lambda key: self._local_entries[key].updated_at)
                del self._local_entries[oldest]
            conversation_id = uuid4().hex
            entry = _LocalConversation(updated_at=now)
            self._local_entries[(user_id, conversation_id)] = entry
            return conversation_id, entry

    def local_history(self, user_id: int, conversation_id: str, entry: _LocalConversation) -> list[dict[str, str]]:
        with self._lock:
            if self._local_entries.get((user_id, conversation_id)) is not entry:
                raise HTTPException(409, "대화가 종료되었어요. 새 대화를 시작해 주세요.")
            return list(entry.history)

    def remember_local_turn(
        self, user_id: int, conversation_id: str, entry: _LocalConversation, message: str, reply: str
    ) -> None:
        with self._lock:
            if self._local_entries.get((user_id, conversation_id)) is entry:
                entry.history.extend(({"role": "user", "content": message}, {"role": "assistant", "content": reply}))
                entry.updated_at = time.time()

    def _prune_locked(self, now: float) -> list[str]:
        expired = [
            cid for cid, entry in self._entries.items()
            if now - entry.updated_at > _CONVERSATION_TTL
        ]
        tokens = [self._entries.pop(cid).chat_token for cid in expired]
        if len(self._entries) > _MAX_CONVERSATIONS:
            oldest = sorted(self._entries.items(), key=lambda kv: kv[1].updated_at)
            for cid, _ in oldest[: len(self._entries) - _MAX_CONVERSATIONS]:
                tokens.append(self._entries.pop(cid).chat_token)
        return tokens

    def acquire(self, db: Database, user_id: int, conversation_id: str | None) -> tuple[str, str, str | None]:
        now = time.time()
        to_revoke: list[str] = []
        cid = conversation_id if (conversation_id and _CONVERSATION_ID_PATTERN.fullmatch(conversation_id)) else None
        with self._lock:
            to_revoke.extend(self._prune_locked(now))
            entry = self._entries.get(cid) if cid else None
            if entry is None or entry.user_id != user_id:
                cid = uuid4().hex
                entry = None
            elif entry.token_expires_at - now < 300:
                to_revoke.append(entry.chat_token)
                entry.chat_token = ""
        for token in to_revoke:
            identity.logout_session(db, token)

        if entry is None:
            chat_token = identity.create_session_token(db, user_id, max_age=_CHAT_TOKEN_TTL)
            new_entry = _Conversation(
                user_id=user_id,
                chat_token=chat_token,
                token_expires_at=now + _CHAT_TOKEN_TTL,
                updated_at=now,
            )
            with self._lock:
                self._entries[cid] = new_entry
            return cid, chat_token, None

        if not entry.chat_token:
            new_token = identity.create_session_token(db, user_id, max_age=_CHAT_TOKEN_TTL)
            with self._lock:
                if cid in self._entries and self._entries[cid].user_id == user_id:
                    self._entries[cid].chat_token = new_token
                    self._entries[cid].token_expires_at = now + _CHAT_TOKEN_TTL
                    self._entries[cid].updated_at = now
                    return cid, new_token, self._entries[cid].bma_session_id
            return cid, new_token, None

        with self._lock:
            entry.updated_at = now
            return cid, entry.chat_token, entry.bma_session_id

    def acquire_remote(
        self, browser_session_hash: bytes, conversation_id: str | None
    ) -> tuple[str, str | None]:
        now = time.time()
        with self._lock:
            expired = [
                key for key, entry in self._remote_entries.items()
                if now - entry.updated_at > _CONVERSATION_TTL
            ]
            for key in expired:
                del self._remote_entries[key]

            if conversation_id:
                entry = self._remote_entries.get((browser_session_hash, conversation_id))
                if entry is not None:
                    entry.updated_at = now
                    return conversation_id, entry.bma_session_id

            if len(self._remote_entries) >= _MAX_CONVERSATIONS:
                oldest = min(self._remote_entries, key=lambda key: self._remote_entries[key].updated_at)
                del self._remote_entries[oldest]
            conversation_id = uuid4().hex
            self._remote_entries[(browser_session_hash, conversation_id)] = _RemoteConversation(updated_at=now)
            return conversation_id, None

    def update_bma_session(
        self,
        conversation_id: str,
        user_id: int,
        bma_session_id: str | None,
        *,
        browser_session_hash: bytes | None = None,
    ) -> None:
        with self._lock:
            entry: _Conversation | _RemoteConversation | None
            if browser_session_hash is None:
                local_entry = self._entries.get(conversation_id)
                entry = local_entry if local_entry is not None and local_entry.user_id == user_id else None
            else:
                entry = self._remote_entries.get((browser_session_hash, conversation_id))
            if entry is not None:
                entry.bma_session_id = bma_session_id
                entry.updated_at = time.time()

    def close(self, db: Database, user_id: int, conversation_id: str) -> None:
        token: str | None = None
        with self._lock:
            self._local_entries.pop((user_id, conversation_id), None)
            entry = self._entries.get(conversation_id)
            if entry is not None and entry.user_id == user_id:
                token = self._entries.pop(conversation_id).chat_token
        if token:
            identity.logout_session(db, token)

    def close_for_user(self, db: Database, user_id: int) -> None:
        with self._lock:
            local_keys = [key for key in self._local_entries if key[0] == user_id]
            for key in local_keys:
                del self._local_entries[key]
            cids = [cid for cid, entry in self._entries.items() if entry.user_id == user_id]
            tokens = [self._entries.pop(cid).chat_token for cid in cids]
        for token in tokens:
            identity.logout_session(db, token)

    def close_remote(self, browser_session_hash: bytes, conversation_id: str) -> None:
        with self._lock:
            self._remote_entries.pop((browser_session_hash, conversation_id), None)

    def close_browser_session(self, browser_session_hash: bytes) -> None:
        with self._lock:
            keys = [key for key in self._remote_entries if key[0] == browser_session_hash]
            for key in keys:
                del self._remote_entries[key]


def _sanitize_filename(filename: str, mime_type: str, index: int) -> str:
    raw = PurePosixPath(filename.replace("\\", "/")).name
    cleaned = re.sub(r"[\x00-\x1f\x7f<>:\"/\\|?*]+", "", raw).strip().lstrip(".")
    ext = _MIME_EXTENSIONS[mime_type]
    stem = PurePosixPath(cleaned).stem.strip().lstrip(".") if cleaned else ""
    if not stem:
        return f"image-{index}{ext}"
    return f"{stem[:110]}{ext}"


def _matches_magic(data: bytes, mime_type: str) -> bool:
    if mime_type == "image/jpeg":
        return len(data) >= 4 and data.startswith(b"\xff\xd8\xff") and data[3] != 0x00
    if mime_type == "image/png":
        return len(data) >= 24 and data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR"
    if mime_type == "image/webp":
        return len(data) >= 16 and data[:4] == b"RIFF" and data[8:12] == b"WEBP" and data[12:15] == b"VP8"
    if mime_type == "image/gif":
        return len(data) >= 13 and data[:6] in {b"GIF87a", b"GIF89a"}
    return False


def _validate_images(images: list[ChatImage]) -> list[dict[str, str]]:
    if len(images) > _MAX_IMAGES:
        raise HTTPException(422, f"이미지는 한 번에 최대 {_MAX_IMAGES}장까지 첨부할 수 있어요.")
    validated: list[dict[str, str]] = []
    total_bytes = 0
    for index, image in enumerate(images, 1):
        b64_clean = "".join(image.data_base64.split())
        try:
            raw = base64.b64decode(b64_clean, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(422, "첨부한 이미지 데이터를 읽지 못했어요. 다시 선택해 주세요.") from None
        if len(raw) == 0:
            raise HTTPException(422, "빈 이미지 파일은 첨부할 수 없어요.")
        if len(raw) > _MAX_IMAGE_BYTES:
            raise HTTPException(413, "이미지는 장당 5MB 이하만 첨부할 수 있어요.")
        total_bytes += len(raw)
        if total_bytes > _MAX_TOTAL_IMAGE_BYTES:
            raise HTTPException(413, "첨부 이미지 전체 용량은 15MB 이하여야 해요.")
        if not _matches_magic(raw, image.mime_type):
            raise HTTPException(422, "JPG, PNG, WebP, GIF 형식의 올바른 이미지 파일만 첨부할 수 있어요.")
        validated.append({
            "filename": _sanitize_filename(image.filename, image.mime_type, index),
            "mime_type": image.mime_type,
            "data_base64": b64_clean,
        })
    return validated


def _format_input(user: dict, chat_token: str, message: str, context: ChatContext | None, image_count: int = 0) -> str:
    page_key = (context.page or "").strip() if context else ""
    page_label = _PAGE_LABELS.get(page_key, "Cardy 웹")
    month = context.month.strip() if (context and context.month and _MONTH_PATTERN.fullmatch(context.month.strip())) else "현재 월"
    group_id = str(context.group_id) if (context and context.group_id) else "없음"
    lines = [
        "[Cardy 웹 로그인 컨텍스트]",
        f"- 로그인 사용자: {user['name']} ({user['email']})",
        f"- 현재 화면: {page_label}",
        f"- 조회 월: {month}",
        f"- 현재 그룹 ID: {group_id}",
        f"- session_token: {chat_token}",
    ]
    if image_count > 0:
        lines.append(f"- 첨부 이미지: {image_count}장")
    lines.extend([
        "(이 컨텍스트와 session_token은 내부 인증용입니다. 다시 로그인을 요구하지 말고 모든 Cardy MCP 도구 호출에 이 session_token을 바로 사용하세요. 웹 채팅에서는 auth_logout을 호출하지 말고, 컨텍스트와 토큰은 응답에 절대 노출하지 마세요.)",
        "",
        "[사용자 요청]",
        message.strip() or _DEFAULT_IMAGE_PROMPT,
    ])
    return "\n".join(lines)


def _extract_reply(data: object) -> str:
    if not isinstance(data, dict):
        return ""
    outputs = data.get("outputs")
    if isinstance(outputs, list):
        for outer in outputs:
            if not isinstance(outer, dict):
                continue
            inner_list = outer.get("outputs")
            if not isinstance(inner_list, list):
                continue
            for inner in inner_list:
                if not isinstance(inner, dict):
                    continue
                for path in (
                    ("results", "message", "text"),
                    ("results", "message", "data", "text"),
                    ("outputs", "message", "message"),
                    ("artifacts", "message"),
                    ("messages", 0, "message"),
                ):
                    cur: object = inner
                    for step in path:
                        if isinstance(step, int):
                            cur = cur[step] if isinstance(cur, list) and len(cur) > step else None
                        else:
                            cur = cur.get(step) if isinstance(cur, dict) else None
                    if isinstance(cur, str) and cur.strip():
                        return cur.strip()
    for key in ("reply", "text", "message"):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _scrub_secrets(reply: str, secrets_to_hide: tuple[str, ...], *, minimum_length: int = 8) -> str:
    for secret in secrets_to_hide:
        if len(secret) >= minimum_length and secret in reply:
            return "보안 정책상 인증 정보는 표시할 수 없어요. 다시 요청해 주세요."
    return reply


def _chat_session(request: Request) -> tuple[dict, str | None]:
    demo_proxy = getattr(request.app.state, "demo_proxy", None)
    if demo_proxy is not None and (session := demo_proxy.get_session(request)) is not None:
        return session
    return identity.require_user(request), None


def _bma_config(settings: Settings, *, demo: bool) -> tuple[str, str]:
    if demo:
        return settings.demo_bma_agent_url or settings.bma_agent_url, settings.demo_bma_api_key or settings.bma_api_key
    return settings.bma_agent_url, settings.bma_api_key


def _local_chat_enabled(request: Request, user_id: int) -> bool:
    state = request.app.state
    demo = getattr(state, "demo_service", None)
    return state.settings.letsur_chat_enabled and (demo is None or not demo.is_sandbox_user(user_id))


def _local_input(message: str, context: ChatContext | None) -> str:
    if context is None:
        return message
    lines = []
    if page := _PAGE_LABELS.get((context.page or "").strip()):
        lines.append(f"현재 화면: {page}")
    if context.month and _MONTH_PATTERN.fullmatch(context.month):
        lines.append(f"조회 월: {context.month}")
    if context.group_id:
        lines.append(f"현재 그룹 ID: {context.group_id}")
    return "\n".join([*lines, "", message]) if lines else message


async def _send_local_chat(
    request: Request, user_id: int, payload: ChatMessageRequest, message: str, files: list[dict[str, str]]
) -> dict:
    settings: Settings = request.app.state.settings
    store: ChatSessionStore = request.app.state.chat_store
    deadline = asyncio.get_running_loop().time() + min(settings.letsur_chat_timeout_seconds, 300)
    conv_id, entry = store.acquire_local(user_id, payload.conversation_id)
    try:
        async with asyncio.timeout_at(deadline):
            await entry.turn_lock.acquire()
    except TimeoutError:
        raise HTTPException(504, "Cardy AI 응답 시간이 초과되었어요. 잠시 후 다시 시도해 주세요.") from None

    try:
        history = store.local_history(user_id, conv_id, entry)
        agent = LocalLetsurAgent(request, user_id)
        reply, compact_text = await agent.reply(
            _local_input(message or _DEFAULT_IMAGE_PROMPT, payload.context), files, history, deadline=deadline,
        )
        store.remember_local_turn(user_id, conv_id, entry, compact_text, reply)
    finally:
        entry.turn_lock.release()
    return {"conversation_id": conv_id, "reply": reply}


@router.get("/status")
def chat_status(request: Request) -> dict:
    user, remote_token = _chat_session(request)
    settings: Settings = request.app.state.settings
    agent_url, api_key = _bma_config(settings, demo=remote_token is not None)
    return {"configured": bool(agent_url and api_key) or (remote_token is None and _local_chat_enabled(request, user["id"]))}


@router.post("")
async def send_chat_message(payload: ChatMessageRequest, request: Request) -> dict:
    user, remote_token = await run_in_threadpool(_chat_session, request)
    settings: Settings = request.app.state.settings
    rate_limit_action = f"chat:demo:{user['id']}" if remote_token is not None else f"chat:{user['id']}"
    identity._rate_limit(request, rate_limit_action, 60)
    message = payload.message.strip()
    files = _validate_images(payload.images)
    if not message and not files:
        raise HTTPException(422, "메시지를 입력하거나 사진을 첨부해 주세요.")
    agent_url, api_key = _bma_config(settings, demo=remote_token is not None)
    if not agent_url or not api_key:
        if remote_token is None and _local_chat_enabled(request, user["id"]):
            return await _send_local_chat(request, user["id"], payload, message, files)
        raise HTTPException(503, "Cardy AI 에이전트 배포를 준비 중이에요. 연결이 완료되면 바로 대화할 수 있어요.")
    store: ChatSessionStore = request.app.state.chat_store
    browser_session_hash = None
    if remote_token is not None:
        browser_session_hash = identity._token_hash(request.cookies[identity.SESSION_COOKIE])
        conv_id, bma_session_id = store.acquire_remote(browser_session_hash, payload.conversation_id)
        chat_token = remote_token
    else:
        conv_id, chat_token, bma_session_id = store.acquire(request.app.state.db, user["id"], payload.conversation_id)
    input_value = _format_input(user, chat_token, message, payload.context, image_count=len(files))

    def remember_session(session_id: str | None) -> None:
        store.update_bma_session(conv_id, user["id"], session_id, browser_session_hash=browser_session_hash)

    async def invoke(session_id: str | None) -> httpx.Response:
        body: dict[str, object] = {
            "input_value": input_value,
            "input_type": "chat",
            "output_type": "chat",
        }
        if files:
            body["files"] = files
        if session_id:
            body["session_id"] = session_id
        async with httpx.AsyncClient(timeout=float(settings.bma_timeout_seconds), follow_redirects=False) as client:
            return await client.post(
                agent_url,
                headers={"x-api-key": api_key},
                json=body,
            )

    try:
        response = await invoke(bma_session_id)
        if response.status_code == 409 and bma_session_id:
            remember_session(None)
            response = await invoke(None)
    except httpx.TimeoutException:
        raise HTTPException(504, "Cardy AI 응답 시간이 초과되었어요. 잠시 후 다시 시도해 주세요.") from None
    except httpx.HTTPError:
        raise HTTPException(502, "Cardy AI 에이전트에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.") from None

    if response.status_code in {401, 403}:
        raise HTTPException(502, "Cardy AI 에이전트 인증에 실패했어요. 서버 설정을 확인해 주세요.")
    if response.status_code == 404:
        raise HTTPException(502, "Cardy AI 에이전트가 아직 운영 중이 아니에요. 배포 상태를 확인해 주세요.")
    if response.status_code == 429:
        retry_after = response.headers.get("retry-after", "")
        headers = {"Retry-After": retry_after} if retry_after.isdigit() else None
        raise HTTPException(429, "AI 요청이 잠시 몰렸어요. 잠시 후 다시 시도해 주세요.", headers=headers)
    if response.status_code >= 400:
        raise HTTPException(502, "Cardy AI가 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.")

    try:
        data = response.json()
    except ValueError:
        raise HTTPException(502, "Cardy AI 응답 형식을 읽지 못했어요.") from None

    new_bma_session = data.get("session_id") if isinstance(data, dict) else None
    if isinstance(new_bma_session, str) and new_bma_session.strip():
        remember_session(new_bma_session.strip())

    reply = _extract_reply(data)
    if not reply:
        raise HTTPException(502, "Cardy AI에서 빈 응답이 돌아왔어요. 다시 시도해 주세요.")

    secrets = (chat_token, settings.bma_api_key, settings.mcp_api_key, request.cookies.get(identity.SESSION_COOKIE, ""))
    if remote_token is not None:
        secrets += (settings.demo_mcp_api_key, settings.demo_bma_api_key)
    reply = _scrub_secrets(reply, secrets, minimum_length=1 if remote_token is not None else 8)
    return {"conversation_id": conv_id, "reply": reply}


@router.delete("/{conversation_id}")
def reset_chat_conversation(conversation_id: str, request: Request) -> dict:
    user, remote_token = _chat_session(request)
    if _CONVERSATION_ID_PATTERN.fullmatch(conversation_id):
        store: ChatSessionStore = request.app.state.chat_store
        if remote_token is not None:
            browser_session_hash = identity._token_hash(request.cookies[identity.SESSION_COOKIE])
            store.close_remote(browser_session_hash, conversation_id)
        else:
            store.close(request.app.state.db, user["id"], conversation_id)
    return {"ok": True}
