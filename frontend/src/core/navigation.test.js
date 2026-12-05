import assert from "node:assert/strict"
import test from "node:test"
import {
  TOKEN_PATTERN,
  carriesAccountHistory,
  parseRoute,
  returnDestination,
  routeTarget,
} from "./navigation.js"

const VALID_TOKEN = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"

test("TOKEN_PATTERN accepts 43-character base64url tokens and rejects invalid lengths or characters", () => {
  assert.equal(VALID_TOKEN.length, 43)
  assert.equal(TOKEN_PATTERN.test(VALID_TOKEN), true)
  assert.equal(TOKEN_PATTERN.test(`${VALID_TOKEN}x`), false)
  assert.equal(TOKEN_PATTERN.test(VALID_TOKEN.slice(0, 42)), false)
  assert.equal(TOKEN_PATTERN.test(`${VALID_TOKEN.slice(0, 42)}!`), false)
})

test("returnDestination allows safe private destinations and rejects open redirects or public paths", () => {
  assert.equal(returnDestination("https://evil.com"), "")
  assert.equal(returnDestination("//evil.com"), "")
  assert.equal(returnDestination("/login"), "")
  assert.equal(returnDestination(`/ledger?q=${"a".repeat(2045)}`), "")
  assert.equal(returnDestination("/groups/4?month=2026-11"), "/groups/4?month=2026-11")
  assert.equal(returnDestination("/ledger/transactions/15?view=transactions"), "/ledger/transactions/15?view=transactions")
  assert.equal(returnDestination(""), "")
  assert.equal(returnDestination(null), "")
})

test("parseRoute normalizes legacy fragments, trailing slashes, unknown paths, and invite forwarding", () => {
  assert.deepEqual(parseRoute("", ""), { path: "/ledger", search: "" })
  assert.deepEqual(parseRoute("#/", ""), { path: "/ledger", search: "" })
  assert.deepEqual(parseRoute("#transactions", ""), { path: "/ledger", search: "view=transactions" })
  assert.deepEqual(parseRoute("#groups/9/", ""), { path: "/groups/9", search: "" })
  assert.deepEqual(parseRoute("#groups", ""), { path: "/groups", search: "" })
  assert.deepEqual(parseRoute("#cards", ""), { path: "/cards", search: "" })
  assert.deepEqual(parseRoute("#unknown/path", ""), { path: "/not-found", search: "" })
  assert.deepEqual(parseRoute("", `?invite=${VALID_TOKEN}`), { path: `/invite/${VALID_TOKEN}`, search: "" })
  assert.deepEqual(parseRoute(`#/verify/${VALID_TOKEN}`, `?invite=${VALID_TOKEN}`), {
    path: `/verify/${VALID_TOKEN}`,
    search: `invite=${VALID_TOKEN}`,
  })
  assert.deepEqual(parseRoute(`#/verify/${VALID_TOKEN}?invite=existing_tok`, `?invite=${VALID_TOKEN}`), {
    path: `/verify/${VALID_TOKEN}`,
    search: "invite=existing_tok",
  })
})

test("carriesAccountHistory identifies private account surfaces except email confirmation links", () => {
  assert.equal(carriesAccountHistory("/ledger"), true)
  assert.equal(carriesAccountHistory("/ledger/transactions/12"), true)
  assert.equal(carriesAccountHistory("/cards"), true)
  assert.equal(carriesAccountHistory("/cards/connect"), true)
  assert.equal(carriesAccountHistory("/groups/3"), true)
  assert.equal(carriesAccountHistory("/settings"), true)
  assert.equal(carriesAccountHistory("/settings/email/abc"), false)
  assert.equal(carriesAccountHistory("/invite/abc"), false)
  assert.equal(carriesAccountHistory("/login"), false)
})

test("routeTarget joins path and optional query cleanly", () => {
  assert.equal(routeTarget("/ledger"), "/ledger")
  assert.equal(routeTarget("/ledger", ""), "/ledger")
  assert.equal(routeTarget("/ledger", "view=transactions"), "/ledger?view=transactions")
  assert.equal(routeTarget("/groups/2", new URLSearchParams({ panel: "members" })), "/groups/2?panel=members")
})
