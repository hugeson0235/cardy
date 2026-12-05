import assert from "node:assert/strict"
import test from "node:test"
import {
  PRIMARY_ISSUERS,
  applyDisconnectFocusStep,
  buildOverviewDerivation,
  cardsRouteKey,
  connectStageFor,
  connectionIssueInfo,
  issuerSelectionPath,
  reconcileSelectedCardIds,
  resolveDisconnectFocusAction,
  resolveMutationFollowUp,
  shouldAcceptGetSnapshot,
  shouldAcceptMutationSnapshot,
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

test("disconnect focus handoff focuses destination heading on return to ConnectWizard or CardsOverview and clears once", () => {
  assert.equal(cardsRouteKey("/cards", ""), "/cards")
  assert.equal(cardsRouteKey("/cards/connect", "?issuer=0303"), "/cards/connect?issuer=0303")
  assert.equal(cardsRouteKey("/cards/connect", "issuer=0303"), "/cards/connect?issuer=0303")

  let pending = "/cards/issuer/0303"
  const clearPending = () => {
    pending = ""
  }

  // Still on issuer holdings before history.back() settles -> waits without clearing
  assert.equal(
    resolveDisconnectFocusAction({
      pendingFromKey: pending,
      currentRouteKey: "/cards/issuer/0303",
    }),
    "wait",
  )

  // Returned to ConnectWizard via recovery link history -> focuses ConnectWizard heading & clears immediately
  let wizardFocused = 0
  let overviewFocused = 0
  const wizardHeading = {
    focus() {
      wizardFocused += 1
    },
  }
  const overviewHeading = {
    focus() {
      overviewFocused += 1
    },
  }
  const doc = {
    body: { isConnected: true },
    documentElement: {},
    activeElement: null,
  }
  doc.activeElement = doc.body

  const wizardContainer = {
    contains: () => false,
    querySelector: (selector) => (selector === "[data-cards-heading]" ? wizardHeading : null),
  }
  const overviewContainer = {
    contains: () => false,
    querySelector: (selector) => (selector === "[data-cards-heading]" ? overviewHeading : null),
  }

  assert.equal(
    applyDisconnectFocusStep({
      pendingFromKey: pending,
      currentRouteKey: "/cards/connect?issuer=0303",
      clearPending,
      container: wizardContainer,
      doc,
    }),
    "focused",
  )
  assert.equal(wizardFocused, 1)
  assert.equal(pending, "")

  // Subsequent visit to CardsOverview does NOT trigger stale focus handoff
  assert.equal(
    applyDisconnectFocusStep({
      pendingFromKey: pending,
      currentRouteKey: "/cards",
      clearPending,
      container: overviewContainer,
      doc,
    }),
    "none",
  )
  assert.equal(overviewFocused, 0)

  // Returning directly to CardsOverview focuses overview heading cleanly, and skips focus steal if user moved focus elsewhere
  pending = "/cards/issuer/0304"
  const externalControl = { isConnected: true }
  doc.activeElement = externalControl
  assert.equal(
    applyDisconnectFocusStep({
      pendingFromKey: pending,
      currentRouteKey: "/cards",
      clearPending,
      container: overviewContainer,
      doc,
    }),
    "cleared",
  )
  assert.equal(overviewFocused, 0)
  assert.equal(pending, "")

  pending = "/cards/issuer/0304"
  doc.activeElement = doc.body
  assert.equal(
    applyDisconnectFocusStep({
      pendingFromKey: pending,
      currentRouteKey: "/cards",
      clearPending,
      container: overviewContainer,
      doc,
    }),
    "focused",
  )
  assert.equal(overviewFocused, 1)
  assert.equal(pending, "")
})

test("resolveMutationFollowUp revalidates destination after cross-route mutation or error while visible and defers while hidden", () => {
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: true,
      hasOverviewResult: true,
      hadError: false,
      visible: true,
    }),
    "revalidate",
  )
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: true,
      hasOverviewResult: true,
      hadError: false,
      visible: false,
    }),
    "defer",
  )
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: false,
      hasOverviewResult: true,
      hadError: false,
      visible: true,
    }),
    "apply_only",
  )
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: false,
      hasOverviewResult: false,
      hadError: true,
      visible: true,
    }),
    "revalidate",
  )
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: false,
      hasOverviewResult: false,
      hadError: true,
      visible: false,
    }),
    "defer",
  )
  assert.equal(
    resolveMutationFollowUp({
      routeChanged: false,
      hasOverviewResult: true,
      staleMutationSnapshot: true,
      hadError: false,
      visible: true,
    }),
    "revalidate",
  )
})

test("snapshot epoch monotonicity rejects pre-mutation recovery GETs and accepts fresh post-mutation GETs", () => {
  // Recovery GET #2 started at epoch 0 (gen 3), then mutation 2 committed (epoch 2, activeGen 4)
  assert.equal(
    shouldAcceptGetSnapshot({
      aborted: false,
      mounted: true,
      sameUser: true,
      requestGen: 3,
      activeGen: 4,
      startedAtEpoch: 0,
      latestSnapshotEpoch: 2,
    }),
    false,
  )

  // Even if activeGen matched, a GET started before latestSnapshotEpoch committed must be rejected
  assert.equal(
    shouldAcceptGetSnapshot({
      aborted: false,
      mounted: true,
      sameUser: true,
      requestGen: 4,
      activeGen: 4,
      startedAtEpoch: 1,
      latestSnapshotEpoch: 2,
    }),
    false,
  )

  // A subsequent fresh GET started after mutation 2 committed is accepted
  assert.equal(
    shouldAcceptGetSnapshot({
      aborted: false,
      mounted: true,
      sameUser: true,
      requestGen: 5,
      activeGen: 5,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    true,
  )

  // Aborted, unmounted, or cross-user responses are rejected
  assert.equal(
    shouldAcceptGetSnapshot({
      aborted: true,
      mounted: true,
      sameUser: true,
      requestGen: 5,
      activeGen: 5,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldAcceptGetSnapshot({
      aborted: false,
      mounted: true,
      sameUser: false,
      requestGen: 5,
      activeGen: 5,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )

  // Mutation snapshot monotonicity: earlier mutation 1 cannot overwrite already-committed mutation 2
  assert.equal(
    shouldAcceptMutationSnapshot({
      aborted: false,
      mounted: true,
      sameUser: true,
      mutationEpoch: 2,
      latestSnapshotEpoch: 0,
    }),
    true,
  )
  assert.equal(
    shouldAcceptMutationSnapshot({
      aborted: false,
      mounted: true,
      sameUser: true,
      mutationEpoch: 1,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
})
