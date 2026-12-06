import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/hooks/use-auth"
import { ApiError } from "@/lib/api"
import { Link } from "@/lib/router"

export function LoginForm() {
  const { login } = useAuth()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError("")
    try {
      await login({ email: String(fields.get("email")).trim(), password: String(fields.get("password")) })
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "서버에 연결하지 못했어요. 다시 시도해 주세요.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={1} id="login-title">로그인</CardTitle>
          <CardDescription>이메일과 비밀번호로 Cardy에 로그인해 주세요.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} aria-busy={pending} aria-labelledby="login-title">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="email">이메일</FieldLabel>
                <Input id="email" name="email" type="email" autoComplete="username" placeholder="me@example.com" maxLength={320} disabled={pending} required />
              </Field>
              <Field>
                <FieldLabel htmlFor="password">비밀번호</FieldLabel>
                <Input id="password" name="password" type="password" autoComplete="current-password" maxLength={1024} disabled={pending} required />
              </Field>
              <Field>
                {error && <FieldError>{error}</FieldError>}
                <Button type="submit" disabled={pending}>
                  {pending && <Spinner aria-label="로그인 중" />}로그인
                </Button>
                <FieldDescription className="text-center">
                  아직 계정이 없으신가요? <Link to="/signup">회원가입</Link>
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
