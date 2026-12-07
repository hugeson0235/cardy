"""CODEF's personal card API and deterministic demonstration data."""
from __future__ import annotations

from base64 import b64decode, b64encode
from collections import Counter
from dataclasses import dataclass
from datetime import date, time, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import json
import re
from threading import Lock
from time import monotonic
from typing import Protocol
from urllib.parse import quote, unquote_plus
from uuid import uuid4

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from .issuers import ISSUERS

_DOMAINS = {
    "sandbox": "https://sandbox.codef.io",
    "demo": "https://development.codef.io",
    "live": "https://api.codef.io",
}
_OAUTH_URL = "https://oauth.codef.io/oauth/token"
_CARD_LIST = "/v1/kr/card/p/account/card-list"
_APPROVAL_LIST = "/v1/kr/card/p/account/approval-list"
_ZERO_DECIMAL = set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split())
_THREE_DECIMAL = set("BHD IQD JOD KWD LYD OMR TND".split())


class ProviderError(Exception):
    def __init__(self, message: str, *, code: str = ""):
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class ProviderCard:
    number: str
    label: str
    duplicate_index: int = 1
    source_key: str = ""


@dataclass(frozen=True)
class Approval:
    on: date
    at: str
    merchant: str
    currency: str
    amount_minor: int
    net_minor: int
    status: str
    kind: str
    approval_no: str
    net_estimated: bool = False
    reversal: bool = False
    original_currency: str | None = None
    original_amount_minor: int | None = None
    fx_rate: float | None = None
    fx_rate_date: str | None = None
    fx_source: str = ""


class CardProvider(Protocol):
    mode: str
    timeout: float

    def link(self, connected_id: str | None, issuer: str, username: str,
             password: str, *, existing: bool) -> str: ...

    def unlink(self, connected_id: str, issuer: str) -> None: ...

    def cards(self, connected_id: str, issuer: str) -> list[ProviderCard]: ...

    def approvals(self, connected_id: str, issuer: str, card: ProviderCard, start: date,
                  end: date) -> list[Approval]: ...


def _text(record: dict, key: str) -> str:
    value = record.get(key)
    return str(value).strip() if value is not None else ""


def normalized_card_number(value: str) -> str:
    return "".join(char for char in value if char not in "- ").casefold()


def _same_card(left: str, right: str, issuer: str) -> bool:
    left = normalized_card_number(left)
    right = normalized_card_number(right)
    # CODEF can return only the issuer's documented ending digits in a card-specific response.
    suffix_size = {"0303": 4, "0304": 3, "0307": 4}.get(issuer)
    if len(right) == suffix_size and len(left) > len(right) and right.isascii() and right.isdigit():
        left = left[-len(right):]
        if not any(character.isdigit() for character in left):
            return False
    return len(left) == len(right) and all(
        a == b or a in "*x•" or b in "*x•" for a, b in zip(left, right, strict=True)
    )


def _as_records(data: object) -> list[dict]:
    # CODEF returns a single object for one row and a list for multiple rows.
    if data == {}:
        return []
    if isinstance(data, dict):
        return [data]
    if isinstance(data, list) and all(isinstance(item, dict) for item in data):
        return data
    raise ProviderError("CODEF 응답의 데이터 형식을 확인할 수 없습니다.")


def _minor_units(value: str, currency: str) -> int:
    places = 0 if currency in _ZERO_DECIMAL else 3 if currency in _THREE_DECIMAL else 2
    if currency in {"CLF", "UYW"}:
        places = 4
    try:
        amount = Decimal(value.replace(",", "")).scaleb(places)
        if not amount.is_finite() or not -(2 ** 62) < amount < 2 ** 62:
            raise ValueError
        if amount != amount.to_integral_value():
            raise ValueError
        return int(amount)
    except (InvalidOperation, ValueError):
        raise ProviderError("CODEF 응답의 결제 금액을 확인할 수 없습니다.") from None


def parse_approval(record: dict, issuer: str = "") -> Approval | None:
    cancel_flag = _text(record, "resCancelYN")
    if cancel_flag == "3":
        return None
    status = {"": "approved", "0": "approved", "1": "canceled", "2": "partially_canceled"}.get(cancel_flag)
    if status is None:
        raise ProviderError("CODEF 응답의 승인 상태를 확인할 수 없습니다.")

    try:
        day = date.fromisoformat(_text(record, "resUsedDate"))
        raw_time = _text(record, "resUsedTime")
        if len(raw_time) == 4 and raw_time.isdigit():
            raw_time += "00"
        occurred_at = time.fromisoformat(raw_time).isoformat(timespec="seconds") if raw_time else ""
    except ValueError:
        raise ProviderError("CODEF 응답의 승인 일시를 확인할 수 없습니다.") from None

    currency = _text(record, "resAccountCurrency").upper()
    raw_amount = _text(record, "resUsedAmount")
    raw_krw_amount = _text(record, "resKRWAmt")
    if not currency:
        if _text(record, "resHomeForeignType") != "2":
            currency = "KRW"
        elif raw_krw_amount:
            raw_amount = raw_krw_amount
            currency = "KRW"
        else:
            raise ProviderError("CODEF 응답의 해외 결제 통화를 확인할 수 없습니다.")
    if not re.fullmatch(r"[A-Z]{3}", currency):
        raise ProviderError("CODEF 응답의 결제 통화를 확인할 수 없습니다.")

    signed_amount = _minor_units(raw_amount, currency)
    amount = abs(signed_amount)
    merchant = _text(record, "resMemberStoreName") or "가맹점 정보 없음"
    payment_type = _text(record, "resPaymentType")
    if any(marker in f"{payment_type} {merchant}".replace(" ", "").casefold()
           for marker in ("현금서비스", "단기카드대출", "cashadvance")):
        kind = "cash_advance"
    elif payment_type == "2" or "할부" in payment_type:
        kind = "installment"
    else:
        kind = "purchase"

    if signed_amount < 0 and status == "approved":
        status = "canceled"
    reversal = status != "approved" and signed_amount < 0
    raw_canceled_amount = _text(record, "resCancelAmount")
    estimated = status == "partially_canceled" and not raw_canceled_amount and (not reversal or issuer == "0303")
    if raw_canceled_amount:
        canceled_amount = abs(_minor_units(raw_canceled_amount, currency))
    else:
        canceled_amount = amount if status == "canceled" or (reversal and not estimated) else 0

    if reversal:
        # A separate cancellation feeds a later match with the original charge.
        net = -canceled_amount
    elif status == "canceled":
        net = 0
    else:
        net = max(0, amount - canceled_amount) if status == "partially_canceled" else amount

    original_currency: str | None = None
    original_amount_minor: int | None = None
    fx_rate: float | None = None
    fx_rate_date: str | None = None
    fx_source = ""

    if currency != "KRW" and raw_krw_amount:
        try:
            krw_total = abs(_minor_units(raw_krw_amount, "KRW"))
        except ProviderError:
            krw_total = 0
        if krw_total > 0:
            original_currency = currency
            original_amount_minor = amount
            places = 0 if currency in _ZERO_DECIMAL else 3 if currency in _THREE_DECIMAL else 4 if currency in {"CLF", "UYW"} else 2
            if amount > 0:
                major_foreign = Decimal(amount).scaleb(-places)
                fx_rate = float((Decimal(krw_total) / major_foreign).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))
                krw_net = int((Decimal(krw_total) * Decimal(net) / Decimal(amount)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
            else:
                krw_net = 0
            currency = "KRW"
            amount = krw_total
            net = krw_net
            fx_rate_date = day.isoformat()
            fx_source = "issuer"

    return Approval(
        day, occurred_at, merchant, currency, amount, net, status, kind,
        _text(record, "resApprovalNo"), estimated, reversal,
        original_currency, original_amount_minor, fx_rate, fx_rate_date, fx_source,
    )


class CodefProvider:
    def __init__(self, mode: str, client_id: str, client_secret: str, public_key: str, timeout: float,
                 *, transport: httpx.BaseTransport | None = None):
        self.mode = mode
        self.timeout = timeout
        self._base_url = _DOMAINS[mode]
        self._client_id = client_id
        self._secret = client_secret
        if not all((client_id, client_secret, public_key)):
            raise ValueError("CODEF 사용에는 클라이언트 ID, 시크릿, 공개 키가 필요합니다.")
        try:
            if public_key.lstrip().startswith("-----BEGIN"):
                key = serialization.load_pem_public_key(public_key.replace("\\n", "\n").strip().encode())
            else:
                key = serialization.load_der_public_key(b64decode("".join(public_key.split()), validate=True))
            if not isinstance(key, rsa.RSAPublicKey):
                raise ValueError
        except (TypeError, ValueError):
            raise ValueError("CODEF 공개 키가 올바른 RSA 공개 키 형식이 아닙니다.") from None
        self._public_key = key
        self._transport = transport
        self._token_lock = Lock()
        self._token = ""
        self._expires = 0.0

    def _post(self, url: str, *, content: bytes, headers: dict) -> httpx.Response:
        try:
            with httpx.Client(timeout=self.timeout, transport=self._transport, trust_env=False) as client:
                return client.post(url, content=content, headers={"Accept": "application/json", **headers})
        except httpx.RequestError:
            raise ProviderError("CODEF에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.") from None

    def _access_token(self, stale: str = "") -> str:
        with self._token_lock:
            if self._token and self._token != stale and monotonic() < self._expires:
                return self._token
            basic = b64encode(f"{self._client_id}:{self._secret}".encode()).decode()
            response = self._post(
                _OAUTH_URL,
                content=b"grant_type=client_credentials&scope=read",
                headers={"Content-Type": "application/x-www-form-urlencoded", "Authorization": f"Basic {basic}"},
            )
            try:
                body = response.json()
                value = body["access_token"]
                expires = int(body.get("expires_in", 3600))
                if response.status_code != 200 or not isinstance(value, str) or not value:
                    raise ValueError
            except (ValueError, TypeError, KeyError, AttributeError):
                raise ProviderError("CODEF 인증을 완료할 수 없습니다. 서비스 키를 확인해 주세요.") from None
            self._token = value
            self._expires = monotonic() + max(1, expires - 60)
            return value

    def _request(self, path: str, payload: dict) -> object:
        content = quote(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), safe="").encode("ascii")
        token = self._access_token()
        url = self._base_url + path
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=UTF-8"}
        response = self._post(url, content=content, headers=headers)
        if response.status_code == 401:
            token = self._access_token(stale=token)
            response = self._post(url, content=content, headers={**headers, "Authorization": f"Bearer {token}"})
        if response.status_code != 200:
            raise ProviderError("CODEF 요청을 완료할 수 없습니다. 잠시 후 다시 시도해 주세요.")
        try:
            try:
                body = response.json()
            except ValueError:
                body = json.loads(unquote_plus(response.text))
            result = body["result"]
            code = result["code"]
            data = body["data"]
        except (ValueError, KeyError, TypeError):
            raise ProviderError("CODEF 응답 형식을 확인할 수 없습니다.") from None
        if code == "CF-03999" and path in {_CARD_LIST, _APPROVAL_LIST}:
            return []
        if code != "CF-00000":
            if code == "CF-03002":
                raise ProviderError("카드사 계정에 추가 인증이 필요합니다.", code=code)
            if code == "CF-12108":
                raise _card_verification_error()
            # Only keep the provider's structured code. Its human-readable text can contain request data.
            raise ProviderError("CODEF가 카드사 요청을 완료할 수 없습니다.", code=_safe_code(code))
        return data

    def link(self, connected_id: str | None, issuer: str, username: str,
             password: str, *, existing: bool) -> str:
        try:
            encrypted = self._public_key.encrypt(password.encode(), padding.PKCS1v15())
        except ValueError:
            raise ProviderError("비밀번호가 너무 깁니다.") from None
        payload = {"accountList": [{
            "countryCode": "KR", "businessType": "CD", "clientType": "P", "organization": issuer,
            "loginType": "1", "id": username, "password": b64encode(encrypted).decode(),
        }]}
        action = "create"
        if connected_id:
            action = "update" if existing else "add"
            payload["connectedId"] = connected_id
        data = self._request(f"/v1/account/{action}", payload)
        if not isinstance(data, dict):
            raise ProviderError("CODEF 카드 계정 연결 응답을 확인할 수 없습니다.")
        errors = _as_records(data.get("errorList", []))
        if errors:
            code = _safe_code(errors[0].get("code"))
            if code == "CF-12108":
                raise _card_verification_error()
            raise ProviderError("카드사 계정을 연결하지 못했습니다. 카드사 아이디와 비밀번호를 확인해 주세요.", code=code)
        result = _text(data, "connectedId") or connected_id
        if not result:
            raise ProviderError("CODEF 카드 연결 ID를 확인할 수 없습니다.")
        if connected_id and result != connected_id:
            raise ProviderError("기존 CODEF 카드 연결 ID를 확인할 수 없습니다.")
        return result

    def unlink(self, connected_id: str, issuer: str) -> None:
        account = {"countryCode": "KR", "businessType": "CD", "clientType": "P", "organization": issuer}
        scope = {"connectedId": connected_id}

        def account_identifiers(row: dict) -> dict[str, str]:
            identifiers = {key: _text(row, key) for key in (*account, "loginType")}
            identifiers["organization"] = identifiers["organization"] or _text(row, "organizationCode")
            return identifiers

        def registered_methods() -> set[str]:
            result = self._request("/v1/account/list", scope)
            accounts = result.get("accountList") if isinstance(result, dict) else None
            if not isinstance(accounts, list) or not all(isinstance(row, dict) for row in accounts):
                raise ProviderError("CODEF에서 카드사 계정 목록을 확인할 수 없습니다.")
            identifiers = [account_identifiers(row) for row in accounts]
            if any(not all(row.values()) for row in identifiers):
                raise ProviderError("CODEF에서 카드사 계정 목록을 확인할 수 없습니다.")
            return {row["loginType"] for row in identifiers if all(row[key] == value for key, value in account.items())}

        methods = registered_methods()
        if not methods:
            return
        to_delete = [{**account, "loginType": method} for method in sorted(methods)]

        try:
            result = self._request("/v1/account/delete", {**scope, "accountList": to_delete})
        except ProviderError:
            result = None
        if isinstance(result, dict):
            confirmed = [account_identifiers(row) for row in _as_records(result.get("successList", []))]
            if all(row in confirmed for row in to_delete):
                return

        # The deletion may already have reached CODEF even if the client did not receive its reply.
        if registered_methods():
            raise ProviderError("CODEF에서 카드사 연결 해제를 확인할 수 없습니다.")

    def cards(self, connected_id: str, issuer: str) -> list[ProviderCard]:
        data = self._request(_CARD_LIST, {"organization": issuer, "connectedId": connected_id, "inquiryType": "0"})
        cards = []
        duplicates = Counter()
        for row in _as_records(data):
            number = _text(row, "resCardNo")
            label = _text(row, "resCardName")
            if issuer == "0313" and not number:
                # Hana can also list named prepaid cards without a card lookup number.
                continue
            if issuer == "0309" and not label:
                label = ISSUERS[issuer].name
            if not number or not label:
                raise ProviderError("CODEF 응답의 보유 카드 정보를 확인할 수 없습니다.")
            number_key = normalized_card_number(number)
            duplicates[number_key, label] += 1
            ordinal = duplicates[number_key, label]
            cards.append(ProviderCard(number, label, ordinal, _text(row, "resIssueDate")))
        return cards

    def approvals(self, connected_id: str, issuer: str, card: ProviderCard, start: date,
                  end: date) -> list[Approval]:
        payload = {
            "organization": issuer, "connectedId": connected_id, "startDate": start.strftime("%Y%m%d"),
            "endDate": end.strftime("%Y%m%d"), "orderBy": "0", "inquiryType": "0",
            "cardNo": card.number,
            "memberStoreInfoType": "0",
        }
        if issuer in {"0302", "0311"}:
            payload["duplicateCardIdx"] = str(card.duplicate_index)
        if issuer == "0311":
            payload["cardName"] = card.label
        data = self._request(_APPROVAL_LIST, payload)
        approvals = []
        for raw in _as_records(data):
            returned_card = _text(raw, "resCardNo")
            if returned_card and not _same_card(card.number, returned_card, issuer):
                raise ProviderError("CODEF 응답의 승인 내역이 선택한 카드와 일치하지 않습니다.")
            approval = parse_approval(raw, issuer)
            if approval is not None and start <= approval.on <= end:
                approvals.append(approval)
        return approvals


def _safe_code(value: object) -> str:
    return value if isinstance(value, str) and re.fullmatch(r"CF-[0-9]{5}", value) else ""


def _card_verification_error() -> ProviderError:
    return ProviderError("카드사가 카드 소지 확인을 요구합니다. 이 계정은 연결할 수 없습니다.", code="CF-12108")


_MOCK_CARDS = {
    "0304": (("NH 올바른 FLEX", "4618"), ("NH 올바른 POINT 체크", "2890")),
    "0303": (("삼성 iD ON", "7312"), ("삼성 taptap O", "3105")),
    "0306": (("신한 Mr.Life", "6044"), ("신한 Deep Dream", "8927")),
}
_MERCHANTS = (
    ("오늘의 커피", 5400, "purchase"), ("마켓컬리", 48700, "purchase"),
    ("서울교통공사", 1550, "purchase"), ("교보문고", 31800, "purchase"),
    ("무신사", 89600, "installment"), ("망원동 식탁", 42600, "purchase"),
    ("GS25", 7800, "purchase"), ("이마트", 63400, "purchase"),
    ("현금서비스", 60000, "cash_advance"), ("파리바게뜨", 17200, "purchase"),
    ("카카오택시", 13900, "purchase"), ("쿠팡", 27800, "purchase"),
)


class MockProvider:
    mode = "mock"
    timeout = 1.0

    def link(self, connected_id: str | None, issuer: str, username: str,
             password: str, *, existing: bool) -> str:
        return connected_id or f"demo-{uuid4().hex}"

    def unlink(self, connected_id: str, issuer: str) -> None:
        pass

    def cards(self, connected_id: str, issuer: str) -> list[ProviderCard]:
        samples = _MOCK_CARDS.get(issuer)
        if samples is None:
            samples = ((f"{ISSUERS[issuer].name} 샘플", f"{int(issuer) + 1000:04d}"),)
        return [ProviderCard(f"0000-0000-{issuer}-{suffix}", label) for label, suffix in samples]

    def approvals(self, connected_id: str, issuer: str, card: ProviderCard, start: date,
                  end: date) -> list[Approval]:
        seed = int(card.number[-4:])
        approvals = []
        for offset in range((end - start).days + 1):
            day = start + timedelta(days=offset)
            position = day.toordinal() + seed
            if position % 23 == 0:
                # Keep this occasional, unmapped merchant separate from the original sample sequence.
                approvals.append(Approval(day, "17:30:00", "시연용 골목 베이커리", "KRW", 12_800,
                                          12_800, "approved", "purchase", f"sample-category-{position}"))
            if position % 3 == 0:
                continue
            merchant, amount, kind = _MERCHANTS[position % len(_MERCHANTS)]
            amount += position % 8 * 50
            status = "approved"
            net = amount
            if position % 13 == 0:
                status, net = "canceled", 0
            elif position % 19 == 0:
                status, net = "partially_canceled", amount - 1000
            approvals.append(Approval(
                day, f"{9 + position % 12:02d}:{position % 60:02d}:00", merchant,
                "KRW", amount, net, status, kind, f"sample-{position}",
            ))
        return approvals


class DemoMockProvider(MockProvider):
    mode = "mock"

    _cards = {
        "0306": (("신한 Mr.Life", "6044"), ("신한 Deep Dream", "8927")),
        "0303": (("삼성 taptap O", "3105"), ("삼성 iD ON", "7312")),
        "0304": (("NH 올바른 FLEX", "4618"), ("NH 올바른 POINT 체크", "2890")),
        "0301": (("KB국민 My WE:SH", "5219"), ("KB국민 노리2 체크", "1408")),
        "0309": (("카드의정석2", "7741"), ("카드의정석2 SUPER", "3892")),
        "0305": (("케이뱅크 SIMPLE", "6120"), ("BC 바로 On&Off", "9453")),
        "0315": (("전북 JB 1st", "4085"),),
    }

    def link(self, connected_id: str | None, issuer: str, username: str,
             password: str, *, existing: bool) -> str:
        if username.strip() != "demo" or password != "demo":
            raise ProviderError(
                "카드사 아이디 또는 비밀번호가 올바르지 않습니다. 심사용 테스트 계정은 아이디 demo / 비밀번호 demo로 모의 연결할 수 있어요.",
                code="CF-03002",
            )
        return super().link(connected_id, issuer, username, password, existing=existing)

    def cards(self, connected_id: str, issuer: str) -> list[ProviderCard]:
        samples = self._cards.get(issuer)
        if samples is None:
            return super().cards(connected_id, issuer)
        return [ProviderCard(f"0000-0000-{issuer}-{suffix}", label) for label, suffix in samples]


def create_provider(settings) -> CardProvider:
    if settings.codef_mode == "mock":
        return MockProvider()
    return CodefProvider(
        settings.codef_mode, settings.codef_client_id, settings.codef_client_secret,
        settings.codef_public_key, settings.codef_timeout_seconds,
    )
