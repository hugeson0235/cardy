import { TOKEN_PATTERN, returnDestination } from "./core/navigation.js"

export const APP_NAV_LABELS = {
  "/ledger": "내 가계부",
  "/cards": "카드 관리",
  "/groups": "그룹",
}

const PUBLIC_INFO_LABELS = {
  "/help": "도움말",
  "/privacy": "개인정보 처리",
  "/terms": "이용 안내",
}

const AUTH_LANDING_LABELS = {
  "/register": "회원가입",
  "/forgot": "비밀번호 찾기",
}

const AUTH_LANDING_PATHS = new Set(["/login", "/register", "/forgot"])

/**
 * Derive normalized route targets, surface flags, page label, and document title for `App`.
 */
export function deriveAppRouteState({ path = "/ledger", search = "", user, groups = [] } = {}) {
  const params = new URLSearchParams(search)
  const queryToken = (key) => {
    const raw = params.get(key) || ""
    return TOKEN_PATTERN.test(raw) ? raw : undefined
  }

  const verificationToken = path.match(/^\/verify\/(.+)$/)?.[1] || queryToken("verify")
  const invited = path.match(/^\/invite\/(.+)$/)?.[1]
  const invitation = invited || queryToken("invite")
  const verifyNext = invitation ? `/invite/${invitation}` : returnDestination(params.get("next")) || "/ledger"
  const groupId = Number(path.match(/^\/groups\/(\d+)/)?.[1]) || 0
  const transactionId = Number(path.match(/\/transactions\/(\d+)$/)?.[1]) || 0
  const active = invited ? "/groups" : "/" + path.split("/")[1]
  const groupName = groups.find((group) => group.id === groupId)?.name
  const publicInfo = PUBLIC_INFO_LABELS[path]
  const accountSurface = Boolean(publicInfo) || path === "/reset" || path.startsWith("/reset/")
  const authLanding = AUTH_LANDING_PATHS.has(path)
  const pageKey = groupId ? `group:${groupId}` : invited ? `invite:${invited}` : active
  const userId = user?.id
  const verified = user?.email_verified !== false

  const pageLabel = accountSurface
    ? publicInfo || "비밀번호 재설정"
    : active === "/not-found"
      ? "페이지를 찾을 수 없어요"
      : !userId
        ? AUTH_LANDING_LABELS[path] || "로그인"
        : verificationToken || !verified
          ? "이메일 인증"
          : invited
            ? "그룹 초대"
            : active === "/settings"
              ? "내 계정"
              : transactionId
                ? groupName
                  ? `거래 상세 · ${groupName}`
                  : "거래 상세 · 내 가계부"
                : groupId
                  ? groupName || "그룹 가계부"
                  : APP_NAV_LABELS[active] || "카드 가계부"

  return {
    verificationToken,
    invited,
    invitation,
    verifyNext,
    groupId,
    transactionId,
    active,
    groupName,
    publicInfo,
    accountSurface,
    authLanding,
    pageKey,
    userId,
    verified,
    pageLabel,
    documentTitle: `${pageLabel} · CardNote`,
    emailToken: path.match(/^\/settings\/email\/(.+)$/)?.[1],
  }
}

/**
 * Determine whether an authenticated, verified session on an auth landing page should redirect.
 */
export function shouldRedirectAuthLanding({ userId, verified, authLanding, verificationToken } = {}) {
  return Boolean(userId && verified && authLanding && !verificationToken)
}

/**
 * Determine whether route navigation or shell remount should move focus to the main workspace container.
 */
export function shouldFocusWorkArea({
  shellMounted = true,
  currentMain,
  lastFocusedMain = null,
  previousFocusedPath = "",
  path = "",
  transactionId = 0,
} = {}) {
  if (!shellMounted || transactionId || path === "/cards/connect") {
    return false
  }
  if (currentMain !== undefined) {
    if (!currentMain) return false
    if (currentMain !== lastFocusedMain) return true
  }
  return previousFocusedPath !== path
}

/**
 * Return whether two user snapshots belong to the exact same authenticated session identity and scope.
 */
export function isSameSessionScope(currentUser, nextUser) {
  return currentUser?.id === nextUser?.id && currentUser?.history_scope === nextUser?.history_scope
}

/**
 * Classify a cross-tab storage broadcast as either `"profile"` (same scope) or `"session"`.
 */
export function resolveAuthUpdateKind(currentUser, nextUser) {
  return currentUser?.history_scope && currentUser.history_scope === nextUser?.history_scope
    ? "profile"
    : "session"
}

/**
 * Coordinate `/auth/me` bootstrap/rechecks, cross-tab storage sync, and generation-guarded `logout`.
 */
export function createSessionCoordinator({
  requestFn,
  isVisible = () => typeof document === "undefined" || !document.hidden,
  getSession,
  applyUser,
  setIssue,
  setSigningOut,
  announceUpdate,
  navigate,
  notify,
  onLogoutStart,
} = {}) {
  let mounted = true
  let signingOut = false
  let pendingSessionRecheck = false
  let sessionOpGen = 0
  let userRequestGen = 0
  let userController = null
  let logoutController = null

  function abortUserRequest() {
    userRequestGen += 1
    if (userController) {
      userController.abort()
      userController = null
    }
  }

  function loadUser(blocking = true) {
    if (!mounted) return null
    if (signingOut || !isVisible()) {
      pendingSessionRecheck = true
      return null
    }
    pendingSessionRecheck = false
    abortUserRequest()
    const controller = new AbortController()
    userController = controller
    const reqGen = userRequestGen
    if (blocking) setIssue("")

    return requestFn("/auth/me", { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted || !mounted || userRequestGen !== reqGen) {
          return null
        }
        if (signingOut || !isVisible()) {
          if (userController === controller) userController = null
          pendingSessionRecheck = true
          return null
        }
        if (userController === controller) {
          userController = null
        }
        setIssue("")
        const nextUser = data?.user ?? null
        applyUser(nextUser)
        return nextUser
      })
      .catch((error) => {
        if (controller.signal.aborted || !mounted || userRequestGen !== reqGen || error?.name === "AbortError") {
          return null
        }
        if (userController === controller) {
          userController = null
        }
        if (signingOut) {
          pendingSessionRecheck = true
          return null
        }
        if (blocking) setIssue(error.message)
        return null
      })
  }

  function handleVisibilityChange() {
    if (!mounted) return null
    if (!isVisible()) {
      abortUserRequest()
      return null
    }
    if (signingOut) {
      pendingSessionRecheck = true
      return null
    }
    const blocking = getSession().user === undefined
    pendingSessionRecheck = false
    return loadUser(blocking)
  }

  function handleFocusOrPageshow() {
    if (!mounted || !isVisible()) return null
    if (signingOut) {
      pendingSessionRecheck = true
      return null
    }
    const blocking = getSession().user === undefined
    pendingSessionRecheck = false
    return loadUser(blocking)
  }

  function clearSession({ broadcast = true } = {}) {
    sessionOpGen += 1
    if (logoutController) {
      logoutController.abort()
      logoutController = null
    }
    signingOut = false
    pendingSessionRecheck = false
    if (mounted) setSigningOut(false)
    abortUserRequest()
    applyUser(null)
    if (broadcast) announceUpdate("session")
  }

  function handleStorageValue(newValue) {
    if (!mounted || !newValue) return null
    if (newValue.startsWith("session:")) {
      sessionOpGen += 1
      if (logoutController) {
        logoutController.abort()
        logoutController = null
      }
      if (signingOut) {
        signingOut = false
        setSigningOut(false)
      }
      abortUserRequest()
      applyUser(undefined)
      if (isVisible()) {
        pendingSessionRecheck = false
        return loadUser(true)
      }
      pendingSessionRecheck = true
      return null
    }
    if (newValue.startsWith("profile:")) {
      if (signingOut || !isVisible()) {
        pendingSessionRecheck = true
        return null
      }
      pendingSessionRecheck = false
      return loadUser(getSession().user === undefined)
    }
    return null
  }

  function beginExternalAuth(nextUser) {
    sessionOpGen += 1
    if (logoutController) {
      logoutController.abort()
      logoutController = null
    }
    signingOut = false
    pendingSessionRecheck = false
    if (mounted) setSigningOut(false)
    abortUserRequest()
    applyUser(nextUser)
  }

  async function logout({ stay = false, reportError = notify } = {}) {
    if (!mounted || signingOut) return
    signingOut = true
    setSigningOut(true)
    pendingSessionRecheck = false
    const logoutGen = (sessionOpGen += 1)
    if (logoutController) {
      logoutController.abort()
    }
    const controller = new AbortController()
    logoutController = controller
    abortUserRequest()
    onLogoutStart?.()

    try {
      await requestFn("/auth/logout", { method: "POST", signal: controller.signal })
      const superseded = !mounted || controller.signal.aborted || sessionOpGen !== logoutGen
      if (superseded) return
      if (logoutController === controller) {
        logoutController = null
      }
      signingOut = false
      pendingSessionRecheck = false
      setSigningOut(false)
      clearSession()
      if (!stay) navigate("/ledger", { replace: true })
    } catch (error) {
      const superseded =
        !mounted || controller.signal.aborted || sessionOpGen !== logoutGen || error?.name === "AbortError"
      if (!superseded) {
        reportError?.(error.message)
      }
    } finally {
      if (logoutController === controller) {
        logoutController = null
        signingOut = false
        if (mounted) setSigningOut(false)
      }
      if (mounted && !signingOut) {
        const needsReconcile = pendingSessionRecheck || (getSession().user === undefined && !userController)
        if (needsReconcile) {
          if (isVisible()) {
            pendingSessionRecheck = false
            loadUser(getSession().user === undefined)
          } else {
            pendingSessionRecheck = true
          }
        }
      }
    }
  }

  function resetMount() {
    mounted = true
  }

  function dispose() {
    mounted = false
    sessionOpGen += 1
    if (logoutController) {
      logoutController.abort()
      logoutController = null
    }
    signingOut = false
    pendingSessionRecheck = false
    abortUserRequest()
  }

  return {
    abortUserRequest,
    loadUser,
    handleVisibilityChange,
    handleFocusOrPageshow,
    handleStorageValue,
    clearSession,
    beginExternalAuth,
    logout,
    resetMount,
    dispose,
    getState: () => ({
      signingOut,
      pendingSessionRecheck,
      sessionOpGen,
      hasActiveUserRequest: Boolean(userController),
      hasActiveLogoutRequest: Boolean(logoutController),
    }),
  }
}

/**
 * Coordinate visibility-gated sidebar `/groups` refreshes across both route effects and manual mutations.
 */
export function createGroupsCoordinator({
  requestFn,
  isVisible = () => typeof document === "undefined" || !document.hidden,
  isMounted = () => true,
  isSigningOut = () => false,
  getSession,
  setGroups,
} = {}) {
  let controller = null
  let gen = 0
  let pendingRefresh = false

  function abort({ markPendingIfActive = false } = {}) {
    if (markPendingIfActive && controller) {
      pendingRefresh = true
    }
    gen += 1
    if (controller) {
      controller.abort()
      controller = null
    }
  }

  function reset() {
    pendingRefresh = false
    abort()
    setGroups([])
  }

  function refresh({ userId, verified, historyScope } = {}) {
    if (!isMounted() || !userId || !verified || isSigningOut()) {
      pendingRefresh = false
      abort()
      return null
    }
    if (!isVisible()) {
      pendingRefresh = true
      abort()
      return null
    }
    pendingRefresh = false
    abort()

    const nextController = new AbortController()
    controller = nextController
    const reqGen = gen
    const expectedSessionGen = getSession().generation
    const expectedScope = `${userId}:${historyScope || ""}`

    return requestFn("/groups", { signal: nextController.signal })
      .then((result) => {
        const session = getSession()
        if (
          nextController.signal.aborted ||
          !isMounted() ||
          isSigningOut() ||
          !isVisible() ||
          gen !== reqGen ||
          session.generation !== expectedSessionGen ||
          `${session.user?.id || ""}:${session.user?.history_scope || ""}` !== expectedScope
        ) {
          if (!isVisible() && isMounted() && !isSigningOut()) {
            pendingRefresh = true
          }
          return false
        }
        if (controller === nextController) {
          controller = null
        }
        setGroups(result?.groups ?? [])
        return true
      })
      .catch(() => {
        if (controller === nextController) {
          controller = null
        }
        return false
      })
  }

  function handleVisibilityChange({ userId, verified, historyScope } = {}) {
    if (!isVisible()) {
      abort({ markPendingIfActive: true })
      return null
    }
    if (pendingRefresh && userId && verified && !isSigningOut()) {
      return refresh({ userId, verified, historyScope })
    }
    return null
  }

  return {
    abort,
    reset,
    refresh,
    handleVisibilityChange,
    getState: () => ({
      pendingRefresh,
      hasActiveRequest: Boolean(controller),
      gen,
    }),
  }
}
