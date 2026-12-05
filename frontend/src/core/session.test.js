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
  const refs = []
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
    useRef(initial) {
      const idx = hookIndex++
      if (!(idx in refs)) {
        refs[idx] = { current: initial }
      }
      return refs[idx]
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
    renderAbortedConcurrentPass(props) {
      const savedStates = states.slice()
      const savedEffects = committedEffects.map((entry) => (entry ? { ...entry } : entry))
      const savedProps = currentProps
      const prevDispatcher = internals.H
      internals.H = dispatcher
      try {
        renderPhaseUpdated = false
        hookIndex = 0
        stagedEffects = []
        rendering = true
        return renderHook(props)
      } finally {
        rendering = false
        internals.H = prevDispatcher
        states.splice(0, states.length, ...savedStates)
        committedEffects.splice(0, committedEffects.length, ...savedEffects)
        currentProps = savedProps
        renderPhaseUpdated = false
        rerenderScheduled = false
      }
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
  assert.equal(errored.data, null)
  assert.equal(errored.revision, null)
  assert.equal(errored.loading, false)

  hook.unmount()
})

test("useApiQuery never retains prior-revision rows when keepData turns off during a failing refresh and then turns back on", async (t) => {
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

  // 1. Revision 0 succeeds with keepData=true
  hook.render({ path: "/groups/4/ledger", revision: 0, enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ rows: [{ id: 10, revision: 0 }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const rev0 = hook.rerenderIfNeeded()
  assert.deepEqual(rev0.data, { rows: [{ id: 10, revision: 0 }] })
  assert.equal(rev0.revision, 0)

  // 2. Start revision 1 refresh with keepData=true
  const rev1Pending = hook.render({ path: "/groups/4/ledger", revision: 1, enabled: true, keepData: true })
  assert.deepEqual(rev1Pending.data, { rows: [{ id: 10, revision: 0 }] })
  assert.equal(rev1Pending.revision, 0)
  assert.equal(rev1Pending.loading, true)
  assert.equal(pending.length, 2)

  // 3. Caller turns keepData OFF while revision 1 request is still pending
  const rev1NoKeep = hook.render({ path: "/groups/4/ledger", revision: 1, enabled: true, keepData: false })
  assert.equal(rev1NoKeep.data, null)
  assert.equal(rev1NoKeep.revision, null)
  assert.equal(rev1NoKeep.loading, true)

  // 4. Revision 1 request fails with 500
  pending[1].req.resolve(jsonResponse({ detail: "일시적인 오류" }, 500))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const failed = hook.rerenderIfNeeded()
  assert.equal(failed.status, 500)
  assert.equal(failed.error, "일시적인 오류")
  assert.equal(failed.data, null)
  assert.equal(failed.revision, null)
  assert.equal(failed.loading, false)

  // 5. Turning keepData back ON must NOT expose prior revision 0 rows or mark revision 1 satisfied
  const keepBackOn = hook.render({ path: "/groups/4/ledger", revision: 1, enabled: true, keepData: true })
  assert.equal(keepBackOn.data, null)
  assert.equal(keepBackOn.revision, null)
  assert.equal(keepBackOn.error, "일시적인 오류")
  assert.equal(keepBackOn.status, 500)
  assert.equal(keepBackOn.loading, false)

  hook.unmount()
})

test("useApiQuery keeps prior revision number (not failed revision) on transient 500 while keepData stays true", async (t) => {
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

  hook.render({ path: "/groups/5", revision: 0, enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ group: { name: "우리집" } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hook.rerenderIfNeeded().revision, 0)

  hook.render({ path: "/groups/5", revision: 1, enabled: true, keepData: true })
  pending[1].req.resolve(jsonResponse({ detail: "잠시 후 다시 시도" }, 500))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const failed = hook.rerenderIfNeeded()
  assert.deepEqual(failed.data, { group: { name: "우리집" } })
  assert.equal(failed.revision, 0)
  assert.equal(failed.error, "잠시 후 다시 시도")
  assert.equal(failed.status, 500)
  assert.equal(failed.loading, false)

  hook.unmount()
})

test("useApiQuery ignores uncommitted concurrent renders when deciding whether to retain prior data on transient error", async (t) => {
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

  hook.render({ path: "/groups/6", revision: 0, enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ group: { name: "가족" } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hook.rerenderIfNeeded().revision, 0)

  // Start committed refresh with keepData=true
  hook.render({ path: "/groups/6", revision: 1, enabled: true, keepData: true })
  assert.equal(pending.length, 2)

  // Simulate an uncommitted/suspended concurrent render pass with keepData=false
  hook.renderAbortedConcurrentPass({ path: "/groups/6", revision: 1, enabled: true, keepData: false })

  // Transient error resolves while committed UI still has keepData=true
  pending[1].req.resolve(jsonResponse({ detail: "일시적 장애" }, 500))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const result = hook.rerenderIfNeeded()
  assert.deepEqual(result.data, { group: { name: "가족" } })
  assert.equal(result.revision, 0)
  assert.equal(result.error, "일시적 장애")
  assert.equal(result.status, 500)
  assert.equal(result.loading, false)

  hook.unmount()
})

test("useApiQuery clears cached target data on A -> B -> A rapid route round trip even when keepData stays true", async (t) => {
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

  // 1. Load detail A
  hook.render({ path: "/dashboard/personal/transactions/101", revision: 0, enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ transaction: { id: 101, merchant: "A" } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const loadedA = hook.rerenderIfNeeded()
  assert.equal(loadedA.data?.transaction?.id, 101)
  assert.equal(loadedA.loading, false)

  // 2. Switch to detail B (keepData stays true) -> A must be cleared immediately
  const loadingB = hook.render({ path: "/dashboard/personal/transactions/102", revision: 0, enabled: true, keepData: true })
  assert.equal(loadingB.data, null)
  assert.equal(loadingB.loading, true)
  assert.equal(pending.length, 2)

  // 3. Before B resolves, switch back to A -> must NOT resurrect cached A while new A request is pending
  const reloadingA = hook.render({ path: "/dashboard/personal/transactions/101", revision: 0, enabled: true, keepData: true })
  assert.equal(reloadingA.data, null)
  assert.equal(reloadingA.loading, true)
  assert.equal(pending[1].signal.aborted, true)
  assert.equal(pending.length, 3)

  // 4. Fresh A resolves
  pending[2].req.resolve(jsonResponse({ transaction: { id: 101, merchant: "A-fresh" } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const freshA = hook.rerenderIfNeeded()
  assert.equal(freshA.data?.transaction?.merchant, "A-fresh")
  assert.equal(freshA.loading, false)

  hook.unmount()
})

test("group detail clears immediately on visible:true->false and stays data:null,loading:true on visible:false->true until fresh authorized response", async (t) => {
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

  // 1. Live group detail loads merchant & amount
  hook.render({ path: "/dashboard/groups/5/transactions/99", revision: "0.0", enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ transaction: { id: 99, merchant: "비밀가맹점", net_minor: 50000 } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const loaded = hook.rerenderIfNeeded()
  assert.equal(loaded.data?.transaction?.merchant, "비밀가맹점")
  assert.equal(loaded.loading, false)

  // 2. Hide tab (visible: true -> false): enabled=false, keepData=false immediately clears data=null
  const hidden = hook.renderSyncOnly({
    path: "/dashboard/groups/5/transactions/99",
    revision: "0.0",
    enabled: false,
    keepData: false,
  })
  assert.equal(hidden.data, null)
  assert.equal(hidden.loading, false)
  hook.flushEffects()

  // 3. Resume tab (visible: false -> true): first render AND post-effect pending render expose data:null, loading:true
  const resumedSync = hook.renderSyncOnly({
    path: "/dashboard/groups/5/transactions/99",
    revision: "0.0",
    enabled: true,
    keepData: true,
  })
  assert.equal(resumedSync.data, null)
  assert.equal(resumedSync.loading, true)
  hook.flushEffects()
  assert.equal(pending.length, 2)

  const stillWaiting = hook.render({
    path: "/dashboard/groups/5/transactions/99",
    revision: "0.0",
    enabled: true,
    keepData: true,
  })
  assert.equal(stillWaiting.data, null)
  assert.equal(stillWaiting.loading, true)

  // 4. Fresh authorized response arrives -> renders updated detail
  pending[1].req.resolve(jsonResponse({ transaction: { id: 99, merchant: "비밀가맹점-최신", net_minor: 50000 } }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const fresh = hook.rerenderIfNeeded()
  assert.equal(fresh.data?.transaction?.merchant, "비밀가맹점-최신")
  assert.equal(fresh.loading, false)

  hook.unmount()
})

test("live 15s dashboard polling retains data across revision increments while clearing immediately on hide", async (t) => {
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

  hook.render({ path: "/dashboard/groups/5?month=2026-12", revision: "0.0", enabled: true, keepData: true })
  pending[0].req.resolve(jsonResponse({ total: 12, transactions: [{ id: 1 }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hook.rerenderIfNeeded().data?.total, 12)

  // Routine 15s poll increments revision while isLive stays true -> data stays mounted while loading
  const polling = hook.render({
    path: "/dashboard/groups/5?month=2026-12",
    revision: "0.1",
    enabled: true,
    keepData: true,
  })
  assert.deepEqual(polling.data, { total: 12, transactions: [{ id: 1 }] })
  assert.equal(polling.loading, true)
  assert.equal(pending.length, 2)

  pending[1].req.resolve(jsonResponse({ total: 13, transactions: [{ id: 2 }] }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hook.rerenderIfNeeded().data?.total, 13)

  // Switching tab or hiding document sets enabled=false, keepData=false -> immediately wipes stale rows
  const hidden = hook.render({
    path: "/dashboard/groups/5?month=2026-12",
    revision: "0.1",
    enabled: false,
    keepData: false,
  })
  assert.equal(hidden.data, null)
  assert.equal(hidden.loading, false)

  hook.unmount()
})
