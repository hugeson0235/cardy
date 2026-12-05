import { useEffect, useId, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Download, LifeBuoy, LogOut, ShieldCheck } from "lucide-react"
import { request } from "../../core/client.js"
import { Button, buttonVariants } from "../../ui/Button.jsx"
import { cn } from "../../ui/cn.js"
import { AccountRemoval } from "./AccountRemoval.jsx"
import { AvatarCropper } from "./AvatarCropper.jsx"
import { EmailChangeSection } from "./EmailChangeSection.jsx"
import { isExactJsonContentType } from "./settings-utils.js"

const FIELD_CLASS =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[var(--ease-swiss)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"

function NameEditor({ user, onUserChange }) {
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState("")
  const [saved, setSaved] = useState(false)

  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)
  const nameFieldId = useId()

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  const name = draft ?? user?.name ?? ""

  async function save(event) {
    event.preventDefault()
    if (busy || !name.trim() || name.trim() === user?.name) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setBusy(true)
    setSaved(false)
    setIssue("")
    try {
      const { user: updated } = await request("/account/profile", {
        method: "PATCH",
        body: { name },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      if (onUserChange?.(updated) === false) return
      setDraft(null)
      setSaved(true)
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(error.message)
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  return (
    <form className="grid gap-2.5" onSubmit={save} aria-busy={busy}>
      <div className="grid items-end gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid gap-1.5">
          <label htmlFor={nameFieldId} className="text-sm font-medium text-ink">
            표시 이름
          </label>
          <input
            id={nameFieldId}
            className={FIELD_CLASS}
            name="display-name"
            autoComplete="nickname"
            required
            value={name}
            maxLength={80}
            disabled={busy}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
              setIssue("")
              setSaved(false)
            }}
          />
        </div>
        <Button
          type="submit"
          variant="primary"
          disabled={busy || !name.trim() || name.trim() === user?.name}
          className="min-h-[44px]"
        >
          {busy ? "저장 중…" : "이름 저장"}
        </Button>
      </div>
      {saved && (
        <p className="text-[13px] font-medium text-positive" role="status">
          표시 이름을 저장했어요.
        </p>
      )}
      {issue && (
        <p className="text-[13px] font-medium text-negative break-words" role="alert">
          {issue}
        </p>
      )}
    </form>
  )
}

function RecoveryLink({ email, verified }) {
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)

  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  async function send() {
    if (!verified || busy) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setBusy(true)
    setFeedback(null)
    try {
      await request("/auth/password-reset/request", {
        method: "POST",
        body: { email },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      setFeedback({
        success: true,
        message:
          "로그인 이메일로 재설정 링크를 요청했어요. 받은편지함과 스팸함을 확인해 주세요.",
      })
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setFeedback({ message: error.message })
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  return (
    <div className="grid gap-2 py-3.5">
      <div className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-grid h-[34px] w-[34px] place-items-center rounded-[var(--radius-control)] bg-subtle text-accent"
        >
          <ShieldCheck size={17} strokeWidth={1.85} />
        </span>
        <div className="min-w-0">
          <strong className="block text-sm font-semibold text-ink">비밀번호 재설정</strong>
          <span className="mt-0.5 block text-[13px] text-ink-secondary">
            {verified ? "로그인 이메일로 재설정 링크 받기" : "먼저 로그인 이메일을 인증해 주세요."}
          </span>
        </div>
        {verified && (
          <Button type="button" variant="secondary" size="sm" onClick={send} disabled={busy}>
            {busy ? "요청 중…" : "재설정 메일 요청"}
          </Button>
        )}
      </div>
      {feedback && (
        <p
          className={cn(
            "text-[13px] font-medium break-words",
            feedback.success ? "text-positive" : "text-negative",
          )}
          role={feedback.success ? "status" : "alert"}
        >
          {feedback.message}
        </p>
      )}
    </div>
  )
}

function AccountExport() {
  const operationRef = useRef(null)
  const mountedRef = useRef(true)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      operationRef.current?.abort()
      operationRef.current = null
    }
  }, [])

  async function download() {
    if (operationRef.current) return

    const controller = new AbortController()
    operationRef.current = controller
    setBusy(true)
    setFeedback(null)

    try {
      const response = await fetch("./api/account/export", {
        credentials: "same-origin",
        signal: controller.signal,
      })
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        const detail = result?.detail
        throw new Error(
          (typeof detail === "string" ? detail : detail?.message) ||
            "데이터를 준비하지 못했어요. 다시 시도해 주세요.",
        )
      }
      if (!isExactJsonContentType(response.headers.get("content-type"))) {
        throw new Error("다운로드 응답을 확인할 수 없어요. 다시 시도해 주세요.")
      }
      const blob = await response.blob()
      if (controller.signal.aborted || !mountedRef.current) return
      if (blob.type && !isExactJsonContentType(blob.type)) {
        throw new Error("다운로드 응답을 확인할 수 없어요. 다시 시도해 주세요.")
      }
      if (typeof blob.text === "function") {
        const text = await blob.text()
        if (controller.signal.aborted || !mountedRef.current) return
        try {
          JSON.parse(text)
        } catch {
          throw new Error("다운로드 응답을 확인할 수 없어요. 다시 시도해 주세요.")
        }
      }
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = "cardnote-account.json"
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      setFeedback({ message: "다운로드를 시작했어요.", good: true })
    } catch (error) {
      if (!controller.signal.aborted && mountedRef.current && error?.name !== "AbortError") {
        setFeedback({ message: error.message || "데이터를 준비하지 못했어요." })
      }
    } finally {
      if (operationRef.current === controller) {
        operationRef.current = null
      }
      if (!controller.signal.aborted && mountedRef.current) {
        setBusy(false)
      }
    }
  }

  return (
    <div className="grid gap-2 py-3.5 first:pt-0">
      <div className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-grid h-[34px] w-[34px] place-items-center rounded-[var(--radius-control)] bg-subtle text-accent"
        >
          <Download size={17} strokeWidth={1.85} />
        </span>
        <div className="min-w-0">
          <strong className="block text-sm font-semibold text-ink">내 데이터 다운로드</strong>
          <span className="mt-0.5 block text-[13px] text-ink-secondary">
            프로필과 카드·거래·공유 설정 JSON
          </span>
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={download}>
          {busy ? "준비 중…" : "다운로드"}
        </Button>
      </div>
      {feedback && (
        <p
          className={cn(
            "text-[13px] font-medium break-words",
            feedback.good ? "text-positive" : "text-negative",
          )}
          role={feedback.good ? "status" : "alert"}
        >
          {feedback.message}
        </p>
      )}
    </div>
  )
}

/**
 * Single-column Swiss institutional account settings workspace (profile, security, and data management).
 */
export function SettingsPage({
  user,
  onUserChange,
  navigate,
  onAccountDeleted,
  onLogout,
  signingOut = false,
  back,
  emailToken,
}) {
  const [logoutIssue, setLogoutIssue] = useState("")

  return (
    <div className="grid max-w-[720px] min-w-0 gap-5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => back("/ledger")}
        className="-ml-2 justify-self-start"
      >
        <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
        <span>뒤로</span>
      </Button>

      <header>
        <h1 className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink">
          내 계정
        </h1>
      </header>

      <section
        aria-labelledby="settings-profile-heading"
        className="grid gap-5 rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-6"
      >
        <h2
          id="settings-profile-heading"
          className="text-base font-semibold tracking-[-0.02em] text-ink"
        >
          프로필
        </h2>
        <AvatarCropper user={user} onUserChange={onUserChange} />
        <NameEditor user={user} onUserChange={onUserChange} />
      </section>

      <section
        aria-labelledby="security-heading"
        className="grid gap-3 rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-6"
      >
        <h2 id="security-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
          로그인 및 보안
        </h2>
        <div className="divide-y divide-border">
          <EmailChangeSection
            user={user}
            emailToken={emailToken}
            onUserChange={onUserChange}
            navigate={navigate}
            onLogout={onLogout}
            signingOut={signingOut}
          />
          <RecoveryLink
            email={user?.email}
            verified={user?.verification_status === "verified"}
          />
          <div className="grid gap-2 py-3.5 last:pb-0">
            <div className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3">
              <span
                aria-hidden="true"
                className="inline-grid h-[34px] w-[34px] place-items-center rounded-[var(--radius-control)] bg-subtle text-accent"
              >
                <LogOut size={17} strokeWidth={1.85} />
              </span>
              <div className="min-w-0">
                <strong className="block text-sm font-semibold text-ink">로그아웃</strong>
                <span className="mt-0.5 block text-[13px] text-ink-secondary">
                  현재 기기에서 계정 나가기
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={signingOut}
                onClick={() => {
                  setLogoutIssue("")
                  onLogout?.({ reportError: setLogoutIssue })
                }}
              >
                {signingOut ? "로그아웃 중…" : "로그아웃"}
              </Button>
            </div>
            {logoutIssue && (
              <p className="text-[13px] font-medium text-negative break-words" role="alert">
                {logoutIssue}
              </p>
            )}
          </div>
        </div>
      </section>

      <section
        aria-labelledby="data-heading"
        className="grid gap-3 rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-6"
      >
        <h2 id="data-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
          데이터 관리
        </h2>
        <div className="divide-y divide-border">
          <AccountExport />
          <AccountRemoval navigate={navigate} onAccountDeleted={onAccountDeleted} />
        </div>
      </section>

      <div className="justify-self-start">
        <a
          href="#/help?next=%2Fsettings"
          onClick={(event) => {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            navigate("/help?next=%2Fsettings")
          }}
          className={cn(
            buttonVariants({ variant: "ghost", size: "sm" }),
            "-ml-2 text-accent hover:text-accent-hover",
          )}
        >
          <LifeBuoy size={17} strokeWidth={1.85} aria-hidden="true" />
          <span>도움말 및 문의</span>
          <ArrowRight size={16} strokeWidth={1.85} aria-hidden="true" />
        </a>
      </div>
    </div>
  )
}
