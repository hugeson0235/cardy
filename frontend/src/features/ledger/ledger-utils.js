const AMOUNT_PATTERN = /^-?[0-9]{1,14}(?:\.[0-9]{1,4})?$/

/**
 * Return whether `value` is empty or a valid signed decimal with up to 14 integer and 4 fractional digits.
 */
export function isValidDecimalAmount(value) {
  return !value || AMOUNT_PATTERN.test(value)
}

/**
 * Parse a validated signed decimal string (up to 4 fractional digits) into an exact scaled BigInt.
 */
export function parseScaledDecimal(value) {
  const text = String(value).trim()
  const negative = text.startsWith("-")
  const unsigned = negative ? text.slice(1) : text
  const [whole, fraction = ""] = unsigned.split(".")
  const scaled = BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0"))
  return negative && scaled !== 0n ? -scaled : scaled
}

/**
 * Compare two signed decimal strings without IEEE 754 floating-point precision loss.
 */
export function compareSignedDecimal(a, b) {
  const left = parseScaledDecimal(a)
  const right = parseScaledDecimal(b)
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Validate optional minimum/maximum decimal amount bounds and return a Korean validation message or `""`.
 */
export function validateFilterAmounts(minimum, maximum) {
  if (!isValidDecimalAmount(minimum) || !isValidDecimalAmount(maximum)) {
    return "금액은 소수점 아래 네 자리까지 입력할 수 있어요."
  }
  if (minimum && maximum && compareSignedDecimal(minimum, maximum) > 0) {
    return "최소 금액은 최대 금액 이하여야 해요."
  }
  return ""
}

/**
 * Resolve the recovery offset when a page offset falls past `total` (including when `total === 0`), or `null` if valid.
 */
export function resolveOutOfRangeOffset(total, limit, offset) {
  if (total == null || offset <= 0 || offset < total) return null
  if (total <= 0) return 0
  const safeLimit = Math.max(1, limit || 1)
  return Math.floor((total - 1) / safeLimit) * safeLimit
}

/**
 * Build base month and period/transaction API parameter objects while carrying `sort` on selected-day calendar requests.
 */
export function buildLedgerRequestParams({
  view,
  month,
  group,
  personOrCard,
  cardIds,
  query,
  searchMonths,
  type,
  amountMin,
  amountMax,
  sort,
  category = {},
  day = "",
  from = "",
  to = "",
  offset = 0,
  selectedCurrency = "",
}) {
  const calendarDay = view === "calendar" && Boolean(day)
  const includePeriodSort = (view === "transactions" || calendarDay) && Boolean(sort)
  const common = {
    month,
    limit: 75,
    ...(personOrCard ? { [group ? "member_id" : "card_id"]: personOrCard } : {}),
    ...(cardIds ? { card_ids: cardIds } : {}),
    ...(query ? { q: query } : {}),
    ...(type ? { type } : {}),
    ...(amountMin ? { amount_min: amountMin } : {}),
    ...(amountMax ? { amount_max: amountMax } : {}),
    ...(view === "transactions" && sort ? { sort } : {}),
  }
  const categoryFilter = Object.fromEntries(Object.entries(category).filter(([, value]) => value))
  const periodFilter = day ? { day } : from ? { from, to } : {}
  const expandedSearch = Boolean(view === "transactions" && query && searchMonths === 3 && !day && !from)
  const monthOptions = { ...common, ...categoryFilter }
  const transactionPeriod = view === "transactions" && Boolean(day || from || expandedSearch)
  const pageFiltered = (transactionPeriod || calendarDay) && Boolean(selectedCurrency || offset)
  const periodOptions = {
    ...monthOptions,
    ...periodFilter,
    ...(expandedSearch ? { search_months: 3 } : {}),
    ...(includePeriodSort ? { sort } : {}),
  }
  const transactionOptions = {
    ...periodOptions,
    offset,
    ...(selectedCurrency ? { currency: selectedCurrency } : {}),
  }
  return {
    calendarDay,
    transactionPeriod,
    pageFiltered,
    expandedSearch,
    monthOptions,
    periodOptions,
    transactionOptions,
  }
}

/**
 * Return whether transaction detail cache should be retained across same-scope same-transaction refreshes.
 */
export function shouldKeepDetailData({ active, transactionId }) {
  return Boolean(active && transactionId)
}

/**
 * Verify that the query response matches the active detail path and requested transaction ID.
 */
export function hasMatchingDetail({ detail, detailPath, transactionId }) {
  if (!detailPath || !transactionId) return false
  if (detail?.key !== detailPath) return false
  const row = detail?.data?.transaction
  return Boolean(row && String(row.id) === String(transactionId))
}

/**
 * Return whether a stored sharing-impact confirmation token is currently non-expired and not refreshing.
 */
export function isImpactTokenValid(impact, now, busy = "") {
  if (!impact?.confirmation_token || busy === "impact") return false
  if (typeof impact.expiresAt !== "number") return false
  return now < impact.expiresAt
}

/**
 * Determine whether pending keyboard focus restoration after a sort action should wait, focus, or clear.
 */
export function resolveSortFocusAction({ isLive, pendingSortFocus, view, sort, readyData, hasError, transactionId }) {
  if (!pendingSortFocus) return "idle"
  if (pendingSortFocus.view !== view || transactionId) return "clear"
  if (sort !== pendingSortFocus.sort && sort !== pendingSortFocus.fromSort) return "clear"
  if (!isLive || sort !== pendingSortFocus.sort) return "wait"
  if (hasError) return "clear"
  if (!readyData) return "wait"
  return "focus"
}
