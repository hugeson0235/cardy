import assert from "node:assert/strict"
import test from "node:test"
import {
  buildLedgerRequestParams,
  compareSignedDecimal,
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

test("resolveSortFocusAction waits during route/query reload, focuses on settlement, and clears on mismatch or error", () => {
  const pending = { column: "amount", fromSort: "", sort: "amount_high", view: "calendar" }
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: null, view: "calendar", sort: "", readyData: {} }),
    "idle",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "calendar", sort: "", readyData: {} }),
    "wait",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "calendar", sort: "amount_high", readyData: null }),
    "wait",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: false, pendingSortFocus: pending, view: "calendar", sort: "amount_high", readyData: {} }),
    "wait",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "calendar", sort: "amount_high", readyData: { total: 2 } }),
    "focus",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "transactions", sort: "amount_high", readyData: {} }),
    "clear",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "calendar", sort: "amount_high", hasError: true, readyData: null }),
    "clear",
  )
  assert.equal(
    resolveSortFocusAction({ isLive: true, pendingSortFocus: pending, view: "calendar", sort: "amount_high", readyData: {}, transactionId: 101 }),
    "clear",
  )
})
