export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

const privatePath = /^\/(?:ledger(?:\/transactions\/\d+)?|cards(?:\/connect|\/issuer\/\d{4}|\/\d+)?|groups(?:\/\d+(?:\/transactions\/\d+)?)?|settings(?:\/email\/[\w-]+)?|invite\/[\w-]+)$/
const publicPath = /^\/(?:login|register|forgot|help|privacy|terms|reset(?:\/[\w-]+)?|verify\/[\w-]+)$/
const validPath = (path) => privatePath.test(path) || publicPath.test(path)

/**
 * Validate a post-auth return path against known private routes and length limits.
 */
export function returnDestination(value) {
  if (typeof value !== "string" || !value || value.length > 2048) return ""
  return privatePath.test(value.split("?", 1)[0]) ? value : ""
}

/**
 * Parse hash fragment and outer browser query string into normalized `{ path, search }`.
 */
export function parseRoute(hash = "", search = "") {
  const rawHash = typeof hash === "string" ? hash : ""
  const fragment = rawHash.startsWith("#") ? rawHash.slice(1) : rawHash
  const question = fragment.indexOf("?")
  let path = (question < 0 ? fragment : fragment.slice(0, question)).replace(/\/$/, "")
  const params = new URLSearchParams(question < 0 ? "" : fragment.slice(question + 1))
  const browserSearch = new URLSearchParams(search ?? "")
  if (path.startsWith("groups/") || path === "groups" || path === "cards") path = "/" + path
  if (path === "transactions") {
    path = "/ledger"
    params.set("view", "transactions")
  }
  const legacyInvite = browserSearch.get("invite")
  if (legacyInvite && /^[\w-]+$/.test(legacyInvite) && (!validPath(path) || path === "/groups")) {
    path = "/invite/" + legacyInvite
  }
  if (path.startsWith("/verify/") && !params.has("invite") && legacyInvite) {
    params.set("invite", legacyInvite)
  }
  const query = params.toString()
  return { path: validPath(path) ? path : path ? "/not-found" : "/ledger", search: query }
}

/**
 * Parse the current browser `window.location` route.
 */
export function currentRoute() {
  return parseRoute(window.location.hash, window.location.search)
}

/**
 * Join an internal route path with an optional query string or `URLSearchParams`.
 */
export function routeTarget(path, search = "") {
  const raw = search == null ? "" : search.toString()
  const query = raw.startsWith("?") ? raw.slice(1) : raw
  return query ? `${path}?${query}` : path
}

/**
 * Return whether browser history entries for `path` belong to a specific authenticated account.
 */
export function carriesAccountHistory(path) {
  return /^\/(?:ledger|cards|groups|settings)(?:\/|$)/.test(path) && !path.startsWith("/settings/email/")
}
