import assert from "node:assert/strict"
import test from "node:test"
import { assetUrl, productAsset } from "./card-assets.js"
import {
  buildAllCategoryChanges,
  buildCategoryBreakdown,
  categoryDisplay,
  categorySource,
  groupTransactionsByDate,
  shortCardLabel,
  shouldGroupTransactionsByDate,
} from "./transaction-utils.js"

test("buildCategoryBreakdown attaches delta_minor and flags non-positive totals or refunds", () => {
  const positive = buildCategoryBreakdown({
    totals: [{ currency: "KRW", net_minor: 50000 }],
    categories: [
      { major_id: "food", minor_id: "cafe", totals: [{ currency: "KRW", net_minor: 15000 }] },
      { major_id: "food", minor_id: "dining", totals: [{ currency: "KRW", net_minor: 25000 }] },
      { major_id: null, minor_id: null, totals: [{ currency: "KRW", net_minor: 10000 }] },
    ],
    category_changes: [
      { major_id: "food", currency: "KRW", current_minor: 40000, previous_minor: 28000, delta_minor: 12000 },
      { major_id: null, currency: "KRW", current_minor: 10000, previous_minor: 15000, delta_minor: -5000 },
    ],
  }, "KRW")

  assert.equal(positive.total, 50000)
  assert.equal(positive.allPositive, true)
  assert.equal(positive.items[0].key, "food")
  assert.equal(positive.items[0].amount, 40000)
  assert.equal(positive.items[0].delta_minor, 12000)
  assert.deepEqual(positive.items[0].expenses, [
    { id: "dining", amount: 25000 },
    { id: "cafe", amount: 15000 },
  ])
  assert.equal(positive.items[1].key, "unclassified")
  assert.equal(positive.items[1].delta_minor, -5000)

  const refunded = buildCategoryBreakdown({
    totals: [{ currency: "KRW", net_minor: 10000 }],
    categories: [
      { major_id: "food", minor_id: "cafe", totals: [{ currency: "KRW", net_minor: 20000 }] },
      { major_id: "shopping", minor_id: "apparel", totals: [{ currency: "KRW", net_minor: -10000 }] },
    ],
    category_changes: [],
  }, "KRW")
  assert.equal(refunded.allPositive, false)

  const sameMajorRefund = buildCategoryBreakdown({
    totals: [{ currency: "KRW", net_minor: 10000 }],
    categories: [
      { major_id: "food", minor_id: "cafe", totals: [{ currency: "KRW", net_minor: 20000 }] },
      { major_id: "food", minor_id: "dining", totals: [{ currency: "KRW", net_minor: -10000 }] },
    ],
    category_changes: [],
  }, "KRW")
  assert.equal(sameMajorRefund.items[0].amount, 10000)
  assert.equal(sameMajorRefund.allPositive, false)

  const zeroTotal = buildCategoryBreakdown({
    totals: [],
    categories: [],
    category_changes: [{ major_id: "leisure", currency: "KRW", current_minor: 0, previous_minor: 40000, delta_minor: -40000 }],
  }, "KRW")
  assert.equal(zeroTotal.total, 0)
  assert.equal(zeroTotal.allPositive, false)
})

test("buildAllCategoryChanges returns all currency-matched changes sorted by abs(delta_minor) even when current categories are empty", () => {
  const changes = buildAllCategoryChanges({
    totals: [],
    categories: [],
    category_changes: [
      { major_id: "food", currency: "KRW", current_minor: 0, previous_minor: 12000, delta_minor: -12000 },
      { major_id: "leisure", currency: "KRW", current_minor: 0, previous_minor: 85000, delta_minor: -85000 },
      { major_id: "transport", currency: "KRW", current_minor: 30000, previous_minor: 0, delta_minor: 30000 },
      { major_id: "shopping", currency: "KRW", current_minor: 5000, previous_minor: 1000, delta_minor: 4000 },
      { major_id: "food", currency: "USD", current_minor: 0, previous_minor: 99000, delta_minor: -99000 },
    ],
  }, "KRW")

  assert.equal(changes.length, 4)
  assert.deepEqual(
    changes.map((entry) => entry.major_id),
    ["leisure", "transport", "food", "shopping"],
  )
})

test("shouldGroupTransactionsByDate distinguishes chronological vs amount sorts and groupTransactionsByDate groups consecutive dates", () => {
  assert.equal(shouldGroupTransactionsByDate(""), true)
  assert.equal(shouldGroupTransactionsByDate("oldest"), true)
  assert.equal(shouldGroupTransactionsByDate("amount_high"), false)
  assert.equal(shouldGroupTransactionsByDate("amount_low"), false)

  const grouped = groupTransactionsByDate([
    { id: 1, occurred_on: "2026-12-05" },
    { id: 2, occurred_on: "2026-12-05" },
    { id: 3, occurred_on: "2026-12-04" },
  ])
  assert.equal(grouped.length, 2)
  assert.equal(grouped[0].date, "2026-12-05")
  assert.deepEqual(grouped[0].rows.map((row) => row.id), [1, 2])
  assert.equal(grouped[1].date, "2026-12-04")
  assert.deepEqual(grouped[1].rows.map((row) => row.id), [3])
})

test("productAsset matches exact NH 문화누리카드 aliases and rejects other cards or issuers", () => {
  const matched = productAsset({ issuer: "0304", label: "NH채움 문화누리 카드" })
  assert.equal(matched?.file, "nh-culture-nuri-2017.gif")
  assert.equal(matched?.credit, "한국문화예술위원회")

  assert.equal(productAsset({ issuer: "0304", label: "올바른FLEX카드" }), undefined)
  assert.equal(productAsset({ issuer: "0306", label: "문화누리카드" }), undefined)

  assert.equal(assetUrl("nh-nonghyup-card-logo.png"), "./static/brand/nh-nonghyup-card-logo.png")
  assert.equal(assetUrl("nh-nonghyup-card-logo.png", "/agent/"), "/agent/static/brand/nh-nonghyup-card-logo.png")
})

test("transaction display helpers format card labels, category source, and category display", () => {
  const taxonomy = { major: { food: "식비" }, minor: { cafe: "카페" } }
  assert.equal(shortCardLabel({ card_label: "주력카드", card_masked_number: "1234-****-****-5678" }), "주력카드 · 5678")
  assert.equal(categorySource({ reviewed: true, source: "model" }), "내가 확인")
  assert.equal(categorySource({ source: "manual" }), "내가 수정")
  assert.equal(categoryDisplay({ category: { major_id: "food", minor_id: "cafe" } }, taxonomy), "카페")
  assert.equal(categoryDisplay({ category: { state: "failed" } }, taxonomy), "분류 오류")
})
