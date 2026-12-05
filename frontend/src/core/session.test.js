import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import { useApiQuery } from "./session.js"

/**
 * Minimal React 19 dispatcher harness for exercising real hook renders and effects in Node tests.
 */
function mountHook(renderHook) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
  const states = []
  const committedEffects = []
  let stagedEffects = []
  let hookIndex = 0
  let currentProps = null
  let latestResult = null
  let rerenderScheduled = false
  let renderPhaseUpdated = false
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
          if (rendering) {
            renderPhaseUpdated = true
          } else if (mounted && !rerenderScheduled) {
            rerenderScheduled = true
          }
        }
      }
      return [states[idx], setState]
    },
    useEffect(create, deps) {
      const idx = hookIndex++
      const prev = committedEffects[idx]
      const changed = !prev || !shallowDepsEqual(prev.deps, deps)
      stagedEffects[idx] = { create, deps, cleanup: prev?.cleanup, pending: changed }
    },
  }

  let rendering = false
  function runEffects() {
    for (let idx = 0; idx < committedEffects.length; idx += 1) {
      const effect = committedEffects[idx]
      if (effect?.pending) {
        effect.pending = false
        if (typeof effect.cleanup === "function") {
          effect.cleanup()
        }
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
        renderPhaseUpdated = false
        hookIndex = 0
        stagedEffects = []
        rendering = true
        latestResult = renderHook(currentProps)
        rendering = false
        guard += 1
        if (guard > 25) throw new Error("Too many render-phase updates")
      } while (renderPhaseUpdated)
    } finally {
      rendering = false
      internals.H = prevDispatcher
    }
    for (let idx = 0; idx < stagedEffects.length; idx += 1) {
      committedEffects[idx] = stagedEffects[idx]
    }
    rerenderScheduled = false
    return latestResult
  }

  function flushEffects() {
    runEffects()
    if (rerenderScheduled) {
      render(currentProps)
      runEffects()
    }
  }

  function unmount() {
    mounted = false
    for (const effect of committedEffects) {
      if (typeof effect?.cleanup === "function") effect.cleanup()
    }
  }

  return {
    render(props) {
      const out = render(props)
      flushEffects()
      return out
    },
    renderSyncOnly(props) {
      return render(props)
    },
    flushEffects,
    rerenderIfNeeded() {
      if (rerenderScheduled) {
        render(currentProps)
        flushEffects()
      }
      return latestResult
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

const jsonResponse = (payload, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers(),
  json: async () => payload,
})

test("useApiQuery returns data:null and loading:true on first enabled render after keepData=true -> disabled -> keepData=false", async (t) => {
  const originalFetch = globalThis.fetch
  const pending = []
  globalThis.fetch = (_url, init) => {
    const req = deferred()
    pending.push({ req, signal: init?.signal })
    return req.promise
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const hook = mountHook(({ path, revision, enabled, keepData }) =>
    useApiQuery(path, revision, { enabled, keepData }),
  )

  // 1. Load initial response with keepData=true
  const firstPending = hook.render({ path: "/groups/1/ledger", revision: 0, enabled: true, keepData: true })
  assert.equal(firstPending.data, null)
  assert.equal(firstPending.loading, true)
  assert.equal(pending.length, 1)

  pending[0].req.resolve(jsonResponse({ rows: [{ id: 1, merchant: "stale" }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const loaded = hook.rerenderIfNeeded()
  assert.deepEqual(loaded.data, { rows: [{ id: 1, merchant: "stale" }] })
  assert.equal(loaded.loading, false)

  // 2. Disable while keepData=true (retained while hidden)
  const disabled = hook.render({ path: "/groups/1/ledger", revision: 0, enabled: false, keepData: true })
  assert.deepEqual(disabled.data, { rows: [{ id: 1, merchant: "stale" }] })
  assert.equal(disabled.loading, false)
  assert.equal(pending.length, 1)

  // 3. Re-enable with keepData=false at the SAME key and revision:
  // First enabled render (before effects AND while second fetch is pending) must expose data:null, loading:true
  const firstReenabledRender = hook.renderSyncOnly({
    path: "/groups/1/ledger",
    revision: 0,
    enabled: true,
    keepData: false,
  })
  assert.equal(firstReenabledRender.data, null)
  assert.equal(firstReenabledRender.loading, true)

  hook.flushEffects()
  assert.equal(pending.length, 2)

  // Subsequent render while second fetch is still pending must still stay data:null, loading:true
  const stillPending = hook.render({ path: "/groups/1/ledger", revision: 0, enabled: true, keepData: false })
  assert.equal(stillPending.data, null)
  assert.equal(stillPending.loading, true)

  // 4. Resolve fresh response
  pending[1].req.resolve(jsonResponse({ rows: [{ id: 2, merchant: "fresh" }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const fresh = hook.rerenderIfNeeded()
  assert.deepEqual(fresh.data, { rows: [{ id: 2, merchant: "fresh" }] })
  assert.equal(fresh.loading, false)
  assert.equal(fresh.revision, 0)

  hook.unmount()
})

test("useApiQuery aborts in-flight requests on unmount and ignores late responses after re-enable", async (t) => {
  const originalFetch = globalThis.fetch
  const pending = []
  globalThis.fetch = (_url, init) => {
    const req = deferred()
    pending.push({ req, signal: init?.signal })
    return req.promise
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const hook = mountHook(({ path, revision, enabled, keepData }) =>
    useApiQuery(path, revision, { enabled, keepData }),
  )

  hook.render({ path: "/groups/2", revision: 0, enabled: true, keepData: false })
  assert.equal(pending[0].signal.aborted, false)

  // Changing revision aborts previous fetch and clears data immediately
  const next = hook.render({ path: "/groups/2", revision: 1, enabled: true, keepData: false })
  assert.equal(pending[0].signal.aborted, true)
  assert.equal(next.data, null)
  assert.equal(next.loading, true)
  assert.equal(pending.length, 2)

  // Resolving aborted first request must not populate revision 1
  pending[0].req.resolve(jsonResponse({ stale: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const afterStale = hook.rerenderIfNeeded()
  assert.equal(afterStale.data, null)
  assert.equal(afterStale.loading, true)

  // Resolving second request succeeds
  pending[1].req.resolve(jsonResponse({ fresh: true }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const resolved = hook.rerenderIfNeeded()
  assert.deepEqual(resolved.data, { fresh: true })
  assert.equal(resolved.revision, 1)
  assert.equal(resolved.loading, false)

  // Unmounting aborts any newly started in-flight request
  hook.render({ path: "/groups/2", revision: 2, enabled: true, keepData: false })
  assert.equal(pending.length, 3)
  assert.equal(pending[2].signal.aborted, false)
  hook.unmount()
  assert.equal(pending[2].signal.aborted, true)
})

test("useApiQuery revalidates with loading:true when re-enabled with keepData=true and reports HTTP error status", async (t) => {
  const originalFetch = globalThis.fetch
  const pending = []
  globalThis.fetch = (_url, init) => {
    const req = deferred()
    pending.push({ req, signal: init?.signal })
    return req.promise
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const hook = mountHook(({ path, revision, enabled, keepData }) =>
    useApiQuery(path, revision, { enabled, keepData }),
  )

  hook.render({ path: "/groups/3", revision: 0, enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ ok: 1 }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hook.rerenderIfNeeded().loading, false)

  hook.render({ path: "/groups/3", revision: 0, enabled: false, keepData: true })
  const reenabled = hook.render({ path: "/groups/3", revision: 0, enabled: true, keepData: true })
  assert.deepEqual(reenabled.data, { ok: 1 })
  assert.equal(reenabled.loading, true)
  assert.equal(pending.length, 2)

  pending[1].req.resolve(jsonResponse({ detail: "접근 권한이 없어요." }, 403))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const errored = hook.rerenderIfNeeded()
  assert.equal(errored.status, 403)
  assert.equal(errored.error, "접근 권한이 없어요.")
  assert.equal(errored.loading, false)

  hook.unmount()
})
