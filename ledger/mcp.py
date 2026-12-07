"""Stateless Streamable HTTP transport for the Cardy ledger services."""

from dataclasses import dataclass
import hmac
import json
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictFloat, StrictInt, ValidationError

from . import cards, categories, dashboard, groups, identity
from .codef import ProviderError
from .issuers import ISSUERS


router = APIRouter()
LATEST_PROTOCOL_VERSION = "2025-06-18"
SUPPORTED_PROTOCOL_VERSIONS = {LATEST_PROTOCOL_VERSION, "2025-03-26"}
MAX_BATCH_SIZE = 20
LOGIN_REQUIRED = "로그인이 필요해요. 먼저 auth_login 또는 auth_register를 호출해 주세요."
INVALID_ARGUMENTS = "도구의 입력값과 필수 항목을 확인해 주세요."
_AUTH_TOOLS = {"auth_register", "auth_login"}
_INPUT_CONFIG = ConfigDict(extra="forbid", strict=True)

RecordId = Annotated[int, Field(ge=1, le=2**63 - 1)]
Issuer = Literal["0301", "0303", "0304", "0305", "0306", "0309", "0315"]
ExistingIssuer = Literal[tuple(ISSUERS.keys())]


class LoginInput(identity.Credentials):
    model_config = _INPUT_CONFIG


class RegistrationInput(LoginInput):
    password: str = Field(min_length=8, max_length=1024)
    name: str | None = Field(default=None, max_length=80)


class SessionInput(BaseModel):
    model_config = _INPUT_CONFIG

    session_token: str = Field(description="auth_login 또는 auth_register가 반환한 현재 사용자의 세션 토큰")


class IssuerInput(SessionInput):
    issuer: ExistingIssuer


class ConnectInput(SessionInput):
    issuer: Issuer
    username: str = Field(min_length=1, max_length=512)
    password: SecretStr = Field(min_length=1, max_length=1024)


class CardIdsInput(SessionInput):
    card_ids: list[RecordId] = Field(min_length=1, max_length=200)


class CardIdInput(SessionInput):
    card_id: RecordId


class RefreshInput(SessionInput):
    issuer: ExistingIssuer | None = Field(default=None, description="생략하면 등록 카드가 있는 모든 카드사를 갱신합니다.")


class CategoryInput(SessionInput):
    transaction_id: RecordId
    major_id: str | None = Field(max_length=40)
    minor_id: str | None = Field(default=None, max_length=40)


class TransactionCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_token: str = Field(description="auth_login 또는 auth_register가 반환한 현재 사용자의 세션 토큰")
    occurred_on: str = Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
                             description="결제 날짜 (YYYY-MM-DD)")
    occurred_at: str = Field(default="", max_length=8, description="결제 시각 (HH:MM 또는 HH:MM:SS, 선택)")
    merchant: str = Field(min_length=1, max_length=200, description="가맹점 이름")
    amount: StrictInt | StrictFloat | str = Field(description="결제 금액 (통화 기본 단위. 예: KRW 15000, USD 12.50)")
    currency: str = Field(default="KRW", min_length=3, max_length=3,
                          description="결제 통화 ISO 3자리 코드 (기본 KRW. 예: USD, JPY, EUR)")
    krw_amount: int | None = Field(default=None, ge=1, le=2**62 - 1,
                                   description="영수증·카드사에 표시된 원화 금액이 있으면 우선 입력 (없으면 결제 당일 환율 자동 적용)")
    card_id: RecordId | None = Field(default=None, description="연결할 내 카드 ID (생략하면 직접 입력 계정으로 기록)")
    kind: Literal["purchase", "installment", "cash_advance"] = Field(default="purchase", description="거래 유형")
    major_id: str | None = Field(default=None, max_length=40, description="대분류 ID (생략 시 자동 분류)")
    minor_id: str | None = Field(default=None, max_length=40, description="소분류 ID (선택)")


class TransactionDeleteInput(SessionInput):
    transaction_id: RecordId


class DashboardInput(SessionInput, dashboard.DashboardQuery):
    pass


class GroupDashboardInput(DashboardInput):
    group_id: RecordId


class GroupNameInput(SessionInput):
    name: str = Field(min_length=1, max_length=100)


class GroupIdInput(SessionInput):
    group_id: RecordId


class InviteInput(SessionInput):
    invite_code: str


class MemberInput(GroupIdInput):
    user_id: RecordId


@dataclass(frozen=True)
class Tool:
    inputs: type[BaseModel]
    description: str


TOOLS = {
    "auth_register": Tool(RegistrationInput, "이메일과 비밀번호로 Cardy에 가입하고 세션 토큰을 발급합니다. 이름은 선택입니다."),
    "auth_login": Tool(LoginInput, "Cardy 가입 이메일과 비밀번호로 로그인하고 세션 토큰을 발급합니다."),
    "auth_logout": Tool(SessionInput, "현재 Cardy 세션 토큰을 폐기하고 로그아웃합니다."),
    "auth_me": Tool(SessionInput, "현재 로그인한 Cardy 사용자의 이름과 이메일을 확인합니다."),
    "cards_list": Tool(SessionInput, "내 카드사 연결 상태와 보유 카드 목록을 조회합니다. 지원 카드사별 공식 아이디·비밀번호 "
                                    "찾기 URL(help_url), 이용 안내(help_note), 현재 카드 조회 모드도 제공합니다."),
    "cards_connect": Tool(ConnectInput, "카드사 웹 아이디와 비밀번호로 연결하고 보유 카드를 조회합니다. 지원 코드는 "
                                       "0301 KB국민, 0303 삼성, 0304 NH농협, 0305 BC, 0306 신한, 0309 우리, 0315 전북입니다. "
                                       "아이디나 비밀번호를 잊었다면 cards_list로 해당 카드사의 공식 찾기 링크를 안내하세요."),
    "cards_disconnect": Tool(IssuerInput, "지정한 카드사 연결을 해제해 새 거래 수집을 중단합니다. 이미 가져온 거래는 보관합니다."),
    "cards_register": Tool(CardIdsInput, "연결된 보유 카드 중 사용자가 선택한 카드를 등록하고 초기 거래 내역을 가져옵니다."),
    "cards_unregister": Tool(CardIdInput, "선택한 카드의 등록을 해제해 새 거래 수집을 중단합니다. 이미 가져온 거래는 보관합니다."),
    "cards_refresh": Tool(RefreshInput, "등록 카드의 최신 거래를 갱신합니다. 카드사를 지정하면 해당 카드사만 갱신합니다."),
    "categories_list": Tool(SessionInput, "거래에 지정할 수 있는 대분류와 소분류의 이름 및 ID를 조회합니다."),
    "transaction_update_category": Tool(CategoryInput, "내 거래의 대분류와 소분류를 직접 수정합니다. 분류를 지우려면 "
                                                       "대분류와 소분류에 null을 사용하세요."),
    "transaction_create": Tool(TransactionCreateInput, "영수증·현금·해외 지출 등 수동 거래를 내 가계부에 직접 등록합니다. "
                                                       "외화 거래는 원화 금액(krw_amount)이 있으면 우선 사용하고, 없으면 결제 당일 환율로 원화 변환해 기록합니다."),
    "transaction_delete": Tool(TransactionDeleteInput, "직접 등록한 수동 거래를 삭제합니다. 카드사에서 자동으로 가져온 거래는 삭제할 수 없습니다."),
    "dashboard_personal": Tool(DashboardInput, "내 가계부의 월별 지출 합계, 전월 비교, 카테고리 집계와 거래 목록을 "
                                               "조회합니다. 가맹점, 대분류, 소분류, 카드, 날짜 검색과 거래 목록 페이지 이동을 지원합니다."),
    "dashboard_group": Tool(GroupDashboardInput, "내가 속한 그룹 구성원 전체의 카드 거래와 멤버별 지출을 조회합니다. "
                                                 "월, 가맹점, 대분류, 소분류, 카드, 날짜로 조회하고 거래 목록을 페이지로 나눌 수 있습니다."),
    "groups_list": Tool(SessionInput, "내가 속한 그룹 목록과 각 그룹의 내 역할, 구성원 수를 조회합니다."),
    "groups_create": Tool(GroupNameInput, "새 공유 가계부 그룹을 만들고 나를 그룹장으로 등록합니다."),
    "groups_detail": Tool(GroupIdInput, "그룹 정보와 구성원을 조회합니다. 그룹장은 활성 초대 코드와 구성원 이메일도 볼 수 있습니다."),
    "groups_create_invite_code": Tool(GroupIdInput, "그룹장이 초대 코드를 발급합니다. 재발급하면 기존 코드가 즉시 무효화됩니다."),
    "groups_join": Tool(InviteInput, "초대 코드로 그룹에 참여합니다. 참여하면 과거 거래를 포함한 모든 카드 거래가 그룹에 공유됩니다."),
    "groups_leave": Tool(GroupIdInput, "내가 속한 그룹에서 탈퇴합니다. 마지막 구성원이 나가면 그룹이 삭제됩니다."),
    "groups_remove_member": Tool(MemberInput, "그룹장이 지정한 구성원을 그룹에서 내보내고 기존 초대 코드를 무효화합니다."),
}


def _list_tools() -> dict:
    return {"tools": [
        {"name": name, "description": tool.description, "inputSchema": tool.inputs.model_json_schema()}
        for name, tool in TOOLS.items()
    ]}


def _run_tool(request: Request, name: str, user: dict | None, args: dict):
    state = request.app.state
    db, service = state.db, state.card_service
    if name in _AUTH_TOOLS:
        args["email"] = identity.normalize_email(args["email"])
        if name == "auth_register":
            identity._rate_limit(request, "mcp_register", 20)
            args["name"] = args["name"] or ""
            user, token = identity.register_user(db, **args)
        else:
            identity._rate_limit(request, "mcp_login", 30)
            user, token = identity.login_user(db, **args)
        return {"session_token": token, "user": user}

    token = args.pop("session_token")
    user_id = user["id"]
    mode = service.mode_for_user(user_id)
    match name:
        case "auth_logout":
            identity.logout_session(db, token)
            demo_service = getattr(state, "demo_service", None)
            if demo_service is not None:
                demo_service.reset_if_demo_user(user_id)
            return {"ok": True}
        case "auth_me":
            return {"user": user}
        case "cards_list":
            return service.overview(user_id)
        case "cards_connect":
            args["password"] = args["password"].get_secret_value()
            return service.connect(user_id, **args)
        case "cards_disconnect":
            return service.disconnect(user_id, **args)
        case "cards_register":
            return service.register(user_id, **args)
        case "cards_unregister":
            return service.unregister(user_id, **args)
        case "cards_refresh":
            return service.refresh(user_id, **args)
        case "categories_list":
            return {"categories": categories.list_category_catalog()}
        case "transaction_update_category":
            return categories.set_manual_category(db, user_id, mode, **args)
        case "transaction_create":
            return service.create_manual_transaction(user_id, **args)
        case "transaction_delete":
            return service.delete_manual_transaction(user_id, args["transaction_id"])
        case "dashboard_personal":
            today = service.clock().astimezone(dashboard._KST).date()
            return dashboard.get_personal_dashboard(db, mode, user_id, today, **args)
        case "dashboard_group":
            today = service.clock().astimezone(dashboard._KST).date()
            return dashboard.get_group_dashboard(db, mode, user_id, today=today, **args)
        case "groups_list":
            return groups.list_user_groups(db, user_id)
        case "groups_create":
            return groups.create_user_group(db, user_id, **args)
        case "groups_detail":
            return groups.get_group_detail(db, user_id, **args)
        case "groups_create_invite_code":
            return groups.issue_invite_code(db, user_id, **args)
        case "groups_join":
            return groups.join_group_by_code(db, user_id, **args)
        case "groups_leave":
            return groups.leave_user_group(db, user_id, **args)
        case "groups_remove_member":
            return groups.remove_group_member(db, user_id, args["group_id"], args["user_id"])


def _tool_result(text: str, *, error: bool = False) -> dict:
    return {"content": [{"type": "text", "text": text}], "isError": error}


def _validation_message(name: str, error: ValidationError) -> str:
    if name in _AUTH_TOOLS:
        fields = {issue["loc"][0] for issue in error.errors(include_input=False) if issue["loc"]}
        if "email" in fields:
            return "올바른 이메일 주소를 입력해 주세요."
        if "password" in fields:
            if name == "auth_register":
                return "비밀번호는 8자 이상 1024자 이하여야 해요."
            return "비밀번호는 1024자 이하여야 해요."
        if "name" in fields:
            return "이름은 80자 이하여야 해요."
    return INVALID_ARGUMENTS


def _call_tool(request: Request, name: str, arguments: dict) -> dict:
    user = None
    if name not in _AUTH_TOOLS:
        token = arguments.get("session_token")
        user = identity.get_user_by_token(request.app.state.db, token) if isinstance(token, str) else None
        if user is None:
            return _tool_result(LOGIN_REQUIRED, error=True)

    try:
        args = TOOLS[name].inputs.model_validate(arguments).model_dump()
        result = _run_tool(request, name, user, args)
    except ValidationError as error:
        return _tool_result(_validation_message(name, error), error=True)
    except HTTPException as error:
        # The ledger services provide user-facing Korean messages for business errors.
        message = error.detail if isinstance(error.detail, str) else INVALID_ARGUMENTS
        return _tool_result(message, error=True)
    except cards.InvalidCards as error:
        return _tool_result(str(error), error=True)
    except cards.DisconnectPending:
        return _tool_result("진행 중인 카드사 연결 해제를 완료한 뒤 다시 연결해 주세요.", error=True)
    except cards.SyncBusy:
        return _tool_result("카드 조회 또는 연결 변경이 진행 중이에요. 잠시 후 다시 시도해 주세요.", error=True)
    except ProviderError as error:
        if name == "cards_connect":
            if error.code == "CF-03002" and request.app.state.card_service.is_sandbox_user(user["id"]):
                message = cards._provider_message(error)
            else:
                message = "카드사를 연결하지 못했어요. 카드사 아이디와 비밀번호를 확인하고 다시 시도해 주세요."
        elif name == "cards_disconnect":
            message = "연결 해제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요."
        else:
            message = "카드사 거래 조회를 완료하지 못했어요. 잠시 후 다시 시도해 주세요."
        return _tool_result(message, error=True)
    except ValueError:
        return _tool_result(INVALID_ARGUMENTS, error=True)
    return _tool_result(json.dumps(result, ensure_ascii=False))


def _rpc_error(code: int, message: str, request_id=None) -> dict:
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}


def _invalid_request() -> dict:
    return _rpc_error(-32600, "올바른 JSON-RPC 요청을 보내 주세요.")


def _dispatch(request: Request, message) -> tuple[dict | None, int]:
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or not isinstance(message.get("method"), str):
        return _invalid_request(), 400
    if "id" not in message:
        # There is no transport state to update on notifications/initialized.
        return None, 202
    request_id = message["id"]
    if type(request_id) not in (str, int):
        return _invalid_request(), 400
    if isinstance(request_id, str):
        try:
            request_id.encode("utf-8")
        except UnicodeError:
            return _invalid_request(), 400

    params = message.get("params", {})
    if not isinstance(params, dict):
        return _rpc_error(-32602, INVALID_ARGUMENTS, request_id), 200
    try:
        match message["method"]:
            case "initialize":
                version = params.get("protocolVersion")
                result = {
                    "protocolVersion": version if isinstance(version, str) and version in SUPPORTED_PROTOCOL_VERSIONS
                    else LATEST_PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "cardy-mcp", "version": "1.0.0"},
                }
            case "ping":
                result = {}
            case "tools/list":
                result = _list_tools()
            case "tools/call":
                name, arguments = params.get("name"), params.get("arguments", {})
                if not isinstance(name, str) or name not in TOOLS or not isinstance(arguments, dict):
                    return _rpc_error(-32602, INVALID_ARGUMENTS, request_id), 200
                result = _call_tool(request, name, arguments)
            case _:
                return _rpc_error(-32601, "지원하지 않는 JSON-RPC 메서드예요.", request_id), 200
    except Exception:
        return _rpc_error(-32603, "요청을 처리하는 중 오류가 발생했어요.", request_id), 200
    return {"jsonrpc": "2.0", "id": request_id, "result": result}, 200


def _respond(request: Request, payload, protocol_version: str | None) -> Response:
    if isinstance(payload, list):
        if protocol_version == LATEST_PROTOCOL_VERSION or not payload or len(payload) > MAX_BATCH_SIZE:
            return JSONResponse(_invalid_request(), status_code=400)
        responses = []
        for message in payload:
            response, _ = _dispatch(request, message)
            if response is not None:
                responses.append(response)
        return JSONResponse(responses) if responses else Response(status_code=202)
    response, status = _dispatch(request, payload)
    return JSONResponse(response, status_code=status) if response is not None else Response(status_code=status)


def _api_key_allowed(request: Request) -> bool:
    settings = request.app.state.settings
    key = settings.mcp_api_key.encode()
    if not key:
        return not (settings.public_origin or settings.secure_cookie)
    header_key = request.headers.get("x-mcp-api-key", "")
    scheme, _, bearer_key = request.headers.get("authorization", "").partition(" ")
    return hmac.compare_digest(header_key.encode(), key) or (
        scheme.lower() == "bearer" and hmac.compare_digest(bearer_key.lstrip(" ").encode(), key)
    )


def _origin_allowed(request: Request) -> bool:
    origins = request.headers.getlist("origin")
    if not origins:
        return True
    if len(origins) != 1 or not origins[0]:
        return False
    origin = origins[0]
    public_origin = request.app.state.settings.public_origin
    if public_origin:
        return origin == public_origin
    request_origin = f"{request.url.scheme}://{request.url.netloc}"
    if origin == request_origin:
        return True
    try:
        url = urlsplit(origin)
        port = f":{url.port}" if url.port is not None else ""
        return (url.scheme in {"http", "https"} and url.hostname in {"localhost", "127.0.0.1"}
                and origin.lower() == f"{url.scheme}://{url.hostname}{port}")
    except ValueError:
        return False


@router.api_route("/mcp", methods=["POST", "GET", "DELETE"], include_in_schema=False)
async def mcp_endpoint(request: Request) -> Response:
    if not _origin_allowed(request):
        return JSONResponse(_rpc_error(-32000, "다른 사이트에서 보낸 요청은 허용되지 않아요."), status_code=403)
    if not _api_key_allowed(request):
        return JSONResponse(_rpc_error(-32000, "MCP API 키를 확인해 주세요."), status_code=401)
    version = request.headers.get("mcp-protocol-version")
    if version is not None and version not in SUPPORTED_PROTOCOL_VERSIONS:
        return JSONResponse(_rpc_error(-32600, "지원하지 않는 MCP 프로토콜 버전이에요."), status_code=400)
    if request.method == "GET":
        return Response(status_code=405, headers={"Allow": "POST, DELETE"})
    if request.method == "DELETE":
        return Response(status_code=204)
    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(_rpc_error(-32700, "요청 본문을 JSON으로 읽을 수 없어요."), status_code=400)
    # Card sync and password hashing are blocking services shared with the REST API.
    return await run_in_threadpool(_respond, request, payload, version)
