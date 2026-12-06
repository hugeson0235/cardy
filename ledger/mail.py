"""Transactional email with SMTP, a private development mailbox, or disabled delivery."""
from dataclasses import dataclass
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import formatdate, make_msgid
from pathlib import Path
import os
import smtplib
import ssl
from tempfile import NamedTemporaryFile
import uuid

from fastapi import Request

from .config import Settings


class DisabledMailer:
    def deliver(self, message: EmailMessage) -> str:
        return "unavailable"


@dataclass(frozen=True)
class FileMailbox:
    directory: Path

    def deliver(self, message: EmailMessage) -> str:
        try:
            self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            with NamedTemporaryFile(dir=self.directory, prefix=".message-", delete=False) as handle:
                temporary_file = Path(handle.name)
                try:
                    handle.write(message.as_bytes(policy=SMTP))
                    handle.flush()
                    os.replace(temporary_file, self.directory / f"{uuid.uuid4().hex}.eml")
                finally:
                    temporary_file.unlink(missing_ok=True)
        except OSError:
            return "failed"
        return "sent"


@dataclass(frozen=True)
class SmtpMailer:
    settings: Settings

    def deliver(self, message: EmailMessage) -> str:
        settings = self.settings
        tls = ssl.create_default_context()
        try:
            if settings.smtp_security == "ssl":
                server = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=10, context=tls)
            else:
                server = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)
            with server:
                if settings.smtp_security == "starttls":
                    server.ehlo()
                    server.starttls(context=tls)
                    server.ehlo()
                if settings.smtp_username:
                    server.login(settings.smtp_username, settings.smtp_password)
                if server.send_message(message):
                    return "failed"
        except (OSError, smtplib.SMTPException, ValueError):
            return "failed"
        return "sent"


def create_mailer(settings: Settings):
    if settings.mail_mode == "smtp":
        return SmtpMailer(settings)
    if settings.mail_mode == "mailbox":
        path = Path(settings.mail_test_directory) if settings.mail_test_directory else Path(settings.db_path).with_suffix(".mailbox")
        return FileMailbox(path)
    return DisabledMailer()


def _link(request: Request, fragment: str) -> str:
    origin = request.app.state.settings.public_origin.rstrip("/") or f"{request.url.scheme}://{request.url.netloc}"
    prefix = request.scope.get("root_path", "").rstrip("/")
    return f"{origin}{prefix}/#{fragment}"


def _send(request: Request, recipient: str, subject: str, body: str) -> str:
    message = EmailMessage()
    try:
        message["From"] = request.app.state.settings.mail_from or "cardy@localhost.invalid"
        senders = message["From"].addresses
        if len(senders) != 1 or not senders[0].username or not senders[0].domain:
            return "failed"
        message["To"] = recipient
        message["Subject"] = subject
        message["Date"] = formatdate(usegmt=True)
        message["Message-ID"] = make_msgid(domain=senders[0].domain)
        message.set_content(body, cte="quoted-printable")
    except ValueError:
        return "failed"
    return request.app.state.mailer.deliver(message)


def verification_email(request: Request, email: str, token: str, invite_token: str | None = None) -> str:
    fragment = f"/verify/{token}" + (f"?invite={invite_token}" if invite_token else "")
    return _send(request, email, "[Cardy] 이메일 주소를 인증해 주세요", (
        "Cardy에 가입해 주셔서 고마워요. 아래 링크를 열고 가입한 계정으로 로그인하면 이메일 인증이 완료돼요.\n\n"
        f"{_link(request, fragment)}\n\n"
        "링크는 24시간 동안 한 번 사용할 수 있어요. 가입을 요청하지 않았다면 이 메일을 무시해 주세요.\n"
    ))


def password_reset_email(request: Request, email: str, token: str) -> str:
    return _send(request, email, "[Cardy] 비밀번호 재설정", (
        "아래 링크에서 Cardy의 새 비밀번호를 설정할 수 있어요.\n\n"
        f"{_link(request, f'/reset/{token}')}\n\n"
        "링크는 30분 동안 한 번 사용할 수 있어요. 재설정을 요청하지 않았다면 이 메일을 무시해 주세요.\n"
    ))


def support_email(request: Request, reference: str, reply_email: str, body: str) -> str:
    return _send(request, request.app.state.settings.support_email, f"[Cardy 문의] {reference}",
                 f"답변 받을 이메일: {reply_email}\n\n{body}\n")


def invitation_email(request: Request, email: str, token: str, group: str, inviter: str) -> str:
    return _send(request, email, "[Cardy] 그룹 장부에 초대받았어요", (
        f"{inviter} 님이 Cardy 그룹 ‘{group}’에 초대했어요.\n"
        "아래 링크에서 이 메일을 받은 주소로 로그인하거나 가입하고, 이메일 인증을 마치면 참여할 수 있어요.\n\n"
        f"{_link(request, f'/invite/{token}')}\n\n"
        "초대 링크는 7일 동안 한 번 사용할 수 있어요.\n"
    ))
