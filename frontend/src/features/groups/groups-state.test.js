import assert from "node:assert/strict"
import test from "node:test"
import React from "react"
import {
  applyScopeFocusStep,
  canChangeShareWorkbench,
  canConfirmShareDraft,
  canRenderGroupOverlays,
  canSafelyRestoreScopeFocus,
  formatGroupIsoTimestamp,
  formatGroupTimestamp,
  formatInvitationDeliveryNotice,
  groupRoomScopeKey,
  leaveGroupDetail,
  resolveScopeFocusAction,
  retainedInviteLink,
  shouldKeepCachedTabData,
  shouldWipeGroupRoomOnError,
  useDocumentVisible,
  useGroupMetadata,
} from "./groups-state.js"

/**
 * Minimal React 19 dispatcher harness supporting useState, useRef, useCallback, useEffect, and useSyncExternalStore.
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
    useSyncExternalStore(subscribe, getSnapshot) {
      const idx = hookIndex++
      const value = getSnapshot()
      const prev = committedEffects[idx]
      if (!(idx in states)) {
        states[idx] = value
      } else {
        states[idx] = value
      }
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
      let guard = 0
      do {
        rerenderScheduled = false
        hookIndex = 0
        stagedEffects = []
        latestResult = renderHook(currentProps)
        for (let idx = 0; idx < stagedEffects.length; idx += 1) {
          committedEffects[idx] = stagedEffects[idx]
        }
        runEffects()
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

test("shouldWipeGroupRoomOnError wipes cached room on 401, 403, 404 and preserves on 500, 503, 0", () => {
  assert.equal(shouldWipeGroupRoomOnError(401), true)
  assert.equal(shouldWipeGroupRoomOnError(403), true)
  assert.equal(shouldWipeGroupRoomOnError(404), true)

  assert.equal(shouldWipeGroupRoomOnError(500), false)
  assert.equal(shouldWipeGroupRoomOnError(503), false)
  assert.equal(shouldWipeGroupRoomOnError(0), false)
  assert.equal(shouldWipeGroupRoomOnError(undefined), false)
  assert.equal(shouldWipeGroupRoomOnError(null), false)
})

test("canConfirmShareDraft enables confirm only when not busy, draft and pageData are loaded, and prompt has no unsent edits", () => {
  const draft = { draft_token: "tok_123" }
  const pageData = { transactions: [], total: 0 }

  assert.equal(canConfirmShareDraft({ busy: "", draft, pageData, promptText: "" }), true)
  assert.equal(canConfirmShareDraft({ busy: "", draft, pageData, promptText: "   " }), true)

  assert.equal(canConfirmShareDraft({ busy: "preview", draft, pageData, promptText: "" }), false)
  assert.equal(canConfirmShareDraft({ busy: "confirm", draft, pageData, promptText: "" }), false)
  assert.equal(canConfirmShareDraft({ busy: "", draft: null, pageData, promptText: "" }), false)
  assert.equal(canConfirmShareDraft({ busy: "", draft, pageData: null, promptText: "" }), false)
  assert.equal(canConfirmShareDraft({ busy: "", draft, pageData, promptText: "카페 빼고" }), false)
  assert.equal(canConfirmShareDraft({ busy: "", draft, pageData, promptText: "  식비만  " }), false)
})

test("shouldKeepCachedTabData always returns false for ledger tab and clears on mutations", () => {
  assert.equal(shouldKeepCachedTabData("ledger", false), false)
  assert.equal(shouldKeepCachedTabData("ledger", true), false)
  assert.equal(shouldKeepCachedTabData("members", false), true)
  assert.equal(shouldKeepCachedTabData("members", true), false)
  assert.equal(shouldKeepCachedTabData("activity", false), true)
  assert.equal(shouldKeepCachedTabData("activity", true), false)
  assert.equal(shouldKeepCachedTabData("unknown", false), false)
})

test("retainedInviteLink and leaveGroupDetail handle invitation retention and owner/member copy cleanly", () => {
  assert.equal(
    retainedInviteLink({
      status: "pending",
      delivery_status: "sent",
      last_attempt_status: "failed",
    }),
    true,
  )
  assert.equal(
    retainedInviteLink({
      status: "pending",
      delivery_status: "failed",
      last_attempt_status: "failed",
    }),
    false,
  )
  assert.match(leaveGroupDetail({ role: "owner" }, 3), /가장 먼저 가입한 구성원이 그룹장이 돼요/)
  assert.match(leaveGroupDetail({ role: "owner" }, 1), /마지막 구성원이 나가면/)
  assert.match(leaveGroupDetail({ role: "member" }, 3), /이 그룹 장부를 볼 수 없고/)
  assert.ok(formatGroupTimestamp(1_765_000_000).length > 0)
  assert.equal(formatGroupIsoTimestamp(1_765_000_000), "2025-12-06T05:46:40.000Z")
  assert.equal(formatGroupIsoTimestamp(null), undefined)
  assert.match(
    formatInvitationDeliveryNotice({
      status: "pending",
      delivery_status: "sent",
      last_attempt_status: "failed",
    }),
    /이전에 보낸 초대 링크/,
  )
  assert.equal(
    formatInvitationDeliveryNotice({ status: "pending", delivery_status: "sent" }),
    "초대 메일을 보냈어요.",
  )
  assert.equal(
    formatInvitationDeliveryNotice({ status: "accepted", delivery_status: "sent" }),
    "초대 상태가 바뀌었어요. 초대 현황을 확인해 주세요.",
  )
})

test("useDocumentVisible tracks document.hidden via useSyncExternalStore without throwing in SSR", async (t) => {
  const listeners = new Map()
  const originalDocument = globalThis.document
  const mockDocument = {
    hidden: false,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
  }
  globalThis.document = mockDocument
  t.after(() => {
    globalThis.document = originalDocument
  })

  const hook = mountHook(() => useDocumentVisible())
  assert.equal(hook.render(), true)

  mockDocument.hidden = true
  for (const fn of listeners.get("visibilitychange") ?? []) fn()
  assert.equal(hook.rerender(), false)

  mockDocument.hidden = false
  for (const fn of listeners.get("visibilitychange") ?? []) fn()
  assert.equal(hook.rerender(), true)

  hook.unmount()
  assert.equal(listeners.get("visibilitychange")?.size ?? 0, 0)
})

test("useGroupMetadata gates polling on visibility, wipes room on 403/404, keeps data on 500, and aborts stale fetches", async (t) => {
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document

  let nextTimerId = 1
  const intervals = new Map()
  const winListeners = new Map()
  const docListeners = new Map()

  globalThis.window = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn)
    },
    setInterval(fn, ms) {
      const id = nextTimerId++
      intervals.set(id, { fn, ms })
      return id
    },
    clearInterval(id) {
      intervals.delete(id)
    },
  }
  globalThis.document = {
    hidden: false,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn)
    },
  }

  t.after(() => {
    globalThis.window = originalWindow
    globalThis.document = originalDocument
  })

  const calls = []
  const hook = mountHook(({ path, visible, userId }) =>
    useGroupMetadata(path, {
      visible,
      userId,
      pollMs: 10_000,
      fetchMetadata: ({ path: reqPath, signal }) => {
        const req = deferred()
        calls.push({ reqPath, signal, req })
        return req.promise
      },
    }),
  )

  // 1. Hidden on initial mount -> ZERO fetches and ZERO active polling timers
  globalThis.document.hidden = true
  const hiddenInitial = hook.render({ path: "/groups/9", visible: false, userId: 1 })
  assert.equal(hiddenInitial.data, null)
  assert.equal(calls.length, 0)
  assert.equal(intervals.size, 0)

  // 2. Become visible -> fetches immediately and starts 10s interval
  globalThis.document.hidden = false
  hook.render({ path: "/groups/9", visible: true, userId: 1 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].reqPath, "/groups/9?include_transactions=false")
  assert.equal(intervals.size, 1)
  assert.equal([...intervals.values()][0].ms, 10_000)

  calls[0].req.resolve({ group: { id: 9, name: "우리집", role: "owner" }, members: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const loaded = hook.rerender()
  assert.equal(loaded.data?.group?.name, "우리집")
  assert.equal(loaded.revision, 1)

  // 3. Transient 500 during poll preserves cached room data & sets refreshError
  const [{ fn: tickPoll }] = intervals.values()
  tickPoll()
  assert.equal(calls.length, 2)
  calls[1].req.reject(Object.assign(new Error("일시적 서버 오류"), { status: 500 }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const transient = hook.rerender()
  assert.equal(transient.data?.group?.name, "우리집")
  assert.equal(transient.refreshError, "일시적 서버 오류")
  assert.equal(transient.error, null)

  // 4. Becoming hidden tears down polling interval and aborts in-flight poll
  tickPoll()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].signal.aborted, false)
  globalThis.document.hidden = true
  hook.render({ path: "/groups/9", visible: false, userId: 1 })
  assert.equal(intervals.size, 0)
  assert.equal(calls[2].signal.aborted, true)

  // 5. Resuming visibility and receiving 403 IMMEDIATELY wipes data to null
  globalThis.document.hidden = false
  hook.render({ path: "/groups/9", visible: true, userId: 1 })
  assert.equal(calls.length, 4)
  assert.equal(intervals.size, 1)
  calls[3].req.reject(Object.assign(new Error("권한이 없어요."), { status: 403 }))
  await new Promise((resolve) => setTimeout(resolve, 0))
  const wiped = hook.rerender()
  assert.equal(wiped.data, null)
  assert.equal(wiped.error?.status, 403)
  assert.equal(wiped.refreshError, "")

  // 6. User switch aborts in-flight request and ignores late response from old userId
  const [{ fn: tickAfterWipe }] = intervals.values()
  tickAfterWipe()
  assert.equal(calls.length, 5)
  hook.render({ path: "/groups/9", visible: true, userId: 2 })
  assert.equal(calls[4].signal.aborted, true)
  calls[4].req.resolve({ group: { id: 9, name: "유출 금지", role: "member" }, members: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const switched = hook.rerender()
  assert.equal(switched.data, null)

  hook.unmount()
  assert.equal(intervals.size, 0)
  assert.equal(calls[5].signal.aborted, true)
})

test("useGroupMetadata direct refresh() skips fetching while document.hidden or visible=false and fetches on return to visible", async (t) => {
  const originalWindow = globalThis.window
  const originalDocument = globalThis.document

  let nextTimerId = 1
  const intervals = new Map()
  const winListeners = new Map()
  const docListeners = new Map()

  globalThis.window = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set())
      winListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn)
    },
    setInterval(fn, ms) {
      const id = nextTimerId++
      intervals.set(id, { fn, ms })
      return id
    },
    clearInterval(id) {
      intervals.delete(id)
    },
  }
  globalThis.document = {
    hidden: false,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set())
      docListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn)
    },
  }

  t.after(() => {
    globalThis.window = originalWindow
    globalThis.document = originalDocument
  })

  const calls = []
  const hook = mountHook(({ path, visible, userId }) =>
    useGroupMetadata(path, {
      visible,
      userId,
      pollMs: 10_000,
      fetchMetadata: ({ path: reqPath, signal }) => {
        const req = deferred()
        calls.push({ reqPath, signal, req })
        return req.promise
      },
    }),
  )

  // Initial visible load succeeds
  const initial = hook.render({ path: "/groups/12", visible: true, userId: 4 })
  assert.equal(calls.length, 1)
  calls[0].req.resolve({ group: { id: 12, name: "모임", role: "owner" }, members: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  hook.rerender()

  // Simulate tab hidden while a late mutation tries to trigger direct refresh()
  globalThis.document.hidden = true
  const hiddenHook = hook.render({ path: "/groups/12", visible: false, userId: 4 })
  hiddenHook.refresh()
  assert.equal(calls.length, 1)

  // Also test direct refresh() when visible prop hasn't flipped yet but document.hidden is true
  const visiblePropStale = mountHook(({ path, visible, userId }) =>
    useGroupMetadata(path, {
      visible,
      userId,
      pollMs: 10_000,
      fetchMetadata: ({ path: reqPath, signal }) => {
        const req = deferred()
        calls.push({ reqPath, signal, req })
        return req.promise
      },
    }),
  )
  globalThis.document.hidden = false
  const mountedSecond = visiblePropStale.render({ path: "/groups/13", visible: true, userId: 4 })
  assert.equal(calls.length, 2)
  calls[1].req.resolve({ group: { id: 13, name: "다른모임", role: "member" }, members: [] })
  await new Promise((resolve) => setTimeout(resolve, 0))
  visiblePropStale.rerender()

  globalThis.document.hidden = true
  mountedSecond.refresh()
  assert.equal(calls.length, 2)

  // Visibility returns -> visibilitychange triggers clean refresh()
  globalThis.document.hidden = false
  for (const fn of docListeners.get("visibilitychange") ?? []) fn()
  assert.equal(calls.length, 3)

  // Returning main hook to visible also triggers clean refresh()
  hook.render({ path: "/groups/12", visible: true, userId: 4 })
  assert.equal(calls.length, 4)

  hook.unmount()
  visiblePropStale.unmount()
  assert.equal(initial.refresh !== undefined, true)
})

test("room scope key, overlay revocation gating, and workbench confirmation lock helpers", () => {
  assert.equal(groupRoomScopeKey(7, 10), "7:10")
  assert.notEqual(groupRoomScopeKey(7, 10), groupRoomScopeKey(7, 11))
  assert.notEqual(groupRoomScopeKey(7, 10), groupRoomScopeKey(8, 10))
  assert.equal(groupRoomScopeKey(7, undefined), "7:")

  assert.equal(canRenderGroupOverlays(null), false)
  assert.equal(canRenderGroupOverlays(undefined), false)
  assert.equal(canRenderGroupOverlays({ group: { id: 7 } }), true)

  assert.equal(canChangeShareWorkbench({ busy: false, confirming: false }), true)
  assert.equal(canChangeShareWorkbench({ busy: true, confirming: false }), false)
  assert.equal(canChangeShareWorkbench({ busy: false, confirming: true }), false)
  assert.equal(canChangeShareWorkbench({ busy: true, confirming: true }), false)
})

test("scope-toggle focus helper waits while disabled/confirming, restores once enabled & closed, skips user-moved focus, and clears on reopen or tab change", () => {
  const createPendingHolder = (initial = { enteredClosed: false }) => {
    let value = initial
    return {
      get: () => value,
      set: (updater) => {
        value = typeof updater === "function" ? updater(value) : updater
      },
    }
  }

  let focusCount = 0
  const toggleElement = {
    disabled: true,
    isConnected: true,
    focus() {
      if (this.disabled) return
      focusCount += 1
    },
  }
  const confirmButton = { isConnected: false }
  const workbenchInput = { isConnected: true }
  const externalTab = { isConnected: true }
  const workbenchElement = {
    contains: (node) => node === workbenchInput,
  }
  const body = { isConnected: true }
  const doc = { body, documentElement: {}, activeElement: body }

  // 1. Waits while scopeOpen is true, while shareConfirming is true, and while toggle is disabled
  const pending = createPendingHolder()
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: pending.get(),
      setPendingScopeFocus: pending.set,
      scopeOpen: true,
      shareConfirming: true,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "wait",
  )
  assert.equal(pending.get()?.enteredClosed, false)
  assert.equal(focusCount, 0)

  // Scope closed in route, but confirmation still pending & toggle still disabled -> waits and marks enteredClosed
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: pending.get(),
      setPendingScopeFocus: pending.set,
      scopeOpen: false,
      shareConfirming: true,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "wait",
  )
  assert.equal(pending.get()?.enteredClosed, true)
  assert.equal(focusCount, 0)

  // Confirmation cleared, but toggle still disabled -> still waits
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: pending.get(),
      setPendingScopeFocus: pending.set,
      scopeOpen: false,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "wait",
  )
  assert.equal(focusCount, 0)

  // 2. Toggle unlocks -> synchronously focuses toggle and clears pending state
  toggleElement.disabled = false
  doc.activeElement = confirmButton
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: pending.get(),
      setPendingScopeFocus: pending.set,
      scopeOpen: false,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "focus",
  )
  assert.equal(focusCount, 1)
  assert.equal(pending.get(), null)

  // Also restores when focus stayed inside the now-hidden workbench container
  const insideWorkbenchPending = createPendingHolder({ enteredClosed: true })
  doc.activeElement = workbenchInput
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: insideWorkbenchPending.get(),
      setPendingScopeFocus: insideWorkbenchPending.set,
      scopeOpen: false,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "focus",
  )
  assert.equal(focusCount, 2)
  assert.equal(insideWorkbenchPending.get(), null)

  // 3. Skips restoring focus if user intentionally moved focus to another connected interactive control
  const userMovedPending = createPendingHolder({ enteredClosed: true })
  doc.activeElement = externalTab
  assert.equal(
    canSafelyRestoreScopeFocus(doc.activeElement, toggleElement, workbenchElement, doc),
    false,
  )
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: userMovedPending.get(),
      setPendingScopeFocus: userMovedPending.set,
      scopeOpen: false,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "skipped",
  )
  assert.equal(focusCount, 2)
  assert.equal(userMovedPending.get(), null)

  // 4. Clears on reopen and on tab switch / transaction navigation
  const reopenPending = createPendingHolder({ enteredClosed: true })
  assert.equal(
    resolveScopeFocusAction({
      pendingScopeFocus: reopenPending.get(),
      scopeOpen: true,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
    }),
    "clear",
  )
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: reopenPending.get(),
      setPendingScopeFocus: reopenPending.set,
      scopeOpen: true,
      shareConfirming: false,
      tab: "ledger",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "clear",
  )
  assert.equal(reopenPending.get(), null)

  const tabChangePending = createPendingHolder({ enteredClosed: false })
  assert.equal(
    applyScopeFocusStep({
      pendingScopeFocus: tabChangePending.get(),
      setPendingScopeFocus: tabChangePending.set,
      scopeOpen: false,
      shareConfirming: false,
      tab: "members",
      transactionId: 0,
      toggleElement,
      workbenchElement,
      doc,
    }),
    "clear",
  )
  assert.equal(tabChangePending.get(), null)
  assert.equal(focusCount, 2)
})
