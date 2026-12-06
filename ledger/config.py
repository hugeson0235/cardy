from dataclasses import dataclass, field
import os
from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from cryptography.fernet import Fernet
from dotenv import load_dotenv


LETSUR_BASE_URL = "https://gw.letsur.ai/v1"


def _flag(name: str, default: bool) -> bool:
    value = os.getenv(name, "").strip().lower()
    if not value:
        return default
    if value not in {"1", "0", "true", "false"}:
        raise ValueError(f"{name} must be true or false")
    return value in {"1", "true"}


def _number(name: str, default: int, minimum: int, maximum: int) -> int:
    value = int(os.getenv(name) or default)
    if not minimum <= value <= maximum:
        raise ValueError(f"{name} must be between {minimum} and {maximum}")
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
    mail_mode: str = "mailbox"
    mail_from: str = "cardy@localhost.invalid"
    mail_test_directory: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_security: str = "starttls"
    smtp_username: str = ""
    smtp_password: str = field(default="", repr=False)
    support_email: str = ""

    @classmethod
    def from_env(cls):
        load_dotenv(dotenv_path=Path.cwd() / ".env")
        codef_mode = os.getenv("CODEF_MODE", "mock").strip().lower()
        public_origin = os.getenv("PUBLIC_ORIGIN", "").rstrip("/")
        secure = _flag("SESSION_COOKIE_SECURE", False)
        default_mail_mode = "mailbox" if codef_mode == "mock" and not (public_origin or secure) else "disabled"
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
            mail_mode=os.getenv("MAIL_MODE", "").strip().lower() or default_mail_mode,
            mail_from=os.getenv("MAIL_FROM", "cardy@localhost.invalid").strip(),
            mail_test_directory=os.getenv("MAIL_TEST_DIRECTORY", "").strip(),
            smtp_host=os.getenv("SMTP_HOST", "").strip(),
            smtp_port=_number("SMTP_PORT", 587, 1, 65535),
            smtp_security=os.getenv("SMTP_SECURITY", "starttls").strip().lower(),
            smtp_username=os.getenv("SMTP_USERNAME", "").strip(),
            smtp_password=os.getenv("SMTP_PASSWORD", ""),
            support_email=(os.getenv("CARDY_SUPPORT_EMAIL", "").strip() or os.getenv("CARDNOTE_SUPPORT_EMAIL", "").strip()),
        )

    def validate(self) -> None:
        if self.codef_mode not in {"mock", "sandbox", "demo", "live"}:
            raise ValueError("CODEF_MODE must be mock, sandbox, demo, or live")
        if self.codef_mode != "mock" and not all((self.codef_client_id, self.codef_client_secret, self.codef_public_key)):
            raise ValueError("CODEF_CLIENT_ID, CODEF_CLIENT_SECRET and CODEF_PUBLIC_KEY must be set")
        endpoint = urlsplit(self.letsur_base_url)
        if (endpoint.scheme != "https" or not endpoint.hostname or endpoint.username is not None
                or endpoint.query or endpoint.fragment):
            raise ValueError("LETSUR_BASE_URL must be an HTTPS URL without credentials, query or fragment")
        if self.mail_mode not in {"disabled", "mailbox", "smtp"}:
            raise ValueError("MAIL_MODE must be disabled, mailbox, or smtp")
        if self.mail_mode == "smtp":
            if self.smtp_security not in {"starttls", "ssl"}:
                raise ValueError("SMTP_SECURITY must be starttls or ssl")
            if not self.smtp_host or not self.mail_from or self.mail_from == "cardy@localhost.invalid":
                raise ValueError("MAIL_FROM and SMTP_HOST are required for SMTP")
            origin = urlsplit(self.public_origin)
            if (origin.scheme not in {"http", "https"} or not origin.hostname or origin.username is not None
                    or origin.path not in {"", "/"} or origin.query or origin.fragment):
                raise ValueError("An absolute PUBLIC_ORIGIN without a path is required for SMTP links")
            if bool(self.smtp_username) != bool(self.smtp_password):
                raise ValueError("Set SMTP_USERNAME and SMTP_PASSWORD together")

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
