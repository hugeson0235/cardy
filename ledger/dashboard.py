"""Monthly analytics and transactions over the same authorized ledger rows."""
from calendar import monthrange
from collections import defaultdict
import csv
from datetime import date, timedelta
from decimal import Decimal
from functools import lru_cache
from io import StringIO
import json
import re
import sqlite3
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, field_validator

from .categories import MAJOR_NAMES, MINOR_NAMES, _editable_transaction, _merchant_key, category_revision, mark_category_reviewed, retry_category_rows
from .codef import _minor_units
from .filters import KINDS, TRANSACTION_TYPES, matches_filter
from .groups import RecordId, _membership, group_member_names
from .identity import avatar_url, require_user


router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])
_KST = ZoneInfo("Asia/Seoul")
_REVIEW_STATES = {"pending", "review", "unidentifiable", "failed"}
_SORTS = {
    "newest": "t.occurred_on DESC, t.occurred_at DESC, t.id DESC",
    "oldest": "t.occurred_on, t.occurred_at, t.id",
    "amount_high": "t.currency, t.net_minor DESC, t.occurred_on DESC, t.id DESC",
    "amount_low": "t.currency, t.net_minor, t.occurred_on DESC, t.id DESC",
}
_MONEY_INPUT = r"^-?[0-9]{1,14}(?:\.[0-9]{1,4})?$"
_EXACT_AMOUNT = re.compile(
    r"^(?:(?P<leading_sign>-)?(?P<prefix>US\$|JP¥|\$|¥|₩)\s*)?"
    r"(?P<amount>-?\d{1,14}(?:,\d{3})*(?:\.\d{1,4})?)\s*(?P<suffix>원|[A-Z]{3})?$",
    re.IGNORECASE,
)
DateRange = tuple[date, date]
Totals = dict[str, dict]


class DashboardQuery(BaseModel):
    month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    card_id: int | None = Field(default=None, ge=1, le=2**63 - 1)
    card_ids: str | None = Field(default=None, max_length=4000, pattern=r"^[1-9][0-9]{0,18}(?:,[1-9][0-9]{0,18}){0,199}$")
    member_id: int | None = Field(default=None, ge=1, le=2**63 - 1)
    day: date | None = None
    from_date: date | None = Field(default=None, alias="from")
    to_date: date | None = Field(default=None, alias="to")
    major_id: str | None = Field(default=None, max_length=32)
    minor_id: str | None = Field(default=None, max_length=32)
    category_state: Literal["classified", "pending", "review", "unidentifiable", "failed", "unclassified"] | None = None
    needs_review: bool | None = None
    review_only: bool = False
    review: bool | None = None
    currency: str | None = Field(default=None, pattern=r"^[A-Za-z]{3}$")
    q: str = Field(default="", max_length=150)
    search_months: Literal[1, 3] = 1
    type: str | None = Field(default=None, max_length=32)
    amount_min: str | None = Field(default=None, pattern=_MONEY_INPUT)
    amount_max: str | None = Field(default=None, pattern=_MONEY_INPUT)
    sort: Literal["newest", "oldest", "amount_high", "amount_low"] = "newest"
    limit: int = Field(default=100, ge=1, le=200)
    offset: int = Field(default=0, ge=0)

    @field_validator("search_months", mode="before")
    @classmethod
    def _search_months(cls, value):
        return int(value) if value in ("1", "3") else value

    @field_validator("day", "from_date", "to_date", mode="before")
    @classmethod
    def _iso_date(cls, value):
        if isinstance(value, str):
            parsed = date.fromisoformat(value)
            if parsed.isoformat() != value:
                raise ValueError("Date must use YYYY-MM-DD.")
            return parsed
        return value


def _month_end(first: date) -> date:
    return first.replace(day=monthrange(first.year, first.month)[1])


def _periods(query: DashboardQuery, today: date) -> tuple[date, DateRange | None, DateRange | None]:
    current_month = today.replace(day=1)
    try:
        month_start = date.fromisoformat(f"{query.month}-01") if query.month else (query.day or today).replace(day=1)
    except ValueError:
        raise HTTPException(422, "조회 월을 확인해 주세요.") from None
    if query.day and (query.from_date or query.to_date):
        raise HTTPException(422, "조회 날짜 또는 기간 중 하나를 선택해 주세요.")
    if query.from_date and query.to_date and query.from_date > query.to_date:
        raise HTTPException(422, "조회 시작일은 종료일보다 늦을 수 없습니다.")

    month_end = _month_end(month_start)
    if query.search_months == 3:
        if not query.q.strip() or query.day or query.from_date or query.to_date:
            raise HTTPException(422, "3개월 조회에는 검색어가 필요하며 특정 날짜와 함께 사용할 수 없어요.")
        month_index = (month_start.year - 1) * 12 + month_start.month - 1
        first_year, first_month = divmod(max(0, month_index - 2), 12)
        end = min(month_end, today)
        return month_start, (date(first_year + 1, first_month + 1, 1), end) if month_start <= end else None, None
    if query.from_date and query.to_date:
        start, end = query.from_date, min(today, query.to_date)
    else:
        start = max(month_start, query.day or query.from_date or month_start)
        end = min(month_end, today, query.day or query.to_date or month_end)
    if start > end:
        return month_start, None, None
    if month_start == date.min or not (month_start <= start <= end <= month_end):
        return month_start, (start, end), None

    previous_end = month_start - timedelta(days=1)
    historical_full_month = month_start < current_month and start == month_start and end == month_end
    if historical_full_month:
        previous = (previous_end.replace(day=1), previous_end)
    elif start.day <= previous_end.day:
        previous = (
            previous_end.replace(day=start.day),
            previous_end.replace(day=min(end.day, previous_end.day)),
        )
    else:
        previous = None
    return month_start, (start, end), previous


def _range_json(span: DateRange | None) -> dict:
    if span is None:
        return {"from": None, "to": None}
    start, end = span
    return {"from": start.isoformat(), "to": end.isoformat()}


def _group_members(connection: sqlite3.Connection, group_id: int, mode: str) -> tuple[list[dict], dict[int, dict]]:
    members = []
    filters = {}
    for row in connection.execute(
        """SELECT u.id, u.name, m.role, a.alias, p.version AS avatar_version,
                  CASE WHEN m.filter_mode = ? THEN m.filter_json END AS consent
           FROM group_members AS m JOIN users AS u ON u.id = m.user_id
           LEFT JOIN user_profiles p ON p.user_id = u.id
           LEFT JOIN group_member_aliases a ON a.group_id=m.group_id AND a.user_id=m.user_id
           WHERE m.group_id = ? ORDER BY (m.role = 'owner') DESC, m.id""",
        (mode, group_id),
    ):
        member = dict(row)
        consent = member.pop("consent")
        if consent is not None:
            filters[member["id"]] = json.loads(consent)
        members.append(member)
    names = group_member_names(members)
    for member in members:
        member["display_name"] = names[member["id"]]
    return members, filters


def _query_rows(
    connection: sqlite3.Connection,
    mode: str,
    user_id: int,
    group_id: int | None,
    query: DashboardQuery,
    period: DateRange | None,
    comparison: DateRange | None,
    transaction_id: int | None = None,
):
    if period is None:
        return ()

    conditions = ["c.mode = ?", "(c.registered = 1 OR c.unregistered_at IS NOT NULL)"]
    params = [mode]
    if group_id is None:
        source = "transactions AS t"
        aliases = "NULL"
        private_fields = "n.note, n.tags, c.masked_number AS card_masked_number"
        private_join = "LEFT JOIN transaction_private n ON n.transaction_id = t.id"
        conditions.append("t.user_id = ?")
        params.append(user_id)
    else:
        # SQLite keeps CROSS JOIN order, so a group starts with its membership index.
        source = "group_members AS m CROSS JOIN transactions AS t ON t.user_id = m.user_id"
        aliases = "(SELECT group_concat(a.alias_id) FROM transaction_aliases AS a WHERE a.transaction_id = t.id)"
        private_fields = "NULL AS note, NULL AS tags, NULL AS card_masked_number"
        private_join = ""
        conditions.extend(("m.group_id = ?", "m.filter_mode = ?", "m.filter_json IS NOT NULL"))
        params.extend((group_id, mode))

    if transaction_id is not None:
        conditions.append("t.id = ?")
        params.append(transaction_id)

    # Bound the scan to the requested months, then skip the gap between partial periods.
    conditions.append("t.occurred_on BETWEEN ? AND ?")
    params.extend(((comparison or period)[0].isoformat(), period[1].isoformat()))
    if comparison:
        conditions.append("(t.occurred_on <= ? OR t.occurred_on >= ?)")
        params.extend((comparison[1].isoformat(), period[0].isoformat()))

    for field, value in (
        ("t.card_id", query.card_id),
        ("t.currency", query.currency.upper() if query.currency else None),
        ("tc.minor_id", query.minor_id if query.minor_id != "unspecified" else None),
    ):
        if value is not None:
            conditions.append(f"{field} = ?")
            params.append(value)
    if query.card_ids:
        cards = tuple(dict.fromkeys(map(int, query.card_ids.split(","))))
        if any(card > 2**63 - 1 for card in cards):
            raise HTTPException(422, "카드 번호를 확인해 주세요.")
        placeholders = ",".join("?" for _ in cards)
        conditions.append(f"t.card_id IN ({placeholders})")
        params.extend(cards)
    if query.minor_id == "unspecified":
        conditions.append("tc.major_id IS NOT NULL AND tc.minor_id IS NULL")
    if query.major_id == "unclassified":
        conditions.append("tc.major_id IS NULL")
    elif query.major_id is not None:
        conditions.append("tc.major_id = ?")
        params.append(query.major_id)
    if query.type and query.type != "all":
        field = "t.kind" if query.type in KINDS else "t.status"
        conditions.append(f"{field} = ?")
        params.append(query.type)
    return connection.execute(
        f"""SELECT t.id, t.card_id, c.label AS card_label, c.issuer, t.occurred_on,
                   t.occurred_at, t.merchant, t.currency, t.amount_minor, t.net_minor,
                   t.status, t.kind, t.net_estimated, t.user_id AS owner_id, u.name AS owner_name,
                   p.version AS avatar_version, {aliases} AS alias_ids, {private_fields},
                   EXISTS (SELECT 1 FROM provisional_reversals AS p
                           WHERE p.provisional_id = t.id) AS standalone_reversal,
                   tc.major_id, tc.minor_id, tc.source AS category_source,
                   tc.reason AS category_reason, tc.reason_code AS category_reason_code,
                   tc.reviewed_at AS category_reviewed_at, tc.updated_at AS category_updated_at,
                   COALESCE(tc.needs_review, 0) AS category_needs_review,
                   COALESCE(tc.state, 'pending') AS category_state
            FROM {source}
            CROSS JOIN cards AS c ON c.id = t.card_id AND c.user_id = t.user_id
            JOIN users AS u ON u.id = t.user_id
            LEFT JOIN user_profiles p ON p.user_id = t.user_id
            LEFT JOIN transaction_categories AS tc ON tc.transaction_id = t.id
            {private_join}
            WHERE {' AND '.join(conditions)}
            ORDER BY {_SORTS[query.sort]}""",
        params,
    )


@lru_cache(maxsize=256)
def _currency_scale(currency: str) -> int:
    return _minor_units("1", currency)


def _effective_category(row: sqlite3.Row) -> str:
    return "unclassified" if row["category_reason_code"] == "unclassified_confirmed" else row["category_state"]


def _matching_rows(rows, query: DashboardQuery):
    needle = query.q.strip().casefold()
    money = _EXACT_AMOUNT.fullmatch(needle.upper().replace("−", "-"))
    if money and money["leading_sign"] and money["amount"].startswith("-"):
        money = None
    exact_amount = Decimal(f"{money['leading_sign'] or ''}{money['amount'].replace(',', '')}") if money else None
    symbol = {"US$": "USD", "JP¥": "JPY", "$": "USD", "¥": "JPY", "₩": "KRW", "원": "KRW"}
    currency = symbol.get(money["prefix"]) or symbol.get(money["suffix"], money["suffix"]) if money else None
    minimum = Decimal(query.amount_min) if query.amount_min is not None else None
    maximum = Decimal(query.amount_max) if query.amount_max is not None else None
    review_queue = True if query.review_only else query.review
    if minimum is not None and maximum is not None and minimum > maximum:
        raise HTTPException(422, "최소 금액은 최대 금액보다 작아야 해요.")
    for row in rows:
        state = _effective_category(row)
        review_flag = bool(row["category_needs_review"] or state == "review")
        in_review = review_flag or state in _REVIEW_STATES
        if ((query.category_state is not None and query.category_state != state)
                or (review_queue is not None and review_queue != in_review)
                or (query.needs_review is not None and query.needs_review != review_flag)):
            continue
        if exact_amount is not None or minimum is not None or maximum is not None:
            value = Decimal(row["net_minor"]) / _currency_scale(row["currency"])
            if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
                continue
        if needle:
            matching_amount = exact_amount is not None and value == exact_amount and (not currency or currency == row["currency"])
            labels = (row["merchant"], row["card_label"], row["card_masked_number"],
                      MAJOR_NAMES.get(row["major_id"], "미분류"), MINOR_NAMES.get(row["minor_id"]),
                      row["note"], *(json.loads(row["tags"]) if row["tags"] else ()))
            if not matching_amount and not any(label and needle in label.casefold() for label in labels):
                continue
        yield row, state, review_flag, in_review


def _count(totals: Totals, row: sqlite3.Row) -> None:
    currency = row["currency"]
    tally = totals.setdefault(currency, {"currency": currency, "net_minor": 0, "estimated_count": 0, "count": 0})
    tally["net_minor"] += row["net_minor"]
    tally["estimated_count"] += row["net_estimated"]
    tally["count"] += 1


def _sorted_totals(totals: Totals) -> list[dict]:
    return [totals[code] for code in sorted(totals)]


def _category_changes(current: dict, previous: dict) -> list[dict]:
    changes = []
    for major_id, currency in current.keys() | previous.keys():
        current_minor = current.get((major_id, currency), 0)
        previous_minor = previous.get((major_id, currency), 0)
        if current_minor != previous_minor:
            changes.append({"major_id": major_id, "currency": currency, "current_minor": current_minor,
                            "previous_minor": previous_minor, "delta_minor": current_minor - previous_minor})
    return sorted(changes, key=lambda item: (item["currency"], -abs(item["delta_minor"]), item["major_id"] or ""))


def _member_totals(totals: dict[int, Totals]) -> list[dict]:
    return [{"member_id": member_id, "totals": _sorted_totals(bucket)}
            for member_id, bucket in sorted(totals.items())]


def _matches_member_filter(row: sqlite3.Row, filters: dict[int, dict]) -> bool:
    aliases = [int(value) for value in row["alias_ids"].split(",")] if row["alias_ids"] else []
    return matches_filter(filters.get(row["owner_id"]), {**dict(row), "aliases": aliases})


def _page_row(row: sqlite3.Row, viewer_id: int) -> dict:
    transaction = dict(row)
    transaction.pop("alias_ids")
    transaction.pop("note")
    transaction.pop("tags")
    transaction.pop("category_updated_at")
    reviewed = bool(transaction.pop("category_reviewed_at"))
    category = {
        "major_id": transaction.pop("major_id"),
        "minor_id": transaction.pop("minor_id"),
        "state": _effective_category(row),
        "source": transaction.pop("category_source") or "none",
        "reason": transaction.pop("category_reason"),
        "reason_code": transaction.pop("category_reason_code") or None,
        "needs_review": bool(transaction.pop("category_needs_review")),
        "reviewed": reviewed,
    }
    transaction.pop("category_state")
    if transaction["owner_id"] != viewer_id:
        category["reason"] = None
        category["reason_code"] = None
        category["reviewed"] = False
    if transaction["card_masked_number"] is None:
        transaction.pop("card_masked_number")
    return {
        **transaction,
        "category": category,
        "net_estimated": bool(transaction["net_estimated"]),
        "standalone_reversal": bool(transaction["standalone_reversal"]),
    }


def _build_dashboard(
    connection: sqlite3.Connection, mode: str, user_id: int, today: date,
    query: DashboardQuery, group_id: int | None, *, all_rows: bool = False,
) -> dict:
    if query.type and query.type not in (*TRANSACTION_TYPES, "all"):
        raise HTTPException(422, "거래 유형을 확인해 주세요.")
    if query.review_only and query.review is False:
        raise HTTPException(422, "검토 조건을 확인해 주세요.")
    if query.card_id is not None and query.card_ids is not None:
        raise HTTPException(422, "카드 조회 조건을 확인해 주세요.")
    month_start, period, comparison = _periods(query, today)
    filters = None
    if group_id is None:
        if query.member_id is not None:
            raise HTTPException(422, "그룹 장부에서 구성원을 선택해 주세요.")
        cards = connection.execute(
            """SELECT id, label, issuer, masked_number, registered FROM cards
               WHERE user_id = ? AND mode = ? AND (registered = 1 OR unregistered_at IS NOT NULL)
               ORDER BY registered DESC, id""",
            (user_id, mode),
        )
        scope = {"cards": [dict(card) for card in cards]}
    else:
        membership = _membership(connection, group_id, user_id)
        if query.card_id is not None or query.card_ids is not None:
            raise HTTPException(422, "개인 장부에서 카드를 선택해 주세요.")
        members, filters = _group_members(connection, group_id, mode)
        invalid_member = query.member_id is not None and not any(member["id"] == query.member_id for member in members)
        if invalid_member:
            query = query.model_copy(update={"member_id": None, "offset": 0})
        scope = {
            "group": {key: membership[key] for key in ("id", "name", "role")},
            "members": members,
            "invalid_member": invalid_member,
        }

    totals = {}
    previous_totals = {}
    current_majors = defaultdict(int)
    previous_majors = defaultdict(int)
    by_day = defaultdict(dict)
    previous_by_day = defaultdict(dict)
    day_adjustments = defaultdict(int)
    by_category = defaultdict(dict)
    by_member = defaultdict(dict)
    member_counts = defaultdict(int)
    day_members = defaultdict(lambda: defaultdict(dict))
    category_members = defaultdict(lambda: defaultdict(dict))
    transactions = []
    total = 0
    review_count = 0
    classification = {"pending": 0, "processing": 0, "failed": 0, "unidentifiable": 0, "needs_review": 0}
    month_key = month_start.isoformat()[:7]
    current_start = period[0].isoformat() if period else ""
    rows = _query_rows(connection, mode, user_id, group_id, query, period, comparison)
    for row, state, review_flag, in_review in _matching_rows(rows, query):
        if filters is not None and not _matches_member_filter(row, filters):
            continue
        day = row["occurred_on"]
        if filters is not None and day >= current_start:
            member_counts[row["owner_id"]] += 1
        if query.member_id is not None and row["owner_id"] != query.member_id:
            continue
        major_key = row["major_id"], row["currency"]
        if day < current_start:
            _count(previous_totals, row)
            _count(previous_by_day[day], row)
            previous_majors[major_key] += row["net_minor"]
            continue
        _count(totals, row)
        if comparison:
            current_majors[major_key] += row["net_minor"]
        _count(by_day[day], row)
        if row["status"] != "approved" or row["net_minor"] < 0:
            day_adjustments[day] += 1
        key = row["major_id"], row["minor_id"]
        _count(by_category[key], row)
        if filters is not None:
            owner = row["owner_id"]
            _count(by_member[owner], row)
            _count(day_members[day][owner], row)
            _count(category_members[key][owner], row)
        review_count += in_review
        classification["needs_review"] += review_flag
        if state in ("pending", "failed", "unidentifiable"):
            classification[state] += 1
        if state == "pending" and row["category_reason_code"] != "model_unavailable":
            classification["processing"] += 1
        if all_rows or query.offset <= total < query.offset + query.limit:
            transactions.append(_page_row(row, user_id))
        total += 1

    for member in scope.get("members", ()):
        member["totals"] = _sorted_totals(by_member[member["id"]])
        member["shared_count"] = member_counts[member["id"]]
    if group_id is not None:
        scope["all_members_total"] = sum(member_counts.values())
    calendar_dates = (month_start.replace(day=n).isoformat() for n in range(1, _month_end(month_start).day + 1))
    categories = sorted(by_category.items(), key=lambda item: (item[0][0] or "", item[0][1] or ""))
    return {
        **scope,
        "month": month_key,
        "today": today.isoformat(),
        "period": _range_json(period),
        "comparison_period": _range_json(comparison),
        "totals": _sorted_totals(totals),
        "previous_totals": _sorted_totals(previous_totals),
        "category_changes": _category_changes(current_majors, previous_majors),
        "daily": [{"date": day, "totals": _sorted_totals(by_day[day]),
                   **({"members": _member_totals(day_members[day])} if filters is not None else {})}
                  for day in calendar_dates],
        "calendar_adjustments": dict(day_adjustments),
        "comparison_daily": [{"date": day, "totals": _sorted_totals(bucket)} for day, bucket in sorted(previous_by_day.items())],
        "categories": [{"major_id": major, "minor_id": minor, "totals": _sorted_totals(bucket),
                        **({"members": _member_totals(category_members[major, minor])} if filters is not None else {})}
                       for (major, minor), bucket in categories],
        "review_count": review_count,
        "classification": classification,
        "transactions": transactions,
        "total": total,
        "limit": query.limit,
        "offset": query.offset,
    }


def _dashboard(request: Request, query: DashboardQuery, user_id: int, group_id: int | None = None) -> dict:
    app = request.app
    today = app.state.card_service.clock().astimezone(_KST).date()
    with app.state.db.read() as connection:
        payload = _build_dashboard(connection, app.state.settings.codef_mode, user_id, today, query, group_id)
    for member in payload.get("members", []):
        member["avatar_url"] = avatar_url(request, member["id"], member.pop("avatar_version"))
    names = {member["id"]: member["display_name"] for member in payload.get("members", [])}
    for transaction in payload["transactions"]:
        transaction["avatar_url"] = avatar_url(request, transaction["owner_id"], transaction.pop("avatar_version"))
        if transaction["owner_id"] in names:
            transaction["owner_display_name"] = names[transaction["owner_id"]]
    return payload


@router.get("/personal")
def personal_dashboard(request: Request, query: Annotated[DashboardQuery, Query()], user: dict = Depends(require_user)) -> dict:
    return _dashboard(request, query, user["id"])


def _csv_text(value: str | None) -> str:
    if not value:
        return ""
    if value.lstrip().startswith(("=", "+", "-", "@")) or value.startswith(("\t", "\r", "\n")):
        return "'" + value
    return value


@router.get("/personal/export")
def export_personal_dashboard(request: Request, query: Annotated[DashboardQuery, Query()],
                              user: dict = Depends(require_user)) -> Response:
    app = request.app
    today = app.state.card_service.clock().astimezone(_KST).date()
    with app.state.db.read() as connection:
        report = _build_dashboard(connection, app.state.settings.codef_mode, user["id"], today, query, None, all_rows=True)
    output = StringIO(newline="")
    output.write("\ufeff")
    writer = csv.writer(output)
    writer.writerow(("date", "time", "merchant", "card", "card_masked_number", "category", "subcategory", "currency",
                     "original_minor", "net_minor", "net_estimated", "status", "period_from", "period_to"))
    for row in report["transactions"]:
        category = row["category"]
        writer.writerow((row["occurred_on"], row["occurred_at"], _csv_text(row["merchant"]), _csv_text(row["card_label"]),
                         _csv_text(row.get("card_masked_number")), MAJOR_NAMES.get(category["major_id"], "미분류"),
                         MINOR_NAMES.get(category["minor_id"], ""), row["currency"], row["amount_minor"], row["net_minor"],
                         int(row["net_estimated"]), row["status"], report["period"]["from"], report["period"]["to"]))
    return Response(output.getvalue(), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=cardnote-transactions.csv"})


@router.post("/personal/categories/retry")
def retry_visible_categories(request: Request, query: Annotated[DashboardQuery, Query()],
                             user: dict = Depends(require_user)) -> dict:
    app = request.app
    today = app.state.card_service.clock().astimezone(_KST).date()
    if query.category_state not in (None, "failed"):
        return {"queued": 0}
    query = query.model_copy(update={"category_state": "failed"})
    with app.state.db.write() as connection:
        mode = app.state.settings.codef_mode
        report = _build_dashboard(connection, mode, user["id"], today, query, None, all_rows=True)
        return {"queued": retry_category_rows(connection, [row["id"] for row in report["transactions"]])}


@router.get("/personal/review")
def personal_review_queue(request: Request, query: Annotated[DashboardQuery, Query()],
                          user: dict = Depends(require_user)) -> dict:
    app = request.app
    today = app.state.card_service.clock().astimezone(_KST).date()
    query = query.model_copy(update={"review_only": True})
    with app.state.db.read() as connection:
        report = _build_dashboard(connection, app.state.settings.codef_mode, user["id"], today, query, None, all_rows=True)
    return {"ids": [row["id"] for row in report["transactions"]]}


class ReviewProposal(BaseModel):
    id: int = Field(ge=1, le=2**63 - 1)
    major_id: str = Field(max_length=32)
    minor_id: str | None = Field(max_length=32)


class BatchReview(BaseModel):
    proposals: list[ReviewProposal] = Field(min_length=1, max_length=75)


@router.post("/personal/review")
def confirm_review_batch(body: BatchReview, request: Request, user: dict = Depends(require_user)) -> dict:
    app = request.app
    confirmed = 0
    with app.state.db.write() as connection:
        for proposal in body.proposals:
            try:
                transaction = _editable_transaction(connection, user["id"], app.state.settings.codef_mode, proposal.id)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
                continue
            confirmed += mark_category_reviewed(connection, transaction["id"], proposal.major_id, proposal.minor_id)
    return {"confirmed": confirmed}


@router.get("/groups/{group_id}")
def group_dashboard(
    group_id: RecordId, request: Request, query: Annotated[DashboardQuery, Query()],
    user: dict = Depends(require_user),
) -> dict:
    return _dashboard(request, query, user["id"], group_id)


def _transaction_detail(
    request: Request, user_id: int, transaction_id: int, group_id: int | None = None,
) -> dict:
    app = request.app
    mode = app.state.settings.codef_mode
    with app.state.db.read() as connection:
        filters = None
        names = {}
        if group_id is not None:
            _membership(connection, group_id, user_id)
            members, filters = _group_members(connection, group_id, mode)
            names = {member["id"]: member["display_name"] for member in members}
        record = connection.execute("""SELECT id, occurred_on FROM transactions
                                       WHERE id = COALESCE((SELECT transaction_id FROM transaction_aliases WHERE alias_id = ?), ?)""",
                                    (transaction_id, transaction_id)).fetchone()
        if record:
            day = date.fromisoformat(record["occurred_on"])
            row = _query_rows(connection, mode, user_id, group_id, DashboardQuery(),
                              (day, day), None, record["id"]).fetchone()
            if row is not None and (filters is None or _matches_member_filter(row, filters)):
                detail = _page_row(row, user_id)
                detail["avatar_url"] = avatar_url(request, detail["owner_id"], detail.pop("avatar_version"))
                if detail["owner_id"] == user_id:
                    detail["category"]["revision"] = category_revision(row)
                if detail["owner_id"] in names:
                    detail["owner_display_name"] = names[detail["owner_id"]]
                if group_id is None:
                    detail["private"] = {"note": row["note"] or "", "tags": json.loads(row["tags"]) if row["tags"] else []}
                    rule = connection.execute("""SELECT major_id, minor_id FROM user_merchant_categories
                                                 WHERE user_id=? AND mode=? AND merchant_key=?""",
                                              (user_id, mode, _merchant_key(row["merchant"]))).fetchone()
                    detail["merchant_rule"] = dict(rule) if rule else None
                    detail["reversals"] = [dict(reversal) for reversal in connection.execute(
                        """SELECT occurred_on, occurred_at, net_minor, currency, status, net_estimated
                           FROM card_reversals WHERE transaction_id=? AND card_id=? AND currency=?
                           ORDER BY occurred_on, occurred_at, occurrence""",
                        (row["id"], row["card_id"], row["currency"]),
                    )]
                return {"transaction": detail}
    raise HTTPException(404, "거래를 찾을 수 없어요.")


@router.get("/personal/transactions/{transaction_id}")
def personal_transaction(transaction_id: RecordId, request: Request, user: dict = Depends(require_user)) -> dict:
    return _transaction_detail(request, user["id"], transaction_id)


class PrivateTransactionEdit(BaseModel):
    note: str = Field(default="", max_length=1000)
    tags: list[Annotated[str, Field(min_length=1, max_length=30)]] = Field(default_factory=list, max_length=10)


@router.put("/personal/transactions/{transaction_id}/private")
def edit_private_transaction(transaction_id: RecordId, body: PrivateTransactionEdit, request: Request,
                             user: dict = Depends(require_user)) -> dict:
    with request.app.state.db.write() as connection:
        row = _editable_transaction(connection, user["id"], request.app.state.settings.codef_mode, transaction_id)
        note = body.note.strip()
        tags = list(dict.fromkeys(tag.strip() for tag in body.tags if tag.strip()))
        if note or tags:
            connection.execute("""INSERT INTO transaction_private VALUES (?, ?, ?)
                                  ON CONFLICT(transaction_id) DO UPDATE SET note=excluded.note, tags=excluded.tags""",
                               (row["id"], note, json.dumps(tags, ensure_ascii=False)))
        else:
            connection.execute("DELETE FROM transaction_private WHERE transaction_id=?", (row["id"],))
    return {"private": {"note": note, "tags": tags}}


@router.get("/groups/{group_id}/transactions/{transaction_id}")
def group_transaction(group_id: RecordId, transaction_id: RecordId, request: Request,
                      user: dict = Depends(require_user)) -> dict:
    return _transaction_detail(request, user["id"], transaction_id, group_id)
