"""Monthly analytics and transaction pages over the same ledger rows."""

from calendar import monthrange
from collections import defaultdict
from datetime import date, timedelta
import sqlite3
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import AliasChoices, BaseModel, Field, ValidationError, field_validator

from .db import Database
from .groups import RecordId, _membership
from .identity import require_web_session
from .issuers import issuer_display_name


router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])
_KST = ZoneInfo("Asia/Seoul")
DateRange = tuple[date, date]
Totals = dict[str, dict]


class DashboardQuery(BaseModel):
    month: str | None = Field(default=None, pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")
    q: str = Field(default="", max_length=150)
    major_id: str | None = Field(default=None, max_length=32)
    minor_id: str | None = Field(
        default=None, max_length=32,
        description="소분류 ID. unspecified는 대분류가 있고 소분류가 없는 거래에 해당합니다.",
    )
    card_id: int | None = Field(
        default=None, ge=1, le=2**63 - 1,
        description="가계부 응답의 cards에 포함된 카드 ID. 생략 시 조회 범위는 전체 카드입니다.",
    )
    date_filter: date | None = Field(
        default=None, validation_alias=AliasChoices("date", "day"), serialization_alias="date",
    )
    limit: int = Field(default=100, ge=1, le=200)
    offset: int = Field(default=0, ge=0)

    @field_validator("date_filter", mode="before")
    @classmethod
    def _iso_date(cls, value):
        if isinstance(value, str):
            parsed = date.fromisoformat(value)
            if parsed.isoformat() != value:
                raise ValueError("Date must use YYYY-MM-DD.")
            return parsed
        return value


class GroupDashboardQuery(DashboardQuery):
    member_id: int | None = Field(
        default=None, ge=1, le=2**63 - 1,
        description="가계부 응답의 members에 포함된 구성원 ID. 생략 시 조회 범위는 전체 구성원입니다.",
    )


def _validated_query(
    month, q, major_id, minor_id, card_id, date_filter, limit, offset, member_id=None,
) -> DashboardQuery:
    fields = dict(
        month=month, q=q, major_id=major_id, minor_id=minor_id, card_id=card_id,
        date=date_filter, limit=limit, offset=offset,
    )
    try:
        if member_id is None:
            return DashboardQuery(**fields)
        return GroupDashboardQuery(**fields, member_id=member_id)
    except ValidationError:
        raise HTTPException(422, "조회 조건을 확인해 주세요.") from None


def _month_end(first: date) -> date:
    return first.replace(day=monthrange(first.year, first.month)[1])


def _periods(query: DashboardQuery, today: date) -> tuple[date, DateRange | None, DateRange | None]:
    try:
        month_start = date.fromisoformat(f"{query.month}-01") if query.month else (query.date_filter or today).replace(day=1)
    except ValueError:
        raise HTTPException(422, "조회 월을 확인해 주세요.") from None
    month_end = _month_end(month_start)
    start = max(month_start, query.date_filter or month_start)
    end = min(month_end, today, query.date_filter or month_end)
    if start > end:
        return month_start, None, None

    comparison = None
    if month_start != date.min:
        previous_end = month_start - timedelta(days=1)
        if start == month_start and end == month_end and month_start < today.replace(day=1):
            comparison = (previous_end.replace(day=1), previous_end)
        elif start.day <= previous_end.day:
            comparison = (
                previous_end.replace(day=start.day),
                previous_end.replace(day=min(end.day, previous_end.day)),
            )
    return month_start, (start, end), comparison


def _range_json(span: DateRange | None) -> dict:
    if span is None:
        return {"from": None, "to": None}
    return {"from": span[0].isoformat(), "to": span[1].isoformat()}


def _query_rows(
    connection: sqlite3.Connection, mode: str, user_id: int, group_id: int | None,
    query: DashboardQuery, period: DateRange, comparison: DateRange | None,
):
    conditions = ["c.mode = ?", "t.occurred_on BETWEEN ? AND ?"]
    params = [mode, (comparison or period)[0].isoformat(), period[1].isoformat()]
    if group_id is None:
        source = "transactions AS t"
        conditions.extend(("t.user_id = ?", "(c.registered = 1 OR c.unregistered_at IS NOT NULL)"))
        params.append(user_id)
    else:
        source = "group_members AS m CROSS JOIN transactions AS t ON t.user_id = m.user_id"
        conditions.append("m.group_id = ?")
        params.append(group_id)

    if comparison:
        conditions.append("(t.occurred_on <= ? OR t.occurred_on >= ?)")
        params.extend((comparison[1].isoformat(), period[0].isoformat()))
    if query.major_id == "unclassified":
        conditions.append("tc.major_id IS NULL")
    elif query.major_id is not None:
        conditions.append("tc.major_id = ?")
        params.append(query.major_id)
    if query.minor_id == "unspecified":
        conditions.append("tc.major_id IS NOT NULL AND tc.minor_id IS NULL")
    elif query.minor_id is not None:
        conditions.append("tc.minor_id = ?")
        params.append(query.minor_id)
    if query.card_id is not None:
        conditions.append("t.card_id = ?")
        params.append(query.card_id)
    member_id = getattr(query, "member_id", None)
    if group_id is not None and member_id is not None:
        conditions.append("t.user_id = ?")
        params.append(member_id)

    return connection.execute(
        f"""SELECT t.id, t.occurred_on, t.occurred_at, t.merchant, t.currency,
                   t.amount_minor, t.net_minor, t.status, t.kind, t.net_estimated,
                   t.original_currency, t.original_amount_minor, t.fx_rate, t.fx_rate_date,
                   t.fx_source, t.entry_source,
                   t.card_id, c.label AS card_name, c.issuer, tc.major_id, tc.minor_id,
                   COALESCE(tc.source, 'none') AS category_source,
                   CASE WHEN tc.reason_code = 'unclassified_confirmed' THEN 'unclassified'
                        ELSE COALESCE(tc.state, 'pending') END AS category_state,
                   t.user_id AS owner_id, u.name AS owner_name
            FROM {source}
            CROSS JOIN cards AS c ON c.id = t.card_id AND c.user_id = t.user_id
            JOIN users AS u ON u.id = t.user_id
            LEFT JOIN transaction_categories AS tc ON tc.transaction_id = t.id
            WHERE {' AND '.join(conditions)}
            ORDER BY t.occurred_on DESC, t.occurred_at DESC, t.id DESC""",
        params,
    )


def _count(totals: Totals, row: sqlite3.Row) -> None:
    currency = row["currency"]
    tally = totals.setdefault(currency, {"currency": currency, "net_minor": 0, "estimated_count": 0, "count": 0})
    tally["net_minor"] += row["net_minor"]
    tally["estimated_count"] += row["net_estimated"]
    tally["count"] += 1


def _sorted_totals(totals: Totals) -> list[dict]:
    return [totals[code] for code in sorted(totals)]


def _scope_cards(connection: sqlite3.Connection, mode: str, user_id: int, group_id: int | None) -> list[dict]:
    if group_id is None:
        rows = connection.execute(
            """SELECT c.id, c.label AS name, c.issuer
               FROM cards AS c
               WHERE c.user_id = ? AND c.mode = ? AND (c.registered = 1 OR c.unregistered_at IS NOT NULL)
               ORDER BY c.id""",
            (user_id, mode),
        )
    else:
        # Group ledgers also show historical transactions from cards without registration metadata.
        rows = connection.execute(
            """SELECT c.id, c.label AS name, c.issuer, c.user_id AS owner_id, u.name AS owner_name
               FROM group_members AS m
               JOIN cards AS c ON c.user_id = m.user_id AND c.mode = ?
               JOIN users AS u ON u.id = c.user_id
               WHERE m.group_id = ?
                 AND (c.registered = 1 OR c.unregistered_at IS NOT NULL
                      OR EXISTS (SELECT 1 FROM transactions AS t WHERE t.card_id = c.id))
               ORDER BY (m.role = 'owner') DESC, m.id, c.id""",
            (mode, group_id),
        )
    result = []
    for row in rows:
        card = dict(row)
        card["issuer_name"] = issuer_display_name(card["issuer"])
        result.append(card)
    return result


def _dashboard(
    db: Database, mode: str, user_id: int, today: date, query: DashboardQuery,
    group_id: int | None = None,
) -> dict:
    month, period, comparison = _periods(query, today)
    totals = {}
    previous_totals = {}
    by_day = defaultdict(dict)
    previous_by_day = defaultdict(dict)
    by_category = defaultdict(dict)
    by_member = defaultdict(dict)
    transactions = []
    total = 0
    scope = {}

    with db.read() as connection:
        if group_id is not None:
            membership = _membership(connection, group_id, user_id)
            scope["group"] = {key: membership[key] for key in ("id", "name", "role")}
            scope["members"] = [
                dict(member) for member in connection.execute(
                    """SELECT u.id, u.name, m.role FROM group_members AS m
                       JOIN users AS u ON u.id = m.user_id WHERE m.group_id = ?
                       ORDER BY (m.role = 'owner') DESC, m.id""",
                    (group_id,),
                )
            ]
        cards = _scope_cards(connection, mode, user_id, group_id)
        rows = _query_rows(connection, mode, user_id, group_id, query, period, comparison) if period else ()
        start = period[0].isoformat() if period else ""
        needle = query.q.strip().casefold()
        for row in rows:
            if needle and needle not in row["merchant"].casefold():
                continue
            day = row["occurred_on"]
            if day < start:
                _count(previous_totals, row)
                _count(previous_by_day[day], row)
                continue
            _count(totals, row)
            _count(by_day[day], row)
            _count(by_category[row["major_id"], row["minor_id"]], row)
            if group_id is not None:
                _count(by_member[row["owner_id"]], row)
            if query.offset <= total < query.offset + query.limit:
                transaction = dict(row)
                transaction["issuer_name"] = issuer_display_name(row["issuer"])
                transaction["net_estimated"] = bool(row["net_estimated"])
                if not row["original_currency"]:
                    for key in ("original_currency", "original_amount_minor", "fx_rate", "fx_rate_date", "fx_source"):
                        del transaction[key]
                if row["entry_source"] == "sync":
                    del transaction["entry_source"]
                if group_id is None:
                    del transaction["owner_id"], transaction["owner_name"]
                transactions.append(transaction)
            total += 1

    for member in scope.get("members", ()):
        member["totals"] = _sorted_totals(by_member[member["id"]])
        member["transaction_count"] = sum(tally["count"] for tally in member["totals"])
    calendar_dates = (month.replace(day=n).isoformat() for n in range(1, _month_end(month).day + 1))
    categories = sorted(by_category, key=lambda key: (key[0] or "", key[1] or ""))
    return {
        **scope,
        "month": month.isoformat()[:7],
        "today": today.isoformat(),
        "period": _range_json(period),
        "comparison_period": _range_json(comparison),
        "totals": _sorted_totals(totals),
        "previous_totals": _sorted_totals(previous_totals),
        "daily": [{"date": day, "totals": _sorted_totals(by_day[day])} for day in calendar_dates],
        "comparison_daily": [
            {"date": day, "totals": _sorted_totals(previous_by_day[day])}
            for day in sorted(previous_by_day)
        ],
        "categories": [
            {"major_id": major, "minor_id": minor, "totals": _sorted_totals(by_category[major, minor])}
            for major, minor in categories
        ],
        "cards": cards,
        "transactions": transactions,
        "total": total,
        "limit": query.limit,
        "offset": query.offset,
    }


def get_personal_dashboard(
    db: Database, mode: str, user_id: int, today: date, *,
    month=None, q="", major_id=None, minor_id=None, card_id=None, date_filter=None, limit=100, offset=0,
) -> dict:
    query = _validated_query(month, q, major_id, minor_id, card_id, date_filter, limit, offset)
    return _dashboard(db, mode, user_id, today, query)


def get_group_dashboard(
    db: Database, mode: str, user_id: int, group_id: int, today: date, *,
    month=None, q="", major_id=None, minor_id=None, card_id=None, date_filter=None, limit=100, offset=0,
    member_id=None,
) -> dict:
    query = _validated_query(month, q, major_id, minor_id, card_id, date_filter, limit, offset, member_id)
    return _dashboard(db, mode, user_id, today, query, group_id)


@router.get("/personal")
def personal_dashboard(
    request: Request, query: Annotated[DashboardQuery, Query()], session=Depends(require_web_session),
) -> dict:
    proxy, user = session
    if proxy is not None:
        arguments = query.model_dump(mode="json", by_alias=True, exclude_none=True)
        return proxy.call_tool(request, "dashboard_personal", arguments)
    state = request.app.state
    service = state.card_service
    today = service.clock().astimezone(_KST).date()
    return get_personal_dashboard(state.db, service.mode_for_user(user["id"]), user["id"], today, **query.model_dump())


@router.get("/groups/{group_id}")
def group_dashboard(
    group_id: RecordId, request: Request, query: Annotated[GroupDashboardQuery, Query()],
    session=Depends(require_web_session),
) -> dict:
    proxy, user = session
    if proxy is not None:
        return proxy.group_dashboard(request, group_id, query)
    state = request.app.state
    service = state.card_service
    today = service.clock().astimezone(_KST).date()
    return get_group_dashboard(state.db, service.mode_for_user(user["id"]), user["id"], group_id, today, **query.model_dump())
