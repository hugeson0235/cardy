import assert from "node:assert/strict"
import test from "node:test"
import {
  canStepYear,
  formatMonth,
  monthGrid,
  parseMonth,
} from "./month-stepper-utils.js"

test("parseMonth parses valid YYYY-MM strings and boundary values", () => {
  assert.deepEqual(parseMonth("2026-12"), { year: 2026, monthNumber: 12 })
  assert.deepEqual(parseMonth("0001-01"), { year: 1, monthNumber: 1 })
  assert.deepEqual(parseMonth("9999-12"), { year: 9999, monthNumber: 12 })
})

test("parseMonth is pure and deterministic without reading the wall clock", () => {
  const RealDate = globalThis.Date
  globalThis.Date = class BrokenDate {
    constructor() {
      throw new Error("parseMonth must not read wall clock")
    }
  }
  try {
    for (const invalid of ["", null, undefined, "invalid", "2026-00", "2026-13", "0000-01", "10000-01"]) {
      assert.deepEqual(parseMonth(invalid), { year: 2026, monthNumber: 1 })
    }
    assert.deepEqual(parseMonth("invalid", "2025-07"), { year: 2025, monthNumber: 7 })
    assert.deepEqual(parseMonth("invalid", "also-bad"), { year: 2026, monthNumber: 1 })
  } finally {
    globalThis.Date = RealDate
  }
})

test("formatMonth clamps year and monthNumber within 0001-01..9999-12", () => {
  assert.equal(formatMonth(0, 1), "0001-01")
  assert.equal(formatMonth(10000, 12), "9999-12")
  assert.equal(formatMonth(2026, 0), "2026-01")
  assert.equal(formatMonth(2026, 13), "2026-12")
  assert.equal(formatMonth(Number.NaN, Number.NaN), "0001-01")
})

test("canStepYear guards 0001..9999 year boundaries and invalid deltas", () => {
  assert.equal(canStepYear(1, -1), false)
  assert.equal(canStepYear(9999, 1), false)
  assert.equal(canStepYear(2026, -1), true)
  assert.equal(canStepYear(1, 1), true)
  assert.equal(canStepYear(9999, -1), true)
  assert.equal(canStepYear(2026, 0), false)
  assert.equal(canStepYear(1, -2), false)
  assert.equal(canStepYear(9998, 2), false)
  assert.equal(canStepYear(0, -1), false)
  assert.equal(canStepYear(Number.NaN, 1), false)
})

test("monthGrid builds 12 ordered entries with clamped year padding", () => {
  const entries = monthGrid(2026)
  assert.equal(entries.length, 12)
  assert.deepEqual(entries[0], { value: "2026-01", label: "1월", number: 1 })
  assert.deepEqual(entries[11], { value: "2026-12", label: "12월", number: 12 })
  assert.deepEqual(
    entries.map((item) => item.label),
    ["1월", "2월", "3월", "4월", "5월", "6월", "7월", "8월", "9월", "10월", "11월", "12월"],
  )

  const minEntries = monthGrid(0)
  assert.equal(minEntries[0].value, "0001-01")
  assert.equal(minEntries[11].value, "0001-12")

  const maxEntries = monthGrid(10000)
  assert.equal(maxEntries[0].value, "9999-01")
  assert.equal(maxEntries[11].value, "9999-12")
})
