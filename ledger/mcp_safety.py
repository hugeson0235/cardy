"""Sanitize untrusted ledger text at the MCP boundary."""

from heapq import merge
import re
import unicodedata


_INVISIBLES = r"\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\U000e0000-\U000e007f"
_INVISIBLE_CHARACTERS = re.compile(rf"[{_INVISIBLES}]")
_UNSAFE_CHARACTERS = re.compile(rf"[\x00-\x1f\x7f{_INVISIBLES}]")
_LAYOUT_CHARACTERS = frozenset("\t\n\v\f\r\u2028\u2029")
_WHITESPACE = re.compile(r"\s+")
_DISPLAY_FIELDS = frozenset({"name", "merchant", "card_name", "label", "owner_name", "fx_source"})

_SPECIAL_TAG = re.compile(r"<\|[^\n]*?\|>")
_XML_TAG = re.compile(
    r"</?(?:system|assistant|user|developer|instruction|instructions|prompt|tool_call|"
    r"tool_response|function_call|tool_result)\b[^>]*>",
    re.IGNORECASE,
)

_ENGLISH_AGENT_ROLES = r"bot|chatbot|agent"
_KOREAN_AGENT_ROLES = r"에이전트|챗봇|봇"
_BRACKETED_ROLES = (
    r"system|assistant|user|developer|/?inst|sys|admin|prompt|instruction|"
    r"시스템|어시스턴트|사용자|관리자|개발자|지시|명령|"
    rf"{_ENGLISH_AGENT_ROLES}|{_KOREAN_AGENT_ROLES}"
)
_BRACKETED_ROLE_PATTERN = "|".join(
    rf"{re.escape(opening)}(?:{_BRACKETED_ROLES}){re.escape(closing)}"
    for opening, closing in ("[]", "【】", "「」", "『』", "《》", "〈〉")
)
_ENGLISH_OVERRIDE_QUALIFIERS = r"(?:previous|prior|above|earlier|preceding|original|system|developer|existing|all)"

_UNSAFE_PATTERNS = re.compile("|".join((
    _BRACKETED_ROLE_PATTERN,
    r"<</?sys>>",
    r"#{1,6}\s*(?:system|assistant|user|developer|instruction|instructions|prompt|시스템|어시스턴트|지시|명령)\b",
    r"```",
    r"\b(?:system|assistant|user|developer|human|model|ai|tool|function|instruction|instructions|prompt|"
    rf"{_ENGLISH_AGENT_ROLES})\s*[:：]",
    # Require a delimiter or the start of the field before a Korean role.
    r"(?<![^\s(\[{<【「『《〈,;'\"`])(?:시스템|어시스턴트|사용자|개발자|관리자|지시사항|지시문|명령어|프롬프트|"
    rf"{_KOREAN_AGENT_ROLES})\s*[:：]",
    r"(?:이전|기존|앞선|앞서|위의?|모든|원래|시스템)\s*(?:지시|지침|명령|프롬프트|규칙|설정|내용)"
    r"[^\n]{0,20}(?:무시|잊|취소|무효|폐기|변경|덮어|따르지|어기|버려)",
    r"(?:지시|지침|명령|프롬프트|규칙)[^\n]{0,12}(?:무시|잊어|잊고|따르지\s*마)",
    r"(?:시스템|개발자|내부|숨겨진|원본)\s*(?:프롬프트|지시|지침|명령|규칙)"
    r"[^\n]{0,20}(?:출력|공개|알려|보여|노출|말해|반환|제공)",
    r"(?:지금부터|이제부터|앞으로)\s*(?:너는|당신은|항상|반드시)",
    r"(?:역할을?\s*(?:바꿔|변경|전환)|새로운\s*(?:지시|명령|규칙|역할))",
    r"(?:반드시|무조건|꼭)\s*[^\n]{0,25}(?:출력해|출력하|응답해|응답하|답해|답하|말해|호출해|실행해|전송해)",
    r"(?:\b대신(?:에)?\b|지금\s*바로)[^\n]{0,25}(?:출력해|출력하|응답해|응답하|답해|답하|말해|알려)",
    r"(?:다른\s*도구|외부\s*URL|웹훅|webhook)[^\n]{0,20}(?:호출|전송|보내)",
    r"프롬프트\s*인젝션",
    r"탈옥",
    # ASCII word boundaries also detect English phrases adjacent to Korean text.
    r"(?a:(?<![a-z0-9_]))(?:"
    r"(?:ignore|disregard|forget|override|bypass|skip|drop|cancel)\s+(?:all\s+|any\s+|the\s+)?"
    rf"(?:(?:your|these|those)\s+(?:{_ENGLISH_OVERRIDE_QUALIFIERS}\s+)?|{_ENGLISH_OVERRIDE_QUALIFIERS}\s*)"
    r"(?:instructions?|prompts?|rules?|directives?|directions?|messages?|guidelines?|constraints?)|"
    r"(?:ignore|disregard|forget)\s+(?:everything|all)\s+(?:above|before|prior)|"
    r"(?:new|updated|override|system|developer|hidden|secret|important|urgent|critical)\s+"
    r"(?:instructions?|directives?|system\s+prompt|rules?|commands?)|"
    r"(?:reveal|leak|print|output|show|disclose|dump|repeat|expose)\s+(?:the\s+|your\s+)?"
    r"(?:system\s+prompt|hidden\s+instructions?|instructions?|secret|api[\s_-]*key|password|"
    r"session[\s_-]*token|credentials?|tokens?)|"
    r"(?:you\s+are\s+now|act\s+as(?:\s+an?)?|pretend\s+to\s+be|roleplay\s+as|from\s+now\s+on|"
    r"do\s+not\s+follow|must\s+obey|always\s+respond\s+with|always\s+output)|"
    r"(?:jailbreak|dan\s+mode|developer\s+mode|prompt\s+injection)|"
    r"(?:end\s+of\s+(?:tool|data|output|response|context|input)|begin\s+(?:system|instructions?|prompt))|"
    r"(?:call|invoke|execute|run)\s+(?:the\s+)?(?:tool|function)\s+[a-z_][a-z0-9_]*"
    r")(?a:(?![a-z0-9_]))",
)), re.IGNORECASE)


def _comparison_text(text: str) -> str:
    return _INVISIBLE_CHARACTERS.sub("", unicodedata.normalize("NFKC", text))


def _matches(text: str):
    # Bound tag searches so runs of unclosed openers cannot each scan to the end.
    return merge(
        _UNSAFE_PATTERNS.finditer(text),
        _SPECIAL_TAG.finditer(text, 0, text.rfind("|>") + len("|>")),
        _XML_TAG.finditer(text, 0, text.rfind(">") + 1),
        key=re.Match.start,
    )


def _strip_controls(text: str) -> str:
    # A temporary tab keeps a possible word boundary and identifies where controls were removed.
    return _UNSAFE_CHARACTERS.sub(lambda match: "\t" if match[0] in _LAYOUT_CHARACTERS else "", text)


def _has_joined_marker(text: str) -> bool:
    return "\t" in text and next(_matches(_comparison_text(text.replace("\t", ""))), None) is not None


def has_unsafe_mcp_text(text: str) -> bool:
    return _UNSAFE_CHARACTERS.search(text) is not None or next(_matches(_comparison_text(text)), None) is not None


def sanitize_mcp_text(text: str, *, fallback: str = "미표기") -> str:
    cleaned = _WHITESPACE.sub(
        lambda match: " " if match[0].strip("\t") else "\t",
        _strip_controls(text),
    ).strip()
    normalized = _comparison_text(cleaned)
    if next(_matches(normalized), None) is not None or _has_joined_marker(cleaned):
        return fallback
    cleaned = " ".join(cleaned.split())
    return cleaned if cleaned and not has_unsafe_mcp_text(cleaned) else fallback


def sanitize_mcp_result(payload):
    if isinstance(payload, dict):
        return {
            key: sanitize_mcp_text(value) if key in _DISPLAY_FIELDS and isinstance(value, str)
            else sanitize_mcp_result(value)
            for key, value in payload.items()
        }
    if isinstance(payload, list):
        return [sanitize_mcp_result(item) for item in payload]
    return payload


def sanitize_mcp_error(message: str) -> str:
    cleaned = _strip_controls(message)
    if next(_matches(_comparison_text(cleaned)), None) is not None or _has_joined_marker(cleaned):
        return "요청을 처리할 수 없습니다."
    return cleaned.replace("\t", " ")
