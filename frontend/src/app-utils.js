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
 * Determine whether route navigation should move focus to the main workspace container.
 */
export function shouldFocusWorkArea({ previousFocusedPath = "", path = "", transactionId = 0 } = {}) {
  return Boolean(previousFocusedPath !== path && !transactionId && path !== "/cards/connect")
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
