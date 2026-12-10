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
from .mcp_safety import has_unsafe_mcp_text, sanitize_mcp_error, sanitize_mcp_result


router = APIRouter()
LATEST_PROTOCOL_VERSION = "2025-06-18"
SUPPORTED_PROTOCOL_VERSIONS = {LATEST_PROTOCOL_VERSION, "2025-03-26"}
MAX_BATCH_SIZE = 20
LOGIN_REQUIRED = "유효한 인증 세션이 없습니다. 인증 세션 토큰이 필요합니다."
INVALID_ARGUMENTS = "입력값 형식 또는 필수 항목이 올바르지 않습니다."
UNSAFE_ARGUMENT = "입력값에 허용되지 않는 제어 문자 또는 지시 문구가 포함되어 있습니다."
_SESSION_TOKEN_DESCRIPTION = "로그인으로 발급된 인증 세션 토큰"
_INVALID_EMAIL = "이메일 주소 형식이 올바르지 않습니다."
_AUTH_TOOLS = {"auth_register", "auth_login"}
_INPUT_CONFIG = ConfigDict(extra="forbid", strict=True)

# The shared services also supply error copy to REST callers.
_SERVICE_ERROR_MESSAGES = {
    "올바른 이메일 주소를 입력해 주세요.": _INVALID_EMAIL,
    identity.INVALID_LOGIN: "이메일 또는 비밀번호가 일치하지 않습니다.",
    "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.": "요청 횟수 제한을 초과했습니다. 잠시 후 제한이 해제됩니다.",
    "지원 카드사를 선택해 주세요.": "지원하지 않는 카드사입니다.",
    "카드사 아이디와 비밀번호를 입력해 주세요.": "카드사 아이디와 비밀번호가 필요합니다.",
    "연결한 계정에서 사용 가능한 카드를 선택해 주세요.": "연결한 계정에서 사용 가능한 카드만 등록할 수 있습니다.",
    "가맹점 이름을 1~200자로 입력해 주세요.": "가맹점 이름의 허용 길이는 1~200자입니다.",
    "소분류를 지정하려면 대분류를 먼저 지정해 주세요.": "소분류 지정에는 대분류가 필요합니다.",
    "결제 금액 형식을 확인해 주세요. (예: 15000 또는 1,250.50)": "결제 금액 형식이 올바르지 않습니다. 허용 형식의 예는 15000과 1,250.50입니다.",
    "그룹 이름을 1~100자로 입력해 주세요.": "그룹 이름의 허용 길이는 1~100자입니다.",
    "소유자가 탈퇴하려면 그룹 나가기를 사용해 주세요.": "그룹 소유자는 구성원 내보내기 대상이 될 수 없습니다.",
    "대분류에 맞는 소분류를 선택해 주세요.": "소분류가 대분류와 일치하지 않습니다.",
    "조회 조건을 확인해 주세요.": "조회 조건이 올바르지 않습니다.",
    "조회 월을 확인해 주세요.": "조회 월이 올바르지 않습니다.",
}
_FX_ERROR_SUFFIX = " 원화 금액(krw_amount)을 함께 입력하거나 잠시 후 다시 시도해 주세요."
_PROVIDER_ERROR_COPY = {
    "잠시 후 다시 시도해 주세요.": "잠시 후 다시 시도할 수 있습니다.",
    "서비스 키를 확인해 주세요.": "서비스 키 확인이 필요합니다.",
    "카드사 아이디와 비밀번호를 확인해 주세요.": "유효한 카드사 아이디와 비밀번호가 필요합니다.",
    "운영 설정을 확인해 주세요.": "운영 설정 확인이 필요합니다.",
}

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

    session_token: str = Field(description=_SESSION_TOKEN_DESCRIPTION)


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
    issuer: ExistingIssuer | None = Field(default=None, description="갱신 대상 카드사 코드 (기본값은 등록 카드가 있는 모든 카드사)")


class CategoryInput(SessionInput):
    transaction_id: RecordId
    major_id: str | None = Field(max_length=40)
    minor_id: str | None = Field(default=None, max_length=40)


class TransactionCreateInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    session_token: str = Field(description=_SESSION_TOKEN_DESCRIPTION)
    occurred_on: str = Field(
        pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$",
        description="거래 결제일 (YYYY-MM-DD 형식)",
    )
    occurred_at: str = Field(default="", max_length=8, description="선택 항목인 거래 결제 시각 (HH:MM 또는 HH:MM:SS 형식)")
    merchant: str = Field(min_length=1, max_length=200, description="거래 가맹점의 이름")
    amount: StrictInt | StrictFloat | str = Field(description="결제 통화의 기본 단위로 표시한 금액 (KRW 15000, USD 12.50 등)")
    currency: str = Field(
        default="KRW", min_length=3, max_length=3, description="결제 통화의 ISO 세 글자 코드 (기본값 KRW)",
    )
    krw_amount: int | None = Field(
        default=None, ge=1, le=2**62 - 1,
        description="영수증 또는 카드사에 표시된 원화 금액 (미지정 외화 거래에는 결제 당일 환율 적용)",
    )
    card_id: RecordId | None = Field(default=None, description="거래를 기록할 본인 카드 ID (기본값은 수동 거래 계정)")
    kind: Literal["purchase", "installment", "cash_advance"] = Field(default="purchase", description="결제 거래 유형")
    major_id: str | None = Field(default=None, max_length=40, description="거래 대분류 ID (기본 분류 방식은 자동 분류)")
    minor_id: str | None = Field(default=None, max_length=40, description="거래 소분류 ID (선택 항목)")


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
    free_text_argument: str | None = None


TOOLS = {
    "auth_register": Tool(
        RegistrationInput, "이메일과 비밀번호로 Cardy 계정을 생성하고 인증 세션 토큰을 발급합니다. 이름은 선택 항목입니다.",
        free_text_argument="name",
    ),
    "auth_login": Tool(LoginInput, "가입 이메일과 비밀번호를 인증하여 Cardy 세션 토큰을 발급합니다."),
    "auth_logout": Tool(
        SessionInput, "현재 사용자의 모든 Cardy 인증 세션을 종료하고 세션 토큰을 무효화합니다. "
        "테스트 계정인 경우 카드·거래·그룹 데이터가 초기 상태로 복구되며 응답의 demo_reset 필드로 결과를 반환합니다.",
    ),
    "auth_me": Tool(SessionInput, "인증 세션에 해당하는 Cardy 사용자 정보와 이메일을 반환합니다."),
    "cards_list": Tool(
        SessionInput, "카드사 연결 상태, 보유 카드 목록, 카드 조회 모드와 카드사별 공식 계정 복구 링크 및 이용 정보를 반환합니다.",
    ),
    "cards_connect": Tool(
        ConnectInput, "카드사 웹 계정을 아이디와 비밀번호로 연결하고 보유 카드를 반환합니다. 지원 카드사 코드는 "
        "0301 KB국민, 0303 삼성, 0304 NH농협, 0305 BC, 0306 신한, 0309 우리, 0315 전북입니다.",
    ),
    "cards_disconnect": Tool(IssuerInput, "카드사 연결을 해제하고 해당 카드사의 새 거래 수집을 중단합니다. 기존 거래는 보관됩니다."),
    "cards_register": Tool(CardIdsInput, "연결된 카드사 계정의 보유 카드를 등록하고 초기 거래 내역을 수집합니다."),
    "cards_unregister": Tool(CardIdInput, "등록 카드의 거래 수집을 중단하고 카드 등록을 해제합니다. 기존 거래는 보관됩니다."),
    "cards_refresh": Tool(RefreshInput, "지정한 카드사 또는 전체 카드사의 등록 카드 거래 내역을 갱신합니다."),
    "categories_list": Tool(SessionInput, "거래 분류에 사용할 수 있는 대분류와 소분류의 이름과 ID를 반환합니다."),
    "transaction_update_category": Tool(
        CategoryInput, "본인 거래의 대분류와 소분류를 변경합니다. 두 분류 값이 모두 null이면 해당 거래의 분류가 해제됩니다.",
    ),
    "transaction_create": Tool(
        TransactionCreateInput, "영수증, 현금, 해외 지출 등을 수동 거래로 기록합니다. 외화 거래의 원화 기록 금액은 "
        "제공된 원화 금액 또는 결제 당일 환율로 환산한 금액입니다.",
        free_text_argument="merchant",
    ),
    "transaction_delete": Tool(TransactionDeleteInput, "본인의 수동 등록 거래를 삭제합니다. 카드사 자동 수집 거래는 삭제 대상에서 제외됩니다."),
    "dashboard_personal": Tool(
        DashboardInput, "본인 가계부의 월별 지출 합계, 전월 비교, 분류별 집계와 거래 목록을 반환합니다. 거래 목록은 "
        "가맹점, 대분류, 소분류, 카드, 날짜에 따른 검색과 페이지 조회를 지원합니다.",
        free_text_argument="q",
    ),
    "dashboard_group": Tool(
        GroupDashboardInput, "소속 그룹의 거래 내역과 구성원별 지출을 반환합니다. 거래 목록은 월, 가맹점, 대분류, "
        "소분류, 카드, 날짜에 따른 검색과 페이지 조회를 지원합니다.",
        free_text_argument="q",
    ),
    "groups_list": Tool(SessionInput, "소속된 공유 가계부 그룹의 목록, 각 그룹에서의 본인 역할과 구성원 수를 반환합니다."),
    "groups_create": Tool(GroupNameInput, "공유 가계부 그룹을 생성하고 생성자를 그룹 소유자로 등록합니다.", free_text_argument="name"),
    "groups_detail": Tool(GroupIdInput, "그룹과 구성원 정보를 조회합니다. 그룹 소유자에게는 활성 초대 코드와 구성원 이메일도 반환됩니다."),
    "groups_create_invite_code": Tool(GroupIdInput, "그룹 소유자 권한으로 초대 코드를 발급합니다. 새 코드가 발급되면 기존 코드는 무효화됩니다."),
    "groups_join": Tool(InviteInput, "초대 코드로 공유 가계부 그룹에 가입합니다. 가입한 구성원의 과거 거래를 포함한 거래 내역이 그룹에 공유됩니다."),
    "groups_leave": Tool(GroupIdInput, "공유 가계부 그룹에서 탈퇴합니다. 구성원이 모두 탈퇴하면 그룹이 삭제됩니다."),
    "groups_remove_member": Tool(MemberInput, "그룹 소유자 권한으로 지정된 구성원을 내보내고 기존 초대 코드를 무효화합니다."),
}
WEB_TOOLS = {name: tool for name, tool in TOOLS.items() if name not in {*_AUTH_TOOLS, "auth_logout"}}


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

    args.pop("session_token")
    user_id = user["id"]
    mode = service.mode_for_user(user_id)
    match name:
        case "auth_logout":
            identity.logout_all_sessions(db, user_id)
            demo_service = getattr(state, "demo_service", None)
            demo_reset = bool(demo_service is not None and demo_service.reset_if_demo_user(user_id))
            if demo_reset:
                return {
                    "ok": True,
                    "all_sessions_revoked": True,
                    "demo_reset": True,
                    "message": "모든 인증 세션이 종료되었으며, 테스트 계정의 카드·거래·그룹 데이터가 초기 상태로 복구되었습니다.",
                }
            return {
                "ok": True,
                "all_sessions_revoked": True,
                "demo_reset": False,
                "message": "모든 인증 세션이 종료되었습니다.",
            }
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


def _clean_error(text: str) -> str:
    text = sanitize_mcp_error(text)
    if text.endswith(_FX_ERROR_SUFFIX):
        return text.removesuffix(_FX_ERROR_SUFFIX) + " 원화 금액(krw_amount)이 있으면 환율 조회 없이 등록할 수 있습니다."
    if text in _SERVICE_ERROR_MESSAGES:
        return _SERVICE_ERROR_MESSAGES[text]
    for original, declarative in _PROVIDER_ERROR_COPY.items():
        text = text.replace(original, declarative)
    return text


def _tool_result(text: str, *, error: bool = False) -> dict:
    return {"content": [{"type": "text", "text": _clean_error(text) if error else text}], "isError": error}


def _validation_message(name: str, error: ValidationError) -> str:
    if name in _AUTH_TOOLS:
        fields = {issue["loc"][0] for issue in error.errors(include_input=False) if issue["loc"]}
        if "email" in fields:
            return _INVALID_EMAIL
        if "password" in fields:
            if name == "auth_register":
                return "가입 비밀번호의 허용 길이는 8~1024자입니다."
            return "비밀번호의 최대 길이는 1024자입니다."
        if "name" in fields:
            return "이름의 최대 길이는 80자입니다."
    return INVALID_ARGUMENTS


def _call_tool(request: Request, name: str, arguments: dict) -> dict:
    user = None
    if name not in _AUTH_TOOLS:
        token = arguments.get("session_token")
        user = identity.get_user_by_token(request.app.state.db, token) if isinstance(token, str) else None
        if user is None:
            return _tool_result(LOGIN_REQUIRED, error=True)

    return _execute_tool(request, name, arguments, user)


def call_web_tool(request: Request, user_id: int, name: str, arguments: dict) -> dict:
    """Execute a shared ledger tool under the verified web session."""
    if name not in WEB_TOOLS or "session_token" in arguments:
        return _tool_result(INVALID_ARGUMENTS, error=True)
    user = identity._local_web_user(request)
    if user is None or user["id"] != user_id:
        return _tool_result(LOGIN_REQUIRED, error=True)
    # Use the same input model as MCP. Only the server supplies the session field.
    return _execute_tool(request, name, {**arguments, "session_token": request.cookies[identity.SESSION_COOKIE]}, user)


def _execute_tool(request: Request, name: str, arguments: dict, user: dict | None) -> dict:
    tool = TOOLS[name]
    if tool.free_text_argument is not None:
        value = arguments.get(tool.free_text_argument)
        if isinstance(value, str) and has_unsafe_mcp_text(value):
            return _tool_result(UNSAFE_ARGUMENT, error=True)

    try:
        args = tool.inputs.model_validate(arguments).model_dump()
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
        return _tool_result("진행 중인 카드사 연결 해제가 완료되면 새 연결이 가능합니다.", error=True)
    except cards.SyncBusy:
        return _tool_result("카드 조회 또는 연결 변경이 진행 중입니다. 잠시 후 요청을 다시 처리할 수 있습니다.", error=True)
    except ProviderError as error:
        if name == "cards_connect":
            if error.code == "CF-03002" and request.app.state.card_service.is_sandbox_user(user["id"]):
                message = cards._provider_message(error)
            else:
                message = "카드사 연결에 실패했습니다. 유효한 카드사 아이디와 비밀번호가 필요합니다."
        elif name == "cards_disconnect":
            message = "카드사 연결 해제를 완료하지 못했습니다. 잠시 후 다시 시도할 수 있습니다."
        else:
            message = "카드사 거래 조회를 완료하지 못했습니다. 잠시 후 다시 시도할 수 있습니다."
        return _tool_result(message, error=True)
    except ValueError:
        return _tool_result(INVALID_ARGUMENTS, error=True)
    result = sanitize_mcp_result(result)
    if name == "cards_refresh":
        for issuer_result in result["results"]:
            if "message" in issuer_result:
                issuer_result["message"] = _clean_error(issuer_result["message"])
    return _tool_result(json.dumps(result, ensure_ascii=False))


def _rpc_error(code: int, message: str, request_id=None) -> dict:
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}


def _invalid_request() -> dict:
    return _rpc_error(-32600, "JSON-RPC 요청 형식이 올바르지 않습니다.")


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
                return _rpc_error(-32601, "지원하지 않는 JSON-RPC 메서드입니다.", request_id), 200
    except Exception:
        return _rpc_error(-32603, "요청 처리 중 오류가 발생했습니다.", request_id), 200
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
        return True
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
        return JSONResponse(_rpc_error(-32000, "허용되지 않는 출처의 요청입니다."), status_code=403)
    if not _api_key_allowed(request):
        return JSONResponse(_rpc_error(-32000, "유효한 MCP API 키가 필요합니다."), status_code=401)
    version = request.headers.get("mcp-protocol-version")
    if version is not None and version not in SUPPORTED_PROTOCOL_VERSIONS:
        return JSONResponse(_rpc_error(-32600, "지원하지 않는 MCP 프로토콜 버전입니다."), status_code=400)
    if request.method == "GET":
        return Response(status_code=405, headers={"Allow": "POST, DELETE"})
    if request.method == "DELETE":
        return Response(status_code=204)
    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(_rpc_error(-32700, "요청 본문이 올바른 JSON 형식이 아닙니다."), status_code=400)
    # Card sync and password hashing are blocking services shared with the REST API.
    return await run_in_threadpool(_respond, request, payload, version)
