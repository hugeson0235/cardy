import assert from "node:assert/strict"
import test from "node:test"
import {
  createGroupsCoordinator,
  createSessionCoordinator,
  deriveAppRouteState,
  isSameSessionScope,
  resolveAuthUpdateKind,
  shouldFocusWorkArea,
  shouldRedirectAuthLanding,
} from "./app-utils.js"

const VALID_TOKEN = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"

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

test("deriveAppRouteState resolves titles, tokens, verifyNext, and group/transaction identifiers", () => {
  const unauth = deriveAppRouteState({ path: "/register", search: `?invite=${VALID_TOKEN}`, user: null })
  assert.equal(unauth.pageLabel, "회원가입")
  assert.equal(unauth.documentTitle, "회원가입 · CardNote")
  assert.equal(unauth.invitation, VALID_TOKEN)
  assert.equal(unauth.verifyNext, `/invite/${VALID_TOKEN}`)
  assert.equal(unauth.authLanding, true)

  const invalidQueryToken = deriveAppRouteState({
    path: "/login",
    search: "?verify=short&invite=bad&next=https://evil.test",
    user: { id: 1, email_verified: false },
  })
  assert.equal(invalidQueryToken.verificationToken, undefined)
  assert.equal(invalidQueryToken.invitation, undefined)
  assert.equal(invalidQueryToken.verifyNext, "/ledger")
  assert.equal(invalidQueryToken.pageLabel, "이메일 인증")

  const groupTx = deriveAppRouteState({
    path: "/groups/7/transactions/42",
    search: "view=transactions",
    user: { id: 1, email_verified: true },
    groups: [{ id: 7, name: "우리집" }],
  })
  assert.equal(groupTx.groupId, 7)
  assert.equal(groupTx.transactionId, 42)
  assert.equal(groupTx.active, "/groups")
  assert.equal(groupTx.pageKey, "group:7")
  assert.equal(groupTx.pageLabel, "거래 상세 · 우리집")

  const publicHelp = deriveAppRouteState({ path: "/help", search: "topic=cards", user: { id: 1, email_verified: true } })
  assert.equal(publicHelp.accountSurface, true)
  assert.equal(publicHelp.pageLabel, "도움말")

  const emailConfirm = deriveAppRouteState({
    path: `/settings/email/${VALID_TOKEN}`,
    user: { id: 1, email_verified: true },
  })
  assert.equal(emailConfirm.active, "/settings")
  assert.equal(emailConfirm.emailToken, VALID_TOKEN)
  assert.equal(emailConfirm.pageLabel, "내 계정")
})

test("shouldRedirectAuthLanding redirects only verified users on login/register/forgot without verify token", () => {
  assert.equal(shouldRedirectAuthLanding({ userId: 1, verified: true, authLanding: true, verificationToken: undefined }), true)
  assert.equal(shouldRedirectAuthLanding({ userId: 1, verified: false, authLanding: true, verificationToken: undefined }), false)
  assert.equal(shouldRedirectAuthLanding({ userId: 1, verified: true, authLanding: true, verificationToken: VALID_TOKEN }), false)
  assert.equal(shouldRedirectAuthLanding({ userId: undefined, verified: true, authLanding: true, verificationToken: undefined }), false)
})

test("shouldFocusWorkArea resets across shell remount (/ledger -> /help -> Back) while skipping same-shell drawer close", () => {
  const mainNode1 = { id: "main-1" }
  const mainNode2 = { id: "main-2" }

  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "", path: "/ledger", transactionId: 0 }), true)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/ledger", path: "/ledger", transactionId: 0 }), false)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/ledger", path: "/ledger/transactions/10", transactionId: 10 }), false)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/cards", path: "/cards/connect", transactionId: 0 }), false)

  // Same mounted shell: opening & closing drawer preserves row focus without refocusing main
  assert.equal(
    shouldFocusWorkArea({
      shellMounted: true,
      currentMain: mainNode1,
      lastFocusedMain: mainNode1,
      previousFocusedPath: "/ledger",
      path: "/ledger",
      transactionId: 0,
    }),
    false,
  )

  // Unmounted shell on /help skips main focus
  assert.equal(
    shouldFocusWorkArea({
      shellMounted: false,
      currentMain: null,
      lastFocusedMain: null,
      previousFocusedPath: "",
      path: "/help",
      transactionId: 0,
    }),
    false,
  )

  // Back from /help remounts a new AppShell main element and focuses it even if path is /ledger again
  assert.equal(
    shouldFocusWorkArea({
      shellMounted: true,
      currentMain: mainNode2,
      lastFocusedMain: null,
      previousFocusedPath: "",
      path: "/ledger",
      transactionId: 0,
    }),
    true,
  )
  assert.equal(
    shouldFocusWorkArea({
      shellMounted: true,
      currentMain: mainNode2,
      lastFocusedMain: mainNode1,
      previousFocusedPath: "/ledger",
      path: "/ledger",
      transactionId: 0,
    }),
    true,
  )
})

test("isSameSessionScope and resolveAuthUpdateKind distinguish profile updates from session switches", () => {
  const userA = { id: 1, history_scope: "scope-a" }
  const userARenamed = { id: 1, history_scope: "scope-a", name: "새이름" }
  const userAReset = { id: 1, history_scope: "scope-a2" }
  const userB = { id: 2, history_scope: "scope-b" }

  assert.equal(isSameSessionScope(userA, userARenamed), true)
  assert.equal(isSameSessionScope(userA, userAReset), false)
  assert.equal(isSameSessionScope(userA, userB), false)

  assert.equal(resolveAuthUpdateKind(userA, userARenamed), "profile")
  assert.equal(resolveAuthUpdateKind(userA, userAReset), "session")
  assert.equal(resolveAuthUpdateKind(null, userA), "session")
})

test("logout + storage session: race aborts logout POST, reconciles via /auth/me, and never strands user undefined on failure", async () => {
  const requests = []
  const announced = []
  const issues = []
  const errors = []
  const navigated = []
  let visible = true
  let session = { user: { id: 1, history_scope: "scope-1" }, generation: 1 }
  let signingOut = false

  const coordinator = createSessionCoordinator({
    requestFn: (path, init) => {
      const req = deferred()
      requests.push({ path, init, req })
      return req.promise
    },
    isVisible: () => visible,
    getSession: () => session,
    applyUser: (next) => {
      session = { user: next, generation: session.generation + 1 }
    },
    setIssue: (msg) => issues.push(msg),
    setSigningOut: (val) => {
      signingOut = val
    },
    announceUpdate: (kind) => announced.push(kind),
    navigate: (to) => navigated.push(to),
    notify: (msg) => errors.push(msg),
  })

  // 1. Start logout while visible
  const logoutPromise = coordinator.logout()
  assert.equal(signingOut, true)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, "/auth/logout")
  assert.equal(requests[0].init.signal.aborted, false)

  // 2. Sibling tab broadcasts session: while POST /auth/logout is in flight
  coordinator.handleStorageValue("session:123")
  assert.equal(requests[0].init.signal.aborted, true)
  assert.equal(signingOut, false)
  assert.equal(session.user, undefined)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].path, "/auth/me")

  // 3. Original logout POST rejects with network error -> superseded, no error shown, no clearSession, /auth/me resolves cleanly
  requests[0].req.reject(new Error("network failed"))
  await logoutPromise
  assert.deepEqual(errors, [])
  assert.deepEqual(announced, [])
  assert.deepEqual(navigated, [])

  // Resolve /auth/me with the sibling tab's new user -> never stranded on loading
  requests[1].req.resolve({ user: { id: 2, history_scope: "scope-2" } })
  await flushMicrotasks()
  assert.deepEqual(session.user, { id: 2, history_scope: "scope-2" })
  assert.equal(signingOut, false)
  assert.deepEqual(issues, ["", ""])
})

test("logout + hidden storage session: reconciles via /auth/me on logout settle when visible even if logout resolves instead of rejecting", async () => {
  const requests = []
  const announced = []
  const navigated = []
  let visible = false
  let session = { user: { id: 1, history_scope: "scope-1" }, generation: 1 }

  const coordinator = createSessionCoordinator({
    requestFn: (path, init) => {
      const req = deferred()
      requests.push({ path, init, req })
      return req.promise
    },
    isVisible: () => visible,
    getSession: () => session,
    applyUser: (next) => {
      session = { user: next, generation: session.generation + 1 }
    },
    setIssue: () => {},
    setSigningOut: () => {},
    announceUpdate: (kind) => announced.push(kind),
    navigate: (to) => navigated.push(to),
    notify: () => {},
  })

  const logoutPromise = coordinator.logout()
  assert.equal(requests.length, 1)

  // Storage session: arrives while hidden -> sets user=undefined and defers /auth/me
  coordinator.handleStorageValue("session:456")
  assert.equal(session.user, undefined)
  assert.equal(requests.length, 1)

  // Tab becomes visible before superseded logout settles, then mock fetch resolves without honoring abort
  visible = true
  requests[0].req.resolve({})
  await logoutPromise

  // Superseded logout must NOT clearSession or broadcast session:, and must trigger /auth/me reconciliation
  assert.deepEqual(announced, [])
  assert.deepEqual(navigated, [])
  assert.equal(requests.length, 2)
  assert.equal(requests[1].path, "/auth/me")

  requests[1].req.resolve({ user: { id: 3, history_scope: "scope-3" } })
  await flushMicrotasks()
  assert.deepEqual(session.user, { id: 3, history_scope: "scope-3" })
})

test("focus recheck during failing logout triggers reconciliation once logout fails", async () => {
  const requests = []
  const errors = []
  let visible = true
  let session = { user: { id: 1, history_scope: "scope-1" }, generation: 1 }
  let signingOut = false

  const coordinator = createSessionCoordinator({
    requestFn: (path, init) => {
      const req = deferred()
      requests.push({ path, init, req })
      return req.promise
    },
    isVisible: () => visible,
    getSession: () => session,
    applyUser: (next) => {
      session = { user: next, generation: session.generation + 1 }
    },
    setIssue: () => {},
    setSigningOut: (val) => {
      signingOut = val
    },
    announceUpdate: () => {},
    navigate: () => {},
    notify: (msg) => errors.push(msg),
  })

  const logoutPromise = coordinator.logout()
  coordinator.handleFocusOrPageshow()
  assert.equal(coordinator.getState().pendingSessionRecheck, true)
  assert.equal(requests.length, 1)

  requests[0].req.reject(new Error("로그아웃 실패"))
  await logoutPromise

  assert.equal(signingOut, false)
  assert.deepEqual(errors, ["로그아웃 실패"])
  assert.equal(requests.length, 2)
  assert.equal(requests[1].path, "/auth/me")

  requests[1].req.resolve({ user: { id: 1, history_scope: "scope-1" } })
  await flushMicrotasks()
  assert.equal(session.user.id, 1)
})

test("manual onGroupChanged refresh is aborted on hide, never commits while hidden, and flushes when visible returns", async () => {
  const requests = []
  let visible = true
  let groups = []
  const session = { user: { id: 1, history_scope: "scope-1" }, generation: 1 }

  const groupsCoordinator = createGroupsCoordinator({
    requestFn: (path, init) => {
      const req = deferred()
      requests.push({ path, init, req })
      return req.promise
    },
    isVisible: () => visible,
    isMounted: () => true,
    isSigningOut: () => false,
    getSession: () => session,
    setGroups: (next) => {
      groups = next
    },
  })

  const scope = { userId: 1, verified: true, historyScope: "scope-1" }

  // 1. Effect starts initial request
  groupsCoordinator.refresh(scope)
  assert.equal(requests.length, 1)

  // 2. Manual onGroupChanged replaces initial request
  groupsCoordinator.refresh(scope)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].init.signal.aborted, true)
  assert.equal(requests[1].init.signal.aborted, false)

  // 3. Tab hides -> aborts the replacement request AND marks pending refresh
  visible = false
  groupsCoordinator.handleVisibilityChange(scope)
  assert.equal(requests[1].init.signal.aborted, true)
  assert.equal(groupsCoordinator.getState().pendingRefresh, true)

  // Even if the aborted/hidden replacement request resolves anyway (ignoring signal), it must NOT commit groups while hidden
  requests[1].req.resolve({ groups: [{ id: 9, name: "숨겨진 그룹" }] })
  await flushMicrotasks()
  assert.deepEqual(groups, [])

  // Manual refresh called while hidden must not fire a network read, only defer
  groupsCoordinator.refresh(scope)
  assert.equal(requests.length, 2)
  assert.equal(groupsCoordinator.getState().pendingRefresh, true)

  // 4. Tab returns visible -> flushes deferred refresh cleanly
  visible = true
  groupsCoordinator.handleVisibilityChange(scope)
  assert.equal(requests.length, 3)
  requests[2].req.resolve({ groups: [{ id: 10, name: "우리집" }] })
  await flushMicrotasks()
  assert.deepEqual(groups, [{ id: 10, name: "우리집" }])
})
