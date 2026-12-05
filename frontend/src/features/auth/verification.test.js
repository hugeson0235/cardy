import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import { useVerificationCheck } from "./auth-utils.js"

/**
 * Minimal React 19 dispatcher harness supporting useState, useRef, useCallback, and useEffect.
 */
function mountHook(renderHook) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const states = []
  const refs = []
  const callbacks = []
  const committedEffects = []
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
    useEffect(create, deps) {
      const idx = hookIndex++
      const prev = committedEffects[idx]
      const changed = !prev || !shallowDepsEqual(prev.deps, deps)
      stagedEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
    },
  }

  function runEffects() {
    for (let idx = 0; idx < committedEffects.length; idx += 1) {
      const effect = committedEffects[idx]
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
      hookIndex = 0
      stagedEffects = []
      latestResult = renderHook(currentProps)
    } finally {
      internals.H = prevDispatcher
    }
    for (let idx = 0; idx < stagedEffects.length; idx += 1) {
      committedEffects[idx] = stagedEffects[idx]
    }
    rerenderScheduled = false
    runEffects()
    if (rerenderScheduled) {
      return render(currentProps)
    }
    return latestResult
  }

  function unmount() {
    mounted = false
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

test("useVerificationCheck aborts and ignores late /auth/me responses after cancelChecks (logout)", async () => {
  const requestLog = []
  const verifiedAccounts = []
  const pending = deferred()

  const hook = mountHook((props) => useVerificationCheck(props))
  const api = hook.render({
    userId: 11,
    emailVerified: false,
    verifying: false,
    onVerified: (account) => verifiedAccounts.push(account),
    onDeliveryUpdate: () => {},
    onIssue: () => {},
    onNotice: () => {},
    fetchAccount: ({ signal }) => {
      requestLog.push(signal)
      return pending.promise
    },
  })

  const checkPromise = api.checkVerification(true)
  assert.equal(requestLog.length, 1)
  assert.equal(requestLog[0].aborted, false)
  assert.equal(hook.rerender().checking, true)

  api.cancelChecks()
  assert.equal(requestLog[0].aborted, true)
  assert.equal(hook.rerender().checking, false)

  // Even if an underlying transport resolves late ignoring AbortSignal, onVerified must never fire.
  pending.resolve({ user: { id: 11, email_verified: true } })
  await checkPromise

  assert.deepEqual(verifiedAccounts, [])
  hook.unmount()
})

test("useVerificationCheck aborts and ignores late /auth/me responses after userId switch or unmount", async () => {
  const signals = []
  const verifiedAccounts = []
  const pendingFirst = deferred()

  const hook = mountHook((props) => useVerificationCheck(props))
  const baseProps = {
    userId: 1,
    emailVerified: false,
    verifying: false,
    onVerified: (account) => verifiedAccounts.push(account),
    onDeliveryUpdate: () => {},
    onIssue: () => {},
    onNotice: () => {},
    fetchAccount: ({ signal }) => {
      signals.push(signal)
      return pendingFirst.promise
    },
  }

  const first = hook.render(baseProps).checkVerification(false)
  assert.equal(signals.length, 1)
  assert.equal(signals[0].aborted, false)

  // Session switches from user 1 to user 2 before user 1's /auth/me resolves.
  hook.render({ ...baseProps, userId: 2 })
  assert.equal(signals[0].aborted, true)

  pendingFirst.resolve({ user: { id: 1, email_verified: true } })
  await first
  assert.deepEqual(verifiedAccounts, [])

  // Unmount also aborts in-flight check.
  const pendingSecond = deferred()
  const second = hook.render({
    ...baseProps,
    userId: 2,
    fetchAccount: ({ signal }) => {
      signals.push(signal)
      return pendingSecond.promise
    },
  }).checkVerification(false)
  assert.equal(signals[1].aborted, false)
  hook.unmount()
  assert.equal(signals[1].aborted, true)
  pendingSecond.resolve({ user: { id: 2, email_verified: true } })
  await second
  assert.deepEqual(verifiedAccounts, [])
})

test("manual checkVerification joins an in-flight background check and surfaces its outcome", async () => {
  const noticeHistory = []
  const deliveries = []
  let latestIssue = "stale"
  const verifiedAccounts = []
  let fetchCount = 0
  const pending = deferred()

  const hook = mountHook((props) => useVerificationCheck(props))
  const api = hook.render({
    userId: 5,
    emailVerified: false,
    verifying: false,
    onVerified: (account) => verifiedAccounts.push(account),
    onDeliveryUpdate: (delivery) => deliveries.push(delivery),
    onIssue: (msg) => {
      latestIssue = msg
    },
    onNotice: (msg) => noticeHistory.push(msg),
    fetchAccount: () => {
      fetchCount += 1
      return pending.promise
    },
  })

  // Background focus check starts without showing loading notice/spinner.
  const bgPromise = api.checkVerification(false)
  assert.equal(fetchCount, 1)
  assert.equal(hook.rerender().checking, false)

  // Manual click while background check is still in-flight joins the same promise and activates checking.
  const manualPromise = api.checkVerification(true)
  assert.equal(fetchCount, 1)
  assert.equal(latestIssue, "")
  assert.equal(hook.rerender().checking, true)

  pending.resolve({
    user: { id: 5, email_verified: false, verification: { status: "sent", retry_at: 1234 } },
  })
  await Promise.all([bgPromise, manualPromise])

  assert.equal(hook.rerender().checking, false)
  assert.deepEqual(deliveries, [{ status: "sent", retry_at: 1234 }])
  assert.deepEqual(noticeHistory, [
    "",
    "아직 인증을 확인하지 못했어요. 메일의 인증 링크를 열어 주세요.",
  ])
  assert.equal(latestIssue, "")
  assert.deepEqual(verifiedAccounts, [])

  // Next, verify that joining a background check that becomes verified calls onVerified once and clears checking.
  const pendingVerified = deferred()
  const api2 = hook.render({
    userId: 5,
    emailVerified: false,
    verifying: false,
    onVerified: (account) => verifiedAccounts.push(account),
    onDeliveryUpdate: (delivery) => deliveries.push(delivery),
    onIssue: (msg) => {
      latestIssue = msg
    },
    onNotice: (msg) => noticeHistory.push(msg),
    fetchAccount: () => {
      fetchCount += 1
      return pendingVerified.promise
    },
  })
  const bg2 = api2.checkVerification(false)
  const manual2 = api2.checkVerification(true)
  assert.equal(fetchCount, 2)
  assert.equal(hook.rerender().checking, true)

  pendingVerified.resolve({ user: { id: 5, email_verified: true } })
  await Promise.all([bg2, manual2])

  assert.equal(hook.rerender().checking, false)
  assert.deepEqual(verifiedAccounts, [{ id: 5, email_verified: true }])
  hook.unmount()
})
