import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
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
  shouldAwaitErrorRecovery,
  shouldRetryRecoveryGet,
  sortIssuersForConnect,
  transactionsPath,
  useCardsWorkspace,
} from "./cards-utils.js"

/**
 * Minimal React 19 dispatcher harness supporting useState, useRef, useCallback, useLayoutEffect, useEffect, and useSyncExternalStore.
 */
function mountHook(renderHook) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const states = []
  const refs = []
  const callbacks = []
  const committedLayoutEffects = []
  const committedEffects = []
  let stagedLayoutEffects = []
  let stagedEffects = []
  let hookIndex = 0
  let currentProps = null
  let latestResult = null
  let rerenderScheduled = false
  let mounted = true

  function shallowDepsEqual(prev, next) {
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
          if (mounted) rerenderScheduled = true
        }
      }
      return [states[idx], setState]
    },
    useRef(initial) {
      const idx = hookIndex++
      if (!(idx in refs)) {
        refs[idx] = { current: initial }
      }
      return refs[idx]
    },
    useCallback(fn, deps) {
      const idx = hookIndex++
      const prev = callbacks[idx]
      if (!prev || !shallowDepsEqual(prev.deps, deps)) {
        callbacks[idx] = { fn, deps }
      }
      return callbacks[idx].fn
    },
    useLayoutEffect(create, deps) {
      const idx = hookIndex++
      const prev = committedLayoutEffects[idx]
      const changed = !prev || !shallowDepsEqual(prev.deps, deps)
      stagedLayoutEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
    },
    useEffect(create, deps) {
      const idx = hookIndex++
      const prev = committedEffects[idx]
      const changed = !prev || !shallowDepsEqual(prev.deps, deps)
      stagedEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const idx = hookIndex++
      const value = getSnapshot()
      const prev = committedEffects[idx]
      states[idx] = value
      const storeSlot = idx
      const subChanged = !prev || prev.subscribe !== subscribe
      stagedEffects[idx] = {
        subscribe,
        pending: subChanged,
        cleanup: prev?.cleanup,
        create: () =>
          subscribe(() => {
            const nextVal = getSnapshot()
            if (!Object.is(states[storeSlot], nextVal)) {
              states[storeSlot] = nextVal
              if (mounted) rerenderScheduled = true
            }
          }),
      }
      return states[idx]
    },
  }

  function flushList(list) {
    for (let idx = 0; idx < list.length; idx += 1) {
      const effect = list[idx]
      if (effect?.pending) {
        effect.pending = false
        if (typeof effect.cleanup === "function") effect.cleanup()
        effect.cleanup = effect.create()
      }
    }
  }

  function render(props = currentProps) {
    currentProps = props
    const prevDispatcher = internals.H
    internals.H = dispatcher
    try {
      let guard = 0
      do {
        rerenderScheduled = false
        hookIndex = 0
        stagedLayoutEffects = []
        stagedEffects = []
        latestResult = renderHook(currentProps)
        for (let idx = 0; idx < stagedLayoutEffects.length; idx += 1) {
          committedLayoutEffects[idx] = stagedLayoutEffects[idx]
        }
        for (let idx = 0; idx < stagedEffects.length; idx += 1) {
          committedEffects[idx] = stagedEffects[idx]
        }
        flushList(committedLayoutEffects)
        flushList(committedEffects)
        guard += 1
        if (guard > 25) throw new Error("Too many render updates")
      } while (rerenderScheduled)
    } finally {
      internals.H = prevDispatcher
    }
    return latestResult
  }

  function unmount() {
    mounted = false
    for (const effect of committedLayoutEffects) {
      if (typeof effect?.cleanup === "function") effect.cleanup()
    }
    for (const effect of committedEffects) {
      if (typeof effect?.cleanup === "function") effect.cleanup()
    }
  }

  return {
    render,
    rerender() {
      return rerenderScheduled ? render(currentProps) : latestResult
    },
    unmount,
  }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0))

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

test("shouldAwaitErrorRecovery and shouldRetryRecoveryGet enforce 409 background mode and bounded retry eligibility", () => {
  assert.equal(shouldAwaitErrorRecovery({ recoverOnError: true, status: 500 }), true)
  assert.equal(shouldAwaitErrorRecovery({ recoverOnError: true, status: 409 }), false)
  assert.equal(shouldAwaitErrorRecovery({ recoverOnError: false, status: 500 }), false)

  assert.equal(
    shouldRetryRecoveryGet({
      mounted: true,
      mutationAborted: false,
      sameUser: true,
      visible: true,
      attemptAborted: false,
      attemptOk: false,
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    true,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      mounted: false,
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      mutationAborted: true,
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      visible: false,
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      attemptAborted: true,
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      attemptGen: 3,
      activeGen: 4,
      startedAtEpoch: 2,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
  assert.equal(
    shouldRetryRecoveryGet({
      attemptGen: 4,
      activeGen: 4,
      startedAtEpoch: 1,
      latestSnapshotEpoch: 2,
    }),
    false,
  )
})

test("same-route 409 mutation error triggers background revalidation when visible and defers when hidden", async () => {
  const getCalls = []
  const hook = mountHook(({ route, visible }) =>
    useCardsWorkspace({
      route,
      visible,
      userId: 1,
      fetchOverview: (signal) => {
        const req = deferred()
        getCalls.push({ signal, req })
        return req.promise
      },
    }),
  )

  const snap0 = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: false }] }
  const snap1 = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: true }] }
  const snap2 = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: false }] }

  hook.render({ route: "/cards/connect", visible: true })
  assert.equal(getCalls.length, 1)
  getCalls[0].req.resolve(snap0)
  await flushMicrotasks()
  let state = hook.rerender()
  assert.equal(state.overview, snap0)

  // Visible same-route 409: rethrows immediately WITHOUT freshOverview while starting background GET
  const conflictErr = Object.assign(new Error("이미 등록된 카드예요."), { status: 409 })
  await assert.rejects(
    () => state.runMutation(() => Promise.reject(conflictErr)),
    (err) => err === conflictErr && err.freshOverview === undefined,
  )
  assert.equal(getCalls.length, 2)
  assert.equal(getCalls[1].signal.aborted, false)

  getCalls[1].req.resolve(snap1)
  await flushMicrotasks()
  state = hook.rerender()
  assert.equal(state.overview, snap1)
  assert.equal(state.isDeferredRevalidate(), false)

  // Hidden same-route 409: skips GET while hidden and marks deferred revalidation until visible again
  state = hook.render({ route: "/cards/connect", visible: false })
  await assert.rejects(
    () => state.runMutation(() => Promise.reject(conflictErr)),
    (err) => err === conflictErr,
  )
  assert.equal(getCalls.length, 2)
  assert.equal(state.isDeferredRevalidate(), true)

  state = hook.render({ route: "/cards/connect", visible: true })
  assert.equal(getCalls.length, 3)
  assert.equal(state.isDeferredRevalidate(), false)
  getCalls[2].req.resolve(snap2)
  await flushMicrotasks()
  state = hook.rerender()
  assert.equal(state.overview, snap2)

  hook.unmount()
})

test("failed recovery GET triggers one bounded fallback, surfaces refreshError if cached view stays stale, and retries cleanly", async () => {
  const getCalls = []
  const hook = mountHook(({ route, visible }) =>
    useCardsWorkspace({
      route,
      visible,
      userId: 1,
      fetchOverview: (signal) => {
        const req = deferred()
        getCalls.push({ signal, req })
        return req.promise
      },
    }),
  )

  const snap0 = { issuers: [], connections: [], cards: [{ id: 1, registered: false }] }
  const snap1 = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: true }] }
  const snap2 = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: false }] }

  hook.render({ route: "/cards/connect", visible: true })
  getCalls[0].req.resolve(snap0)
  await flushMicrotasks()
  let state = hook.rerender()

  // Start mutation on /cards/connect, navigate to /cards (destination GET #1 starts), then fail mutation ->
  // recovery GET #2 aborts destination GET #1; recovery GET #2 fails -> ONE bounded fallback GET #3 rescues destination.
  const m1 = deferred()
  const m1Promise = state.runMutation(() => m1.promise)

  state = hook.render({ route: "/cards", visible: true })
  assert.equal(getCalls.length, 2)
  assert.equal(getCalls[1].signal.aborted, false)

  const mutationErr = Object.assign(new Error("연결 확인 실패"), { status: 500 })
  m1.reject(mutationErr)
  await flushMicrotasks()

  // Recovery GET started and aborted destination GET
  assert.equal(getCalls.length, 3)
  assert.equal(getCalls[1].signal.aborted, true)

  // Recovery GET fails transiently -> single bounded fallback GET starts
  getCalls[2].req.reject(Object.assign(new Error("일시적 GET 오류"), { status: 503 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 4)

  // Fallback succeeds -> destination refreshed and issue.freshOverview populated
  getCalls[3].req.resolve(snap1)
  await assert.rejects(
    () => m1Promise,
    (err) => err === mutationErr && err.freshOverview === snap1,
  )
  state = hook.rerender()
  assert.equal(state.overview, snap1)
  assert.equal(state.refreshError, "")
  assert.equal(state.isDeferredRevalidate(), false)

  // Second failure where BOTH recovery GET and bounded fallback fail -> stops after 1 retry, surfaces refreshError & defers
  const m2Err = Object.assign(new Error("저장 실패"), { status: 500 })
  const m2Promise = state.runMutation(() => Promise.reject(m2Err))
  await flushMicrotasks()
  assert.equal(getCalls.length, 5)

  getCalls[4].req.reject(Object.assign(new Error("첫 번째 실패"), { status: 502 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 6)

  getCalls[5].req.reject(Object.assign(new Error("조회 일시 오류"), { status: 503 }))
  await assert.rejects(
    () => m2Promise,
    (err) => err === m2Err && err.freshOverview === undefined,
  )
  assert.equal(getCalls.length, 6)
  state = hook.rerender()
  assert.equal(state.overview, snap1)
  assert.equal(state.refreshError, "조회 일시 오류")
  assert.equal(state.isDeferredRevalidate(), true)

  // Clicking "다시 시도" -> loadOverview(false) clears refreshError and refreshes overview
  const retryPromise = state.loadOverview(false)
  state = hook.rerender()
  assert.equal(state.refreshError, "")
  assert.equal(getCalls.length, 7)
  getCalls[6].req.resolve(snap2)
  const retryResult = await retryPromise
  assert.deepEqual(retryResult, { ok: true, aborted: false, overview: snap2 })
  state = hook.rerender()
  assert.equal(state.overview, snap2)
  assert.equal(state.refreshError, "")
  assert.equal(state.isDeferredRevalidate(), false)

  hook.unmount()
})

test("aborted, superseded, or unmounted recovery GET does not retry and never overwrites newer mutation snapshots", async () => {
  const getCalls = []
  const hook = mountHook(({ route, visible }) =>
    useCardsWorkspace({
      route,
      visible,
      userId: 1,
      fetchOverview: (signal) => {
        const req = deferred()
        getCalls.push({ signal, req })
        return req.promise
      },
    }),
  )

  const snap0 = { issuers: [], connections: [], cards: [{ id: 1, registered: false }] }
  const m2Snap = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: true }] }

  hook.render({ route: "/cards/connect", visible: true })
  getCalls[0].req.resolve(snap0)
  await flushMicrotasks()
  let state = hook.rerender()

  // 1. Superseded by a newer mutation snapshot: recovery GET must abort, NOT retry, and NEVER overwrite m2Snap
  const m1 = deferred()
  const m2 = deferred()
  const m1Promise = state.runMutation(() => m1.promise)
  const m2Promise = state.runMutation(() => m2.promise)

  m1.reject(Object.assign(new Error("M1 실패"), { status: 500 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 2)
  const recovery1 = getCalls[1]

  m2.resolve(m2Snap)
  await m2Promise
  assert.equal(recovery1.signal.aborted, true)

  // Even if recovery1 rejects with a non-abort error (ignoring AbortSignal), NO fallback GET runs and no refreshError appears
  recovery1.req.reject(Object.assign(new Error("늦은 500"), { status: 500 }))
  await assert.rejects(() => m1Promise, (err) => err.message === "M1 실패")
  await flushMicrotasks()
  assert.equal(getCalls.length, 2)
  state = hook.rerender()
  assert.equal(state.overview, m2Snap)
  assert.equal(state.refreshError, "")

  // 2. Superseded by newer route navigation GET: aborted recovery GET must NOT start a fallback
  const m3 = deferred()
  const m3Promise = state.runMutation(() => m3.promise)
  m3.reject(Object.assign(new Error("M3 실패"), { status: 500 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 3)
  const recovery2 = getCalls[2]

  state = hook.render({ route: "/cards/issuer/0304", visible: true })
  assert.equal(recovery2.signal.aborted, true)
  assert.equal(getCalls.length, 4)

  recovery2.req.reject(Object.assign(new Error("늦은 500"), { status: 500 }))
  await assert.rejects(() => m3Promise, (err) => err.message === "M3 실패")
  await flushMicrotasks()
  assert.equal(getCalls.length, 4)

  getCalls[3].req.resolve(m2Snap)
  await flushMicrotasks()
  state = hook.rerender()

  // 3. Unmount while recovery GET is in flight: must abort and NEVER issue fallback GET
  const m4 = deferred()
  const m4Promise = state.runMutation(() => m4.promise)
  m4.reject(Object.assign(new Error("M4 실패"), { status: 500 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 5)
  const recovery3 = getCalls[4]

  hook.unmount()
  assert.equal(recovery3.signal.aborted, true)
  recovery3.req.reject(Object.assign(new Error("언마운트 후 오류"), { status: 500 }))
  await assert.rejects(() => m4Promise, (err) => err.message === "M4 실패")
  await flushMicrotasks()
  assert.equal(getCalls.length, 5)
})

test("late-resolving fallback GET cannot overwrite a newer committed mutation snapshot and recoverOnError=false still revalidates", async () => {
  const getCalls = []
  const hook = mountHook(({ route, visible }) =>
    useCardsWorkspace({
      route,
      visible,
      userId: 1,
      fetchOverview: (signal) => {
        const req = deferred()
        getCalls.push({ signal, req })
        return req.promise
      },
    }),
  )

  const snap0 = { issuers: [], connections: [], cards: [{ id: 1, registered: false }] }
  const staleSnap = { issuers: [], connections: [], cards: [{ id: 1, registered: false, stale: true }] }
  const newerSnap = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: true }] }
  const post409Snap = { issuers: [], connections: [{ issuer: "0304" }], cards: [{ id: 1, registered: true, synced: 2 }] }

  hook.render({ route: "/cards/1", visible: true })
  getCalls[0].req.resolve(snap0)
  await flushMicrotasks()
  let state = hook.rerender()

  // M1 fails -> recovery GET fails -> fallback GET starts; M2 commits newerSnap while fallback GET is in flight ->
  // even if fallback GET resolves late ignoring AbortSignal, newerSnap is preserved!
  const m1 = deferred()
  const m2 = deferred()
  const m1Promise = state.runMutation(() => m1.promise)
  const m2Promise = state.runMutation(() => m2.promise)

  m1.reject(Object.assign(new Error("M1 오류"), { status: 500 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 2)

  getCalls[1].req.reject(Object.assign(new Error("첫 GET 실패"), { status: 502 }))
  await flushMicrotasks()
  assert.equal(getCalls.length, 3)
  const fallbackGet = getCalls[2]

  m2.resolve(newerSnap)
  await m2Promise
  assert.equal(fallbackGet.signal.aborted, true)

  fallbackGet.req.resolve(staleSnap)
  await assert.rejects(() => m1Promise, (err) => err.message === "M1 오류")
  await flushMicrotasks()
  state = hook.rerender()
  assert.equal(state.overview, newerSnap)
  assert.equal(state.refreshError, "")

  // recoverOnError: false (e.g. CardDetail) still rethrows immediately AND triggers background revalidation
  const detailErr = Object.assign(new Error("카드 등록 오류"), { status: 500 })
  await assert.rejects(
    () => state.runMutation(() => Promise.reject(detailErr), { recoverOnError: false }),
    (err) => err === detailErr && err.freshOverview === undefined,
  )
  assert.equal(getCalls.length, 4)
  getCalls[3].req.resolve(post409Snap)
  await flushMicrotasks()
  state = hook.rerender()
  assert.equal(state.overview, post409Snap)

  hook.unmount()
})
