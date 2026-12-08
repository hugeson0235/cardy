from dataclasses import dataclass, field
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from dotenv import load_dotenv


LETSUR_BASE_URL = "https://gw.letsur.ai/v1"
_LETSUR_CHAT_TIMEOUT_RANGE = (10, 300)
_LETSUR_CHAT_TOOL_CALL_RANGE = (1, 50)


def _flag(name: str, default: bool) -> bool:
    value = os.getenv(name, "").strip().lower()
    if not value:
        return default
    if value not in {"1", "0", "true", "false"}:
        raise ValueError(f"{name} must be true or false")
    return value in {"1", "true"}


def _check_number(name: str, value: int, minimum: int, maximum: int) -> None:
    if not minimum <= value <= maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")


def _number(name: str, default: int, minimum: int, maximum: int) -> int:
    value = int(os.getenv(name) or default)
    _check_number(name, value, minimum, maximum)
    return value


@dataclass(frozen=True)
class Settings:
    db_path: Path = Path("data/ledger.sqlite3")
    encryption_key: str = field(default="", repr=False)
    secure_cookie: bool = False
    public_origin: str = ""
    codef_mode: str = "mock"
    codef_client_id: str = ""
    codef_client_secret: str = field(default="", repr=False)
    codef_public_key: str = ""
    codef_timeout_seconds: int = 45
    sync_enabled: bool = True
    sync_hour_kst: int = 4
    sync_interval_seconds: int = 60
    letsur_base_url: str = LETSUR_BASE_URL
    letsur_api_key: str = field(default="", repr=False)
    letsur_model: str = ""
    mcp_api_key: str = field(default="", repr=False)
    bma_agent_url: str = ""
    bma_api_key: str = field(default="", repr=False)
    bma_timeout_seconds: int = 60
    demo_account_email: str = ""
    demo_account_password: str = field(default="", repr=False)
    demo_account_name: str = "심사위원"
    demo_invite_code: str = "TEST-TEST"
    demo_mcp_url: str = ""
    demo_mcp_api_key: str = field(default="", repr=False)
    demo_bma_agent_url: str = ""
    demo_bma_api_key: str = field(default="", repr=False)
    letsur_chat_model: str = ""
    letsur_guardrail_model: str = ""
    letsur_chat_timeout_seconds: int = 120
    letsur_chat_max_tool_calls: int = 30

    def __post_init__(self) -> None:
        object.__setattr__(self, "demo_account_email", self.demo_account_email.strip())
        object.__setattr__(self, "demo_account_name", self.demo_account_name.strip())
        object.__setattr__(self, "demo_invite_code", self.demo_invite_code.strip())

    @property
    def demo_remote_mcp_enabled(self) -> bool:
        return bool(self.demo_account_email and self.demo_account_password and self.demo_mcp_url and self.demo_mcp_api_key)

    @property
    def letsur_chat_enabled(self) -> bool:
        return bool(self.letsur_api_key and self.letsur_chat_model)

    @classmethod
    def from_env(cls):
        load_dotenv(dotenv_path=Path.cwd() / ".env")
        codef_mode = os.getenv("CODEF_MODE", "mock").strip().lower()
        public_origin = os.getenv("PUBLIC_ORIGIN", "").rstrip("/")
        secure = _flag("SESSION_COOKIE_SECURE", False)
        return cls(
            db_path=Path(os.getenv("DATABASE_PATH", "data/ledger.sqlite3")),
            encryption_key=os.getenv("DATA_ENCRYPTION_KEY", ""),
            secure_cookie=secure,
            public_origin=public_origin,
            codef_mode=codef_mode,
            codef_client_id=os.getenv("CODEF_CLIENT_ID", ""),
            codef_client_secret=os.getenv("CODEF_CLIENT_SECRET", ""),
            codef_public_key=os.getenv("CODEF_PUBLIC_KEY", ""),
            codef_timeout_seconds=_number("CODEF_TIMEOUT_SECONDS", 45, 1, 300),
            sync_enabled=_flag("SYNC_ENABLED", True),
            sync_hour_kst=_number("SYNC_HOUR_KST", 4, 0, 23),
            sync_interval_seconds=_number("SYNC_INTERVAL_SECONDS", 60, 5, 3600),
            letsur_base_url=(os.getenv("LETSUR_BASE_URL", "").strip() or LETSUR_BASE_URL).rstrip("/"),
            letsur_api_key=os.getenv("LETSUR_API_KEY", "").strip(),
            letsur_model=os.getenv("LETSUR_MODEL", "").strip(),
            letsur_chat_model=os.getenv("LETSUR_CHAT_MODEL", "").strip(),
            letsur_guardrail_model=os.getenv("LETSUR_GUARDRAIL_MODEL", "").strip(),
            letsur_chat_timeout_seconds=_number(
                "LETSUR_CHAT_TIMEOUT_SECONDS", cls.letsur_chat_timeout_seconds, *_LETSUR_CHAT_TIMEOUT_RANGE,
            ),
            letsur_chat_max_tool_calls=_number(
                "LETSUR_CHAT_MAX_TOOL_CALLS", cls.letsur_chat_max_tool_calls, *_LETSUR_CHAT_TOOL_CALL_RANGE,
            ),
            mcp_api_key=os.getenv("MCP_API_KEY", "").strip(),
            bma_agent_url=os.getenv("BMA_AGENT_URL", "").strip(),
            bma_api_key=os.getenv("BMA_API_KEY", "").strip(),
            bma_timeout_seconds=_number("BMA_TIMEOUT_SECONDS", 60, 5, 300),
            demo_account_email=os.getenv("DEMO_ACCOUNT_EMAIL", ""),
            demo_account_password=os.getenv("DEMO_ACCOUNT_PASSWORD", ""),
            demo_account_name=os.getenv("DEMO_ACCOUNT_NAME", "").strip() or cls.demo_account_name,
            demo_invite_code=os.getenv("DEMO_INVITE_CODE", "").strip() or cls.demo_invite_code,
            demo_mcp_url=os.getenv("DEMO_MCP_URL", "").strip(),
            demo_mcp_api_key=os.getenv("DEMO_MCP_API_KEY", "").strip(),
            demo_bma_agent_url=os.getenv("DEMO_BMA_AGENT_URL", "").strip(),
            demo_bma_api_key=os.getenv("DEMO_BMA_API_KEY", "").strip(),
        )

    def validate(self) -> None:
        _check_number("LETSUR_CHAT_TIMEOUT_SECONDS", self.letsur_chat_timeout_seconds, *_LETSUR_CHAT_TIMEOUT_RANGE)
        _check_number("LETSUR_CHAT_MAX_TOOL_CALLS", self.letsur_chat_max_tool_calls, *_LETSUR_CHAT_TOOL_CALL_RANGE)
        if self.codef_mode not in {"mock", "sandbox", "demo", "live"}:
            raise ValueError("CODEF_MODE must be mock, sandbox, demo, or live")
        if self.codef_mode != "mock" and not all((self.codef_client_id, self.codef_client_secret, self.codef_public_key)):
            raise ValueError("CODEF_CLIENT_ID, CODEF_CLIENT_SECRET and CODEF_PUBLIC_KEY must be set")
        endpoint = urlsplit(self.letsur_base_url)
        if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username is not None
                or endpoint.query or endpoint.fragment):
            raise ValueError("LETSUR_BASE_URL must be an HTTPS URL without credentials, query or fragment")
        for name, url in (
            ("BMA_AGENT_URL", self.bma_agent_url),
            ("DEMO_MCP_URL", self.demo_mcp_url),
            ("DEMO_BMA_AGENT_URL", self.demo_bma_agent_url),
        ):
            if not url:
                continue
            endpoint = urlsplit(url)
            local_host = endpoint.hostname in {"127.0.0.1", "localhost", "::1"}
            allowed_schemes = {"http", "https"} if local_host and not (self.public_origin or self.secure_cookie) else {"https"}
            if (endpoint.scheme not in allowed_schemes or not endpoint.hostname or endpoint.username is not None
                    or endpoint.query or endpoint.fragment):
                raise ValueError(f"{name} must be a valid HTTPS URL without credentials, query or fragment")
        if bool(self.demo_account_email) != bool(self.demo_account_password):
            raise ValueError("DEMO_ACCOUNT_EMAIL and DEMO_ACCOUNT_PASSWORD must be set together")
        if self.demo_account_email:
            from fastapi import HTTPException

            from .groups import _INVITE_ALPHABET
            from .identity import normalize_email

            try:
                normalize_email(self.demo_account_email)
            except HTTPException:
                raise ValueError("DEMO_ACCOUNT_EMAIL must be a valid email address") from None
            if not 1 <= len(self.demo_account_password) <= 1024:
                raise ValueError("DEMO_ACCOUNT_PASSWORD must be between 1 and 1024 characters")
            if not 1 <= len(self.demo_account_name) <= 80:
                raise ValueError("DEMO_ACCOUNT_NAME must be between 1 and 80 characters")
            invite = "".join(self.demo_invite_code.replace("-", "").split())
            if (
                len(invite) != 8
                or not invite.isascii()
                or any(letter not in _INVITE_ALPHABET for letter in invite.upper())
            ):
                raise ValueError("DEMO_INVITE_CODE must contain eight valid invite code characters")

    def cipher(self) -> Fernet:
        if self.encryption_key:
            return Fernet(self.encryption_key.strip().encode("ascii"))
        key_path = Path(self.db_path).with_suffix(".key")
        if not key_path.exists():
            with tempfile.NamedTemporaryFile(dir=key_path.parent, prefix=".ledger-key-") as candidate:
                candidate.write(Fernet.generate_key())
                candidate.flush()
                os.fsync(candidate.fileno())
                try:
                    os.link(candidate.name, key_path)
                except FileExistsError:
                    pass
        return Fernet(key_path.read_bytes().strip())
