import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { request } from "../../core/client.js"

export const GROUP_ROLES = {
  owner: "그룹장",
  member: "구성원",
}

export const INVITE_STATUS_LABELS = {
  pending: "응답 대기",
  accepted: "수락됨",
  failed: "발송 실패",
  expired: "만료됨",
  canceled: "취소됨",
  declined: "거절됨",
}

export const ACTIVITY_LABELS = {
  member_joined: "새 구성원이 참여했어요",
  member_left: "구성원 한 명이 그룹을 나갔어요",
  invite_sent: "구성원 초대 메일을 보냈어요",
  sharing_saved: "내 공유 범위를 저장했어요",
  sharing_stopped: "내 거래 공유를 중지했어요",
}

export const CATEGORY_SCOPE_NOTE =
  "카테고리가 새로 분류되거나 바뀌면 공유되는 거래가 달라질 수 있어요."

export const INVITATION_HISTORY_NOTE =
  "새 구성원은 이미 공유된 과거 거래와 앞으로 이 그룹에 공유되는 거래를 볼 수 있어요."

export const SHARE_REVIEW_LIMIT = 5
export const SHARE_PROMPT_LIMIT = 10
export const FIRST_SHARE_EXAMPLES = ["식비만 공유", "주말 거래만 공유"]
export const SHARE_REVIEW_VIEWS = [
  { id: "matches", title: "공유될 거래", count: "match_count" },
  { id: "added", title: "새로 공유", count: "added_count" },
  { id: "removed", title: "공유에서 제외", count: "removed_count" },
]

const ACTIVITY_TIME_FORMATTER = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
})

const REVOCATION_STATUSES = new Set([401, 403, 404])

/**
 * Return whether an HTTP error status means the user no longer has access to the group room.
 */
export function shouldWipeGroupRoomOnError(status) {
  return REVOCATION_STATUSES.has(status)
}

/**
 * Return whether the NL sharing draft confirmation button can be activated safely.
 */
export function canConfirmShareDraft({ busy, draft, pageData, promptText }) {
  if (busy || !draft || !pageData) return false
  return !String(promptText ?? "").trim()
}

/**
 * Return whether cached tab data may stay visible across refreshes (never for ledger tab or after mutations).
 */
export function shouldKeepCachedTabData(tab, hasMutation = false) {
  if (tab === "ledger" || hasMutation) return false
  return tab === "members" || tab === "activity"
}

/**
 * Build a stable room scope key combining group ID and authenticated account ID.
 */
export function groupRoomScopeKey(groupId, userId) {
  return `${groupId ?? ""}:${userId ?? ""}`
}

/**
 * Return whether group room overlays (ConfirmDialog, PrivateTransactionDrawer) may remain mounted.
 */
export function canRenderGroupOverlays(roomData) {
  return Boolean(roomData)
}

/**
 * Return whether the sharing workbench allows mode/editor transitions or competing actions.
 */
export function canChangeShareWorkbench({ busy = false, confirming = false } = {}) {
  return !busy && !confirming
}

/**
 * Return true only when focus is dropped, disconnected, inside the closed workbench, or already on the toggle.
 */
export function canSafelyRestoreScopeFocus(
  activeElement,
  toggleElement,
  workbenchElement,
  doc = typeof document === "undefined" ? null : document,
) {
  if (!activeElement) return true
  if (activeElement.isConnected === false) return true
  if (doc && (activeElement === doc.body || activeElement === doc.documentElement)) return true
  if (toggleElement && activeElement === toggleElement) return true
  if (
    workbenchElement &&
    typeof workbenchElement.contains === "function" &&
    workbenchElement.contains(activeElement)
  ) {
    return true
  }
  return false
}

/**
 * Resolve the next synchronous focus-restoration action after closing the sharing workbench.
 */
export function resolveScopeFocusAction({
  pendingScopeFocus,
  scopeOpen,
  shareConfirming,
  tab,
  transactionId,
  toggleElement,
}) {
  if (!pendingScopeFocus) return "idle"
  if (tab !== "ledger" || Boolean(transactionId)) return "clear"
  const enteredClosed =
    typeof pendingScopeFocus === "object" ? Boolean(pendingScopeFocus.enteredClosed) : false
  if (scopeOpen) {
    return enteredClosed ? "clear" : "wait"
  }
  if (shareConfirming) return "wait"
  if (!toggleElement || toggleElement.disabled || typeof toggleElement.focus !== "function") {
    return "wait"
  }
  return "focus"
}

/**
 * Run one synchronous commit-time step restoring focus to the sharing toggle once unlocked and closed.
 */
export function applyScopeFocusStep({
  pendingScopeFocus,
  setPendingScopeFocus,
  scopeOpen,
  shareConfirming,
  tab,
  transactionId,
  toggleElement,
  workbenchElement,
  doc = typeof document === "undefined" ? null : document,
}) {
  const action = resolveScopeFocusAction({
    pendingScopeFocus,
    scopeOpen,
    shareConfirming,
    tab,
    transactionId,
    toggleElement,
  })
  if (action === "clear") {
    setPendingScopeFocus(null)
    return "clear"
  }
  if (action === "wait") {
    if (
      pendingScopeFocus &&
      !scopeOpen &&
      typeof pendingScopeFocus === "object" &&
      !pendingScopeFocus.enteredClosed
    ) {
      setPendingScopeFocus((prev) =>
        prev && typeof prev === "object" && !prev.enteredClosed ? { ...prev, enteredClosed: true } : prev,
      )
    }
    return "wait"
  }
  if (action === "focus") {
    const safe = canSafelyRestoreScopeFocus(
      doc?.activeElement ?? null,
      toggleElement,
      workbenchElement,
      doc,
    )
    if (safe && doc?.activeElement !== toggleElement) {
      toggleElement.focus()
    }
    setPendingScopeFocus(null)
    return safe ? "focus" : "skipped"
  }
  return "idle"
}

/**
 * Return whether a failed resend still preserved a valid earlier pending invitation link.
 */
export function retainedInviteLink(invitation) {
  return Boolean(
    invitation &&
      invitation.status === "pending" &&
      ["sent", "legacy"].includes(invitation.delivery_status) &&
      ["failed", "unavailable"].includes(invitation.last_attempt_status),
  )
}

/**
 * Map an invitation delivery payload into its Korean toast notification message.
 */
export function formatInvitationDeliveryNotice(invitation) {
  if (!["pending", "failed", "expired"].includes(invitation?.status)) {
    return "초대 상태가 바뀌었어요. 초대 현황을 확인해 주세요."
  }
  if (retainedInviteLink(invitation)) {
    return "재전송하지 못했어요. 이전에 보낸 초대 링크는 계속 사용할 수 있어요."
  }
  const status = invitation.last_attempt_status || invitation.delivery_status
  if (status === "sent") return "초대 메일을 보냈어요."
  if (status === "unavailable") return "메일 발송 환경이 설정되지 않았어요."
  return "초대 메일을 보내지 못했어요. 초대 목록에서 다시 보낼 수 있어요."
}

/**
 * Format a Unix epoch second timestamp into KST date/time text.
 */
export function formatGroupTimestamp(unixSeconds) {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) return ""
  return ACTIVITY_TIME_FORMATTER.format(unixSeconds * 1000)
}

/**
 * Format a Unix epoch second timestamp into an ISO-8601 string for `<time dateTime>`.
 */
export function formatGroupIsoTimestamp(unixSeconds) {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) return undefined
  return new Date(unixSeconds * 1000).toISOString()
}

/**
 * Build role-aware confirmation copy when leaving a group.
 */
export function leaveGroupDetail(group, memberCount) {
  if (group?.role === "owner") {
    return memberCount > 1
      ? "내가 공유한 거래가 빠지고, 가장 먼저 가입한 구성원이 그룹장이 돼요."
      : "마지막 구성원이 나가면 그룹과 남은 초대가 삭제돼요."
  }
  return "이 그룹 장부를 볼 수 없고, 내가 공유한 거래도 빠져요."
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
 * Subscribe to `document.hidden` via `useSyncExternalStore` with an SSR-safe server snapshot.
 */
export function useDocumentVisible() {
  return useSyncExternalStore(subscribeVisibility, getVisibilitySnapshot, getVisibilityServerSnapshot)
}

const defaultFetchMetadata = ({ path, signal }) => request(path, { signal })

/**
 * Poll `/groups/{id}?include_transactions=false` while visible, wiping cached room state on 401/403/404.
 */
export function useGroupMetadata(
  path,
  { visible = true, userId, pollMs = 10_000, fetchMetadata = defaultFetchMetadata } = {},
) {
  const [state, setState] = useState({
    path: "",
    userId,
    data: null,
    error: null,
    refreshing: false,
    refreshError: "",
    revision: 0,
  })
  const pendingRef = useRef(null)
  const mountedRef = useRef(true)
  const generationRef = useRef(0)
  const activeScopeRef = useRef({ path, userId })
  const fetchMetadataRef = useRef(fetchMetadata)
  const pendingHiddenRefreshRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    fetchMetadataRef.current = fetchMetadata
  }, [fetchMetadata])

  useEffect(() => {
    activeScopeRef.current = { path, userId }
    pendingHiddenRefreshRef.current = false
    return () => {
      generationRef.current += 1
      pendingHiddenRefreshRef.current = false
      if (pendingRef.current) {
        pendingRef.current.abort()
        pendingRef.current = null
      }
    }
  }, [path, userId])

  const refresh = useCallback(() => {
    if (!path) return
    const docVisible = typeof document === "undefined" || !document.hidden
    if (!visible || !docVisible) {
      pendingHiddenRefreshRef.current = true
      return
    }
    pendingHiddenRefreshRef.current = false
    if (pendingRef.current) {
      pendingRef.current.abort()
      pendingRef.current = null
    }
    const controller = new AbortController()
    pendingRef.current = controller
    const gen = generationRef.current
    const requestPath = path
    const requestUserId = userId

    setState((current) => {
      const sameScope = current.path === requestPath && current.userId === requestUserId
      if (sameScope) {
        return { ...current, refreshing: true, refreshError: "" }
      }
      return {
        path: requestPath,
        userId: requestUserId,
        data: null,
        error: null,
        refreshing: true,
        refreshError: "",
        revision: 0,
      }
    })

    fetchMetadataRef.current({
      path: `${requestPath}?include_transactions=false`,
      signal: controller.signal,
    }).then(
      (data) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          generationRef.current !== gen ||
          activeScopeRef.current.path !== requestPath ||
          activeScopeRef.current.userId !== requestUserId
        ) {
          return
        }
        if (pendingRef.current === controller) {
          pendingRef.current = null
        }
        setState((current) => {
          const sameScope = current.path === requestPath && current.userId === requestUserId
          const nextRevision = sameScope ? current.revision + 1 : 1
          return {
            path: requestPath,
            userId: requestUserId,
            data,
            error: null,
            refreshing: false,
            refreshError: "",
            revision: nextRevision,
          }
        })
      },
      (err) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          generationRef.current !== gen ||
          activeScopeRef.current.path !== requestPath ||
          activeScopeRef.current.userId !== requestUserId ||
          err?.name === "AbortError"
        ) {
          return
        }
        if (pendingRef.current === controller) {
          pendingRef.current = null
        }
        const wipeRoom = shouldWipeGroupRoomOnError(err?.status)
        setState((current) => {
          const sameScope = current.path === requestPath && current.userId === requestUserId
          if (sameScope && current.data && !wipeRoom) {
            return {
              ...current,
              refreshing: false,
              refreshError: err?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.",
            }
          }
          return {
            path: requestPath,
            userId: requestUserId,
            data: null,
            error: err,
            refreshing: false,
            refreshError: "",
            revision: sameScope ? current.revision : 0,
          }
        })
      },
    )
  }, [path, userId, visible])

  useEffect(() => {
    if (!path || !visible) return undefined
    const triggerIfVisible = () => {
      if (typeof document === "undefined" || !document.hidden) {
        refresh()
      }
    }
    triggerIfVisible()
    const win = typeof window !== "undefined" ? window : null
    const doc = typeof document !== "undefined" ? document : null
    win?.addEventListener("focus", triggerIfVisible)
    doc?.addEventListener("visibilitychange", triggerIfVisible)
    const timer = win?.setInterval ? win.setInterval(triggerIfVisible, pollMs) : null
    return () => {
      if (pendingRef.current) {
        pendingRef.current.abort()
        pendingRef.current = null
      }
      win?.removeEventListener("focus", triggerIfVisible)
      doc?.removeEventListener("visibilitychange", triggerIfVisible)
      if (timer != null) win?.clearInterval(timer)
    }
  }, [path, visible, pollMs, refresh])

  const updateData = useCallback(
    (patch) => {
      setState((current) => {
        if (current.path !== path || current.userId !== userId || !current.data) {
          return current
        }
        return { ...current, data: { ...current.data, ...patch } }
      })
    },
    [path, userId],
  )

  const scopeMatches = state.path === path && state.userId === userId
  return {
    data: scopeMatches ? state.data : null,
    error: scopeMatches ? state.error : null,
    refreshing: scopeMatches ? state.refreshing : false,
    refreshError: scopeMatches ? state.refreshError : "",
    revision: scopeMatches ? state.revision : 0,
    refresh,
    updateData,
  }
}
