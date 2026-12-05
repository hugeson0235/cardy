import assert from "node:assert/strict"
import test from "node:test"
import { clampMonth, dateLabel, money, shiftMonth } from "./client.js"
import { ledgerFilters, ledgerQuery } from "./ledger-filters.js"

test("ledgerFilters validates ISO dates strictly and falls back safely", () => {
  const invalidDay = ledgerFilters("view=transactions&day=2026-02-30", false, "2026-12")
  assert.equal(invalidDay.scope.day, undefined)
  assert.equal(invalidDay.month, "2026-12")

  const validDay = ledgerFilters("view=transactions&day=2026-02-28", false, "2026-12")
  assert.equal(validDay.scope.day, "2026-02-28")
  assert.equal(validDay.month, "2026-02")

  const leapDay = ledgerFilters("view=calendar&day=2024-02-29", false, "2026-12")
  assert.equal(leapDay.scope.day, "2024-02-29")
  assert.equal(leapDay.month, "2024-02")

  const invalidRange = ledgerFilters("view=transactions&from=2026-05-10&to=2026-05-01", false, "2026-12")
  assert.equal(invalidRange.scope.from, undefined)
  assert.equal(invalidRange.scope.to, undefined)
  assert.equal(invalidRange.month, "2026-12")
})

test("ledgerFilters enforces parameter precedence rules", () => {
  const cardOverridesCards = ledgerFilters("card=5&cards=1,2", false, "2026-12")
  assert.equal(cardOverridesCards.personOrCard, "5")
  assert.equal(cardOverridesCards.cardIds, "")

  const multiCardsOnly = ledgerFilters("cards=1,2,3", false, "2026-12")
  assert.equal(multiCardsOnly.personOrCard, "")
  assert.equal(multiCardsOnly.cardIds, "1,2,3")

  const dayOverridesRange = ledgerFilters("view=transactions&day=2026-11-15&from=2026-11-01&to=2026-11-30", false, "2026-12")
  assert.equal(dayOverridesRange.scope.day, "2026-11-15")
  assert.equal(dayOverridesRange.scope.from, undefined)
  assert.equal(dayOverridesRange.scope.to, undefined)
  assert.equal(dayOverridesRange.month, "2026-11")

  const statsIgnoresDay = ledgerFilters("view=stats&day=2026-11-15&month=2026-10", false, "2026-12")
  assert.equal(statsIgnoresDay.view, "stats")
  assert.equal(statsIgnoresDay.scope.day, undefined)
  assert.equal(statsIgnoresDay.month, "2026-10")

  const monthsWithoutQuery = ledgerFilters("view=transactions&months=3", false, "2026-12")
  assert.equal(monthsWithoutQuery.searchMonths, 1)

  const monthsWithWhitespaceQuery = ledgerFilters("view=transactions&months=3&q=%20%20", false, "2026-12")
  assert.equal(monthsWithWhitespaceQuery.searchMonths, 1)

  const monthsWithQueryAndDay = ledgerFilters("view=transactions&months=3&q=coffee&day=2026-12-01", false, "2026-12")
  assert.equal(monthsWithQueryAndDay.searchMonths, 1)

  const monthsWithQueryAndRange = ledgerFilters("view=transactions&months=3&q=coffee&from=2026-12-01&to=2026-12-05", false, "2026-12")
  assert.equal(monthsWithQueryAndRange.searchMonths, 1)

  const monthsWithQueryOnly = ledgerFilters("view=transactions&months=3&q=coffee", false, "2026-12")
  assert.equal(monthsWithQueryOnly.searchMonths, 3)
})

test("ledgerQuery preserves unrelated params while updating and clearing managed keys", () => {
  const base = "panel=members&share=scope&view=transactions&card=5&cards=1,2&q=coffee&months=3&offset=75"
  const state = ledgerFilters(base, true, "2026-12")
  const updated = ledgerQuery(base, true, {
    ...state,
    view: "stats",
    month: "2026-11",
    personOrCard: "9",
    query: "",
    searchMonths: 1,
    offset: 0,
    scope: { major_id: "food", minor_id: "" },
  })

  assert.equal(updated.get("panel"), "members")
  assert.equal(updated.get("share"), "scope")
  assert.equal(updated.get("view"), null)
  assert.equal(updated.get("month"), "2026-11")
  assert.equal(updated.get("member"), "9")
  assert.equal(updated.get("q"), null)
  assert.equal(updated.get("months"), null)
  assert.equal(updated.get("offset"), null)
  assert.equal(updated.get("major"), "food")
})

test("client month and currency helpers clamp bounds and format KST dates cleanly", () => {
  assert.equal(clampMonth(0, 1), "0001-01")
  assert.equal(clampMonth(10000, 12), "9999-12")
  assert.equal(clampMonth(NaN, NaN), "0001-01")
  assert.equal(shiftMonth("0001-01", -1), "0001-01")
  assert.equal(shiftMonth("9999-12", 1), "9999-12")
  assert.equal(shiftMonth("2026-01", -1), "2025-12")
  assert.equal(money(12500, "KRW"), "12,500원")
  assert.equal(money(null, "KRW"), "0원")
  assert.equal(dateLabel("2026-02-28"), "2월 28일")
})
