import assert from "node:assert/strict"
import test from "node:test"
import {
  PRIMARY_ISSUERS,
  buildOverviewDerivation,
  connectStageFor,
  connectionIssueInfo,
  issuerSelectionPath,
  reconcileSelectedCardIds,
  sortIssuersForConnect,
  transactionsPath,
} from "./cards-utils.js"

test("transactionsPath formats single and multiple card IDs with optional date bounds", () => {
  assert.equal(
    transactionsPath([7], "2026-09-01", "2026-12-01"),
    "/ledger?view=transactions&card=7&from=2026-09-01&to=2026-12-01",
  )
  assert.equal(
    transactionsPath([7, 8], "2026-09-01", "2026-12-01"),
    "/ledger?view=transactions&cards=7%2C8&from=2026-09-01&to=2026-12-01",
  )
  assert.equal(transactionsPath([7]), "/ledger?view=transactions&card=7")
  assert.equal(transactionsPath([]), "/ledger?view=transactions")
})

test("connectStageFor selects stage 1, 2, or 3 based on issuer support, link state, and reauth", () => {
  const issuers = [
    { code: "0304", name: "NH농협카드" },
    { code: "0303", name: "삼성카드" },
  ]
  const connections = [
    { issuer: "0304", disconnect_pending: false, sync_status: "current" },
    { issuer: "0303", disconnect_pending: false, sync_status: "reauth" },
    { issuer: "0306", disconnect_pending: true, sync_status: "disconnect_pending" },
    { issuer: "0311", disconnect_pending: false, sync_status: "current" },
  ]

  assert.equal(connectStageFor("", connections, issuers), 1)
  assert.equal(connectStageFor(null, connections, issuers), 1)
  assert.equal(connectStageFor("9999", connections, issuers), 1)

  // Active non-reauth connection -> stage 3 (even for legacy issuer not in password issuers)
  assert.equal(connectStageFor("0304", connections, issuers), 3)
  assert.equal(connectStageFor("0311", connections, issuers), 3)

  // Reauth flag or sync_status === "reauth" on supported issuer -> stage 2
  assert.equal(connectStageFor("0304", connections, issuers, true), 2)
  assert.equal(connectStageFor("0303", connections, issuers, false), 2)

  // Supported unconnected issuer -> stage 2
  assert.equal(connectStageFor("0304", [], issuers), 2)

  // disconnect_pending ALWAYS returns stage 1 even for supported issuers or reauth deep links
  assert.equal(connectStageFor("0306", connections, issuers), 1)
  assert.equal(connectStageFor("0306", connections, issuers, true), 1)
  assert.equal(
    connectStageFor("0306", connections, [...issuers, { code: "0306", name: "신한카드" }]),
    1,
  )
  assert.equal(
    connectStageFor("0306", connections, [...issuers, { code: "0306", name: "신한카드" }], true),
    1,
  )
})

test("reconcileSelectedCardIds retains only available unregistered card IDs for the active issuer", () => {
  const cards = [
    { id: 1, issuer: "0304", available: true, registered: false },
    { id: 2, issuer: "0304", available: false, registered: false },
    { id: 3, issuer: "0304", available: true, registered: true },
    { id: 4, issuer: "0303", available: true, registered: false },
    { id: 5, issuer: "0304", available: true, registered: false },
  ]
  assert.deepEqual(reconcileSelectedCardIds([1, 2, 3, 4, 5, 999], cards, "0304"), [1, 5])
  assert.deepEqual(reconcileSelectedCardIds([2, 3], cards, "0304"), [])
  assert.deepEqual(reconcileSelectedCardIds([1, 5], cards, ""), [])
})

test("sortIssuersForConnect prioritizes NH, Samsung, Shinhan and merges legacy connected issuers", () => {
  const sorted = sortIssuersForConnect(
    [
      { code: "0301", name: "KB국민카드" },
      { code: "0306", name: "신한카드" },
      { code: "0309", name: "우리카드" },
      { code: "0303", name: "삼성카드" },
      { code: "0304", name: "NH농협카드" },
    ],
    [
      { issuer: "0304", issuer_name: "NH농협카드" },
      { issuer: "0302", issuer_name: "현대카드" },
    ],
  )

  assert.deepEqual(PRIMARY_ISSUERS, ["0304", "0303", "0306"])
  assert.deepEqual(
    sorted.map((item) => item.code),
    ["0304", "0303", "0306", "0301", "0309", "0302"],
  )
})

test("issuerSelectionPath and connectionIssueInfo map routes and status tones cleanly", () => {
  assert.equal(issuerSelectionPath("0304"), "/cards/connect?issuer=0304")
  assert.equal(issuerSelectionPath("0304", true), "/cards/connect?issuer=0304&reconnect=1")

  assert.deepEqual(connectionIssueInfo("reauth"), { label: "다시 인증 필요", tone: "warning" })
  assert.deepEqual(connectionIssueInfo("retry"), { label: "마지막 조회 실패", tone: "negative" })
  assert.deepEqual(connectionIssueInfo("disconnect_pending"), {
    label: "연결 해제 확인 필요",
    tone: "warning",
  })
  assert.deepEqual(connectionIssueInfo("unavailable"), {
    label: "조회할 수 없는 등록 카드 있음",
    tone: "warning",
  })
  assert.deepEqual(connectionIssueInfo("current"), { label: "", tone: "positive" })
})

test("buildOverviewDerivation computes registered, archived, resume, and reauth flags cleanly", () => {
  const overview = {
    issuers: [{ code: "0304", name: "NH농협카드" }],
    connections: [
      { issuer: "0304", disconnect_pending: false, sync_status: "reauth", last_discovered_at: "2026-12-01" },
      { issuer: "0303", disconnect_pending: true, sync_status: "disconnect_pending", last_discovered_at: null },
    ],
    cards: [
      { id: 1, issuer: "0304", registered: false, available: true, unregistered_at: null },
      { id: 2, issuer: "0303", registered: false, available: false, unregistered_at: "2026-11-30" },
    ],
  }

  const derived = buildOverviewDerivation(overview)
  assert.equal(derived.registered.length, 0)
  assert.equal(derived.archived.length, 1)
  assert.equal(derived.connected.has("0304"), true)
  assert.equal(derived.connected.has("0303"), false)
  assert.equal(derived.pending.length, 1)
  assert.equal(derived.resume, true)
  assert.equal(derived.resumeConnection?.issuer, "0304")
  assert.equal(derived.reauthenticate, true)
})
