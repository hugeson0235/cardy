import { useId, useState } from "react"
import { ArrowRight } from "lucide-react"
import { request } from "../../core/client.js"
import { TOKEN_PATTERN } from "../../core/navigation.js"
import { Button } from "../../ui/Button.jsx"
import {
  AUTH_FIELD_CLASS,
  AUTH_LABEL_CLASS,
  AuthError,
  AuthHeading,
  AuthLink,
  PasswordField,
} from "./AuthShell.jsx"

/**
 * Login and registration credential form preserving exact backend payload and invite token rules.
 */
export function CredentialsForm({
  create,
  email,
  setEmail,
  onAuth,
  invitation,
  verificationToken,
  navigate,
  forgot,
  alternate,
}) {
  const [issue, setIssue] = useState("")
  const [busy, setBusy] = useState(false)
  const nameId = useId()
  const emailId = useId()

  async function submit(event) {
    event.preventDefault()
    setIssue("")
    setBusy(true)
    const data = new FormData(event.currentTarget)
    const body = { email: data.get("email"), password: data.get("password") }
    if (create) {
      body.name = data.get("name")
      if (TOKEN_PATTERN.test(invitation || "")) body.invite_token = invitation
    }
    try {
      onAuth(await request(create ? "/auth/register" : "/auth/login", { method: "POST", body }))
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <AuthHeading>{create ? "회원가입" : "로그인"}</AuthHeading>
      <p className="mt-2.5 text-sm leading-[1.6] text-ink-secondary break-words">
        {verificationToken && !create
          ? TOKEN_PATTERN.test(verificationToken)
            ? "인증 메일을 받은 계정으로 로그인해 주세요."
            : "인증 링크를 다시 확인해 주세요. 로그인한 뒤 새 인증 메일을 요청할 수 있어요."
          : invitation
            ? "초대받은 이메일로 로그인하거나 가입해 주세요."
            : create
              ? "Cardy에서 카드 지출을 정리해 보세요."
              : "이메일과 비밀번호로 Cardy에 접속하세요."}
      </p>

      <form onSubmit={submit} className="mt-6 grid gap-4">
        {create && (
          <div className={AUTH_LABEL_CLASS}>
            <label htmlFor={nameId}>표시 이름</label>
            <input
              id={nameId}
              className={AUTH_FIELD_CLASS}
              name="name"
              autoComplete="name"
              maxLength={80}
              placeholder="그룹에 표시할 이름"
              required
              pattern={".*\\S.*"}
            />
          </div>
        )}

        <div className={AUTH_LABEL_CLASS}>
          <label htmlFor={emailId}>이메일</label>
          <input
            id={emailId}
            className={AUTH_FIELD_CLASS}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="name@example.com"
            required
            maxLength={320}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <PasswordField create={create} />

        {!create && (
          <div className="flex justify-end -mt-1">
            <AuthLink
              to={forgot}
              navigate={navigate}
              className="inline-flex min-h-[44px] items-center text-[13px] font-semibold text-accent underline-offset-4 hover:underline"
            >
              비밀번호를 잊으셨나요?
            </AuthLink>
          </div>
        )}

        <AuthError message={issue} />

        <Button
          type="submit"
          variant="primary"
          disabled={busy}
          className="mt-1 min-h-[44px] w-full justify-between px-4"
        >
          <span>{busy ? "처리 중…" : create ? "회원가입" : "로그인"}</span>
          <ArrowRight size={17} strokeWidth={1.85} aria-hidden="true" />
        </Button>
      </form>

      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-2 text-sm text-ink-secondary">
        <span>{create ? "이미 계정이 있나요?" : "처음 이용하시나요?"}</span>
        <AuthLink
          to={alternate}
          navigate={navigate}
          className="inline-flex min-h-[44px] items-center font-semibold text-accent underline-offset-4 hover:underline"
        >
          {create ? "로그인" : "회원가입"}
        </AuthLink>
      </div>
    </>
  )
}
