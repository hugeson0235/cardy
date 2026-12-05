import { currentMonth } from "./client.js"

const exact = (value, expression) => (expression.test(value || "") ? value : "")
const id = (value) => exact(value, /^[1-9][0-9]{0,15}$/)
const isoDate = (value) => {
  if (!exact(value, /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])-[0-3][0-9]$/)) return ""
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value ? value : ""
}
const categoryId = (value) => exact(value, /^[a-z_]{1,32}$/)
const amount = (value) => exact(value, /^-?[0-9]{1,14}(?:\.[0-9]{1,4})?$/)
const cardIds = (value) => exact(value, /^[1-9][0-9]{0,15}(?:,[1-9][0-9]{0,15}){0,199}$/)

/**
 * Parse and validate ledger query parameters with deterministic precedence rules.
 */
export function ledgerFilters(search, group, fallbackMonth) {
  const params = new URLSearchParams(search ?? "")
  const view = exact(params.get("view"), /^(stats|calendar|transactions)$/) || "stats"
  const start = isoDate(params.get("from"))
  const end = isoDate(params.get("to"))
  const day = view === "stats" ? "" : isoDate(params.get("day"))
  const range = view === "transactions" && !day && start && end && start <= end ? { from: start, to: end } : {}
  const month = day
    ? day.slice(0, 7)
    : exact(params.get("month"), /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/) || range.to?.slice(0, 7) || fallbackMonth || currentMonth()
  const query = (params.get("q") || "").slice(0, 150).trim()
  const personOrCard = id(params.get(group ? "member" : "card"))
  return {
    view,
    month,
    personOrCard,
    cardIds: group || personOrCard ? "" : cardIds(params.get("cards")),
    query,
    searchMonths: params.get("months") === "3" && Boolean(query) && !day && !range.from ? 3 : 1,
    type: exact(params.get("type"), /^(purchase|installment|cash_advance|approved|canceled|partially_canceled)$/),
    currency: exact(params.get("currency"), /^[A-Z]{3}$/),
    offset: Number(exact(params.get("offset"), /^[0-9]{1,8}$/)) || 0,
    amountMin: amount(params.get("min")),
    amountMax: amount(params.get("max")),
    sort: exact(params.get("sort"), /^(oldest|amount_high|amount_low)$/),
    scope: {
      major_id: categoryId(params.get("major")),
      minor_id: categoryId(params.get("minor")),
      ...(day ? { day } : range),
      ...(params.get("review") === "1" ? { review_only: true } : {}),
      ...(params.get("reviewed") === "1" ? { needs_review: true } : {}),
      category_state: exact(params.get("classification"), /^(pending|failed|unidentifiable)$/),
    },
  }
}

/**
 * Serialize normalized ledger filter state into a `URLSearchParams` copy while preserving unrelated params.
 */
export function ledgerQuery(search, group, state) {
  const params = new URLSearchParams(search ?? "")
  const { scope = {} } = state
  const fields = {
    view: state.view === "stats" ? "" : state.view,
    month: state.month,
    [group ? "member" : "card"]: state.personOrCard,
    ...(group ? {} : { cards: state.personOrCard ? "" : state.cardIds }),
    q: state.query,
    months: state.query && state.searchMonths === 3 ? "3" : "",
    type: state.type,
    currency: state.currency,
    offset: state.offset,
    min: state.amountMin,
    max: state.amountMax,
    sort: state.sort,
    day: scope.day,
    from: scope.from,
    to: scope.to,
    major: scope.major_id,
    minor: scope.minor_id,
    review: scope.review_only ? "1" : "",
    reviewed: scope.needs_review ? "1" : "",
    classification: scope.category_state,
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value) params.set(key, String(value))
    else params.delete(key)
  }
  return params
}
