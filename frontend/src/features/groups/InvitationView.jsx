import { useEffect, useRef, useState } from "react"
import { ArrowDownLeft, ArrowLeft, ArrowRight } from "lucide-react"
import { request } from "../../core/client.js"
import { TOKEN_PATTERN } from "../../core/navigation.js"
import { Button } from "../../ui/Button.jsx"
import { INVITATION_HISTORY_NOTE, useDocumentVisible } from "./groups-state.js"

/**
 * Group invitation acceptance/decline view with 43-char token validation and wrong-account recovery.
 */
export function InvitationView({ token, user, navigate, notify, onSwitchAccount }) {
  const docVisible = useDocumentVisible()
  const validToken = TOKEN_PATTERN.test(token || "")
  const userId = user?.id ?? null

  const [busy, setBusy] = useState("")
  const [actionError, setActionError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [previewState, setPreviewState] = useState({
    token: "",
    userId: null,
    data: null,
    error: null,
    loading: false,
  })

  const mountedRef = useRef(true)
  const generationRef = useRef(0)
  const scopeRef = useRef({ token, userId })
  const previewControllerRef = useRef(null)
  const actionControllerRef = useRef(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      generationRef.current += 1
      previewControllerRef.current?.abort()
      actionControllerRef.current?.abort()
      previewControllerRef.current = null
      actionControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    scopeRef.current = { token, userId }
    setBusy("")
    setActionError(null)
    return () => {
      generationRef.current += 1
      previewControllerRef.current?.abort()
      actionControllerRef.current?.abort()
      previewControllerRef.current = null
      actionControllerRef.current = null
    }
  }, [token, userId])

  useEffect(() => {
    if (!validToken || !userId || !docVisible) return undefined
    previewControllerRef.current?.abort()
    const controller = new AbortController()
    previewControllerRef.current = controller
    const gen = generationRef.current
    const reqToken = token
    const reqUserId = userId

    setPreviewState({
      token: reqToken,
      userId: reqUserId,
      data: null,
      error: null,
      loading: true,
    })

    request("/groups/invitations/preview", {
      method: "POST",
      body: { token: reqToken },
      signal: controller.signal,
    }).then(
      (data) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          generationRef.current !== gen ||
          scopeRef.current.token !== reqToken ||
          scopeRef.current.userId !== reqUserId
        ) {
          return
        }
        if (previewControllerRef.current === controller) {
          previewControllerRef.current = null
        }
        setPreviewState({
          token: reqToken,
          userId: reqUserId,
          data,
          error: null,
          loading: false,
        })
      },
      (failure) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          generationRef.current !== gen ||
          scopeRef.current.token !== reqToken ||
          scopeRef.current.userId !== reqUserId ||
          failure?.name === "AbortError"
        ) {
          return
        }
        if (previewControllerRef.current === controller) {
          previewControllerRef.current = null
        }
        setPreviewState({
          token: reqToken,
          userId: reqUserId,
          data: null,
          error: failure,
          loading: false,
        })
      },
    )

    return () => {
      controller.abort()
    }
  }, [validToken, userId, token, attempt, docVisible])

  const scopeMatches = previewState.token === token && previewState.userId === userId
  const details = scopeMatches ? previewState.data : null
  const previewError = scopeMatches ? previewState.error : null
  const issue = actionError || previewError

  async function respond(response) {
    if (busy || !details) return
    actionControllerRef.current?.abort()
    const controller = new AbortController()
    actionControllerRef.current = controller
    const gen = generationRef.current
    const reqToken = token
    const reqUserId = userId

    setBusy(response)
    setActionError(null)
    try {
      const result = await request(`/groups/invitations/${response}`, {
        method: "POST",
        body: { token: reqToken },
        signal: controller.signal,
      })
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        generationRef.current !== gen ||
        scopeRef.current.token !== reqToken ||
        scopeRef.current.userId !== reqUserId
      ) {
        return
      }
      if (response === "redeem") {
        notify("그룹에 참여했어요.")
        navigate(`/groups/${result.group.id}`, { replace: true })
      } else {
        notify("초대를 거절했어요.")
        navigate("/groups", { replace: true })
      }
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        generationRef.current !== gen ||
        scopeRef.current.token !== reqToken ||
        scopeRef.current.userId !== reqUserId ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setActionError(failure)
    } finally {
      if (actionControllerRef.current === controller) {
        actionControllerRef.current = null
      }
      if (
        mountedRef.current &&
        generationRef.current === gen &&
        scopeRef.current.token === reqToken &&
        scopeRef.current.userId === reqUserId
      ) {
        setBusy("")
      }
    }
  }

  async function switchAccount() {
    if (busy || !onSwitchAccount) return
    const gen = generationRef.current
    const reqToken = token
    const reqUserId = userId
    setBusy("switch")
    try {
      await onSwitchAccount()
    } finally {
      if (
        mountedRef.current &&
        generationRef.current === gen &&
        scopeRef.current.token === reqToken &&
        scopeRef.current.userId === reqUserId
      ) {
        setBusy("")
      }
    }
  }

  function retry() {
    setActionError(null)
    setAttempt((value) => value + 1)
  }

  return (
    <div className="grid min-w-0 gap-4">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => navigate("/groups")}
        className="-ml-2 justify-self-start text-ink-secondary"
      >
        <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
        <span>뒤로</span>
      </Button>

      <section
        aria-labelledby="group-invite-title"
        className="grid w-full max-w-[540px] justify-items-start gap-4 rounded-[var(--radius-panel)] border border-border bg-surface p-6 sm:p-7"
      >
        <span
          aria-hidden="true"
          className="inline-grid h-11 w-11 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
        >
          <ArrowDownLeft size={22} strokeWidth={1.8} />
        </span>

        <h1
          id="group-invite-title"
          className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink"
        >
          그룹 초대
        </h1>

        {!validToken || !user ? (
          <p className="text-sm leading-relaxed text-ink-secondary">
            {validToken ? "초대받은 이메일로 로그인해 주세요." : "초대 링크를 다시 확인해 주세요."}
          </p>
        ) : issue ? (
          <>
            <p className="text-sm leading-relaxed font-medium text-negative break-words" role="alert">
              {issue.message}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {issue.code === "wrong_account" && onSwitchAccount && (
                <Button
                  type="button"
                  variant="primary"
                  disabled={Boolean(busy)}
                  onClick={switchAccount}
                >
                  {busy === "switch" ? "전환 중…" : "다른 계정으로 계속"}
                </Button>
              )}
              {issue.status === 404 && issue.code !== "wrong_account" && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => navigate("/groups", { replace: true })}
                >
                  그룹 목록
                </Button>
              )}
              {issue.status !== 404 && (
                <Button type="button" variant="secondary" onClick={retry}>
                  다시 시도
                </Button>
              )}
            </div>
          </>
        ) : !details ? (
          <p className="text-sm text-ink-secondary" role="status">
            초대를 확인하는 중이에요…
          </p>
        ) : (
          <>
            <dl className="w-full divide-y divide-border border-y border-border text-sm">
              <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 py-2.5">
                <dt className="text-[13px] text-ink-tertiary">참여할 그룹</dt>
                <dd className="font-semibold text-ink break-words">{details.group.name}</dd>
              </div>
              <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 py-2.5">
                <dt className="text-[13px] text-ink-tertiary">초대한 사람</dt>
                <dd className="font-semibold text-ink break-words">
                  {details.inviter_name || "그룹장"}
                </dd>
              </div>
              <div className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 py-2.5">
                <dt className="text-[13px] text-ink-tertiary">참여할 계정</dt>
                <dd className="font-semibold text-ink break-words">{details.email}</dd>
              </div>
            </dl>

            <p className="text-sm leading-relaxed text-ink-secondary">{INVITATION_HISTORY_NOTE}</p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={Boolean(busy)}
                onClick={() => respond("decline")}
              >
                {busy === "decline" ? "처리 중…" : "거절"}
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={Boolean(busy)}
                onClick={() => respond("redeem")}
              >
                <span>{busy === "redeem" ? "참여 중…" : "초대 수락"}</span>
                <ArrowRight size={16} strokeWidth={1.85} aria-hidden="true" />
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
