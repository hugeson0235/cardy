import assert from "node:assert/strict"
import test from "node:test"
import {
  IMPACT_TOKEN_TTL_MS,
  IMPACT_TTL_SAFETY_BUFFER_MS,
  buildLedgerQueryPaths,
  buildLedgerRequestParams,
  buildQueryPath,
  canSafelyRestoreSortFocus,
  compareSignedDecimal,
  computeImpactExpiresAt,
  hasMatchingDetail,
  isImpactTokenValid,
  isValidDecimalAmount,
  parseScaledDecimal,
  resolveOutOfRangeOffset,
  resolveSortFocusAction,
  shouldKeepDetailData,
  validateFilterAmounts,
} from "./ledger-utils.js"

test("compareSignedDecimal and validateFilterAmounts compare 14-digit 4-decimal numbers exactly without float rounding", () => {
  assert.equal(compareSignedDecimal("99999999999998.0002", "99999999999998.0001"), 1)
  assert.equal(compareSignedDecimal("99999999999998.0001", "99999999999998.0002"), -1)
  assert.equal(validateFilterAmounts("99999999999998.0002", "99999999999998.0001"), "최소 금액은 최대 금액 이하여야 해요.")
  assert.equal(validateFilterAmounts("99999999999998.0001", "99999999999998.0002"), "")

  assert.equal(compareSignedDecimal("10.5", "10.5000"), 0)
  assert.equal(compareSignedDecimal("-0.0000", "0"), 0)
  assert.equal(compareSignedDecimal("-10.0001", "-10.0002"), 1)
  assert.equal(compareSignedDecimal("-10.0002", "-10.0001"), -1)
  assert.equal(parseScaledDecimal("-99999999999999.9999"), -999999999999999999n)

  assert.equal(validateFilterAmounts("-5.0000", "-10.0000"), "최소 금액은 최대 금액 이하여야 해요.")
  assert.equal(validateFilterAmounts("-10.0000", "-5.0000"), "")
  assert.equal(validateFilterAmounts("1.12345", "2"), "금액은 소수점 아래 네 자리까지 입력할 수 있어요.")
  assert.equal(isValidDecimalAmount("-0.25"), true)
  assert.equal(isValidDecimalAmount("1e5"), false)
})

test("buildLedgerRequestParams carries sort on selected-day calendar requests and transaction view", () => {
  const calSelected = buildLedgerRequestParams({
    view: "calendar",
    month: "2026-12",
    group: false,
    sort: "amount_high",
    day: "2026-12-05",
    offset: 0,
  })
  assert.equal(calSelected.calendarDay, true)
  assert.equal(calSelected.monthOptions.sort, undefined)
  assert.equal(calSelected.periodOptions.sort, "amount_high")
  assert.equal(calSelected.transactionOptions.sort, "amount_high")
  assert.equal(calSelected.periodOptions.day, "2026-12-05")

  const calUnselected = buildLedgerRequestParams({
    view: "calendar",
    month: "2026-12",
    group: true,
    sort: "amount_high",
    day: "",
    offset: 0,
  })
  assert.equal(calUnselected.calendarDay, false)
  assert.equal(calUnselected.periodOptions.sort, undefined)

  const txSearch = buildLedgerRequestParams({
    view: "transactions",
    month: "2026-12",
    group: false,
    query: "카페",
    searchMonths: 3,
    sort: "oldest",
    offset: 75,
    selectedCurrency: "KRW",
  })
  assert.equal(txSearch.monthOptions.sort, "oldest")
  assert.equal(txSearch.periodOptions.search_months, 3)
  assert.equal(txSearch.transactionOptions.sort, "oldest")
  assert.equal(txSearch.transactionOptions.offset, 75)
  assert.equal(txSearch.transactionOptions.currency, "KRW")
})

test("resolveOutOfRangeOffset recovers to 0 when total is 0 and offset is positive", () => {
  assert.equal(resolveOutOfRangeOffset(0, 75, 75), 0)
  assert.equal(resolveOutOfRangeOffset(0, 75, 1), 0)
  assert.equal(resolveOutOfRangeOffset(0, 75, 0), null)
  assert.equal(resolveOutOfRangeOffset(150, 75, 150), 75)
  assert.equal(resolveOutOfRangeOffset(150, 75, 75), null)
  assert.equal(resolveOutOfRangeOffset(10, 75, 75), 0)
})

test("shouldKeepDetailData and hasMatchingDetail enforce scope/ID match and clear on revocation or route switch", () => {
  assert.equal(shouldKeepDetailData({ active: true, transactionId: 101 }), true)
  assert.equal(shouldKeepDetailData({ active: false, transactionId: 101 }), false)
  assert.equal(shouldKeepDetailData({ active: true, transactionId: 0 }), false)
  assert.equal(shouldKeepDetailData({ active: true, transactionId: null }), false)

  const detailPath = "/dashboard/groups/7/transactions/101"
  assert.equal(
    hasMatchingDetail({
      detail: { key: detailPath, data: { transaction: { id: 101 } } },
      detailPath,
      transactionId: 101,
    }),
    true,
  )
  assert.equal(
    hasMatchingDetail({
      detail: { key: "/dashboard/groups/5/transactions/101", data: { transaction: { id: 101 } } },
      detailPath,
      transactionId: 101,
    }),
    false,
  )
  assert.equal(
    hasMatchingDetail({
      detail: { key: detailPath, data: { transaction: { id: 102 } } },
      detailPath,
      transactionId: 101,
    }),
    false,
  )
  assert.equal(
    hasMatchingDetail({
      detail: { key: detailPath, data: null },
      detailPath,
      transactionId: 101,
    }),
    false,
  )
})

test("isImpactTokenValid checks expiry boundary and active refresh state", () => {
  const impact = { confirmation_token: "tok_abc", expiresAt: 300_000 }
  assert.equal(isImpactTokenValid(impact, 299_999, ""), true)
  assert.equal(isImpactTokenValid(impact, 300_000, ""), false)
  assert.equal(isImpactTokenValid(impact, 305_000, ""), false)
  assert.equal(isImpactTokenValid(impact, 100_000, "impact"), false)
  assert.equal(isImpactTokenValid({ confirmation_token: "tok_abc" }, 100_000, ""), false)
  assert.equal(isImpactTokenValid(null, 100_000, ""), false)
})

test("computeImpactExpiresAt measures from request start minus safety buffer and respects server expiry", () => {
  const requestedAt = 1_000_000
  assert.equal(
    computeImpactExpiresAt({ requestedAt }),
    requestedAt + IMPACT_TOKEN_TTL_MS - IMPACT_TTL_SAFETY_BUFFER_MS,
  )
  assert.equal(
    computeImpactExpiresAt({ requestedAt, serverExpiresAt: requestedAt + 120_000 }),
    requestedAt + 120_000 - IMPACT_TTL_SAFETY_BUFFER_MS,
  )
  assert.equal(
    computeImpactExpiresAt({ requestedAt, impactTtlMs: 1_000, safetyBufferMs: 100 }),
    requestedAt + 900,
  )
})

test("buildLedgerQueryPaths derives exact active query keys across calendar, range, offset, and filter inputs", () => {
  const baseFilters = {
    view: "transactions",
    month: "2026-12",
    personOrCard: "",
    cardIds: "",
    query: "",
    searchMonths: 1,
    type: "",
    currency: "",
    offset: 75,
    amountMin: "",
    amountMax: "",
    sort: "",
    scope: { major_id: "", minor_id: "", from: "2026-12-01", to: "2026-12-05", category_state: "" },
  }
  const initial = buildLedgerQueryPaths({ groupId: 3, filters: baseFilters })
  assert.equal(
    initial.activeQueryKey,
    buildQueryPath("/dashboard/groups/3", initial.transactionOptions),
  )
  assert.match(initial.activeQueryKey, /offset=75/)
  assert.match(initial.activeQueryKey, /from=2026-12-01/)

  const sorted = buildLedgerQueryPaths({
    groupId: 3,
    filters: { ...baseFilters, sort: "amount_high", offset: 0 },
  })
  assert.equal(
    sorted.activeQueryKey,
    buildQueryPath("/dashboard/groups/3", sorted.periodOptions),
  )
  assert.match(sorted.activeQueryKey, /sort=amount_high/)
  assert.doesNotMatch(sorted.activeQueryKey, /offset=/)

  const calendarSelected = buildLedgerQueryPaths({
    filters: {
      ...baseFilters,
      view: "calendar",
      offset: 0,
      sort: "oldest",
      scope: { major_id: "", minor_id: "", day: "2026-12-05", category_state: "" },
    },
  })
  assert.equal(
    calendarSelected.activeQueryKey,
    buildQueryPath("/dashboard/personal", calendarSelected.periodOptions),
  )
  assert.match(calendarSelected.activeQueryKey, /day=2026-12-05/)
  assert.match(calendarSelected.activeQueryKey, /sort=oldest/)
})

test("resolveSortFocusAction binds full query identity, waits across route transition, falls back on error, and guards focus stealing", () => {
  const baseFilters = {
    view: "transactions",
    month: "2026-12",
    personOrCard: "",
    cardIds: "",
    query: "",
    searchMonths: 1,
    type: "",
    currency: "",
    offset: 0,
    amountMin: "",
    amountMax: "",
    sort: "",
    scope: {
      major_id: "",
      minor_id: "",
      from: "2026-12-01",
      to: "2026-12-05",
      category_state: "",
    },
  }
  const { activeQueryKey: fromQueryKey } = buildLedgerQueryPaths({ groupId: 3, filters: baseFilters })
  const { activeQueryKey: expectedQueryKey } = buildLedgerQueryPaths({
    groupId: 3,
    filters: { ...baseFilters, sort: "oldest", offset: 0 },
  })
  const pending = {
    column: "date",
    fromQueryKey,
    expectedQueryKey,
    view: "transactions",
  }

  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: null,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      readyData: {},
    }),
    "idle",
  )
  // Pre-route transition window: currentQueryKey still equals fromQueryKey
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: fromQueryKey,
      readyData: {},
    }),
    "wait",
  )
  // Route updated to expectedQueryKey, query still loading or backgrounded or stale activeQueryKey
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      readyData: null,
    }),
    "wait",
  )
  assert.equal(
    resolveSortFocusAction({
      isLive: false,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      readyData: {},
    }),
    "wait",
  )
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      activeQueryKey: fromQueryKey,
      readyData: {},
    }),
    "wait",
  )
  // Matching expectedQueryKey settles cleanly
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      readyData: { total: 2 },
    }),
    "focus",
  )
  // Matching expectedQueryKey errors -> focus-fallback
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      hasError: true,
      readyData: null,
    }),
    "focus-fallback",
  )

  // Changing date range (from/to), offset, or any filter/scope/view/transaction cancels pending sort focus
  const variants = [
    { ...baseFilters, sort: "oldest", scope: { ...baseFilters.scope, from: "2026-12-02", to: "2026-12-05" } },
    { ...baseFilters, sort: "oldest", scope: { ...baseFilters.scope, from: "2026-12-01", to: "2026-12-06" } },
    { ...baseFilters, sort: "oldest", offset: 75 },
    { ...baseFilters, sort: "oldest", month: "2026-11" },
    { ...baseFilters, sort: "oldest", amountMin: "1000" },
    { ...baseFilters, sort: "oldest", amountMax: "50000" },
    { ...baseFilters, sort: "oldest", query: "카페" },
    { ...baseFilters, sort: "oldest", personOrCard: "9" },
    { ...baseFilters, sort: "oldest", type: "canceled" },
    { ...baseFilters, sort: "oldest", currency: "USD" },
    { ...baseFilters, sort: "amount_high" },
    { ...baseFilters, sort: "oldest", scope: { ...baseFilters.scope, major_id: "food" } },
    { ...baseFilters, sort: "oldest", scope: { ...baseFilters.scope, day: "2026-12-05", from: "", to: "" } },
  ]
  for (const variant of variants) {
    const { activeQueryKey: mutatedKey } = buildLedgerQueryPaths({ groupId: 3, filters: variant })
    assert.equal(
      resolveSortFocusAction({
        isLive: true,
        pendingSortFocus: pending,
        view: "transactions",
        currentQueryKey: mutatedKey,
        readyData: {},
      }),
      "clear",
    )
  }

  const { activeQueryKey: otherGroupKey } = buildLedgerQueryPaths({
    groupId: 9,
    filters: { ...baseFilters, sort: "oldest" },
  })
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: otherGroupKey,
      readyData: {},
    }),
    "clear",
  )
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "calendar",
      currentQueryKey: expectedQueryKey,
      readyData: {},
    }),
    "clear",
  )
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: pending,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      readyData: {},
      transactionId: 101,
    }),
    "clear",
  )
  // Returning to fromQueryKey after entering expectedQueryKey (e.g. Browser Back while loading) clears instead of sticking
  assert.equal(
    resolveSortFocusAction({
      isLive: true,
      pendingSortFocus: { ...pending, enteredExpected: true },
      view: "transactions",
      currentQueryKey: fromQueryKey,
      readyData: {},
    }),
    "clear",
  )

  const body = { tagName: "BODY" }
  const docEl = { tagName: "HTML" }
  const makeSortHeader = (col) => {
    const el = {
      getAttribute: (name) => (name === "data-sort-column" ? col : null),
      closest: (sel) => (sel === "[data-sort-column]" ? el : null),
    }
    return el
  }
  const dateSortBtn = makeSortHeader("date")
  const amountSortBtn = makeSortHeader("amount")
  const dateSortLabel = {
    closest: (sel) => (sel === "[data-sort-column]" ? dateSortBtn : null),
  }
  const dayCell = { closest: () => null }
  const workspace = {
    tagName: "SECTION",
    contains: (node) => node === dateSortBtn || node === amountSortBtn,
  }
  const externalSortBtn = makeSortHeader("date")
  const mockDoc = { body, documentElement: docEl }

  assert.equal(canSafelyRestoreSortFocus(null, workspace, "date", mockDoc), true)
  assert.equal(canSafelyRestoreSortFocus(body, workspace, "date", mockDoc), true)
  assert.equal(canSafelyRestoreSortFocus(docEl, workspace, "date", mockDoc), true)
  assert.equal(canSafelyRestoreSortFocus(workspace, workspace, "date", mockDoc), true)
  assert.equal(canSafelyRestoreSortFocus(dateSortBtn, workspace, "date", mockDoc), true)
  assert.equal(canSafelyRestoreSortFocus(dateSortLabel, workspace, "date", mockDoc), true)
  // Moving focus to a DIFFERENT sort header must block focus restoration completely
  assert.equal(canSafelyRestoreSortFocus(amountSortBtn, workspace, "date", mockDoc), false)
  assert.equal(canSafelyRestoreSortFocus(dateSortBtn, workspace, "amount", mockDoc), false)
  assert.equal(canSafelyRestoreSortFocus(dateSortBtn, workspace, "", mockDoc), false)
  assert.equal(canSafelyRestoreSortFocus(externalSortBtn, workspace, "date", mockDoc), false)
  assert.equal(canSafelyRestoreSortFocus(dayCell, workspace, "date", mockDoc), false)
})
