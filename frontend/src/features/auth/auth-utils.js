import { useCallback, useEffect, useRef, useState } from "react"
import { request } from "../../core/client.js"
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
 * Parse route query/path into normalized auth navigation context while preserving explicit `?next=/ledger`.
 */
export function buildAuthContext({ path = "/login", search = "", invitation, verificationToken } = {}) {
  const query = new URLSearchParams(search)
  const create = path === "/register"
  const explicitNext = returnDestination(query.get("next"))
  const next = explicitNext || returnDestination(routeTarget(path, search))
  const context = {
    invitation,
    verificationToken,
    next: explicitNext || (next === "/ledger" ? "" : next),
    account: create || query.get("account") === "register" ? "register" : undefined,
  }
  return {
    query,
    create,
    next,
    context,
    topic: query.get("topic") || "",
  }
}

/**
 * Validate verification token syntax before issuing `/auth/verify-email`.
 */
export function resolveVerificationTokenState(verificationToken) {
  const hasToken = Boolean(verificationToken)
  const isValid = !hasToken || TOKEN_PATTERN.test(verificationToken)
  return {
    hasToken,
    isValid,
    initialIssue: isValid
      ? ""
      : "인증 링크를 다시 확인해 주세요. 올바르지 않거나 만료된 링크예요.",
  }
}

/**
 * Synchronously focus the help confirmation panel once a support reference arrives.
 */
export function focusHelpConfirmation({ reference, element }) {
  if (!reference || !element || typeof element.focus !== "function") return false
  element.focus({ preventScroll: true })
  return true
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

const defaultFetchAccount = ({ signal }) => request("/auth/me", { signal })

/**
 * Manage `/auth/me` verification rechecks with AbortController cancellation, generation guards,
 * and shared promise joining when a manual check overlaps an in-flight focus/visibility check.
 */
export function useVerificationCheck({
  userId,
  emailVerified,
  verifying,
  switchingRef,
  onVerified,
  onDeliveryUpdate,
  onIssue,
  onNotice,
  fetchAccount = defaultFetchAccount,
}) {
  const [checking, setChecking] = useState(false)
  const inFlightRef = useRef(null)
  const generationRef = useRef(0)
  const activeUserIdRef = useRef(userId)
  const mountedRef = useRef(true)
  const fallbackSwitchingRef = useRef(false)
  const activeSwitchingRef = switchingRef ?? fallbackSwitchingRef

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const cancelChecks = useCallback(() => {
    generationRef.current += 1
    const active = inFlightRef.current
    if (active) {
      inFlightRef.current = null
      active.controller.abort()
    }
    if (mountedRef.current) {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    activeUserIdRef.current = userId
    return () => {
      generationRef.current += 1
      const active = inFlightRef.current
      if (active) {
        inFlightRef.current = null
        active.controller.abort()
      }
      if (mountedRef.current) {
        setChecking(false)
      }
    }
  }, [userId])

  const checkVerification = useCallback(
    async (manual = false) => {
      if (emailVerified || verifying || !userId || activeSwitchingRef.current) return undefined
      const gen = generationRef.current
      let entry = inFlightRef.current

      if (manual) {
        setChecking(true)
        onIssue?.("")
        onNotice?.("")
      }

      if (!entry) {
        const controller = new AbortController()
        const expectedUserId = userId
        const promise = (async () => {
          try {
            const data = await fetchAccount({ signal: controller.signal })
            if (
              controller.signal.aborted ||
              generationRef.current !== gen ||
              activeUserIdRef.current !== expectedUserId ||
              activeSwitchingRef.current
            ) {
              return { outcome: "aborted" }
            }
            const account = data?.user
            if (account?.id !== expectedUserId) {
              return { outcome: "mismatch" }
            }
            if (account?.email_verified) {
              onVerified(account)
              return { outcome: "verified", account }
            }
            if (account?.verification) {
              onDeliveryUpdate?.(account.verification)
            }
            return { outcome: "unverified", account }
          } catch (error) {
            if (
              controller.signal.aborted ||
              generationRef.current !== gen ||
              activeUserIdRef.current !== expectedUserId ||
              activeSwitchingRef.current ||
              error?.name === "AbortError"
            ) {
              return { outcome: "aborted" }
            }
            return { outcome: "error", error }
          } finally {
            if (inFlightRef.current?.controller === controller) {
              inFlightRef.current = null
            }
          }
        })()
        entry = { controller, promise, generation: gen }
        inFlightRef.current = entry
      }

      const result = await entry.promise
      if (
        !manual ||
        !mountedRef.current ||
        generationRef.current !== gen ||
        activeUserIdRef.current !== userId ||
        activeSwitchingRef.current
      ) {
        return result
      }

      if (result.outcome === "mismatch") {
        onIssue?.("이 계정으로 다시 로그인한 뒤 인증을 확인해 주세요.")
      } else if (result.outcome === "unverified") {
        onNotice?.("아직 인증을 확인하지 못했어요. 메일의 인증 링크를 열어 주세요.")
      } else if (result.outcome === "error") {
        onIssue?.(result.error.message)
      }
      setChecking(false)
      return result
    },
    [
      emailVerified,
      verifying,
      userId,
      activeSwitchingRef,
      fetchAccount,
      onVerified,
      onDeliveryUpdate,
      onIssue,
      onNotice,
    ],
  )

  return { checking, checkVerification, cancelChecks }
}
