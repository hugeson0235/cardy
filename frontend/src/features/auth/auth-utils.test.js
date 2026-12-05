import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {
  authTarget,
  buildAuthContext,
  focusHelpConfirmation,
  resolveAuthFallback,
  resolveVerificationTokenState,
  useVerificationCheck,
} from "./auth-utils.js"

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

function mountVerificationHook(renderHook) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const states = []
  const refs = []
  const callbacks = []
  const committedEffects = []
  let stagedEffects = []
  let hookIndex = 0
  let currentProps = null
  let latestResult = null
  let mounted = true

  function depsEqual(prev, next) {
    return prev && next && prev.length === next.length && prev.every((v, i) => Object.is(v, next[i]))
  }

  const dispatcher = {
    useState(initial) {
      const idx = hookIndex++
      if (!(idx in states)) states[idx] = typeof initial === "function" ? initial() : initial
      const setState = (updater) => {
        states[idx] = typeof updater === "function" ? updater(states[idx]) : updater
      }
      return [states[idx], setState]
    },
    useRef(initial) {
      const idx = hookIndex++
      if (!(idx in refs)) refs[idx] = { current: initial }
      return refs[idx]
    },
    useCallback(fn, deps) {
      const idx = hookIndex++
      if (!callbacks[idx] || !depsEqual(callbacks[idx].deps, deps)) callbacks[idx] = { fn, deps }
      return callbacks[idx].fn
    },
    useEffect(create, deps) {
      const idx = hookIndex++
      const prev = committedEffects[idx]
      stagedEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: !prev || !depsEqual(prev.deps, deps) }
    },
  }

  function render(props = currentProps) {
    currentProps = props
    const prev = internals.H
    internals.H = dispatcher
    try {
      hookIndex = 0
      stagedEffects = []
      latestResult = renderHook(currentProps)
    } finally {
      internals.H = prev
    }
    for (let i = 0; i < stagedEffects.length; i += 1) {
      committedEffects[i] = stagedEffects[i]
      if (committedEffects[i]?.pending) {
        committedEffects[i].pending = false
        if (typeof committedEffects[i].cleanup === "function") committedEffects[i].cleanup()
        committedEffects[i].cleanup = committedEffects[i].create()
      }
    }
    return latestResult
  }

  return {
    render,
    unmount() {
      mounted = false
      for (const eff of committedEffects) {
        if (typeof eff?.cleanup === "function") eff.cleanup()
      }
    },
    isMounted: () => mounted,
  }
}

test("useVerificationCheck blocks checks triggered while logout is pending via switchingRef", async () => {
  const switchingRef = { current: false }
  const verifiedAccounts = []
  let fetchCount = 0

  const hook = mountVerificationHook((props) => useVerificationCheck(props))
  const api = hook.render({
    userId: 9,
    emailVerified: false,
    verifying: false,
    switchingRef,
    onVerified: (account) => verifiedAccounts.push(account),
    onDeliveryUpdate: () => {},
    onIssue: () => {},
    onNotice: () => {},
    fetchAccount: async () => {
      fetchCount += 1
      return { user: { id: 9, email_verified: true } }
    },
  })

  // Simulate synchronous logout start: mark switchingRef true and cancel in-flight checks.
  switchingRef.current = true
  api.cancelChecks()

  // Simulate focus/visibility or manual check arriving while onLogout is still pending.
  const focusResult = await api.checkVerification(false)
  const manualResult = await api.checkVerification(true)

  assert.equal(focusResult, undefined)
  assert.equal(manualResult, undefined)
  assert.equal(fetchCount, 0)
  assert.deepEqual(verifiedAccounts, [])

  // If logout failed and stayed on the same session, clearing switchingRef re-enables checks.
  switchingRef.current = false
  await api.checkVerification(false)
  assert.equal(fetchCount, 1)
  assert.deepEqual(verifiedAccounts, [{ id: 9, email_verified: true }])
  hook.unmount()
})

test("resolveVerificationTokenState rejects malformed verification tokens without API requests", () => {
  assert.deepEqual(resolveVerificationTokenState(undefined), {
    hasToken: false,
    isValid: true,
    initialIssue: "",
  })
  assert.deepEqual(resolveVerificationTokenState(VALID_TOKEN), {
    hasToken: true,
    isValid: true,
    initialIssue: "",
  })
  const bad = resolveVerificationTokenState("bad")
  assert.equal(bad.hasToken, true)
  assert.equal(bad.isValid, false)
  assert.ok(bad.initialIssue.length > 0)
})

test("focusHelpConfirmation synchronously focuses confirmation element when reference arrives", () => {
  const focusCalls = []
  const el = {
    focus(opts) {
      focusCalls.push(opts)
    },
  }
  assert.equal(focusHelpConfirmation({ reference: "", element: el }), false)
  assert.equal(focusHelpConfirmation({ reference: "SUP-123", element: null }), false)
  assert.equal(focusHelpConfirmation({ reference: "SUP-123", element: el }), true)
  assert.deepEqual(focusCalls, [{ preventScroll: true }])
})
