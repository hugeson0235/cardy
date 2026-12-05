import assert from "node:assert/strict"
import test from "node:test"
import { authTarget, buildAuthContext, resolveAuthFallback } from "./auth-utils.js"

const VALID_TOKEN = "a".repeat(43)
const VALID_INVITE = "B1c2D3e4F5g6H7i8J9k0L1m2N3o4P5q6R7s8T9u0V1w"

test("authTarget drops invalid tokens and preserves valid query context", () => {
  const result = authTarget("/privacy", {
    invitation: "invalid",
    verificationToken: VALID_TOKEN,
    next: "/groups/2",
    account: "register",
  })
  const parsed = new URL(result, "https://cardnote.local")
  assert.equal(parsed.pathname, "/privacy")
  assert.equal(parsed.searchParams.has("invite"), false)
  assert.equal(parsed.searchParams.get("verify"), VALID_TOKEN)
  assert.equal(parsed.searchParams.get("next"), "/groups/2")
  assert.equal(parsed.searchParams.get("account"), "register")
})

test("authTarget preserves valid 43-char invitation token and omits empty query strings", () => {
  const withInvite = authTarget("/register", { invitation: VALID_INVITE })
  assert.equal(withInvite, `/register?invite=${VALID_INVITE}`)
  assert.equal(authTarget("/login"), "/login")
})

test("buildAuthContext preserves account=register across /register -> /privacy -> /help and explicit next=/ledger", () => {
  const fromRegister = buildAuthContext({ path: "/register", search: "" })
  assert.equal(fromRegister.context.account, "register")
  const privacyUrl = authTarget("/privacy", fromRegister.context)
  assert.equal(privacyUrl, "/privacy?account=register")

  const onPrivacy = buildAuthContext({
    path: "/privacy",
    search: privacyUrl.split("?")[1] || "",
  })
  assert.equal(onPrivacy.context.account, "register")
  const helpUrl = authTarget("/help", onPrivacy.context)
  assert.equal(helpUrl, "/help?account=register")

  const onHelp = buildAuthContext({
    path: "/help",
    search: helpUrl.split("?")[1] || "",
  })
  const fallback = resolveAuthFallback({
    user: null,
    next: onHelp.next,
    topic: onHelp.topic,
    account: onHelp.context.account,
    target: (to) => authTarget(to, { next: onHelp.context.next }),
  })
  assert.equal(fallback, "/register")

  const explicitLedger = buildAuthContext({ path: "/login", search: "next=%2Fledger" })
  assert.equal(explicitLedger.next, "/ledger")
  assert.equal(explicitLedger.context.next, "/ledger")
  assert.equal(authTarget("/privacy", explicitLedger.context), "/privacy?next=%2Fledger")

  const implicitLedger = buildAuthContext({ path: "/ledger", search: "" })
  assert.equal(implicitLedger.next, "/ledger")
  assert.equal(implicitLedger.context.next, "")
  assert.equal(authTarget("/privacy", implicitLedger.context), "/privacy")
})

test("resolveAuthFallback routes signed-in and signed-out visitors to the expected fallback", () => {
  const target = (to) => `${to}?invite=${VALID_INVITE}`

  assert.equal(
    resolveAuthFallback({ user: { id: 7 }, next: "", topic: "cards", account: "login", target }),
    "/cards/connect",
  )
  assert.equal(
    resolveAuthFallback({ user: { id: 7 }, next: "/groups/2", topic: "cards", account: "login", target }),
    "/groups/2",
  )
  assert.equal(
    resolveAuthFallback({ user: { id: 7 }, next: "/ledger", topic: "cards", account: "login", target }),
    "/ledger",
  )
  assert.equal(
    resolveAuthFallback({ user: { id: 7 }, next: "", topic: "", account: "login", target }),
    "/ledger",
  )
  assert.equal(
    resolveAuthFallback({ user: { id: 7 }, next: "https://evil.example", topic: "", account: "login", target }),
    "/ledger",
  )
  assert.equal(
    resolveAuthFallback({ user: null, next: "/groups/2", topic: "", account: "register", target }),
    `/register?invite=${VALID_INVITE}`,
  )
  assert.equal(
    resolveAuthFallback({ user: null, next: "", topic: "", account: undefined, target }),
    `/login?invite=${VALID_INVITE}`,
  )
})
