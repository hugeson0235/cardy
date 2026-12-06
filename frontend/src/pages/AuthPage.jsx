import { useState } from "react"
import { CircleAlert } from "lucide-react"
import { login, register } from "../api.js"
import ThemeToggle from "@/components/ThemeToggle"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export default function AuthPage({ onSignIn }) {
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const email = values.get("email").trim()
    const password = values.get("password")
    setBusy(true)
    setError("")
    try {
      const { user } = creating
        ? await register({ email, password, name: values.get("name").trim() })
        : await login({ email, password })
      onSignIn(user)
    } catch (error) {
      setError(error.message)
      setBusy(false)
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-16">
      <div className="absolute top-3 right-4 sm:right-6">
        <ThemeToggle />
      </div>
      <div className="w-full max-w-sm space-y-4">
        <p className="text-center text-lg font-semibold tracking-tight">Cardy</p>
        <Card aria-labelledby="auth-title">
          <CardHeader>
            <CardTitle>
              <h1 id="auth-title" className="text-xl tracking-tight">{creating ? "회원가입" : "로그인"}</h1>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={submit}>
              {creating && (
                <div className="grid gap-2">
                  <Label htmlFor="auth-name">이름 <span className="font-normal text-muted-foreground">(선택)</span></Label>
                  <Input id="auth-name" name="name" autoComplete="name" maxLength={80} />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="auth-email">이메일</Label>
                <Input id="auth-email" name="email" type="email" autoComplete="email"
                  required maxLength={320} placeholder="name@example.com" />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="auth-password">비밀번호</Label>
                <Input key={creating ? "new" : "current"} id="auth-password" name="password" type="password"
                  autoComplete={creating ? "new-password" : "current-password"}
                  required minLength={creating ? 8 : undefined} maxLength={1024}
                  placeholder={creating ? "8자 이상" : undefined} />
              </div>
              {error && (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <Button type="submit" className="mt-1 w-full" disabled={busy}>
                {busy ? "처리 중…" : creating ? "가입하기" : "로그인"}
              </Button>
            </form>
          </CardContent>
          <CardFooter className="justify-center border-t">
            <Button type="button" variant="link" size="sm" disabled={busy}
              onClick={() => { setCreating(!creating); setError("") }}>
              {creating ? "로그인" : "회원가입"}
            </Button>
          </CardFooter>
        </Card>
      </div>
    </main>
  )
}
