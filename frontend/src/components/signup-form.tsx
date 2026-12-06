import { useRef, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/hooks/use-auth"
import { ApiError } from "@/lib/api"
import { Link } from "@/lib/router"

export function SignupForm() {
  const { register } = useAuth()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [mismatch, setMismatch] = useState(false)
  const confirmation = useRef<HTMLInputElement>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const fields = new FormData(event.currentTarget)
    const password = String(fields.get("password"))
    setError("")
    if (password !== fields.get("confirm-password")) {
      setMismatch(true)
      confirmation.current?.focus()
      return
    }
    setPending(true)
    try {
      const name = String(fields.get("name")).trim() || undefined
      await register({ name, email: String(fields.get("email")).trim(), password })
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "서버에 연결하지 못했어요. 다시 시도해 주세요.")
    } finally {
      setPending(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={1} id="signup-title">회원가입</CardTitle>
        <CardDescription>새 Cardy 계정에 사용할 정보를 입력해 주세요.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} aria-busy={pending} aria-labelledby="signup-title">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="name">이름 (선택)</FieldLabel>
              <Input id="name" name="name" autoComplete="name" maxLength={80} disabled={pending} />
            </Field>
            <Field>
              <FieldLabel htmlFor="email">이메일</FieldLabel>
              <Input id="email" name="email" type="email" autoComplete="username" placeholder="me@example.com" maxLength={320} disabled={pending} required />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">비밀번호</FieldLabel>
              <Input id="password" name="password" type="password" autoComplete="new-password"
                minLength={8} maxLength={1024} aria-describedby="password-hint" onChange={() => setMismatch(false)} disabled={pending} required />
              <FieldDescription id="password-hint">8자 이상 입력해 주세요.</FieldDescription>
            </Field>
            <Field data-invalid={mismatch || undefined}>
              <FieldLabel htmlFor="confirm-password">비밀번호 확인</FieldLabel>
              <Input id="confirm-password" name="confirm-password" type="password" autoComplete="new-password"
                ref={confirmation} aria-invalid={mismatch || undefined} aria-describedby={mismatch ? "confirm-error" : undefined}
                onChange={() => setMismatch(false)} disabled={pending} required />
              {mismatch && <FieldError id="confirm-error">비밀번호가 일치하지 않아요.</FieldError>}
            </Field>
            <Field>
              {error && <FieldError>{error}</FieldError>}
              <Button type="submit" disabled={pending}>
                {pending && <Spinner aria-label="계정 만드는 중" />}계정 만들기
              </Button>
              <FieldDescription className="px-6 text-center">
                이미 계정이 있으신가요? <Link to="/login">로그인</Link>
              </FieldDescription>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
