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

const REVOCATION_STATUSES = new Set([401, 403, 404])

function createInitialQueryState({ key, revision, method, bodyKey, enabled, keepData }) {
  return {
    sessionId: enabled && key ? 1 : 0,
    prevEnabled: enabled,
    prevKeepData: keepData,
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
  const targetChanged =
    state.prevKey !== key ||
    state.prevMethod !== method ||
    state.prevBodyKey !== bodyKey
  const inputsChanged =
    state.prevEnabled !== enabled ||
    state.prevRevision !== revision ||
    targetChanged

  if (inputsChanged) {
    const nextSessionId = state.sessionId + 1
    if (!keepData || targetChanged) {
      return {
        sessionId: nextSessionId,
        prevEnabled: enabled,
        prevKeepData: keepData,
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
      prevKeepData: true,
      prevKey: key,
      prevRevision: revision,
      prevMethod: method,
      prevBodyKey: bodyKey,
    }
  }

  if (!enabled && !keepData) {
    const hasState =
      state.prevKeepData !== false ||
      state.data !== null ||
      state.error !== "" ||
      state.status !== 0 ||
      state.resolvedSessionId !== -1 ||
      state.key !== null ||
      state.revision !== null
    if (!hasState) return state
    return {
      ...state,
      prevKeepData: false,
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

  if (state.prevKeepData !== keepData) {
    // Drop retained prior-revision rows immediately if keepData turns off while refreshing or after failure.
    const dropPriorData =
      enabled &&
      !keepData &&
      (state.resolvedSessionId !== state.sessionId || state.error !== "" || state.revision !== revision)
    return {
      ...state,
      prevKeepData: keepData,
      ...(dropPriorData ? { data: null, revision: null } : {}),
    }
  }

  return state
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

function applyQueryError(state, sessionId, { key, method, bodyKey }, err) {
  if (state.sessionId !== sessionId) return state
  const status = err?.status ?? 0
  // Read prevKeepData from committed state so uncommitted concurrent renders cannot alter error retention.
  const keepPrevious =
    state.prevKeepData &&
    !REVOCATION_STATUSES.has(status) &&
    state.key === key &&
    state.method === method &&
    state.bodyKey === bodyKey &&
    state.data !== null
  return {
    ...state,
    resolvedSessionId: sessionId,
    key,
    // Keep the prior data's revision rather than marking a failed refresh as satisfying the new revision.
    revision: keepPrevious ? state.revision : null,
    method,
    bodyKey,
    data: keepPrevious ? state.data : null,
    error: err?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.",
    status,
  }
}

function projectQueryResult(state, { key, method, bodyKey, enabled, keepData }) {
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

  const settled = sameTarget && state.resolvedSessionId === state.sessionId
  if (settled) {
    if (state.error) {
      const showRetained = keepData && state.data !== null
      return {
        key,
        revision: showRetained ? state.revision : null,
        data: showRetained ? state.data : null,
        error: state.error,
        status: state.status,
        loading: false,
      }
    }
    return {
      key,
      revision: state.revision,
      data: state.data,
      error: "",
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
        setState((prev) => applyQueryError(prev, sessionId, params, err))
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [sessionId, key, revision, method, bodyKey, isEnabled])

  return projectQueryResult(activeState, params)
}
