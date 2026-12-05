import { useSyncExternalStore } from "react"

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
