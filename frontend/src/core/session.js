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

const EMPTY_QUERY_STATE = {
  key: null,
  revision: null,
  method: "",
  bodyKey: "",
  data: null,
  error: "",
  status: 0,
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
  const [state, setState] = useState(EMPTY_QUERY_STATE)

  useEffect(() => {
    if (!enabled || !key) {
      if (!keepData) {
        setState((prev) => (prev === EMPTY_QUERY_STATE ? prev : EMPTY_QUERY_STATE))
      }
      return
    }
    let active = true
    const controller = new AbortController()
    request(key, { method, body, signal: controller.signal })
      .then((data) => {
        if (active && !controller.signal.aborted) {
          setState({ key, revision, method, bodyKey, data, error: "", status: 200 })
        }
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return
        setState((prev) => ({
          key,
          revision,
          method,
          bodyKey,
          data: keepData && prev.key === key && prev.method === method && prev.bodyKey === bodyKey ? prev.data : null,
          error: err.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.",
          status: err.status ?? 0,
        }))
      })
    return () => {
      active = false
      controller.abort()
      // Clear cached rows on disable/key/revision change when keepData=false so inactive tabs never flash stale data.
      if (!keepData) {
        setState((prev) => (prev === EMPTY_QUERY_STATE ? prev : EMPTY_QUERY_STATE))
      }
    }
  }, [key, revision, method, bodyKey, enabled, keepData])

  if (!enabled || !key) {
    if (keepData && key && state.key === key && state.method === method && state.bodyKey === bodyKey) {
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

  const sameTarget = state.key === key && state.method === method && state.bodyKey === bodyKey
  const exactMatch = sameTarget && state.revision === revision

  if (exactMatch) {
    return {
      key,
      revision: state.revision,
      data: state.data,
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
