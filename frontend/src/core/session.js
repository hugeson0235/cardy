import { useEffect, useState } from "react"
import { request } from "./client.js"
import { carriesAccountHistory, currentRoute } from "./navigation.js"

/**
 * Return the mount-scoped `localStorage` key used for cross-tab session and profile sync.
 */
export function accountUpdateKey() {
  const mount = location.pathname.replace(/\/+$/, "") || "/"
  return `cardnote:account-update:${mount}`
}

/**
 * Broadcast an account or profile update to sibling tabs on the same mount path.
 */
export function announceAccountUpdate(kind) {
  try {
    localStorage.setItem(accountUpdateKey(), `${kind}:${Date.now()}:${Math.random()}`)
  } catch {
    // Focus and page restore still recheck the session when storage is unavailable.
  }
}

/**
 * Resolve the active route while clearing history entries owned by another account scope.
 */
export function safeCurrentRoute(historyScope, { reset = false } = {}) {
  const route = currentRoute()
  const routeOwner = history.state?.cardnoteOwner
  if (carriesAccountHistory(route.path) && (reset || (routeOwner != null && routeOwner !== historyScope))) {
    const url = new URL(location.href)
    url.searchParams.delete("invite")
    url.hash = "/ledger"
    history.replaceState(null, "", url)
    return currentRoute()
  }
  return route
}

function createInitialQueryState({ key, revision, method, bodyKey, enabled }) {
  return {
    sessionId: enabled && key ? 1 : 0,
    prevEnabled: enabled,
    prevKey: key,
    prevRevision: revision,
    prevMethod: method,
    prevBodyKey: bodyKey,
    resolvedSessionId: -1,
    key: null,
    revision: null,
    method: "",
    bodyKey: "",
    data: null,
    error: "",
    status: 0,
  }
}

function syncQueryState(state, { key, revision, method, bodyKey, enabled, keepData }) {
  const inputsChanged =
    state.prevEnabled !== enabled ||
    state.prevKey !== key ||
    state.prevRevision !== revision ||
    state.prevMethod !== method ||
    state.prevBodyKey !== bodyKey

  const shouldClearRetained =
    !keepData &&
    (inputsChanged || !enabled) &&
    (state.data !== null ||
      state.error !== "" ||
      state.status !== 0 ||
      state.resolvedSessionId !== -1 ||
      state.key !== null)

  if (!inputsChanged && !shouldClearRetained) return state

  const nextSessionId = inputsChanged ? state.sessionId + 1 : state.sessionId
  if (!keepData) {
    return {
      sessionId: nextSessionId,
      prevEnabled: enabled,
      prevKey: key,
      prevRevision: revision,
      prevMethod: method,
      prevBodyKey: bodyKey,
      resolvedSessionId: -1,
      key: null,
      revision: null,
      method: "",
      bodyKey: "",
      data: null,
      error: "",
      status: 0,
    }
  }

  return {
    ...state,
    sessionId: nextSessionId,
    prevEnabled: enabled,
    prevKey: key,
    prevRevision: revision,
    prevMethod: method,
    prevBodyKey: bodyKey,
  }
}

function applyQuerySuccess(state, sessionId, { key, revision, method, bodyKey }, data) {
  if (state.sessionId !== sessionId) return state
  return {
    ...state,
    resolvedSessionId: sessionId,
    key,
    revision,
    method,
    bodyKey,
    data,
    error: "",
    status: 200,
  }
}

function applyQueryError(state, sessionId, { key, revision, method, bodyKey }, err, keepData) {
  if (state.sessionId !== sessionId) return state
  const keepPrevious = keepData && state.key === key && state.method === method && state.bodyKey === bodyKey
  return {
    ...state,
    resolvedSessionId: sessionId,
    key,
    revision,
    method,
    bodyKey,
    data: keepPrevious ? state.data : null,
    error: err?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.",
    status: err?.status ?? 0,
  }
}

function projectQueryResult(state, { key, revision, method, bodyKey, enabled, keepData }) {
  const sameTarget = state.key === key && state.method === method && state.bodyKey === bodyKey
  if (!enabled || !key) {
    if (keepData && key && sameTarget) {
      return {
        key,
        revision: state.revision,
        data: state.data,
        error: state.error,
        status: state.status,
        loading: false,
      }
    }
    return { key, revision: null, data: null, error: "", status: 0, loading: false }
  }

  const exactMatch = sameTarget && state.revision === revision && state.resolvedSessionId === state.sessionId
  if (exactMatch) {
    return {
      key,
      revision: state.revision,
      data: state.error && !keepData ? null : state.data,
      error: state.error,
      status: state.status,
      loading: false,
    }
  }

  if (keepData && sameTarget && state.data !== null) {
    return {
      key,
      revision: state.revision,
      data: state.data,
      error: "",
      status: 0,
      loading: true,
    }
  }

  return { key, revision: null, data: null, error: "", status: 0, loading: true }
}

/**
 * Fetch an API endpoint with AbortController cancellation and immediate stale-data clearing.
 */
export function useApiQuery(
  path,
  revision = 0,
  { method = "GET", body, enabled = true, keepData = false } = {},
) {
  const key = path || ""
  const bodyKey = body === undefined ? "" : JSON.stringify(body)
  const isEnabled = Boolean(enabled)
  const shouldKeep = Boolean(keepData)
  const params = { key, revision, method, bodyKey, enabled: isEnabled, keepData: shouldKeep }
  const [state, setState] = useState(() => createInitialQueryState(params))

  // Synchronize session epoch and clear stale retained data immediately when re-enabling with keepData=false.
  const activeState = syncQueryState(state, params)
  if (activeState !== state) {
    setState(activeState)
  }
  const sessionId = activeState.sessionId

  useEffect(() => {
    if (!isEnabled || !key) return undefined
    let active = true
    const controller = new AbortController()
    request(key, { method, body, signal: controller.signal })
      .then((data) => {
        if (active && !controller.signal.aborted) {
          setState((prev) => applyQuerySuccess(prev, sessionId, params, data))
        }
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return
        setState((prev) => applyQueryError(prev, sessionId, params, err, shouldKeep))
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [sessionId, key, revision, method, bodyKey, isEnabled])

  return projectQueryResult(activeState, params)
}
