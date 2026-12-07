"""Historical payment-date foreign exchange conversion into KRW with SQLite caching."""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal, InvalidOperation, Overflow, ROUND_HALF_UP
import logging
import re
import time

import httpx

from .codef import Approval, _THREE_DECIMAL, _ZERO_DECIMAL
from .db import Database


_LOGGER = logging.getLogger(__name__)
_CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
_FRANKFURTER_BASE = "https://api.frankfurter.dev/v1"
_FALLBACK_BASE = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@"
_MAX_LOOKBACK_DAYS = 7
_MAX_KRW_MINOR = 2**62 - 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS fx_rates (
    currency TEXT NOT NULL,
    requested_date TEXT NOT NULL,
    rate_date TEXT NOT NULL,
    rate REAL NOT NULL,
    source TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (currency, requested_date)
);
"""


class FxError(Exception):
    pass


@dataclass(frozen=True)
class FxQuote:
    currency: str
    requested_date: str
    rate_date: str
    rate: Decimal
    source: str


def currency_places(currency: str) -> int:
    code = currency.strip().upper()
    if code in _ZERO_DECIMAL:
        return 0
    if code in _THREE_DECIMAL:
        return 3
    if code in {"CLF", "UYW"}:
        return 4
    return 2


def to_krw_minor(amount_minor: int, currency: str, rate: Decimal) -> int:
    """Convert an integer minor-unit amount in `currency` to integer KRW using `rate`."""
    places = currency_places(currency)
    try:
        major_amount = Decimal(amount_minor).scaleb(-places)
        converted = (major_amount * rate).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
        if not converted.is_finite():
            raise FxError("환산 금액이 유효한 범위를 벗어났어요.")
        result = int(converted)
    except (InvalidOperation, Overflow, ValueError):
        raise FxError("환산 금액이 유효한 범위를 벗어났어요.") from None
    if abs(result) > _MAX_KRW_MINOR:
        raise FxError("환산 금액이 허용 범위를 초과했어요.")
    return result


class FxService:
    def __init__(
        self,
        db: Database,
        *,
        timeout: float = 10.0,
        transport: httpx.BaseTransport | None = None,
        enabled: bool = True,
    ):
        self.db = db
        self.timeout = timeout
        self._transport = transport
        self.enabled = enabled

    def get_rate(self, currency: str, on: date) -> FxQuote:
        code = currency.strip().upper()
        if not _CURRENCY_RE.fullmatch(code):
            raise FxError(f"지원하지 않는 통화 코드예요: {currency}")
        req_iso = on.isoformat()
        if code == "KRW":
            return FxQuote("KRW", req_iso, req_iso, Decimal("1"), "native")

        with self.db.read() as connection:
            cached = connection.execute(
                "SELECT rate_date, rate, source FROM fx_rates WHERE currency = ? AND requested_date = ?",
                (code, req_iso),
            ).fetchone()
        if cached is not None:
            return FxQuote(code, req_iso, cached["rate_date"], Decimal(str(cached["rate"])), cached["source"])

        if not self.enabled:
            raise FxError("환율 조회가 비활성화되어 있어요.")

        quote = self._fetch_remote_rate(code, on)
        # Only cache permanently once the requested date has closed or matched exact publication date,
        # so an early same-day lookup before ECB publication doesn't freeze yesterday's quote forever.
        today_utc = datetime.now(UTC).date()
        if on < today_utc or quote.rate_date == req_iso:
            with self.db.write() as connection:
                connection.execute(
                    """INSERT INTO fx_rates(currency, requested_date, rate_date, rate, source, fetched_at)
                       VALUES (?, ?, ?, ?, ?, ?)
                       ON CONFLICT(currency, requested_date) DO UPDATE SET
                           rate_date = excluded.rate_date,
                           rate = excluded.rate,
                           source = excluded.source,
                           fetched_at = excluded.fetched_at""",
                    (code, req_iso, quote.rate_date, float(quote.rate), quote.source, datetime.now(UTC).isoformat()),
                )
        return quote

    def _fetch_remote_rate(self, code: str, on: date) -> FxQuote:
        req_iso = on.isoformat()
        with httpx.Client(timeout=self.timeout, transport=self._transport, follow_redirects=False) as client:
            quote = self._fetch_frankfurter(client, code, on, req_iso)
            if quote is not None:
                return quote
            quote = self._fetch_currency_api(client, code, on, req_iso)
            if quote is not None:
                return quote
        raise FxError(f"{req_iso} 기준 {code}→KRW 환율을 조회하지 못했어요.")

    def _fetch_frankfurter(self, client: httpx.Client, code: str, on: date, req_iso: str) -> FxQuote | None:
        try:
            resp = client.get(f"{_FRANKFURTER_BASE}/{req_iso}", params={"base": code, "symbols": "KRW"})
        except httpx.HTTPError:
            return None
        if resp.status_code != 200:
            return None
        try:
            payload = resp.json()
            raw_rate = payload.get("rates", {}).get("KRW")
            rate_date = str(payload.get("date") or req_iso)
            parsed_date = date.fromisoformat(rate_date)
            age = (on - parsed_date).days
            if age < 0 or age > _MAX_LOOKBACK_DAYS:
                return None
            rate = Decimal(str(raw_rate))
            if not rate.is_finite() or rate <= 0:
                return None
            return FxQuote(code, req_iso, rate_date, rate, "frankfurter")
        except (ValueError, InvalidOperation, AttributeError):
            return None

    def _fetch_currency_api(self, client: httpx.Client, code: str, on: date, req_iso: str) -> FxQuote | None:
        lower = code.lower()
        for offset in range(_MAX_LOOKBACK_DAYS + 1):
            day = (on - timedelta(days=offset)).isoformat()
            try:
                resp = client.get(f"{_FALLBACK_BASE}{day}/v1/currencies/{lower}.min.json")
            except httpx.HTTPError:
                return None
            if resp.status_code != 200:
                continue
            try:
                payload = resp.json()
                raw_rate = payload.get(lower, {}).get("krw")
                rate_date = str(payload.get("date") or day)
                rate = Decimal(str(raw_rate))
                if not rate.is_finite() or rate <= 0:
                    continue
                return FxQuote(code, req_iso, rate_date, rate, "currency_api")
            except (ValueError, InvalidOperation, AttributeError):
                continue
        return None

    def convert_approval(self, approval: Approval) -> Approval:
        if approval.currency == "KRW":
            return approval
        try:
            quote = self.get_rate(approval.currency, approval.on)
            krw_amount = to_krw_minor(approval.amount_minor, approval.currency, quote.rate)
            krw_net = to_krw_minor(approval.net_minor, approval.currency, quote.rate)
        except FxError:
            _LOGGER.warning("FX rate lookup failed for %s on %s; keeping original currency.", approval.currency, approval.on)
            return approval
        return replace(
            approval,
            currency="KRW",
            amount_minor=krw_amount,
            net_minor=krw_net,
            original_currency=approval.original_currency or approval.currency,
            original_amount_minor=(
                approval.original_amount_minor
                if approval.original_amount_minor is not None
                else approval.amount_minor
            ),
            fx_rate=float(quote.rate),
            fx_rate_date=quote.rate_date,
            fx_source=quote.source,
        )

    def convert_approvals(self, approvals: list[Approval], *, max_batch_seconds: float = 15.0) -> list[Approval]:
        deadline = time.monotonic() + max_batch_seconds
        failed_pairs: set[tuple[str, date]] = set()
        result: list[Approval] = []
        for item in approvals:
            if item.currency == "KRW":
                result.append(item)
                continue
            key = (item.currency, item.on)
            if key in failed_pairs or time.monotonic() >= deadline:
                result.append(item)
                continue
            converted = self.convert_approval(item)
            if converted.currency != "KRW":
                failed_pairs.add(key)
            result.append(converted)
        return result

    def backfill_foreign_transactions(self) -> int:
        """Convert pre-existing non-KRW transaction rows into KRW safely with optimistic concurrency."""
        with self.db.read() as connection:
            columns = {row["name"] for row in connection.execute("PRAGMA table_info(transactions)")}
            if "original_currency" not in columns:
                return 0
            rows = connection.execute(
                """SELECT id, occurred_on, currency, amount_minor, net_minor, snapshot_net,
                          status, snapshot_status
                   FROM transactions
                   WHERE currency != 'KRW'"""
            ).fetchall()
        updated = 0
        for row in rows:
            try:
                day = date.fromisoformat(row["occurred_on"])
                quote = self.get_rate(row["currency"], day)
                krw_amount = to_krw_minor(row["amount_minor"], row["currency"], quote.rate)
                krw_net = to_krw_minor(row["net_minor"], row["currency"], quote.rate)
                krw_snapshot = to_krw_minor(row["snapshot_net"], row["currency"], quote.rate)
            except (ValueError, FxError):
                continue
            with self.db.write() as connection:
                cur = connection.execute(
                    """UPDATE transactions
                       SET currency = 'KRW',
                           amount_minor = ?,
                           net_minor = ?,
                           snapshot_net = ?,
                           original_currency = COALESCE(original_currency, ?),
                           original_amount_minor = COALESCE(original_amount_minor, ?),
                           fx_rate = ?,
                           fx_rate_date = ?,
                           fx_source = ?
                       WHERE id = ? AND currency = ? AND amount_minor = ? AND net_minor = ?
                         AND snapshot_net = ? AND status = ? AND snapshot_status = ?""",
                    (
                        krw_amount, krw_net, krw_snapshot,
                        row["currency"], row["amount_minor"],
                        float(quote.rate), quote.rate_date, quote.source,
                        row["id"], row["currency"], row["amount_minor"], row["net_minor"],
                        row["snapshot_net"], row["status"], row["snapshot_status"],
                    ),
                )
                if cur.rowcount:
                    # Also convert any linked foreign reversals in the same write transaction at the same rate
                    revs = connection.execute(
                        """SELECT card_id, fingerprint, occurrence, currency, amount_minor, net_minor
                           FROM card_reversals
                           WHERE transaction_id = ? AND currency = ?""",
                        (row["id"], row["currency"]),
                    ).fetchall()
                    for rev in revs:
                        try:
                            rev_amt = to_krw_minor(rev["amount_minor"], rev["currency"], quote.rate)
                            rev_net = to_krw_minor(rev["net_minor"], rev["currency"], quote.rate)
                        except FxError:
                            continue
                        connection.execute(
                            """UPDATE card_reversals
                               SET currency = 'KRW',
                                   amount_minor = ?,
                                   net_minor = ?,
                                   original_currency = COALESCE(original_currency, ?),
                                   original_amount_minor = COALESCE(original_amount_minor, ?),
                                   original_net_minor = COALESCE(original_net_minor, ?)
                               WHERE card_id = ? AND fingerprint = ? AND occurrence = ?""",
                            (
                                rev_amt, rev_net, rev["currency"], rev["amount_minor"], rev["net_minor"],
                                rev["card_id"], rev["fingerprint"], rev["occurrence"],
                            ),
                        )
                    updated += 1
        return updated
