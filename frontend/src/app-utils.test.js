import assert from "node:assert/strict"
import test from "node:test"
import {
  deriveAppRouteState,
  isSameSessionScope,
  resolveAuthUpdateKind,
  shouldFocusWorkArea,
  shouldRedirectAuthLanding,
} from "./app-utils.js"

const VALID_TOKEN = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v"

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

test("shouldFocusWorkArea suppresses focus steal on transaction drawers and connect wizard", () => {
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "", path: "/ledger", transactionId: 0 }), true)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/ledger", path: "/ledger", transactionId: 0 }), false)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/ledger", path: "/ledger/transactions/10", transactionId: 10 }), false)
  assert.equal(shouldFocusWorkArea({ previousFocusedPath: "/cards", path: "/cards/connect", transactionId: 0 }), false)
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
