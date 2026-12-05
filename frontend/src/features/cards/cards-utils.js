import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react"
import { request } from "../../core/client.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect
const defaultFetchOverview = (signal) => request("/cards", { signal })

export const PRIMARY_ISSUERS = ["0304", "0303", "0306"]

const ISSUE_META = {
  disconnect_pending: { label: "연결 해제 확인 필요", tone: "warning" },
  reauth: { label: "다시 인증 필요", tone: "warning" },
  retry: { label: "마지막 조회 실패", tone: "negative" },
  unavailable: { label: "조회할 수 없는 등록 카드 있음", tone: "warning" },
  current: { label: "", tone: "positive" },
  waiting: { label: "", tone: "neutral" },
}

/**
 * Build the ledger transactions URL scoped to one or more card IDs and optional date bounds.
 */
export function transactionsPath(cards, start, end) {
  const list = Array.isArray(cards) ? cards : cards == null ? [] : [cards]
  const query = new URLSearchParams({ view: "transactions" })
  if (list.length === 1) {
    query.set("card", String(list[0]))
  } else if (list.length > 1) {
    query.set("cards", list.join(","))
  }
  if (start) query.set("from", start)
  if (end) query.set("to", end)
  return `/ledger?${query.toString()}`
}

/**
 * Build the connect wizard route for a specific issuer, optionally requesting reauthentication.
 */
export function issuerSelectionPath(issuer, reconnect = false) {
  return `/cards/connect?issuer=${issuer}${reconnect ? "&reconnect=1" : ""}`
}

/**
 * Resolve the initial/target wizard step (1: choose issuer, 2: credentials, 3: choose cards).
 * Issuers with a pending disconnect always stay at stage 1, including deep links.
 */
export function connectStageFor(code, connections = [], issuers = [], reauthenticate = false) {
  if (!code) return 1
  const connection = (connections ?? []).find((row) => row.issuer === code)
  if (connection?.disconnect_pending) return 1
  const canConnect = (issuers ?? []).some((row) => row.code === code)
  if (canConnect && (reauthenticate || connection?.sync_status === "reauth")) return 2
  return connection ? 3 : canConnect ? 2 : 1
}

/**
 * Filter selected card IDs down to currently available, unregistered cards for `issuer`.
 */
export function reconcileSelectedCardIds(chosenIds = [], cards = [], issuer = "") {
  if (!issuer || !chosenIds?.length) return []
  const eligibleIds = new Set(
    (cards ?? [])
      .filter((card) => card.issuer === issuer && card.available && !card.registered)
      .map((card) => card.id),
  )
  return chosenIds.filter((id) => eligibleIds.has(id))
}

/**
 * Merge supported issuers with existing legacy connections and prioritize NH, Samsung, and Shinhan first.
 */
export function sortIssuersForConnect(issuers = [], connections = []) {
  const listed = (issuers ?? []).map((option) => ({ ...option }))
  for (const existing of connections ?? []) {
    if (!listed.some((option) => option.code === existing.issuer)) {
      listed.push({ code: existing.issuer, name: existing.issuer_name })
    }
  }
  const order = (code) => {
    const idx = PRIMARY_ISSUERS.indexOf(code)
    return idx >= 0 ? idx : PRIMARY_ISSUERS.length
  }
  return listed.sort((a, b) => order(a.code) - order(b.code))
}

/**
 * Return Korean label and semantic StatusBadge tone for a connection sync status.
 */
export function connectionIssueInfo(syncStatus) {
  return ISSUE_META[syncStatus] ?? { label: "", tone: "neutral" }
}

/**
 * Derive registered cards, archived cards, active connections, and smart resume CTA state.
 */
export function buildOverviewDerivation(overview) {
  const cards = overview?.cards ?? []
  const connections = overview?.connections ?? []
  const issuers = overview?.issuers ?? []

  const registered = cards.filter((card) => card.registered)
  const connected = new Set(
    connections.filter((row) => !row.disconnect_pending).map((row) => row.issuer),
  )
  const archived = cards.filter((card) => card.unregistered_at && !card.registered)
  const pending = connections.filter(
    (row) =>
      !row.disconnect_pending &&
      (row.sync_status === "reauth" ||
        !row.last_discovered_at ||
        cards.some((card) => card.issuer === row.issuer && card.available && !card.registered)),
  )
  const resume = !registered.length && pending.length > 0
  const resumeConnection = resume && pending.length === 1 ? pending[0] : null
  const reauthenticate = Boolean(
    resumeConnection?.sync_status === "reauth" &&
      issuers.some((option) => option.code === resumeConnection.issuer),
  )

  return {
    registered,
    connected,
    archived,
    pending,
    resume,
    resumeConnection,
    reauthenticate,
  }
}

/**
 * Build a normalized key identifying the current `/cards*` route and query string.
 */
export function cardsRouteKey(route = "/cards", search = "") {
  const query = String(search || "").replace(/^\?/, "")
  return query ? `${route}?${query}` : route
}

/**
 * Resolve whether a pending post-disconnect focus handoff should wait, focus the destination heading, or do nothing.
 */
export function resolveDisconnectFocusAction({ pendingFromKey, currentRouteKey }) {
  if (!pendingFromKey) return "none"
  if (currentRouteKey === pendingFromKey) return "wait"
  return "focus"
}

/**
 * Apply the post-disconnect destination focus handoff synchronously and clear the pending state immediately.
 */
export function applyDisconnectFocusStep({
  pendingFromKey,
  currentRouteKey,
  clearPending,
  container,
  doc = typeof document === "undefined" ? null : document,
}) {
  const action = resolveDisconnectFocusAction({ pendingFromKey, currentRouteKey })
  if (action !== "focus") return action
  clearPending?.()
  if (!container) return "cleared"

  const active = doc?.activeElement
  const focusNeutral =
    !active ||
    active.isConnected === false ||
    (doc && (active === doc.body || active === doc.documentElement)) ||
    active === container

  const target =
    container.querySelector?.("[data-cards-heading]") ??
    container.querySelector?.("h1") ??
    container
  if (focusNeutral && typeof target?.focus === "function") {
    target.focus({ preventScroll: true })
    return "focused"
  }
  return "cleared"
}

/**
 * Determine whether a workspace card mutation should trigger follow-up `/cards` revalidation on settlement.
 */
export function resolveMutationFollowUp({
  routeChanged = false,
  hasOverviewResult = false,
  staleMutationSnapshot = false,
  hadError = false,
  visible = true,
}) {
  const needsRevalidate = routeChanged || hadError || !hasOverviewResult || staleMutationSnapshot
  if (!needsRevalidate) return "apply_only"
  return visible ? "revalidate" : "defer"
}

/**
 * Determine whether a `/cards` GET response is still current relative to active GET generation and committed mutations.
 */
export function shouldAcceptGetSnapshot({
  aborted = false,
  mounted = true,
  sameUser = true,
  requestGen,
  activeGen,
  startedAtEpoch = 0,
  latestSnapshotEpoch = 0,
}) {
  if (aborted || !mounted || !sameUser) return false
  if (requestGen !== activeGen) return false
  return startedAtEpoch >= latestSnapshotEpoch
}

/**
 * Determine whether a mutation response may update the workspace snapshot monotonically.
 */
export function shouldAcceptMutationSnapshot({
  aborted = false,
  mounted = true,
  sameUser = true,
  mutationEpoch,
  latestSnapshotEpoch = 0,
}) {
  if (aborted || !mounted || !sameUser) return false
  return mutationEpoch >= latestSnapshotEpoch
}

/**
 * Determine whether a failed mutation should await recovery overview before rethrowing.
 * HTTP 409 conflicts skip awaited recovery and revalidate in the background instead.
 */
export function shouldAwaitErrorRecovery({ recoverOnError = true, status } = {}) {
  return Boolean(recoverOnError && status !== 409)
}

/**
 * Determine whether a failed recovery GET may issue a single bounded fallback GET.
 */
export function shouldRetryRecoveryGet({
  mounted = true,
  mutationAborted = false,
  sameUser = true,
  visible = true,
  attemptAborted = false,
  attemptOk = false,
  attemptGen,
  activeGen,
  startedAtEpoch = 0,
  latestSnapshotEpoch = 0,
}) {
  if (!mounted || mutationAborted || !sameUser || !visible) return false
  if (attemptOk || attemptAborted) return false
  if (attemptGen !== activeGen) return false
  return startedAtEpoch >= latestSnapshotEpoch
}

function subscribeVisibility(callback) {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", callback)
  return () => document.removeEventListener("visibilitychange", callback)
}

function getVisibilitySnapshot() {
  return typeof document === "undefined" ? true : !document.hidden
}

function getVisibilityServerSnapshot() {
  return true
}

/**
 * Subscribe to `document.hidden` via `useSyncExternalStore` with an SSR-safe snapshot.
 */
export function useDocumentVisible() {
  return useSyncExternalStore(subscribeVisibility, getVisibilitySnapshot, getVisibilityServerSnapshot)
}

/**
 * Manage serialized `/cards` overview loading, visibility-gated revalidation, and monotonic mutation epochs.
 */
export function useCardsWorkspace({
  route = "/cards",
  search = "",
  userId = "",
  visible,
  fetchOverview = defaultFetchOverview,
} = {}) {
  const docVisibleFromStore = useDocumentVisible()
  const docVisible = visible ?? docVisibleFromStore
  const normalizedUserId = userId ?? ""
  const routeKey = cardsRouteKey(route, search)

  const [overview, setOverview] = useState(null)
  const [error, setError] = useState("")
  const [refreshError, setRefreshError] = useState("")

  const mountedRef = useRef(true)
  const overviewControllerRef = useRef(null)
  const mutationControllersRef = useRef(new Set())
  const overviewGenRef = useRef(0)
  const mutationEpochRef = useRef(0)
  const latestSnapshotEpochRef = useRef(0)
  const activeUserIdRef = useRef(normalizedUserId)
  const prevUserIdRef = useRef(normalizedUserId)
  const activeRouteKeyRef = useRef(routeKey)
  const docVisibleRef = useRef(docVisible)
  const overviewRef = useRef(null)
  const deferredRevalidateRef = useRef(false)
  const fetchOverviewRef = useRef(fetchOverview)

  useIsomorphicLayoutEffect(() => {
    overviewRef.current = overview
  }, [overview])

  useIsomorphicLayoutEffect(() => {
    activeUserIdRef.current = normalizedUserId
  }, [normalizedUserId])

  useIsomorphicLayoutEffect(() => {
    activeRouteKeyRef.current = routeKey
  }, [routeKey])

  useIsomorphicLayoutEffect(() => {
    docVisibleRef.current = docVisible
  }, [docVisible])

  useIsomorphicLayoutEffect(() => {
    fetchOverviewRef.current = fetchOverview
  }, [fetchOverview])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
      for (const controller of mutationControllersRef.current) {
        controller.abort()
      }
      mutationControllersRef.current.clear()
    }
  }, [])

  useEffect(() => {
    if (prevUserIdRef.current === normalizedUserId) return
    prevUserIdRef.current = normalizedUserId
    activeUserIdRef.current = normalizedUserId
    overviewGenRef.current += 1
    overviewControllerRef.current?.abort()
    overviewControllerRef.current = null
    for (const controller of mutationControllersRef.current) {
      controller.abort()
    }
    mutationControllersRef.current.clear()
    mutationEpochRef.current += 1
    latestSnapshotEpochRef.current = mutationEpochRef.current
    deferredRevalidateRef.current = false
    overviewRef.current = null
    setOverview(null)
    setError("")
    setRefreshError("")
  }, [normalizedUserId])

  const loadOverview = useCallback((blocking = false, { surfaceError = true } = {}) => {
    if (!mountedRef.current) {
      return Promise.resolve({ ok: false, aborted: true, overview: null })
    }

    overviewControllerRef.current?.abort()
    const controller = new AbortController()
    overviewControllerRef.current = controller
    const gen = (overviewGenRef.current += 1)
    const startedAtEpoch = latestSnapshotEpochRef.current
    const expectedUserId = activeUserIdRef.current
    deferredRevalidateRef.current = false

    if (blocking || !overviewRef.current) {
      setError("")
    }
    setRefreshError("")

    let requestPromise
    try {
      requestPromise = Promise.resolve(fetchOverviewRef.current(controller.signal))
    } catch (syncIssue) {
      requestPromise = Promise.reject(syncIssue)
    }

    return requestPromise
      .then((nextOverview) => {
        if (
          !shouldAcceptGetSnapshot({
            aborted: controller.signal.aborted,
            mounted: mountedRef.current,
            sameUser: activeUserIdRef.current === expectedUserId,
            requestGen: gen,
            activeGen: overviewGenRef.current,
            startedAtEpoch,
            latestSnapshotEpoch: latestSnapshotEpochRef.current,
          })
        ) {
          return { ok: false, aborted: true, overview: null }
        }
        overviewRef.current = nextOverview
        setError("")
        setRefreshError("")
        setOverview(nextOverview)
        return { ok: true, aborted: false, overview: nextOverview }
      })
      .catch((issue) => {
        if (
          !shouldAcceptGetSnapshot({
            aborted: controller.signal.aborted || issue?.name === "AbortError",
            mounted: mountedRef.current,
            sameUser: activeUserIdRef.current === expectedUserId,
            requestGen: gen,
            activeGen: overviewGenRef.current,
            startedAtEpoch,
            latestSnapshotEpoch: latestSnapshotEpochRef.current,
          })
        ) {
          return { ok: false, aborted: true, overview: null }
        }
        const message = issue?.message || "카드 정보를 새로 불러오지 못했어요. 다시 시도해 주세요."
        if (!overviewRef.current) {
          if (surfaceError) setError(message)
        } else if (surfaceError) {
          setRefreshError(message)
          deferredRevalidateRef.current = true
        }
        return { ok: false, aborted: false, error: issue, overview: null }
      })
      .finally(() => {
        if (overviewControllerRef.current === controller) {
          overviewControllerRef.current = null
        }
      })
  }, [])

  useEffect(() => {
    if (!docVisible) {
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
      return undefined
    }
    loadOverview(!overviewRef.current)
    return () => {
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
    }
  }, [docVisible, routeKey, normalizedUserId, loadOverview])

  const commitSnapshot = useCallback(
    (nextOverview, mutationEpoch = null, expectedUserId = activeUserIdRef.current) => {
      if (
        mutationEpoch !== null &&
        !shouldAcceptMutationSnapshot({
          mounted: mountedRef.current,
          sameUser: activeUserIdRef.current === expectedUserId,
          mutationEpoch,
          latestSnapshotEpoch: latestSnapshotEpochRef.current,
        })
      ) {
        return false
      }
      if (mutationEpoch !== null) {
        latestSnapshotEpochRef.current = mutationEpoch
      }
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
      deferredRevalidateRef.current = false
      overviewRef.current = nextOverview
      setError("")
      setRefreshError("")
      setOverview(nextOverview)
      return true
    },
    [],
  )

  const updateOverview = useCallback(
    (nextOverview) => {
      commitSnapshot(nextOverview, (mutationEpochRef.current += 1))
    },
    [commitSnapshot],
  )

  const revalidateOverview = useCallback(
    async ({ mutationSignal, expectedUserId }) => {
      if (
        !mountedRef.current ||
        mutationSignal?.aborted ||
        activeUserIdRef.current !== expectedUserId
      ) {
        return null
      }
      if (!docVisibleRef.current) {
        deferredRevalidateRef.current = true
        return null
      }

      const attemptEpoch = latestSnapshotEpochRef.current
      const firstPromise = loadOverview(false, { surfaceError: false })
      const attemptGen = overviewGenRef.current
      const firstAttempt = await firstPromise

      if (firstAttempt.ok) return firstAttempt.overview
      if (
        !mountedRef.current ||
        mutationSignal?.aborted ||
        activeUserIdRef.current !== expectedUserId
      ) {
        return null
      }
      if (!docVisibleRef.current) {
        deferredRevalidateRef.current = true
        return null
      }
      if (
        !shouldRetryRecoveryGet({
          mounted: mountedRef.current,
          mutationAborted: Boolean(mutationSignal?.aborted),
          sameUser: activeUserIdRef.current === expectedUserId,
          visible: docVisibleRef.current,
          attemptAborted: firstAttempt.aborted,
          attemptOk: firstAttempt.ok,
          attemptGen,
          activeGen: overviewGenRef.current,
          startedAtEpoch: attemptEpoch,
          latestSnapshotEpoch: latestSnapshotEpochRef.current,
        })
      ) {
        return null
      }

      const fallbackAttempt = await loadOverview(false, { surfaceError: true })
      return fallbackAttempt.ok ? fallbackAttempt.overview : null
    },
    [loadOverview],
  )

  const runMutation = useCallback(
    async (operation, { recoverOnError = true } = {}) => {
      const controller = new AbortController()
      mutationControllersRef.current.add(controller)
      const expectedUserId = activeUserIdRef.current
      const startedRouteKey = activeRouteKeyRef.current
      const mutationEpoch = (mutationEpochRef.current += 1)

      try {
        const result = await operation(controller.signal)
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeUserIdRef.current !== expectedUserId
        ) {
          const aborted = new Error("Aborted")
          aborted.name = "AbortError"
          throw aborted
        }
        const hasOverview = Boolean(
          result &&
            typeof result === "object" &&
            Array.isArray(result.cards) &&
            Array.isArray(result.connections),
        )
        let staleMutationSnapshot = false
        if (hasOverview) {
          const accepted = commitSnapshot(result, mutationEpoch, expectedUserId)
          if (!accepted) staleMutationSnapshot = true
        }
        const followUp = resolveMutationFollowUp({
          routeChanged: activeRouteKeyRef.current !== startedRouteKey,
          hasOverviewResult: hasOverview,
          staleMutationSnapshot,
          hadError: false,
          visible: docVisibleRef.current,
        })
        if (followUp === "revalidate") {
          void revalidateOverview({
            mutationSignal: controller.signal,
            expectedUserId,
          })
        } else if (followUp === "defer") {
          deferredRevalidateRef.current = true
        }
        return result
      } catch (issue) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeUserIdRef.current !== expectedUserId ||
          issue?.name === "AbortError"
        ) {
          throw issue
        }
        const routeChanged = activeRouteKeyRef.current !== startedRouteKey
        let freshOverview = null
        const followUp = resolveMutationFollowUp({
          routeChanged,
          hasOverviewResult: false,
          hadError: true,
          visible: docVisibleRef.current,
        })
        if (followUp === "revalidate") {
          const revalidation = revalidateOverview({
            mutationSignal: controller.signal,
            expectedUserId,
          })
          if (shouldAwaitErrorRecovery({ recoverOnError, status: issue?.status })) {
            freshOverview = await revalidation
          }
        } else if (followUp === "defer") {
          deferredRevalidateRef.current = true
        }
        if (freshOverview && issue && typeof issue === "object") {
          issue.freshOverview = freshOverview
        }
        throw issue
      } finally {
        mutationControllersRef.current.delete(controller)
      }
    },
    [commitSnapshot, revalidateOverview],
  )

  const isDeferredRevalidate = useCallback(() => deferredRevalidateRef.current, [])

  return {
    routeKey,
    overview,
    error,
    refreshError,
    loadOverview,
    updateOverview,
    runMutation,
    isDeferredRevalidate,
  }
}
