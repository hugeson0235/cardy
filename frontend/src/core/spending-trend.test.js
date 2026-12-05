import assert from "node:assert/strict"
import test from "node:test"
import { buildSpendingTrend } from "./spending-trend.js"

const day = (date, currency, net_minor, count = 1) => ({ date, totals: [{ currency, net_minor, count }] })
const span = (from, to) => ({ from, to })

test("accumulates signed net spending in the selected currency and fills dates inside each period", () => {
  const points = buildSpendingTrend({
    period: span("2026-11-01", "2026-11-04"),
    comparison_period: span("2026-10-01", "2026-10-03"),
    daily: [day("2026-11-01", "USD", 4500), day("2026-11-02", "KRW", 8000),
      day("2026-11-03", "USD", -2500), day("2026-11-04", "USD", 0), day("2026-11-05", "USD", 1400)],
    comparison_daily: [day("2026-10-02", "USD", 900), day("2026-10-03", "USD", -1700)],
  }, "USD")

  assert.deepEqual(points, [
    { current: { date: "2026-11-01", net: 4500, cumulative: 4500, count: 1 },
      previous: { date: "2026-10-01", net: 0, cumulative: 0, count: 0 } },
    { current: { date: "2026-11-02", net: 0, cumulative: 4500, count: 0 },
      previous: { date: "2026-10-02", net: 900, cumulative: 900, count: 1 } },
    { current: { date: "2026-11-03", net: -2500, cumulative: 2000, count: 1 },
      previous: { date: "2026-10-03", net: -1700, cumulative: -800, count: 1 } },
    { current: { date: "2026-11-04", net: 0, cumulative: 2000, count: 1 }, previous: null },
  ])
})

test("a shorter leap-year month stops while the longer comparison keeps its exact dates", () => {
  const points = buildSpendingTrend({
    period: span("2024-02-01", "2024-02-29"),
    comparison_period: span("2024-01-01", "2024-01-31"),
    daily: [day("2024-02-29", "KRW", 9900)],
    comparison_daily: [day("2024-01-31", "KRW", 7700)],
  }, "KRW")

  assert.equal(points.length, 31)
  assert.equal(points[28].current.date, "2024-02-29")
  assert.equal(points[28].current.cumulative, 9900)
  assert.equal(points[29].current, null)
  assert.equal(points[30].previous.date, "2024-01-31")
  assert.equal(points[30].previous.cumulative, 7700)
})

test("future periods have no points and the first month needs no comparison bounds", () => {
  assert.deepEqual(buildSpendingTrend({
    period: span(null, null), comparison_period: span(null, null), daily: [day("2026-12-01", "KRW", 100)],
  }, "KRW"), [])

  assert.deepEqual(buildSpendingTrend({
    period: span("0001-01-01", "0001-01-01"), comparison_period: span(null, null), daily: [],
  }, "KRW"), [{ current: { date: "0001-01-01", net: 0, cumulative: 0, count: 0 }, previous: null }])
})
