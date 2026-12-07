"""Personal card institutions in CODEF's Connected ID support matrix."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Issuer:
    name: str
    supports_password_only: bool = True
    max_history_months: int | None = 12
    request_months: int | None = None
    help_url: str = ""
    help_note: str = ""


# Retain names and lookup limits for all previously connected issuers.
ISSUERS = {
    "0002": Issuer("산업은행카드", False, None),
    "0301": Issuer(
        "KB국민카드",
        help_url="https://card.kbcard.com/CMN/DVIEW/HOBMCXORMPIC0001",
        help_note="개인 로그인에서 ‘아이디 비밀번호’를 선택한 뒤 ‘아이디 찾기’ 또는 ‘웹 비밀번호 변경’을 이용하세요.",
    ),
    "0302": Issuer("현대카드", False, 3),
    "0303": Issuer(
        "삼성카드",
        help_url="https://bill.samsungcard.com/",
        help_note="개인 로그인에서 ‘아이디’를 선택하고 ‘아이디/비밀번호찾기’에서 본인인증을 진행하세요.",
    ),
    "0304": Issuer(
        "NH농협카드",
        help_url="https://card.nonghyup.com/servlet/IPCO030001.menu",
        help_note="‘아이디/비밀번호 찾기’에서 휴대폰 또는 카드로 본인인증을 진행하세요.",
    ),
    "0305": Issuer(
        "BC카드", max_history_months=9, request_months=2,
        help_url="https://www.bccard.com/app/card/SearchAmemberIdActn.do",
        help_note="개인 회원 ‘아이디 찾기’ 또는 상단 ‘비밀번호 재설정’을 선택하고 본인인증을 진행하세요.",
    ),
    "0306": Issuer(
        "신한카드", max_history_months=6, request_months=3,
        help_url="https://www.shinhancard.com/pconts/html/main.html",
        help_note="개인 로그인 옆 ‘아이디 찾기’ 또는 ‘비밀번호 재설정’을 선택한 뒤 본인인증을 진행하세요.",
    ),
    "0307": Issuer("씨티카드", False),
    "0309": Issuer(
        "우리카드",
        help_url="https://pc.wooricard.com/dcpc/yh1/mmb/mmb03/H1MMB203S00.do",
        help_note="본인인증으로 아이디를 확인하거나 같은 ‘계정 관리’ 메뉴의 ‘비밀번호 변경’을 이용하세요.",
    ),
    "0311": Issuer("롯데카드", False, 6),
    "0313": Issuer("하나카드", False, 18, 3),
    "0315": Issuer(
        "전북카드", max_history_months=48,
        help_url="https://www.jbbank.co.kr/elfn_inbn_bnkn.act",
        help_note="전북은행 인증센터의 ‘사용자 비밀번호 (재)등록’을 이용하세요. 사용자번호 문의는 고객센터(1588-4477)로 하세요.",
    ),
    "0316": Issuer("광주카드", False, 120),
    "0320": Issuer("수협카드", False),
    "0321": Issuer("제주카드", False, None),
}


PASSWORD_ISSUERS = {code: issuer for code, issuer in ISSUERS.items() if issuer.supports_password_only}

MANUAL_ISSUER = "manual"
MANUAL_ISSUER_NAME = "직접 입력"


def issuer_display_name(code: str) -> str:
    if code == MANUAL_ISSUER:
        return MANUAL_ISSUER_NAME
    issuer = ISSUERS.get(code)
    return issuer.name if issuer else code
