import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Mail } from "lucide-react"
import { dateLabel, request } from "../../core/client.js"
import { TOKEN_PATTERN } from "../../core/navigation.js"
import { Button } from "../../ui/Button.jsx"
import {
  AUTH_FIELD_CLASS,
  AUTH_LABEL_CLASS,
  AuthError,
  AuthHeading,
  AuthShell,
} from "./AuthShell.jsx"
import { authTarget, resolveVerificationTokenState, useVerificationCheck } from "./auth-utils.js"

/**
 * Email verification gate handling link verification, 1s resend countdown, inline email edit, and visibility rechecks.
 */
export function Verification({
  user,
  verificationToken,
  onVerified,
  navigate,
  verifyNext,
  invitation,
  delivery,
  onLogout,
  onAccountChange,
}) {
  const tokenState = resolveVerificationTokenState(verificationToken)
  const [localDelivery, setLocalDelivery] = useState(null)
  const [verifying, setVerifying] = useState(Boolean(tokenState.hasToken && tokenState.isValid))
  const [retryLink, setRetryLink] = useState(false)
  const [sending, setSending] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [issue, setIssue] = useState(tokenState.initialIssue)
  const [notice, setNotice] = useState("")
  const [editing, setEditing] = useState(false)
  const [now, setNow] = useState(null)
  const attempted = useRef(null)
  const verifyGenerationRef = useRef(0)
  const verifyAbortRef = useRef(null)
  const activeUserIdRef = useRef(user?.id)
  const switchingRef = useRef(false)
  const logoutGenRef = useRef(0)
  const mountedRef = useRef(true)
  const editEmailId = useId()

  const next = verifyNext || "/ledger"
  const verification = localDelivery || delivery || user?.verification
  const email = verification?.email || user?.email
  const status = verification?.status || user?.verification_status
  const retryAt = verification?.retry_at
  const remaining = retryAt && now !== null ? Math.max(0, retryAt - now) : 0

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const { checking, checkVerification, cancelChecks } = useVerificationCheck({
    userId: user?.id,
    emailVerified: Boolean(user?.email_verified),
    verifying,
    switchingRef,
    onVerified,
    onDeliveryUpdate: setLocalDelivery,
    onIssue: setIssue,
    onNotice: setNotice,
  })

  useEffect(() => {
    activeUserIdRef.current = user?.id
    switchingRef.current = false
    setSwitching(false)
    return () => {
      logoutGenRef.current += 1
      verifyGenerationRef.current += 1
      attempted.current = null
      if (verifyAbortRef.current) {
        verifyAbortRef.current.abort()
        verifyAbortRef.current = null
      }
    }
  }, [user?.id])

  const verifyLink = useCallback(async () => {
    if (!verificationToken || !TOKEN_PATTERN.test(verificationToken) || !user?.id) return
    verifyGenerationRef.current += 1
    verifyAbortRef.current?.abort()
    const controller = new AbortController()
    verifyAbortRef.current = controller
    const gen = verifyGenerationRef.current
    const expectedUserId = user.id

    setVerifying(true)
    setIssue("")
    setRetryLink(false)
    try {
      const { user: account } = await request("/auth/verify-email", {
        method: "POST",
        body: { token: verificationToken },
        signal: controller.signal,
      })
      if (
        controller.signal.aborted ||
        verifyGenerationRef.current !== gen ||
        activeUserIdRef.current !== expectedUserId
      ) {
        return
      }
      onVerified(account)
    } catch (error) {
      if (
        controller.signal.aborted ||
        verifyGenerationRef.current !== gen ||
        activeUserIdRef.current !== expectedUserId ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(error.message)
      setRetryLink(error.status === 409)
    } finally {
      if (verifyAbortRef.current === controller) {
        verifyAbortRef.current = null
      }
      if (verifyGenerationRef.current === gen && activeUserIdRef.current === expectedUserId) {
        setVerifying(false)
      }
    }
  }, [verificationToken, user?.id, onVerified])

  useEffect(() => {
    if (!verificationToken || !TOKEN_PATTERN.test(verificationToken) || !user?.id) {
      verifyGenerationRef.current += 1
      if (verifyAbortRef.current) {
        verifyAbortRef.current.abort()
        verifyAbortRef.current = null
      }
      attempted.current = null
      setVerifying(false)
      if (verificationToken && !TOKEN_PATTERN.test(verificationToken)) {
        setRetryLink(false)
        setIssue(resolveVerificationTokenState(verificationToken).initialIssue)
      }
      return
    }
    const attemptKey = `${user.id}:${verificationToken}`
    if (attempted.current === attemptKey) return
    attempted.current = attemptKey
    verifyLink()
  }, [verificationToken, user?.id, verifyLink])

  useEffect(() => {
    if (!retryAt) return undefined
    let timer = null
    const tick = () => {
      const timestamp = Math.floor(Date.now() / 1000)
      setNow(timestamp)
      if (timestamp >= retryAt && timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    timer = setInterval(tick, 1000)
    tick()
    return () => {
      if (timer !== null) clearInterval(timer)
    }
  }, [retryAt])

  useEffect(() => {
    if (user?.email_verified || verifying || switching) return undefined
    function recheck() {
      if (document.visibilityState === "visible" && !switchingRef.current) {
        checkVerification()
      }
    }
    window.addEventListener("focus", recheck)
    document.addEventListener("visibilitychange", recheck)
    return () => {
      window.removeEventListener("focus", recheck)
      document.removeEventListener("visibilitychange", recheck)
    }
  }, [user?.email_verified, verifying, switching, checkVerification])

  const context = { invitation, verificationToken, next }
  const invitationBody = TOKEN_PATTERN.test(invitation || "") ? { invite_token: invitation } : {}

  async function resend() {
    setSending(true)
    setIssue("")
    setNotice("")
    try {
      const { verification: updated } = await request("/auth/verification/resend", {
        method: "POST",
        body: invitationBody,
      })
      setLocalDelivery(updated)
      if (updated.status === "sent") setNotice("새 인증 메일을 보냈어요. 새 메일의 링크를 열어 주세요.")
      if (updated.status === "verified") await checkVerification()
    } catch (error) {
      if (error.retryAfter > 0) {
        const timestamp = Math.floor(Date.now() / 1000)
        setNow(timestamp)
        setLocalDelivery({ ...(verification || {}), retry_at: timestamp + error.retryAfter })
      }
      setIssue(error.message)
    } finally {
      setSending(false)
    }
  }

  async function changeEmail(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setSending(true)
    setIssue("")
    setNotice("")
    try {
      const result = await request("/auth/verification/email", {
        method: "PATCH",
        body: { email: fields.get("email"), ...invitationBody },
      })
      setLocalDelivery(result.verification)
      setEditing(false)
      setNotice(
        result.verification.status === "sent"
          ? "수정한 이메일에 인증 링크를 보냈어요."
          : "이메일 주소를 수정했어요.",
      )
      onAccountChange?.(result)
      if (verificationToken) navigate(authTarget("/login", { invitation, next }), { replace: true })
    } catch (error) {
      setIssue(error.message)
    } finally {
      setSending(false)
    }
  }

  async function switchAccount() {
    const logoutUserId = user?.id
    const logoutGen = ++logoutGenRef.current
    let logoutFailed = false
    switchingRef.current = true
    cancelChecks()
    verifyGenerationRef.current += 1
    if (verifyAbortRef.current) {
      verifyAbortRef.current.abort()
      verifyAbortRef.current = null
      attempted.current = null
    }
    setSwitching(true)
    setIssue("")
    setNotice("")
    const reportLogoutError = (message) => {
      logoutFailed = true
      if (
        mountedRef.current &&
        logoutGenRef.current === logoutGen &&
        activeUserIdRef.current === logoutUserId
      ) {
        setIssue(message)
      }
    }
    try {
      await onLogout(reportLogoutError)
    } catch (error) {
      reportLogoutError(error.message)
    } finally {
      if (
        logoutFailed &&
        mountedRef.current &&
        logoutGenRef.current === logoutGen &&
        activeUserIdRef.current === logoutUserId
      ) {
        switchingRef.current = false
        setSwitching(false)
      }
    }
  }

  const unavailable = status === "unavailable" || status === "failed"

  return (
    <AuthShell navigate={navigate} context={context}>
      <div
        aria-hidden="true"
        className="mb-3 inline-grid h-11 w-11 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
      >
        <Mail size={20} strokeWidth={1.8} />
      </div>

      <AuthHeading>
        {verifying
          ? "이메일을 확인하는 중이에요"
          : user?.email_verified
            ? "이메일 인증"
            : editing
              ? "이메일 주소 수정"
              : "이메일을 인증해 주세요"}
      </AuthHeading>

      {verifying ? (
        <p role="status" className="mt-2.5 text-sm leading-[1.6] text-ink-secondary">
          인증 링크를 확인하고 있어요.
        </p>
      ) : (
        <>
          <p className="mt-2.5 text-sm leading-[1.6] text-ink-secondary break-words">
            {user?.email_verified ? (
              "로그인한 계정의 이메일 인증은 완료되어 있어요."
            ) : editing ? (
              <>
                <strong className="font-semibold text-ink">{email}</strong> 대신 인증 메일을 받을 주소를 입력해 주세요.
              </>
            ) : unavailable ? (
              <>
                <strong className="font-semibold text-ink">{email}</strong>으로 인증 메일을 보내지 못했어요.{" "}
                {verification?.last_sent_at
                  ? "이전에 받은 인증 링크는 유효 기간까지 사용할 수 있어요."
                  : "잠시 후 다시 요청해 주세요."}
              </>
            ) : status === "sending" ? (
              <>
                <strong className="font-semibold text-ink">{email}</strong>으로 인증 메일을 보내는 중이에요.
              </>
            ) : (
              <>
                <strong className="font-semibold text-ink">{email}</strong>으로 보낸 메일에서 인증 링크를 열어 주세요.
              </>
            )}
          </p>

          {!editing && !user?.email_verified && verification?.last_sent_at && (
            <p className="mt-2 text-[13px] text-ink-tertiary tabular-nums break-words">
              최근 발송{" "}
              {dateLabel(new Date(verification.last_sent_at * 1000).toISOString(), {
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              · {email}
            </p>
          )}

          {issue && (
            <div className="mt-4">
              <AuthError message={issue} />
            </div>
          )}

          {notice && (
            <p
              role="status"
              className="mt-4 rounded-[var(--radius-control)] border border-accent/20 bg-accent-soft px-3.5 py-2.5 text-[13px] leading-[1.5] text-accent break-words"
            >
              {notice}
            </p>
          )}

          {editing ? (
            <form onSubmit={changeEmail} className="mt-6 grid gap-4">
              <div className={AUTH_LABEL_CLASS}>
                <label htmlFor={editEmailId}>새 이메일</label>
                <input
                  id={editEmailId}
                  className={AUTH_FIELD_CLASS}
                  name="email"
                  type="email"
                  autoComplete="email"
                  maxLength={320}
                  defaultValue={email}
                  required
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={sending}
                  className="min-h-[44px] flex-1"
                >
                  {sending ? "처리 중…" : "주소 수정하고 인증 메일 보내기"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={sending}
                  onClick={() => {
                    setEditing(false)
                    setIssue("")
                  }}
                  className="min-h-[44px]"
                >
                  취소
                </Button>
              </div>
            </form>
          ) : (
            <div className="mt-6 grid gap-3">
              {retryLink && (
                <Button
                  type="button"
                  variant="primary"
                  onClick={verifyLink}
                  className="min-h-[44px] w-full"
                >
                  인증 링크 다시 확인
                </Button>
              )}

              {user?.email_verified ? (
                <Button
                  type="button"
                  variant={retryLink ? "secondary" : "primary"}
                  onClick={() => navigate(next, { replace: true })}
                  className="min-h-[44px] w-full"
                >
                  계속
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant={retryLink ? "secondary" : "primary"}
                    onClick={() => checkVerification(true)}
                    disabled={checking}
                    className="min-h-[44px] w-full"
                  >
                    {checking ? "확인하는 중…" : "인증 완료 확인"}
                  </Button>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={resend}
                      disabled={sending || remaining > 0}
                      className="min-h-[44px]"
                    >
                      {sending ? "보내는 중…" : "인증 메일 다시 보내기"}
                    </Button>
                    {remaining > 0 && (
                      <span className="text-[13px] font-medium text-ink-secondary tabular-nums">
                        {remaining}초 후 재전송 가능
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-start gap-x-4 gap-y-1 border-t border-border pt-2 text-[13px]">
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={sending}
                      onClick={() => {
                        setEditing(true)
                        setIssue("")
                        setNotice("")
                      }}
                      className="min-h-[44px] px-0"
                    >
                      주소 수정
                    </Button>
                    <details className="text-[13px] text-ink-secondary">
                      <summary className="inline-flex min-h-[44px] cursor-pointer items-center font-semibold text-accent underline-offset-4 hover:underline">
                        스팸함 확인
                      </summary>
                      <p className="mt-1 max-w-[34ch] text-[13px] leading-[1.55] text-ink-secondary">
                        스팸함과 프로모션함에서 ‘Cardy’를 검색해 보세요. 메일이 여러 통이라면 가장 최근 링크를 열어 주세요.
                      </p>
                    </details>
                  </div>
                </>
              )}

              {onLogout && (
                <div>
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    disabled={switching}
                    onClick={switchAccount}
                    className="min-h-[44px] px-0 text-ink-secondary hover:text-ink"
                  >
                    {switching ? "로그아웃 중…" : "다른 계정으로 로그인"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </AuthShell>
  )
}
