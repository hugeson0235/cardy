"""Personal card institutions in CODEF's Connected ID support matrix."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Issuer:
    name: str
    supports_password_only: bool = True
    max_history_months: int | None = 12
    request_months: int | None = None


# Retain names and lookup limits for all previously connected issuers.
ISSUERS = {
    "0002": Issuer("산업은행카드", False, None),
    "0301": Issuer("KB국민카드"),
    "0302": Issuer("현대카드", False, 3),
    "0303": Issuer("삼성카드"),
    "0304": Issuer("NH농협카드"),
    "0305": Issuer("BC카드", max_history_months=9, request_months=2),
    "0306": Issuer("신한카드", max_history_months=6, request_months=3),
    "0307": Issuer("씨티카드", False),
    "0309": Issuer("우리카드"),
    "0311": Issuer("롯데카드", False, 6),
    "0313": Issuer("하나카드", False, 18, 3),
    "0315": Issuer("전북카드", max_history_months=48),
    "0316": Issuer("광주카드", False, 120),
    "0320": Issuer("수협카드", False),
    "0321": Issuer("제주카드", False, None),
}


PASSWORD_ISSUERS = {code: issuer for code, issuer in ISSUERS.items() if issuer.supports_password_only}
