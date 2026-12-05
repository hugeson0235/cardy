const privatePath = /^\/(?:ledger(?:\/transactions\/\d+)?|cards(?:\/connect|\/issuer\/\d{4}|\/\d+)?|groups(?:\/\d+(?:\/transactions\/\d+)?)?|settings(?:\/email\/[\w-]+)?|invite\/[\w-]+)$/
const publicPath = /^\/(?:login|register|forgot|help|privacy|terms|reset(?:\/[\w-]+)?|verify\/[\w-]+)$/
const validPath = (path) => privatePath.test(path) || publicPath.test(path)

export function returnDestination(value) {
  if (!value || value.length > 2048) return ""
  return privatePath.test(value.split("?", 1)[0]) ? value : ""
}

export function currentRoute() {
  const fragment = window.location.hash.slice(1)
  const question = fragment.indexOf("?")
  let path = (question < 0 ? fragment : fragment.slice(0, question)).replace(/\/$/, "")
  const search = new URLSearchParams(question < 0 ? "" : fragment.slice(question + 1))
  const browserSearch = new URLSearchParams(window.location.search)
  if (path.startsWith("groups/") || path === "groups" || path === "cards") path = "/" + path
  if (path === "transactions") {
    path = "/ledger"
    search.set("view", "transactions")
  }
  const legacyInvite = browserSearch.get("invite")
  if (legacyInvite && /^[\w-]+$/.test(legacyInvite) && (!validPath(path) || path === "/groups")) path = "/invite/" + legacyInvite
  if (path.startsWith("/verify/") && !search.has("invite") && legacyInvite) search.set("invite", legacyInvite)
  const query = search.toString()
  return { path: validPath(path) ? path : path ? "/not-found" : "/ledger", search: query }
}

export function routeTarget(path, search = "") {
  const query = search.toString()
  return query ? `${path}?${query}` : path
}
