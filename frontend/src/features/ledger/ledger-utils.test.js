import assert from "node:assert/strict"
import test from "node:test"
import React, { useLayoutEffect, useState } from "react"
import {
  IMPACT_TOKEN_TTL_MS,
  IMPACT_TTL_SAFETY_BUFFER_MS,
  applySortFocusStep,
  buildAvailableCurrencyTotals,
  buildLedgerQueryPaths,
  buildLedgerRequestParams,
  buildQueryPath,
  canSafelyRestoreSortFocus,
  compareSignedDecimal,
  computeImpactExpiresAt,
  createScopedAsyncRunner,
  hasMatchingDetail,
  isImpactTokenValid,
  isValidDecimalAmount,
  isVisibleSortControl,
  parseScaledDecimal,
  reconcilePrivateNotesSave,
  resolveOutOfRangeOffset,
  resolveSortFocusAction,
  restoreSortFocus,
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

test("shouldKeepDetailData and hasMatchingDetail enforce scope/ID/visibility match and preserve personal edits across temporary hides", () => {
  assert.equal(shouldKeepDetailData({ active: true, visible: true, transactionId: 101 }), true)
  assert.equal(shouldKeepDetailData({ active: true, visible: false, transactionId: 101 }), true)
  assert.equal(shouldKeepDetailData({ active: true, visible: false, groupId: null, transactionId: 101 }), true)
  assert.equal(shouldKeepDetailData({ active: false, visible: true, transactionId: 101 }), false)
  assert.equal(shouldKeepDetailData({ active: true, visible: true, groupId: 7, transactionId: 101 }), true)
  assert.equal(shouldKeepDetailData({ active: true, visible: false, groupId: 7, transactionId: 101 }), false)
  assert.equal(shouldKeepDetailData({ active: false, visible: true, groupId: 7, transactionId: 101 }), false)
  assert.equal(shouldKeepDetailData({ active: true, visible: true, groupId: 7, transactionId: 0 }), false)
  assert.equal(shouldKeepDetailData({ active: true, visible: true, groupId: 7, transactionId: null }), false)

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

test("restoreSortFocus synchronously focuses visible target or fallback and handles jsdom zero-rect DOMs", () => {
  const makeFocusable = (attrs = {}) => {
    const calls = []
    const el = {
      hidden: Boolean(attrs.hidden),
      focusCalls: calls,
      focus(opts) {
        calls.push(opts ?? {})
        mockDoc.activeElement = el
      },
      getAttribute: (name) => attrs[name] ?? null,
      closest: (sel) => {
        if (sel === "[data-sort-column]" && attrs["data-sort-column"]) return el
        if (sel === "[hidden]" && attrs.hiddenAncestor) return {}
        return null
      },
      ...(attrs.getClientRects ? { getClientRects: attrs.getClientRects } : {}),
      ...(attrs.checkVisibility ? { checkVisibility: attrs.checkVisibility } : {}),
    }
    return el
  }

  const mockDoc = {
    body: { tagName: "BODY" },
    documentElement: { tagName: "HTML" },
    activeElement: null,
  }
  mockDoc.activeElement = mockDoc.body

  const dateBtn = makeFocusable({ "data-sort-column": "date", getClientRects: () => [{}] })
  const amountBtn = makeFocusable({ "data-sort-column": "amount", getClientRects: () => [{}] })
  const txSection = makeFocusable({ "data-transaction-result": "" })
  const dayHeading = makeFocusable({ "data-day-result": "" })
  const resultHeading = makeFocusable({ "data-result-heading": "" })

  const createWorkspace = ({ buttons = [dateBtn], hasLayoutRects = true, hasTx = true, hasDay = true } = {}) => {
    const ws = {
      tagName: "SECTION",
      focusCalls: [],
      focus(opts) {
        ws.focusCalls.push(opts ?? {})
        mockDoc.activeElement = ws
      },
      contains: (node) => buttons.includes(node) || node === txSection || node === dayHeading || node === resultHeading,
      getClientRects: () => (hasLayoutRects ? [{}] : []),
      querySelectorAll: (sel) => {
        const match = /^\[data-sort-column="([^"]+)"\]$/.exec(sel)
        if (!match) return []
        return buttons.filter((btn) => btn.getAttribute("data-sort-column") === match[1])
      },
      querySelector: (sel) => {
        if (sel === "[data-transaction-result]" && hasTx) return txSection
        if (sel === "[data-day-result]" && hasDay) return dayHeading
        if (sel === "[data-result-heading]") return resultHeading
        return null
      },
    }
    return ws
  }

  // 1. Focuses visible sort button when activeElement is on body
  const ws1 = createWorkspace({ buttons: [dateBtn, amountBtn] })
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "transactions", workspaceElement: ws1, doc: mockDoc }),
    dateBtn,
  )
  assert.deepEqual(dateBtn.focusCalls, [{ preventScroll: true }])

  // 2. Skips redundant .focus() when already focused on target
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "transactions", workspaceElement: ws1, doc: mockDoc }),
    dateBtn,
  )
  assert.equal(dateBtn.focusCalls.length, 1)

  // 3. Never steals focus from another sort column
  mockDoc.activeElement = amountBtn
  dateBtn.focusCalls.length = 0
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "transactions", workspaceElement: ws1, doc: mockDoc }),
    null,
  )
  assert.equal(dateBtn.focusCalls.length, 0)
  assert.equal(mockDoc.activeElement, amountBtn)

  // 4. Null workspace guard
  mockDoc.activeElement = mockDoc.body
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "transactions", workspaceElement: null, doc: mockDoc }),
    null,
  )

  // 5. Real browser mobile viewport: workspace has layout rects while desktop table button has empty rects -> fallback
  const hiddenMobileBtn = makeFocusable({ "data-sort-column": "date", getClientRects: () => [] })
  const hiddenAttrBtn = makeFocusable({ "data-sort-column": "date", hidden: true, getClientRects: () => [{}] })
  const checkVisFalseBtn = makeFocusable({
    "data-sort-column": "date",
    getClientRects: () => [{}],
    checkVisibility: () => false,
  })
  const wsMobile = createWorkspace({ buttons: [hiddenMobileBtn, hiddenAttrBtn, checkVisFalseBtn], hasLayoutRects: true })
  assert.equal(isVisibleSortControl(hiddenMobileBtn, wsMobile), false)
  assert.equal(isVisibleSortControl(hiddenAttrBtn, wsMobile), false)
  assert.equal(isVisibleSortControl(checkVisFalseBtn, wsMobile), false)
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "calendar", workspaceElement: wsMobile, doc: mockDoc }),
    dayHeading,
  )
  assert.equal(hiddenMobileBtn.focusCalls.length, 0)
  assert.equal(hiddenAttrBtn.focusCalls.length, 0)
  assert.equal(checkVisFalseBtn.focusCalls.length, 0)
  assert.deepEqual(dayHeading.focusCalls, [{ preventScroll: true }])

  // 6. Jsdom zero-rect DOM: both workspace and sort button have empty rects, neither hidden -> focuses sort button
  mockDoc.activeElement = mockDoc.body
  const jsdomBtn = makeFocusable({ "data-sort-column": "date", getClientRects: () => [] })
  const wsJsdom = createWorkspace({ buttons: [jsdomBtn], hasLayoutRects: false })
  assert.equal(isVisibleSortControl(jsdomBtn, wsJsdom), true)
  assert.equal(
    restoreSortFocus({ action: "focus", column: "date", view: "transactions", workspaceElement: wsJsdom, doc: mockDoc }),
    jsdomBtn,
  )
  assert.deepEqual(jsdomBtn.focusCalls, [{ preventScroll: true }])

  // 7. Error fallback targets [data-transaction-result] / [data-day-result]
  mockDoc.activeElement = mockDoc.body
  txSection.focusCalls.length = 0
  assert.equal(
    restoreSortFocus({
      action: "focus-fallback",
      column: "date",
      view: "transactions",
      workspaceElement: ws1,
      doc: mockDoc,
    }),
    txSection,
  )
  assert.deepEqual(txSection.focusCalls, [{ preventScroll: true }])
})

test("synchronous layout-effect sort settlement clears before subsequent date-range/offset commits with zero deferred frames", () => {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const useIsomorphicLayoutEffect = useLayoutEffect

  function mountLayoutHarness(renderHook) {
    const states = []
    const refs = []
    const committedLayoutEffects = []
    const committedPassiveEffects = []
    let stagedLayoutEffects = []
    let stagedPassiveEffects = []
    let hookIndex = 0
    let currentProps = null
    let latestResult = null
    let renderPhaseUpdated = false
    let layoutStateUpdated = false

    const shallowDepsEqual = (prev, next) => {
      if (!prev || !next || prev.length !== next.length) return false
      for (let i = 0; i < prev.length; i += 1) {
        if (!Object.is(prev[i], next[i])) return false
      }
      return true
    }

    const dispatcher = {
      useState(initial) {
        const idx = hookIndex++
        if (!(idx in states)) {
          states[idx] = typeof initial === "function" ? initial() : initial
        }
        const setState = (updater) => {
          const nextValue = typeof updater === "function" ? updater(states[idx]) : updater
          if (!Object.is(states[idx], nextValue)) {
            states[idx] = nextValue
            if (rendering) renderPhaseUpdated = true
            else if (flushingLayout) layoutStateUpdated = true
          }
        }
        return [states[idx], setState]
      },
      useRef(initial) {
        const idx = hookIndex++
        if (!(idx in refs)) refs[idx] = { current: initial }
        return refs[idx]
      },
      useLayoutEffect(create, deps) {
        const idx = hookIndex++
        const prev = committedLayoutEffects[idx]
        const changed = !prev || !shallowDepsEqual(prev.deps, deps)
        stagedLayoutEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
      },
      useEffect(create, deps) {
        const idx = hookIndex++
        const prev = committedPassiveEffects[idx]
        const changed = !prev || !shallowDepsEqual(prev.deps, deps)
        stagedPassiveEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
      },
    }

    let rendering = false
    let flushingLayout = false

    function commit(props = currentProps) {
      currentProps = props
      let guard = 0
      do {
        layoutStateUpdated = false
        const prevDispatcher = internals.H
        internals.H = dispatcher
        try {
          let renderGuard = 0
          do {
            renderPhaseUpdated = false
            hookIndex = 0
            stagedLayoutEffects = []
            stagedPassiveEffects = []
            rendering = true
            latestResult = renderHook(currentProps)
            rendering = false
            renderGuard += 1
            if (renderGuard > 25) throw new Error("Too many render-phase updates")
          } while (renderPhaseUpdated)
        } finally {
          rendering = false
          internals.H = prevDispatcher
        }
        for (let i = 0; i < stagedLayoutEffects.length; i += 1) {
          committedLayoutEffects[i] = stagedLayoutEffects[i]
        }
        for (let i = 0; i < stagedPassiveEffects.length; i += 1) {
          committedPassiveEffects[i] = stagedPassiveEffects[i]
        }
        flushingLayout = true
        try {
          for (let i = 0; i < committedLayoutEffects.length; i += 1) {
            const effect = committedLayoutEffects[i]
            if (effect?.pending) {
              effect.pending = false
              if (typeof effect.cleanup === "function") effect.cleanup()
              effect.cleanup = effect.create()
            }
          }
        } finally {
          flushingLayout = false
        }
        guard += 1
        if (guard > 25) throw new Error("Too many synchronous layout updates")
      } while (layoutStateUpdated)
      return latestResult
    }

    function flushPassiveEffects() {
      for (let i = 0; i < committedPassiveEffects.length; i += 1) {
        const effect = committedPassiveEffects[i]
        if (effect?.pending) {
          effect.pending = false
          if (typeof effect.cleanup === "function") effect.cleanup()
          effect.cleanup = effect.create()
        }
      }
    }

    return { commit, flushPassiveEffects }
  }

  let rafCalls = 0
  const originalRaf = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = () => {
    rafCalls += 1
    throw new Error("requestAnimationFrame must not be called for sort focus settlement")
  }

  try {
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
      scope: { major_id: "", minor_id: "", from: "2026-12-01", to: "2026-12-05", category_state: "" },
    }
    const { activeQueryKey: fromQueryKey } = buildLedgerQueryPaths({ filters: baseFilters })
    const { activeQueryKey: expectedQueryKey } = buildLedgerQueryPaths({
      filters: { ...baseFilters, sort: "oldest", offset: 0 },
    })
    const { activeQueryKey: nextRangeKey } = buildLedgerQueryPaths({
      filters: {
        ...baseFilters,
        sort: "oldest",
        offset: 75,
        scope: { ...baseFilters.scope, from: "2026-12-02", to: "2026-12-05" },
      },
    })

    const mockDoc = {
      body: { tagName: "BODY" },
      documentElement: { tagName: "HTML" },
      activeElement: null,
    }
    mockDoc.activeElement = mockDoc.body

    const makeBtn = (col, focusLog) => {
      const btn = {
        getAttribute: (name) => (name === "data-sort-column" ? col : null),
        closest: (sel) => (sel === "[data-sort-column]" ? btn : null),
        getClientRects: () => [{}],
        focus() {
          focusLog.push(col)
          mockDoc.activeElement = btn
        },
      }
      return btn
    }

    const oldFocusLog = []
    const newFocusLog = []
    const settledDateBtn = makeBtn("date", oldFocusLog)
    const nextRangeDateBtn = makeBtn("date", newFocusLog)
    const fallbackLog = []
    const txSection = {
      focus() {
        fallbackLog.push("tx")
        mockDoc.activeElement = txSection
      },
    }

    const makeWorkspace = (buttons) => ({
      tagName: "SECTION",
      getClientRects: () => [{}],
      contains: (node) => buttons.includes(node),
      querySelectorAll: (sel) =>
        sel === '[data-sort-column="date"]' ? buttons.filter((b) => b.getAttribute("data-sort-column") === "date") : [],
      querySelector: (sel) => (sel === "[data-transaction-result]" ? txSection : null),
    })

    const runScenario = (props) => {
      const [pendingSortFocus, setPendingSortFocus] = useState(null)
      useIsomorphicLayoutEffect(() => {
        applySortFocusStep({
          isLive: props.isLive,
          pendingSortFocus,
          setPendingSortFocus,
          view: props.view,
          currentQueryKey: props.currentQueryKey,
          activeQueryKey: props.activeQueryKey,
          readyData: props.readyData,
          hasError: props.hasError,
          transactionId: props.transactionId,
          workspaceElement: props.workspace,
          doc: mockDoc,
        })
      }, [
        props.isLive,
        pendingSortFocus,
        props.view,
        props.currentQueryKey,
        props.activeQueryKey,
        props.readyData,
        props.hasError,
        props.transactionId,
      ])

      return { pendingSortFocus, setPendingSortFocus }
    }

    // Scenario A: synchronous focus on settlement + zero spillover to immediate next date-range/offset commit
    const wsSettled = makeWorkspace([settledDateBtn])
    const wsNextRange = makeWorkspace([nextRangeDateBtn])
    const harnessA = mountLayoutHarness(runScenario)
    const hookA0 = harnessA.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: fromQueryKey,
      activeQueryKey: fromQueryKey,
      readyData: { total: 5 },
      hasError: false,
      transactionId: null,
      workspace: wsSettled,
    })
    hookA0.setPendingSortFocus({
      column: "date",
      fromQueryKey,
      expectedQueryKey,
      view: "transactions",
    })
    // Loading commit at expectedQueryKey marks enteredExpected synchronously without focusing
    const hookA1 = harnessA.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      activeQueryKey: expectedQueryKey,
      readyData: null,
      hasError: false,
      transactionId: null,
      workspace: wsSettled,
    })
    assert.equal(hookA1.pendingSortFocus?.enteredExpected, true)
    assert.deepEqual(oldFocusLog, [])

    // Settled commit focuses synchronously in layout phase (before passive effects) and clears pendingSortFocus
    const hookA2 = harnessA.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      activeQueryKey: expectedQueryKey,
      readyData: { total: 5 },
      hasError: false,
      transactionId: null,
      workspace: wsSettled,
    })
    assert.deepEqual(oldFocusLog, ["date"])
    assert.equal(hookA2.pendingSortFocus, null)

    // Subsequent commit with different date range & offset while focus is on body never gets focused by any stale frame
    mockDoc.activeElement = mockDoc.body
    harnessA.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: nextRangeKey,
      activeQueryKey: nextRangeKey,
      readyData: { total: 2 },
      hasError: false,
      transactionId: null,
      workspace: wsNextRange,
    })
    harnessA.flushPassiveEffects()
    assert.deepEqual(newFocusLog, [])
    assert.deepEqual(fallbackLog, [])

    // Scenario B: diverging date range / offset while loading clears synchronously with zero focus calls
    mockDoc.activeElement = mockDoc.body
    const harnessB = mountLayoutHarness(runScenario)
    const hookB0 = harnessB.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: fromQueryKey,
      activeQueryKey: fromQueryKey,
      readyData: { total: 5 },
      hasError: false,
      transactionId: null,
      workspace: wsSettled,
    })
    hookB0.setPendingSortFocus({
      column: "date",
      fromQueryKey,
      expectedQueryKey,
      view: "transactions",
    })
    harnessB.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: expectedQueryKey,
      activeQueryKey: expectedQueryKey,
      readyData: null,
      hasError: false,
      transactionId: null,
      workspace: wsSettled,
    })
    const hookB2 = harnessB.commit({
      isLive: true,
      view: "transactions",
      currentQueryKey: nextRangeKey,
      activeQueryKey: nextRangeKey,
      readyData: { total: 2 },
      hasError: false,
      transactionId: null,
      workspace: wsNextRange,
    })
    harnessB.flushPassiveEffects()
    assert.equal(hookB2.pendingSortFocus, null)
    assert.deepEqual(newFocusLog, [])
    assert.deepEqual(fallbackLog, [])
    assert.equal(rafCalls, 0)
  } finally {
    globalThis.requestAnimationFrame = originalRaf
  }
})

test("buildAvailableCurrencyTotals unions current totals, previous totals, and category_changes without duplicates", () => {
  const merged = buildAvailableCurrencyTotals({
    totals: [
      { currency: "KRW", net_minor: 500000, estimated_count: 0, count: 4 },
      { currency: "JPY", net_minor: 1200, estimated_count: 0, count: 1 },
    ],
    previous_totals: [
      { currency: "KRW", net_minor: 320000, estimated_count: 0, count: 3 },
      { currency: "USD", net_minor: 4500, estimated_count: 0, count: 1 },
    ],
    category_changes: [
      { major_id: "food", currency: "USD", current_minor: 0, previous_minor: 4500, delta_minor: -4500 },
      { major_id: "travel", currency: "EUR", current_minor: 0, previous_minor: 2000, delta_minor: -2000 },
    ],
  })
  assert.deepEqual(
    merged.map((entry) => [entry.currency, entry.net_minor]),
    [
      ["KRW", 500000],
      ["JPY", 1200],
      ["USD", 0],
      ["EUR", 0],
    ],
  )
  assert.deepEqual(buildAvailableCurrencyTotals(null), [])
})

test("reconcilePrivateNotesSave updates metadata while preserving newer diverged draft edits", () => {
  const untouched = reconcilePrivateNotesSave({
    savedNote: "커피",
    savedTags: "식비, 카페",
    currentNote: "커피",
    currentTags: "식비, 카페",
    serverPrivate: { note: "커피", tags: ["식비", "카페"] },
  })
  assert.deepEqual(untouched, {
    metadata: { note: "커피", tags: ["식비", "카페"] },
    note: "커피",
    tags: "식비, 카페",
  })

  const diverged = reconcilePrivateNotesSave({
    savedNote: "커피",
    savedTags: "식비",
    currentNote: "커피와 디저트",
    currentTags: "식비, 간식",
    serverPrivate: { note: "커피", tags: ["식비"] },
  })
  assert.deepEqual(diverged, {
    metadata: { note: "커피", tags: ["식비"] },
    note: "커피와 디저트",
    tags: "식비, 간식",
  })
})

test("createScopedAsyncRunner aborts in-flight ledger writes on account/group scope switch or unmount", () => {
  const runner = createScopedAsyncRunner("user1:")
  const task1 = runner.start()
  assert.equal(task1.signal.aborted, false)
  assert.equal(task1.isStale(), false)
  assert.equal(task1.isCurrent(), true)
  assert.equal(runner.getActiveCount(), 1)

  // Account switch invalidates and aborts previous account's in-flight write
  runner.setScope("user2:")
  assert.equal(task1.signal.aborted, true)
  assert.equal(task1.isStale(), true)
  assert.equal(task1.isCurrent(), false)
  assert.equal(runner.isCurrentScope("user1:"), false)
  assert.equal(runner.isCurrentScope("user2:"), true)
  assert.equal(runner.getActiveCount(), 0)

  const task2 = runner.start()
  assert.equal(task2.signal.aborted, false)
  assert.equal(task2.isStale(), false)

  // Unmount aborts remaining writes
  runner.dispose()
  assert.equal(task2.signal.aborted, true)
  assert.equal(task2.isStale(), true)
  assert.equal(runner.isCurrentScope("user2:"), false)
})
