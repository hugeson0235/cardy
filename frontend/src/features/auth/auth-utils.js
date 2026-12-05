import { TOKEN_PATTERN, returnDestination, routeTarget } from "../../core/navigation.js"

/**
 * Build an auth/public route path preserving validated invite, verify, return, and account context.
 */
export function authTarget(path, { invitation, verificationToken, next, account } = {}) {
  const query = new URLSearchParams()
  if (TOKEN_PATTERN.test(invitation || "")) query.set("invite", invitation)
  if (TOKEN_PATTERN.test(verificationToken || "")) query.set("verify", verificationToken)
  if (next) query.set("next", next)
  if (account) query.set("account", account)
  return routeTarget(path, query)
}

/**
 * Resolve the "돌아가기" fallback destination from legal/help pages based on session and query context.
 */
export function resolveAuthFallback({ user, next, topic, account, target = (to) => to } = {}) {
  if (user?.id) {
    const safeNext = returnDestination(next)
    return safeNext || (topic === "cards" ? "/cards/connect" : "/ledger")
  }
  return target(account === "register" ? "/register" : "/login")
}
