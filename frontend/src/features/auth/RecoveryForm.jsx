import { useId, useState } from "react"
import { ArrowRight } from "lucide-react"
import { request } from "../../core/client.js"
import { TOKEN_PATTERN } from "../../core/navigation.js"
import { Button, buttonVariants } from "../../ui/Button.jsx"
import { cn } from "../../ui/cn.js"
import {
  AUTH_FIELD_CLASS,
  AUTH_LABEL_CLASS,
  AuthError,
  AuthHeading,
  AuthLink,
  PasswordField,
} from "./AuthShell.jsx"

/**
 * Password reset request and token confirmation flow preserving 410 expiry and session reset.
 */
export function RecoveryForm({ resetToken, email, setEmail, login, forgot, navigate, onReset }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(!resetToken || TOKEN_PATTERN.test(resetToken) ? "" : "expired")
  const [issue, setIssue] = useState("")
  const emailId = useId()

  async function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = data.get("password")
    setIssue("")
    if (resetToken && password !== data.get("confirmation")) {
      setIssue("입력한 비밀번호가 서로 달라요.")
      event.currentTarget.elements.confirmation?.focus()
      return
    }
    setBusy(true)
    try {
      if (resetToken) {
        await request("/auth/password-reset/confirm", {
          method: "POST",
          body: { token: resetToken, password },
        })
        setResult("done")
        onReset?.()
      } else {
        await request("/auth/password-reset/request", {
          method: "POST",
          body: { email },
        })
        setResult("requested")
      }
    } catch (error) {
      if (resetToken && error.status === 410) setResult("expired")
      else setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (result === "done") {
    return (
      <>
        <AuthHeading>비밀번호를 변경했어요</AuthHeading>
        <p role="status" className="mt-2.5 text-sm leading-[1.6] text-ink-secondary">
          다른 기기에서도 로그아웃되었어요. 새 비밀번호로 다시 로그인해 주세요.
        </p>
        <div className="mt-6">
          <AuthLink
            to={login}
            navigate={navigate}
            className={cn(buttonVariants({ variant: "primary" }), "min-h-[44px] w-full")}
          >
            로그인
          </AuthLink>
        </div>
      </>
    )
  }

  if (result === "expired") {
    return (
      <>
        <AuthHeading>재설정 링크가 만료됐어요</AuthHeading>
        <p className="mt-2.5 text-sm leading-[1.6] text-ink-secondary">
          이미 사용했거나 유효 기간이 지난 링크예요.
        </p>
        <div className="mt-6 grid gap-2.5">
          <AuthLink
            to={forgot}
            navigate={navigate}
            className={cn(buttonVariants({ variant: "primary" }), "min-h-[44px] w-full")}
          >
            새 재설정 메일 요청
          </AuthLink>
          <div className="flex justify-center">
            <AuthLink
              to={login}
              navigate={navigate}
              className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent underline-offset-4 hover:underline"
            >
              로그인
            </AuthLink>
          </div>
        </div>
      </>
    )
  }

  if (result === "requested") {
    return (
      <>
        <AuthHeading>이메일을 확인해 주세요</AuthHeading>
        <p role="status" className="mt-2.5 text-sm leading-[1.6] text-ink-secondary">
          인증을 마친 로그인 주소와 일치하면 비밀번호 재설정 링크가 도착해요. 링크는 30분 동안 사용할 수 있어요.
        </p>
        <p className="mt-2 text-sm leading-[1.6] text-ink-secondary">
          메일이 보이지 않으면 스팸함을 확인해 주세요.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setResult("")}
            className="min-h-[44px]"
          >
            주소 다시 입력
          </Button>
          <AuthLink
            to={login}
            navigate={navigate}
            className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent underline-offset-4 hover:underline"
          >
            로그인
          </AuthLink>
        </div>
      </>
    )
  }

  return (
    <>
      <AuthHeading>{resetToken ? "새 비밀번호 설정" : "비밀번호 재설정"}</AuthHeading>
      <p className="mt-2.5 text-sm leading-[1.6] text-ink-secondary break-words">
        {resetToken
          ? "Cardy에서 사용할 새 비밀번호를 입력해 주세요."
          : "재설정 링크를 받으려면 인증을 마친 로그인 이메일을 입력해 주세요."}
      </p>

      <form onSubmit={submit} className="mt-6 grid gap-4">
        {resetToken ? (
          <>
            <PasswordField label="새 비밀번호" create />
            <PasswordField name="confirmation" label="새 비밀번호 확인" create />
          </>
        ) : (
          <div className={AUTH_LABEL_CLASS}>
            <label htmlFor={emailId}>이메일</label>
            <input
              id={emailId}
              className={AUTH_FIELD_CLASS}
              type="email"
              autoComplete="email"
              value={email}
              maxLength={320}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </div>
        )}

        <AuthError message={issue} />

        <Button
          type="submit"
          variant="primary"
          disabled={busy}
          className="mt-1 min-h-[44px] w-full justify-between px-4"
        >
          <span>{busy ? "처리 중…" : resetToken ? "새 비밀번호 저장" : "재설정 메일 요청"}</span>
          <ArrowRight size={17} strokeWidth={1.85} aria-hidden="true" />
        </Button>
      </form>

      <div className="mt-5 flex justify-center">
        <AuthLink
          to={login}
          navigate={navigate}
          className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent underline-offset-4 hover:underline"
        >
          로그인으로 돌아가기
        </AuthLink>
      </div>
    </>
  )
}
