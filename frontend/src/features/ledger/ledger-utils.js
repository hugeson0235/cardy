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
 * Serialize an endpoint and query parameter map into a canonical API query path.
 */
export function buildQueryPath(endpoint, params) {
  const query = new URLSearchParams(params).toString()
  return query ? `${endpoint}?${query}` : endpoint
}

/**
 * Derive all ledger query paths and the active table query key from normalized filter state.
 */
export function buildLedgerQueryPaths({
  groupId = null,
  group = Boolean(groupId),
  endpoint = group ? `/dashboard/groups/${groupId}` : "/dashboard/personal",
  filters,
}) {
  const {
    view,
    month,
    personOrCard,
    cardIds,
    query,
    searchMonths,
    type,
    amountMin,
    amountMax,
    sort,
    scope = {},
    offset = 0,
    currency: selectedCurrency = "",
  } = filters
  const { day = "", from = "", to = "", ...category } = scope
  const requestParams = buildLedgerRequestParams({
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
    category,
    day,
    from,
    to,
    offset,
    selectedCurrency,
  })
  const {
    calendarDay,
    transactionPeriod,
    pageFiltered,
    monthOptions,
    periodOptions,
    transactionOptions,
  } = requestParams
  const basePath = buildQueryPath(endpoint, monthOptions)
  const periodPath = buildQueryPath(endpoint, periodOptions)
  const pagePath = buildQueryPath(endpoint, transactionOptions)
  const narrowerMonthPath = buildQueryPath(endpoint, { ...monthOptions, currency: selectedCurrency })
  const monthKey = selectedCurrency ? narrowerMonthPath : basePath
  const periodKey = pageFiltered || offset ? pagePath : periodPath
  const currentKey = view === "transactions" && (transactionPeriod || offset) ? periodKey : monthKey
  const activeQueryKey = view === "calendar" && calendarDay ? periodKey : currentKey

  return {
    ...requestParams,
    basePath,
    periodPath,
    pagePath,
    narrowerMonthPath,
    activeQueryKey,
  }
}

/**
 * Return whether transaction detail cache should be retained across same-scope same-transaction refreshes.
 * Group ledgers clear immediately whenever inactive or hidden; personal ledgers retain dirty edits across temporary hides.
 */
export function shouldKeepDetailData({
  active,
  visible = true,
  groupId = null,
  group = Boolean(groupId),
  transactionId,
}) {
  if (!active || !transactionId) return false
  return group ? Boolean(visible) : true
}

/**
 * Build deduplicated currency summary entries from current totals, prior totals, and category changes,
 * preserving primary current-period currency order without duplicates.
 */
export function buildAvailableCurrencyTotals(data) {
  const byCurrency = new Map()
  const primaryTotals = data?.totals ?? data?.currency_totals ?? []
  const previousTotals = data?.previous_totals ?? data?.previous_currency_totals ?? []

  for (const row of primaryTotals) {
    if (row?.currency && !byCurrency.has(row.currency)) {
      byCurrency.set(row.currency, row)
    }
  }
  for (const row of previousTotals) {
    if (row?.currency && !byCurrency.has(row.currency)) {
      byCurrency.set(row.currency, {
        currency: row.currency,
        net_minor: 0,
        estimated_count: 0,
        count: 0,
      })
    }
  }
  for (const entry of data?.category_changes ?? []) {
    if (entry?.currency && !byCurrency.has(entry.currency)) {
      byCurrency.set(entry.currency, {
        currency: entry.currency,
        net_minor: 0,
        estimated_count: 0,
        count: 0,
      })
    }
  }
  return [...byCurrency.values()]
}

/**
 * Reconcile a completed private-notes save without overwriting newer draft edits if values diverged.
 */
export function reconcilePrivateNotesSave({
  savedNote,
  savedTags,
  currentNote,
  currentTags,
  serverPrivate,
}) {
  const nextServer = serverPrivate ?? { note: "", tags: [] }
  const serverNote = nextServer.note ?? ""
  const serverTagsText = (nextServer.tags ?? []).join(", ")
  return {
    metadata: nextServer,
    note: currentNote === savedNote ? serverNote : currentNote,
    tags: currentTags === savedTags ? serverTagsText : currentTags,
  }
}

/**
 * Manage AbortController lifecycle and monotonic scope/generation guards for ledger async writes and fetches.
 */
export function createScopedAsyncRunner(initialScope = "") {
  let mounted = true
  let scope = initialScope
  let generation = 0
  const activeControllers = new Set()

  function abortAll() {
    generation += 1
    for (const controller of activeControllers) {
      controller.abort()
    }
    activeControllers.clear()
  }

  return {
    resetMount() {
      mounted = true
    },
    setScope(nextScope) {
      if (scope === nextScope) return
      scope = nextScope
      abortAll()
    },
    dispose() {
      mounted = false
      abortAll()
    },
    isCurrentScope(expectedScope = scope) {
      return mounted && scope === expectedScope
    },
    start() {
      const controller = new AbortController()
      activeControllers.add(controller)
      const reqGen = generation
      const reqScope = scope
      return {
        signal: controller.signal,
        isCurrent() {
          return mounted && generation === reqGen && scope === reqScope
        },
        isStale() {
          return controller.signal.aborted || !mounted || generation !== reqGen || scope !== reqScope
        },
        abort() {
          activeControllers.delete(controller)
          controller.abort()
        },
        finish() {
          activeControllers.delete(controller)
        },
      }
    },
    getActiveCount() {
      return activeControllers.size
    },
  }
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

export const IMPACT_TOKEN_TTL_MS = 5 * 60 * 1000
export const IMPACT_TTL_SAFETY_BUFFER_MS = 10 * 1000

/**
 * Compute the client confirmation deadline from request start time (or an earlier server expiry) minus safety skew buffer.
 */
export function computeImpactExpiresAt({
  requestedAt,
  impactTtlMs = IMPACT_TOKEN_TTL_MS,
  safetyBufferMs = IMPACT_TTL_SAFETY_BUFFER_MS,
  serverExpiresAt = null,
}) {
  const effectiveBuffer = Math.min(Math.max(0, safetyBufferMs), Math.floor(Math.max(0, impactTtlMs) / 2))
  const localDeadline = requestedAt + Math.max(0, impactTtlMs - effectiveBuffer)
  if (typeof serverExpiresAt === "number" && Number.isFinite(serverExpiresAt)) {
    return Math.min(serverExpiresAt - effectiveBuffer, localDeadline)
  }
  return localDeadline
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
 * Determine whether pending keyboard focus restoration after a sort action should wait, focus, fallback, or clear.
 */
export function resolveSortFocusAction({
  isLive,
  pendingSortFocus,
  view,
  currentQueryKey = "",
  activeQueryKey = currentQueryKey,
  readyData,
  hasError,
  transactionId,
}) {
  if (!pendingSortFocus) return "idle"
  if (pendingSortFocus.view !== view || transactionId) return "clear"
  const allowFromKey = !pendingSortFocus.enteredExpected && currentQueryKey === pendingSortFocus.fromQueryKey
  if (currentQueryKey !== pendingSortFocus.expectedQueryKey && !allowFromKey) {
    return "clear"
  }
  if (!isLive || currentQueryKey !== pendingSortFocus.expectedQueryKey) return "wait"
  if (activeQueryKey !== pendingSortFocus.expectedQueryKey) return "wait"
  if (hasError) return "focus-fallback"
  if (!readyData) return "wait"
  return "focus"
}

/**
 * Return true only when activeElement is dropped/neutral or on the expected sort column button so restoring focus never steals focus.
 */
export function canSafelyRestoreSortFocus(
  activeElement,
  workspaceElement,
  expectedColumn = "",
  doc = typeof document === "undefined" ? null : document,
) {
  if (!activeElement) return true
  if (doc && (activeElement === doc.body || activeElement === doc.documentElement)) return true
  if (workspaceElement && activeElement === workspaceElement) return true
  const sortHeader = typeof activeElement.closest === "function" ? activeElement.closest("[data-sort-column]") : null
  if (!sortHeader || !expectedColumn) return false
  if (workspaceElement && typeof workspaceElement.contains === "function" && !workspaceElement.contains(sortHeader)) {
    return false
  }
  const column =
    typeof sortHeader.getAttribute === "function"
      ? sortHeader.getAttribute("data-sort-column")
      : sortHeader.dataset?.sortColumn
  return column === expectedColumn
}

/**
 * Check whether a sort button is visible for focus restoration, handling CSS hiding and zero-rect test DOMs.
 */
export function isVisibleSortControl(element, workspaceElement) {
  if (!element) return false
  if (element.hidden) return false
  if (typeof element.closest === "function" && element.closest("[hidden]")) return false
  if (typeof element.checkVisibility === "function") {
    try {
      if (!element.checkVisibility({ checkVisibilityCSS: true })) return false
    } catch {
      // Ignore partial DOM shim implementations that reject options.
    }
  }
  if (typeof getComputedStyle === "function") {
    for (let node = element; node; node = node.parentElement) {
      if (typeof Element === "undefined" || node instanceof Element) {
        try {
          const style = getComputedStyle(node)
          if (style?.display === "none" || style?.visibility === "hidden") return false
        } catch {
          break
        }
      }
      if (node === workspaceElement) break
    }
  }
  if (typeof element.getClientRects === "function") {
    if (element.getClientRects().length > 0) return true
    if (!workspaceElement || typeof workspaceElement.getClientRects !== "function") {
      return false
    }
    if (workspaceElement.getClientRects().length > 0) {
      return false
    }
  }
  return true
}

/**
 * Synchronously restore keyboard focus after a sort action commits, avoiding any deferred frame race.
 */
export function restoreSortFocus({
  action,
  column,
  view,
  workspaceElement,
  doc = typeof document === "undefined" ? null : document,
}) {
  if (!workspaceElement || !doc) return null
  if (action !== "focus" && action !== "focus-fallback") return null
  if (!canSafelyRestoreSortFocus(doc.activeElement, workspaceElement, column, doc)) {
    return null
  }
  const sortButton =
    action === "focus" && column
      ? [...workspaceElement.querySelectorAll(`[data-sort-column="${column}"]`)].find((item) =>
          isVisibleSortControl(item, workspaceElement),
        ) ?? null
      : null
  const fallback =
    workspaceElement.querySelector(view === "calendar" ? "[data-day-result]" : "[data-transaction-result]") ??
    workspaceElement.querySelector("[data-result-heading]") ??
    workspaceElement
  const target = sortButton ?? fallback
  if (!target || typeof target.focus !== "function") return null
  if (doc.activeElement !== target) {
    target.focus({ preventScroll: true })
  }
  return target
}

/**
 * Run one synchronous commit-time sort focus step, updating pending state and restoring focus only on settled matches.
 */
export function applySortFocusStep({
  isLive,
  pendingSortFocus,
  setPendingSortFocus,
  view,
  currentQueryKey = "",
  activeQueryKey = currentQueryKey,
  readyData,
  hasError,
  transactionId,
  workspaceElement,
  doc = typeof document === "undefined" ? null : document,
}) {
  const action = resolveSortFocusAction({
    isLive,
    pendingSortFocus,
    view,
    currentQueryKey,
    activeQueryKey,
    readyData,
    hasError,
    transactionId,
  })
  if (action === "clear") {
    setPendingSortFocus(null)
    return action
  }
  if (action === "wait") {
    if (
      pendingSortFocus &&
      currentQueryKey === pendingSortFocus.expectedQueryKey &&
      !pendingSortFocus.enteredExpected
    ) {
      setPendingSortFocus((prev) =>
        prev && prev.expectedQueryKey === pendingSortFocus.expectedQueryKey && !prev.enteredExpected
          ? { ...prev, enteredExpected: true }
          : prev,
      )
    }
    return action
  }
  if (action === "focus" || action === "focus-fallback") {
    restoreSortFocus({
      action,
      column: pendingSortFocus.column,
      view,
      workspaceElement,
      doc,
    })
    setPendingSortFocus(null)
  }
  return action
}
