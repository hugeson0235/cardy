"""Conservative, local evidence from issuer merchant labels."""
from dataclasses import dataclass
import re
import unicodedata


@dataclass(frozen=True)
class MerchantEvidence:
    major_id: str | None
    minor_id: str | None
    code: str
    reason: str
    needs_review: bool = False


def _clean(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    value = re.sub(r"\(\s*[주유]\s*\)|주식회사|유한회사|합자회사|법인사업자", " ", value)
    value = re.sub(r"\b(?:co\.?[,]?\s*ltd\.?|inc\.?|corporation|corp\.?|ltd\.?)\b", " ", value)
    return " ".join(value.strip(" .,:/()[]-").split())


def _compact(value: str) -> str:
    return re.sub(r"[\s._-]+", "", value)


_BRANDS = {
    _compact(_clean(name)): (major, minor)
    for major, minor, names in (
        ("food", "dining", "배달의민족|우아한형제들|요기요|쿠팡이츠|땡겨요|맥도날드|버거킹|롯데리아|맘스터치|KFC|서브웨이|아웃백|명륜진사갈비|본죽|홍콩반점|한솥|BBQ|교촌치킨|BHC|도미노피자|피자헛"),
        ("food", "cafe", "스타벅스|스타벅스코리아|스타벅스커피코리아|SCK컴퍼니|에스씨케이컴퍼니|Starbucks|이디야|이디야커피|투썸플레이스|메가MGC커피|메가커피|컴포즈커피|빽다방|할리스|폴바셋|파리바게뜨|파리바게트|뚜레쥬르|배스킨라빈스|던킨"),
        ("food", "groceries", "마켓컬리|컬리|이마트|이마트트레이더스|트레이더스홀세일클럽|이마트에브리데이|이마트24|홈플러스|홈플러스익스프레스|코스트코|코스트코코리아|롯데마트|롯데슈퍼|GS25|GS더프레시|CU|세븐일레븐|하나로마트|농협하나로유통|노브랜드|오아시스마켓|현대그린푸드"),
        ("transport", "transit", "서울교통공사|한국철도공사|철도공사|코레일|KORAIL|KTX|SRT|수서고속철도|고속버스티머니|승차권|시외버스|시내버스|마을버스|후불교통|대중교통|수도권전철|수도권지하철|인천교통공사|부산교통공사"),
        ("transport", "taxi", "카카오택시|카카오T택시|우버택시|타다택시|티머니택시|온다택시"),
        ("transport", "fuel", "GS칼텍스|S-OIL|에쓰오일|알뜰주유소|SK주유소|HD현대오일뱅크|현대오일뱅크|환경부전기차충전"),
        ("transport", "parking", "한국도로공사|하이패스|하이파킹|아이파킹|카카오T주차"),
        ("transport", "repair", "스피드메이트|오토큐|블루핸즈|타이어뱅크"),
        ("transport", None, "카카오T|카카오모빌리티|티머니|이동의즐거움|로카모빌리티"),
        ("shopping", "apparel", "무신사|유니클로|자라|에이치앤엠|H&M|지그재그|에이블리|나이키|아디다스"),
        ("shopping", "home_goods", "이케아|IKEA|다이소|아성다이소|한샘|현대리바트|오늘의집"),
        ("shopping", "electronics", "롯데하이마트|하이마트|전자랜드|일렉트로마트|삼성스토어|LG베스트샵|엘지베스트샵"),
        ("shopping", None, "쿠팡|쿠팡와우|G마켓|지마켓|옥션|11번가|SSG닷컴|에스에스지닷컴|롯데온|네이버쇼핑|알리익스프레스|AliExpress|테무|Temu|롯데백화점|신세계백화점|현대백화점|갤러리아백화점|NC백화점|AK플라자|롯데홈쇼핑|현대홈쇼핑|GS홈쇼핑|GS샵|CJ온스타일|Qoo10|아마존|Amazon"),
        ("utilities", "utilities_bill", "한국전력|한국전력공사|한전|한국수자원공사|서울아리수본부|서울도시가스|삼천리도시가스"),
        ("utilities", "internet", "SK브로드밴드|에스케이브로드밴드"),
        ("utilities", "mobile", "SK텔레콤|에스케이텔레콤|SKT"),
        ("utilities", None, "KT|케이티|LG유플러스|엘지유플러스|LGU+"),
        ("leisure", "travel", "야놀자|여기어때|아고다|Agoda|Booking.com|트립닷컴|Trip.com|에어비앤비|Airbnb|대한항공|아시아나항공|제주항공|티웨이항공|진에어|하나투어|모두투어"),
        ("leisure", "performances", "CGV|씨지브이|롯데시네마|메가박스|예술의전당"),
        ("leisure", "hobbies", "교보문고|알라딘서점|영풍문고|스팀|Steam"),
        ("giving", "gifts", "카카오톡선물하기|카카오선물하기|기프티콘|기프티쇼"),
        ("finance", "insurance", "삼성화재|DB손해보험|현대해상|메리츠화재|KB손해보험|한화생명|삼성생명|교보생명"),
    )
    for name in names.split("|")
}
_PROCESSORS = frozenset(_compact(_clean(name)) for name in (
    "토스페이먼츠", "토스페이", "네이버페이", "네이버파이낸셜", "카카오페이", "삼성페이",
    "애플페이", "페이코", "NHN페이코", "NICE페이", "나이스페이", "나이스페이먼츠", "NHN KCP",
    "NHN한국사이버결제", "KCP", "한국사이버결제", "KG이니시스", "케이지이니시스", "KG INICIS",
    "스마트로", "다날", "KG모빌리언스", "헥토파이낸셜", "세틀뱅크", "웰컴페이먼츠",
    "결제대행", "결제대행서비스", "결제서비스", "PayPal", "Stripe", "PortOne", "포트원", "중개결제",
))
_PROCESSOR_TERMS = {"온라인결제", "일반결제", "간편결제", "정기결제", "전자결제", "카드결제", "결제", "승인", "정기과금"}
_PROCESSOR_ONLY = _PROCESSOR_TERMS | _PROCESSORS | {
    processor + term for processor in _PROCESSORS for term in _PROCESSOR_TERMS
}
_PLACEHOLDER = re.compile(
    r"^(?:미상|미확인|알수없음|확인불가|가맹점(?:명없음|미상|미확인)?|거래(?:내역)?|"
    r"unknown|unavailable|notprovided|merchant|n/?a)(?:[0-9_-]*)$",
)
_BRANCH = re.compile(r"(?:점|매장|지점|직영|직영점|센터|영업소|공항|역|터미널|출장소)(?:[0-9]+호?)?$")
_MOCK = {"오늘의커피": ("food", "cafe"), "망원동식탁": ("food", "dining")}

# Explicit activity and business descriptions are stronger than words that only suggest a sector.
_DESCRIPTION_RULES = tuple(
    (major, minor, re.compile(pattern))
    for major, minor, pattern in (
        ("food", "dining", r"[가-힣]음식점|식당|음식점|레스토랑|분식|김밥|국밥|백반|뷔페|삼겹살|치킨|피자|돈까스|돈가스|냉면|라멘|마라탕|짜장|떡볶이|배달료|포장마차|이자카야|버거|\b(?:restaurant|kitchen|pizzeria|burger|diner)\b"),
        ("food", "cafe", r"카페(?!24)|까페|커피|베이커리|빵집|제과점|디저트|아이스크림|\b(?:cafe|café|coffee|bakery)\b"),
        ("food", "groceries", r"식자재|식료품|정육점|편의점|농산물직판|대형마트|할인마트|동네마트|(?<!스)마트(?=\s*$)|슈퍼마켓|\b(?:supermarket|grocery)\b"),
        ("transport", "transit", r"교통카드|후불교통|버스요금|수도권버스|대중교통|교통공사|지하철|전철|철도승차권|고속버스|시내버스|마을버스|시외버스|시외터미널|버스터미널|기차표|광역버스|철도공사|코레일|\b(?:ktx|srt|railway|metro|transit)\b"),
        ("transport", "taxi", r"택시|\btaxi\b"),
        ("transport", "fuel", r"주유소|주유충전|주유대금|전기차\s*충전|급속충전|lpg\s*충전|\bgas station\b"),
        ("transport", "parking", r"주차장|주차요금|주차료|정기주차|통행료|하이패스|고속도로|도로공사|\b(?:parking|toll)\b"),
        ("transport", "repair", r"자동차정비|차량정비|카센터|카센타|공업사|타이어|세차장|셀프세차"),
        ("shopping", "apparel", r"의류|패션|구두|신발|아웃도어의류|\b(?:clothing|apparel|fashion|shoe store)\b"),
        ("shopping", "home_goods", r"생활용품|가구점|싱크가구|침구류|홈패브릭|\bhome furnishings\b"),
        ("shopping", "electronics", r"가전|전자제품|전자매장|전자상가|컴퓨터판매|\belectronics\b"),
        ("shopping", None, r"백화점|종합쇼핑몰|쇼핑몰|면세점|아울렛|\b(?:outlet|dept store|department store|duty free|shopping mall)\b"),
        ("housing", "rent", r"임대료|월세|상가임대|주택임대|\brent(al payment)?\b"),
        ("housing", "renovation", r"인테리어|집수리|도배장판|보일러수리|주택수리|누수공사|욕실리모델링|\brenovation\b"),
        ("utilities", "utilities_bill", r"전기요금|전기료|수도요금|수도료|가스요금|도시가스|상하수도|공과금"),
        ("utilities", "internet", r"인터넷요금|인터넷서비스|유선인터넷|브로드밴드|\bbroadband\b"),
        ("utilities", "mobile", r"휴대폰요금|휴대전화요금|이동통신요금|무선통신요금|알뜰폰|알뜰모바일|\bmobile service\b"),
        ("leisure", "travel", r"항공권|항공사|숙박|호텔|펜션|리조트|게스트하우스|캠핑장|여행사|\b(?:hotel|motel|resort|hostel|airlines|travel agency)\b"),
        ("leisure", "performances", r"영화관|시네마|공연장|콘서트티켓|예술극장|공연예매|극장|\b(?:cinema|theatre|theater)\b"),
        ("leisure", "hobbies", r"서점|문고|공방|골프장|노래방|보드게임|피시방|만화방|게임충전|게임결제|피씨방|pc방|낚시용품|취미용품|\bbookshop\b"),
        ("leisure", "pets", r"동물병원|동물의료원|애견|반려동물|동물약국|펫샵|\b(?:pet shop|veterinary|animal hospital)\b"),
        ("health", "hospital", r"병의원|병원|한의원|내과|외과|피부과|안과|소아과|이비인후과|요양의료원|건강검진|의료원|의원|\b(?:hospital|clinic|medical center)\b"),
        ("health", "dental", r"치과의원|치과병원|치과|구강외과|\bdental(?: clinic)?\b"),
        ("health", "pharmacy", r"약국|\bpharmacy\b"),
        ("health", "fitness", r"헬스장|피트니스|필라테스|요가센터|스포츠센터|체력단련장|\b(?:fitness|gym|pilates)\b"),
        ("education", "classes", r"학원|독서실|온라인강의|과외수업|입시교육|교육비|수강료|\bacademy\b"),
        ("education", "care", r"어린이집|유치원|돌봄교실|보육료|\b(?:preschool|daycare|kindergarten)\b"),
        ("education", "kids", r"키즈카페|아동체험|어린이체험|어린이수영|유소년스포츠"),
        ("giving", "gifts", r"상품권|선물하기|기프트카드|꽃집|플라워샵|\b(?:gift card|florist)\b"),
        ("giving", "donation", r"정기후원|기부금|후원금|기부결제|\bdonation\b"),
        ("finance", "insurance", r"보험료|손해보험|자동차보험|실손보험|생명보험|\binsurance\b"),
        ("finance", "card_fees", r"연회비|카드수수료|현금서비스수수료|카드이용수수료|해외이용수수료"),
        ("other", None, r"지방세|재산세|자동차세|국세납부|세금납부|과태료|범칙금|주민등록등본\s*발급"),
    )
)
_HINTS = tuple((major, re.compile(pattern)) for major, pattern in (
    ("food", r"푸드|외식|식음료|\bfood\b"),
    ("transport", r"모빌리티|여객운송|교통이용|\bmobility\b"),
    ("shopping", r"종합유통|종합상점|전자상거래|온라인쇼핑|통신판매"),
    ("health", r"의료|헬스케어|\bhealthcare\b"),
    ("utilities", r"통신요금|유무선통신"),
    ("education", r"교육서비스|아동교육|교육센터"),
))


def _processor_detail(label: str) -> str | None:
    if _compact(label) in _PROCESSOR_ONLY:
        return None
    parts = re.split(r"\s*(?:[:/＊*|]|\s[-–—]\s|(?<=\w)\()\s*", label, maxsplit=1)
    if len(parts) == 2:
        left, right = _clean(parts[0]), _clean(parts[1])
        if _compact(left) in _PROCESSORS:
            return right if _compact(right) not in _PROCESSOR_ONLY else None
        if _compact(right) in _PROCESSORS:
            return left if _compact(left) not in _PROCESSOR_TERMS else None
    return label


def _known_brand(label: str) -> tuple[str, str | None] | None:
    compact = _compact(label)
    exact = _BRANDS.get(compact)
    if exact:
        return exact
    # The brand must be followed by an issuer branch label, with no product or other business clues.
    for name, pair in _BRANDS.items():
        if len(name) < 3 or not compact.startswith(name):
            continue
        suffix = compact[len(name):]
        if _BRANCH.search(suffix) and not any(rule.search(suffix) for _, _, rule in _DESCRIPTION_RULES):
            return pair
    return None


def _description(label: str) -> MerchantEvidence | None:
    matches = [
        (major, minor, match.start(), match.end())
        for major, minor, rule in _DESCRIPTION_RULES for match in rule.finditer(label)
    ]
    # More specific descriptions such as 동물병원 and 치과의원 take precedence over their nested generic words.
    matches = [
        (major, minor, start, end) for major, minor, start, end in matches
        if not any(other_start <= start and end <= other_end and (start, end) != (other_start, other_end)
                   for _, _, other_start, other_end in matches)
    ]
    if not matches:
        return None
    majors = {major for major, _, _, _ in matches}
    if len(majors) == 1:
        minors = {minor for _, minor, _, _ in matches if minor is not None}
        return MerchantEvidence(majors.pop(), minors.pop() if len(minors) == 1 else None,
                                "merchant_description", "가맹점 표기에 적힌 지출 유형을 적용했어요.")
    # A trailing description often identifies the service (e.g. a hospital parking lot), but competing
    # clues still warrant review.
    major, minor, _, _ = max(matches, key=lambda item: (item[3], item[3] - item[2]))
    return MerchantEvidence(major, minor, "conflicting_merchant_clues",
                            "가맹점 표기에 여러 유형이 있어 가장 직접적인 단서를 적용했어요.", True)


def assess_merchant(merchant: str, kind: str, mode: str) -> MerchantEvidence | None:
    if kind == "cash_advance":
        return MerchantEvidence("other", None, "transaction_type", "현금서비스 이용으로 확인했어요.")
    label = _processor_detail(_clean(merchant))
    if label is None:
        return MerchantEvidence(None, None, "processor_only", "결제대행사만 표시되어 실제 가맹점을 확인할 수 없어요.")
    compact = _compact(label)
    if _PLACEHOLDER.fullmatch(compact) or not any(char.isalpha() for char in label):
        return MerchantEvidence(None, None, "no_merchant_clue", "가맹점 표기에 지출 목적을 알 수 있는 단서가 없어요.")
    exact = _known_brand(label) or (_MOCK.get(compact) if mode == "mock" else None)
    if exact:
        return MerchantEvidence(*exact, "verified_merchant", "확인된 가맹점 분류를 적용했어요.")
    described = _description(label)
    if described is not None:
        return described
    hints = [major for major, rule in _HINTS if rule.search(label)]
    if hints:
        return MerchantEvidence(hints[0], None, "merchant_hint", "가맹점 표기의 업종 단서로 대분류를 추정했어요.", True)
    return None


def merchant_hints(merchant: str) -> list[dict]:
    label = _processor_detail(_clean(merchant))
    if not label:
        return []
    compact = _compact(label)
    return [{"merchant": name, "major_id": major, "minor_id": minor}
            for name, (major, minor) in _BRANDS.items() if len(name) >= 4 and compact.startswith(name)][:5]
