import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Check, Mail } from "lucide-react"
import { request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { StatusBadge } from "../../ui/Feedback.jsx"
import {
  formatEmailDeadline,
  getEmailModalFlags,
  resolveEmailTokenState,
  shouldPollEmailStatus,
  useDocumentVisible,
} from "./settings-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

const FIELD_CLASS =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[var(--ease-swiss)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"

/**
 * Login email status, visibility-gated delivery polling, pending cancellation, and `/settings/email/{token}` confirmation.
 */
export function EmailChangeSection({
  user,
  emailToken,
  onUserChange,
  navigate,
  onLogout,
  signingOut = false,
}) {
  const docVisible = useDocumentVisible()
  const [editor, setEditor] = useState(false)
  const [editorKey, setEditorKey] = useState(0)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [requestBusy, setRequestBusy] = useState(false)
  const [requestError, setRequestError] = useState(null)
  const [cancelError, setCancelError] = useState(null)
  const [tokenError, setTokenError] = useState(null)
  const [notice, setNotice] = useState("")
  const [status, setStatus] = useState(null)
  const [statusError, setStatusError] = useState("")
  const [preview, setPreview] = useState(null)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [canceling, setCanceling] = useState(null)

  const emailButtonRef = useRef(null)
  const cancelButtonRef = useRef(null)
  const mountedRef = useRef(true)
  const statusControllerRef = useRef(null)
  const previewControllerRef = useRef(null)
  const tokenActionControllerRef = useRef(null)
  const requestActionControllerRef = useRef(null)
  const statusGenRef = useRef(0)
  const previewGenRef = useRef(0)
  const tokenActionGenRef = useRef(0)
  const requestActionGenRef = useRef(0)
  const activeTokenRef = useRef("")
  const emailFieldId = useId()
  const passwordFieldId = useId()

  const userId = user?.id
  const tokenScope = emailToken || ""
  const verified = user?.verification_status === "verified"
  const { isValid: validEmailToken, error: invalidTokenError } = resolveEmailTokenState(emailToken)
  const { confirmation, requestOpen, cancelOpen } = getEmailModalFlags({
    emailToken,
    editor,
    canceling,
  })
  const displayed = confirmation || requestOpen
  const busy = confirmation ? tokenBusy : requestBusy
  const reviewed = validEmailToken && preview?.token === emailToken ? preview : null
  const scopedTokenError =
    validEmailToken && tokenError?.token === tokenScope ? tokenError.error : null
  const pending = status?.pending

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      statusGenRef.current += 1
      previewGenRef.current += 1
      tokenActionGenRef.current += 1
      requestActionGenRef.current += 1
      statusControllerRef.current?.abort()
      statusControllerRef.current = null
      previewControllerRef.current?.abort()
      previewControllerRef.current = null
      tokenActionControllerRef.current?.abort()
      tokenActionControllerRef.current = null
      requestActionControllerRef.current?.abort()
      requestActionControllerRef.current = null
    }
  }, [])

  useIsomorphicLayoutEffect(() => {
    activeTokenRef.current = tokenScope
    return () => {
      tokenActionGenRef.current += 1
      tokenActionControllerRef.current?.abort()
      tokenActionControllerRef.current = null
      setTokenBusy(false)
    }
  }, [tokenScope])

  useEffect(() => {
    if (!confirmation) return
    requestActionGenRef.current += 1
    requestActionControllerRef.current?.abort()
    requestActionControllerRef.current = null
    setRequestBusy(false)
    setEditor(false)
    setCanceling(null)
    setRequestError(null)
    setCancelError(null)
  }, [confirmation, tokenScope])

  const loadStatus = useCallback(
    ({ abortPrevious = false } = {}) => {
      if (!docVisible || !userId) return
      if (typeof document !== "undefined" && document.hidden) return
      if (statusControllerRef.current) {
        if (!abortPrevious) return
        statusControllerRef.current.abort()
      }
      const controller = new AbortController()
      statusControllerRef.current = controller
      const gen = (statusGenRef.current += 1)

      request("/account/email", { signal: controller.signal })
        .then((next) => {
          if (controller.signal.aborted || !mountedRef.current || statusGenRef.current !== gen) return
          setStatus(next)
          setStatusError("")
        })
        .catch((error) => {
          if (
            controller.signal.aborted ||
            !mountedRef.current ||
            statusGenRef.current !== gen ||
            error?.name === "AbortError"
          ) {
            return
          }
          setStatusError(error.message)
        })
        .finally(() => {
          if (statusControllerRef.current === controller) {
            statusControllerRef.current = null
          }
        })
    },
    [userId, docVisible],
  )

  const refreshStatus = useCallback(() => {
    loadStatus({ abortPrevious: true })
  }, [loadStatus])

  useEffect(() => {
    if (!docVisible || !userId) {
      statusGenRef.current += 1
      statusControllerRef.current?.abort()
      statusControllerRef.current = null
      return undefined
    }

    loadStatus({ abortPrevious: true })
    const onFocus = () => loadStatus()
    const win = typeof window !== "undefined" ? window : null
    win?.addEventListener("focus", onFocus)
    return () => {
      statusGenRef.current += 1
      statusControllerRef.current?.abort()
      statusControllerRef.current = null
      win?.removeEventListener("focus", onFocus)
    }
  }, [userId, user?.email, tokenScope, docVisible, loadStatus])

  const statusSending = Boolean(status?.sending)
  useEffect(() => {
    if (!shouldPollEmailStatus({ sending: statusSending }, docVisible, false) || !userId) {
      return undefined
    }
    const timer = setInterval(() => {
      if (
        shouldPollEmailStatus(
          { sending: statusSending },
          docVisible,
          Boolean(statusControllerRef.current),
        )
      ) {
        loadStatus()
      }
    }, 2000)
    return () => clearInterval(timer)
  }, [statusSending, docVisible, userId, loadStatus])

  useEffect(() => {
    if (!emailToken || !validEmailToken || !userId) {
      previewGenRef.current += 1
      previewControllerRef.current?.abort()
      previewControllerRef.current = null
      return undefined
    }
    previewControllerRef.current?.abort()
    const controller = new AbortController()
    previewControllerRef.current = controller
    const gen = (previewGenRef.current += 1)
    const token = emailToken

    request("/account/email/preview", {
      method: "POST",
      body: { token },
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted || !mountedRef.current || previewGenRef.current !== gen) return
        setPreview({ token, data })
      })
      .catch((error) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          previewGenRef.current !== gen ||
          error?.name === "AbortError"
        ) {
          return
        }
        setPreview({ token, error })
      })
      .finally(() => {
        if (previewControllerRef.current === controller) {
          previewControllerRef.current = null
        }
      })

    return () => {
      controller.abort()
      if (previewControllerRef.current === controller) {
        previewControllerRef.current = null
      }
    }
  }, [emailToken, validEmailToken, userId, previewRevision])

  function closeModal() {
    setEditor(false)
    setRequestError(null)
    setTokenError(null)
    if (confirmation) {
      navigate("/settings", { replace: true, scroll: false })
    }
  }

  function closeCancelModal() {
    setCanceling(null)
    setCancelError(null)
  }

  function restoreToEmailButton(event) {
    const target = emailButtonRef.current
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus()
  }

  function restoreToCancelOrEmailButton(event) {
    if (activeTokenRef.current) {
      event.preventDefault()
      return
    }
    const target = cancelButtonRef.current?.isConnected
      ? cancelButtonRef.current
      : emailButtonRef.current?.isConnected
        ? emailButtonRef.current
        : null
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || signingOut || (confirmation && (!validEmailToken || !reviewed?.data))) return

    const openedAt = typeof window !== "undefined" ? window.location.hash : ""
    const submitToken = tokenScope
    const data = new FormData(event.currentTarget)

    if (confirmation) {
      tokenActionControllerRef.current?.abort()
      const controller = new AbortController()
      tokenActionControllerRef.current = controller
      const gen = (tokenActionGenRef.current += 1)

      setTokenError(null)
      setNotice("")
      setTokenBusy(true)
      try {
        const result = await request("/account/email/confirm", {
          method: "POST",
          body: { token: submitToken },
          signal: controller.signal,
        })
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          tokenActionGenRef.current !== gen ||
          activeTokenRef.current !== submitToken ||
          (typeof window !== "undefined" && window.location.hash !== openedAt)
        ) {
          return
        }
        const accepted = onUserChange?.(result.user)
        if (accepted === false) return
        setStatus({ pending: null, sending: false })
        setNotice(
          result.user.email === user.email
            ? "로그인 이메일을 인증했어요."
            : "로그인 이메일을 변경하고 인증했어요.",
        )
        refreshStatus()
        closeModal()
      } catch (error) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          tokenActionGenRef.current !== gen ||
          activeTokenRef.current !== submitToken ||
          error?.name === "AbortError"
        ) {
          return
        }
        if ([409, 410].includes(error.status)) {
          setPreview({ token: submitToken, error })
        } else {
          setTokenError({ token: submitToken, error })
        }
        refreshStatus()
      } finally {
        if (tokenActionControllerRef.current === controller) {
          tokenActionControllerRef.current = null
        }
        if (
          mountedRef.current &&
          tokenActionGenRef.current === gen &&
          activeTokenRef.current === submitToken
        ) {
          setTokenBusy(false)
        }
      }
      return
    }

    requestActionControllerRef.current?.abort()
    const controller = new AbortController()
    requestActionControllerRef.current = controller
    const gen = (requestActionGenRef.current += 1)

    setRequestError(null)
    setNotice("")
    setRequestBusy(true)
    try {
      const result = await request("/account/email", {
        method: "POST",
        body: { email: data.get("email"), password: data.get("password") },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestActionGenRef.current !== gen) {
        return
      }
      setStatus({ pending: { email: result.email, expires_at: result.expires_at }, sending: false })
      setNotice("확인 메일을 보냈어요.")
      refreshStatus()
      setEditor(false)
      if (!activeTokenRef.current) setRequestError(null)
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestActionGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      if (!activeTokenRef.current) {
        setRequestError(error)
      }
      refreshStatus()
    } finally {
      if (requestActionControllerRef.current === controller) {
        requestActionControllerRef.current = null
      }
      if (mountedRef.current && requestActionGenRef.current === gen) {
        setRequestBusy(false)
      }
    }
  }

  async function cancelRequest() {
    if (requestBusy || !canceling || activeTokenRef.current) return
    requestActionControllerRef.current?.abort()
    const controller = new AbortController()
    requestActionControllerRef.current = controller
    const gen = (requestActionGenRef.current += 1)

    setRequestBusy(true)
    setCancelError(null)
    try {
      await request("/account/email", {
        method: "DELETE",
        body: { email: canceling.email, expires_at: canceling.expires_at },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestActionGenRef.current !== gen) return
      setStatus({ pending: null, sending: false })
      setNotice("이메일 변경 요청을 취소했어요.")
      closeCancelModal()
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestActionGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      if (!activeTokenRef.current) {
        setCancelError(error)
      }
    } finally {
      if (requestActionControllerRef.current === controller) {
        requestActionControllerRef.current = null
      }
      if (mountedRef.current && requestActionGenRef.current === gen) {
        refreshStatus()
        setRequestBusy(false)
      }
    }
  }

  const formError = confirmation
    ? invalidTokenError || scopedTokenError || reviewed?.error
    : requestError

  return (
    <div className="grid gap-3 py-3.5 first:pt-0">
      <div className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-grid h-[34px] w-[34px] place-items-center rounded-[var(--radius-control)] bg-subtle text-accent"
        >
          <Mail size={17} strokeWidth={1.85} />
        </span>

        <div className="min-w-0">
          <strong className="block text-sm font-semibold text-ink">로그인 이메일</strong>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[13px] text-ink-secondary break-all">{user?.email}</span>
            <StatusBadge tone={verified ? "positive" : "neutral"}>
              {verified && <Check size={12} strokeWidth={2.2} aria-hidden="true" />}
              <span>{verified ? "이메일 인증 완료" : "이메일 인증 필요"}</span>
            </StatusBadge>
          </div>
        </div>

        <Button
          ref={emailButtonRef}
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setRequestError(null)
            setEditorKey((value) => value + 1)
            setEditor(true)
          }}
        >
          {verified ? (pending ? "다른 주소 요청" : "이메일 변경") : "이메일 확인"}
        </Button>
      </div>

      {pending && (
        <section
          aria-label="이메일 변경 대기"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-accent/25 bg-accent-soft px-4 py-3"
        >
          <div className="min-w-0 flex-1">
            <strong className="block text-[13px] font-semibold text-accent">확인 대기 중</strong>
            <p className="mt-0.5 text-sm font-medium text-ink break-all">{pending.email}</p>
            <p className="tabular-nums mt-0.5 text-[13px] text-ink-secondary">
              {formatEmailDeadline(pending.expires_at)}까지 새 주소로 받은 링크를 열어 주세요.
            </p>
          </div>
          <Button
            ref={cancelButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setCancelError(null)
              setCanceling(pending)
            }}
            className="text-accent hover:bg-surface hover:text-accent-hover"
          >
            변경 취소
          </Button>
        </section>
      )}

      {status?.sending && (
        <p className="text-[13px] text-ink-secondary" role="status">
          새 확인 메일을 보내고 있어요.
        </p>
      )}

      {statusError && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {statusError}
          </p>
          <Button type="button" variant="link" size="sm" onClick={refreshStatus}>
            상태 다시 확인
          </Button>
        </div>
      )}

      {notice && (
        <p className="text-[13px] font-medium text-positive" role="status">
          {notice}
        </p>
      )}

      <Modal
        open={displayed}
        busy={busy || signingOut}
        onOpenChange={(open) => {
          if (!open && !busy && !signingOut) closeModal()
        }}
        onCloseAutoFocus={restoreToEmailButton}
        title={
          confirmation
            ? "로그인 이메일 변경 완료하기"
            : verified
              ? "로그인 이메일 변경"
              : "로그인 이메일 확인"
        }
        description={
          confirmation
            ? "어느 주소로 로그인할지 확인해 주세요."
            : verified
              ? "새 이메일로 보낸 확인 링크를 열면 로그인 주소가 바뀌어요."
              : "현재 이메일을 확인하거나 새 로그인 주소를 인증할 수 있어요."
        }
      >
        <form
          key={confirmation ? `confirm:${emailToken}` : `edit:${editorKey}`}
          className="grid gap-4"
          onSubmit={submit}
          aria-busy={busy || signingOut}
        >
          {confirmation ? (
            reviewed?.data ? (
              <dl className="m-0 grid gap-2.5 rounded-[var(--radius-control)] border border-border bg-subtle p-3.5 text-sm">
                <div className="grid gap-0.5">
                  <dt className="text-[13px] text-ink-secondary">현재 로그인 이메일</dt>
                  <dd className="m-0 text-ink break-all">{reviewed.data.current_email}</dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-[13px] text-ink-secondary">변경할 이메일</dt>
                  <dd className="m-0 font-semibold text-accent break-all">
                    {reviewed.data.pending.email}
                  </dd>
                </div>
                <div className="grid gap-0.5">
                  <dt className="text-[13px] text-ink-secondary">확인 기한</dt>
                  <dd className="tabular-nums m-0 text-ink">
                    {formatEmailDeadline(reviewed.data.pending.expires_at)}
                  </dd>
                </div>
              </dl>
            ) : (
              validEmailToken &&
              !reviewed && (
                <p className="text-[13px] text-ink-secondary" role="status">
                  변경할 이메일을 확인하고 있어요…
                </p>
              )
            )
          ) : (
            <>
              <div className="grid gap-1.5">
                <label htmlFor={emailFieldId} className="text-sm font-medium text-ink">
                  {verified ? "새 이메일" : "확인할 이메일"}
                </label>
                <input
                  id={emailFieldId}
                  className={FIELD_CLASS}
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  autoComplete="email"
                  defaultValue={verified ? "" : user?.email || ""}
                  disabled={busy}
                />
              </div>
              <div className="grid gap-1.5">
                <label htmlFor={passwordFieldId} className="text-sm font-medium text-ink">
                  현재 비밀번호
                </label>
                <input
                  id={passwordFieldId}
                  className={FIELD_CLASS}
                  name="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  disabled={busy}
                />
              </div>
            </>
          )}

          {formError && (
            <p className="text-[13px] font-medium text-negative break-words" role="alert">
              {formError.message}
            </p>
          )}

          {confirmation && validEmailToken && reviewed?.error?.status === 410 && (
            <Button
              type="button"
              variant="link"
              size="sm"
              disabled={signingOut}
              onClick={() =>
                onLogout?.({
                  stay: true,
                  reportError: (message) =>
                    setTokenError({ token: tokenScope, error: { status: 410, message } }),
                })
              }
              className="justify-self-start"
            >
              {signingOut ? "로그아웃 중…" : "다른 계정으로 로그인"}
            </Button>
          )}

          {confirmation && validEmailToken && reviewed?.error && reviewed.error.status !== 410 && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => {
                setTokenError(null)
                setPreview(null)
                setPreviewRevision((generation) => generation + 1)
              }}
              className="justify-self-start"
            >
              링크 다시 확인
            </Button>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={closeModal}
              disabled={busy || signingOut}
            >
              돌아가기
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || signingOut || (confirmation && (!validEmailToken || !reviewed?.data))}
            >
              {busy ? "처리 중…" : confirmation ? "이메일 변경 완료" : "확인 메일 보내기"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={cancelOpen}
        busy={requestBusy}
        onOpenChange={(open) => {
          if (!open && !requestBusy) closeCancelModal()
        }}
        onCloseAutoFocus={restoreToCancelOrEmailButton}
        title="이메일 변경 요청을 취소할까요?"
        description="취소하면 해당 이메일의 확인 링크가 만료돼요."
      >
        <p className="text-sm font-semibold text-ink break-all">{canceling?.email}</p>
        {cancelError && (
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {cancelError.message}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={requestBusy}
            onClick={closeCancelModal}
          >
            돌아가기
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={requestBusy}
            onClick={cancelRequest}
          >
            {requestBusy ? "취소 중…" : "요청 취소"}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
