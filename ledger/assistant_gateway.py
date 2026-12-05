"""Server-side client shared by the ledger's Letsur assistants."""
from dataclasses import dataclass, field

import httpx

from .config import Settings


class GatewayError(Exception):
    def __init__(self, message: str, *, retryable: bool = True):
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class LetsurGateway:
    base_url: str
    model: str
    api_key: str = field(repr=False)

    @classmethod
    def from_settings(cls, settings: Settings) -> "LetsurGateway":
        return cls(settings.letsur_base_url.rstrip("/"), settings.letsur_model, settings.letsur_api_key)

    @property
    def available(self) -> bool:
        return bool(self.api_key and self.model)

    def complete(self, messages: list[dict], *, tools: list[dict] | None = None) -> dict:
        if not self.available:
            raise GatewayError("The assistant is not configured", retryable=False)
        payload = {
            "model": self.model, "messages": messages, "max_tokens": 1200,
            "response_format": {"type": "json_object"},
        }
        if tools:
            payload.update(tools=tools, tool_choice="auto")
        try:
            response = httpx.post(
                f"{self.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                json=payload, timeout=12.0, follow_redirects=False,
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as exc:
            retryable = exc.response.status_code in {408, 429, 500, 502, 503, 504}
            raise GatewayError("The assistant request was rejected", retryable=retryable) from None
        except httpx.HTTPError:
            raise GatewayError("The assistant service could not be reached") from None

        try:
            choice = response.json()["choices"][0]
            if choice.get("finish_reason") in {"length", "content_filter"}:
                raise ValueError
            message = choice["message"]
            content = message.get("content")
            calls = message.get("tool_calls")
            if calls is None:
                calls = []
            if ((content is not None and not isinstance(content, str)) or not isinstance(calls, list)
                    or not (content or calls)):
                raise ValueError
            return {"content": content, "tool_calls": calls}
        except (AttributeError, KeyError, IndexError, TypeError, ValueError):
            raise GatewayError("The assistant response was invalid", retryable=False) from None
