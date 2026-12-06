import { useState } from "react"
import { ArrowRight, ChartNoAxesCombined, CreditCard, Users, Wallet } from "lucide-react"
import { login, register } from "../api.js"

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
    <main className="auth-layout">
      <aside className="auth-aside">
        <div className="brand relative">
          <span className="brand-icon"><Wallet size={19} aria-hidden="true" /></span>
          Cardy
        </div>
        <div className="auth-intro">
          <h2>카드 거래를 한곳에.<br />가계부는 나 혼자, 또는 함께.</h2>
          <ul className="mt-8 space-y-4 text-sm font-medium text-slate-600">
            <li className="flex items-center gap-3"><CreditCard size={17} /> 여러 카드 거래 내역 모아보기</li>
            <li className="flex items-center gap-3"><ChartNoAxesCombined size={17} /> 달마다 달라지는 지출 확인</li>
            <li className="flex items-center gap-3"><Users size={17} /> 초대 코드로 그룹 가계부 만들기</li>
          </ul>
        </div>
        <div className="auth-art" aria-hidden="true">
          <div className="auth-art-card"><CreditCard size={86} strokeWidth={1.05} /></div>
          <div className="auth-art-card"><ChartNoAxesCombined size={72} strokeWidth={1.25} /></div>
        </div>
      </aside>

      <section className="auth-main" aria-labelledby="auth-title">
        <div className="brand mb-9 md:hidden">
          <span className="brand-icon"><Wallet size={19} aria-hidden="true" /></span>
          Cardy
        </div>
        <div className="w-full max-w-sm">
          <h1 className="page-title" id="auth-title">{creating ? "회원가입" : "로그인"}</h1>
          <p className="mt-2 text-sm leading-6 text-muted">
            {creating ? "내 카드와 그룹 가계부를 한곳에서 관리해 보세요." : "이메일로 Cardy 가계부에 로그인하세요."}
          </p>
          <form className="mt-8 space-y-4" onSubmit={submit}>
            {creating && (
              <label className="field">
                이름 <span className="font-normal text-muted">(선택)</span>
                <input className="input" name="name" autoComplete="name" maxLength={80} placeholder="이름을 입력하세요" />
              </label>
            )}
            <label className="field">
              이메일
              <input className="input" name="email" type="email" autoComplete="email"
                required maxLength={320} placeholder="name@example.com" />
            </label>
            <label className="field">
              비밀번호
              <input key={creating ? "new" : "current"} className="input" name="password" type="password"
                autoComplete={creating ? "new-password" : "current-password"}
                required minLength={creating ? 8 : undefined} maxLength={1024}
                placeholder={creating ? "8자 이상 입력하세요" : "비밀번호를 입력하세요"} />
            </label>
            {error && <p className="notice-error" role="alert">{error}</p>}
            <button className="button button-primary mt-2 w-full" type="submit" disabled={busy}>
              {busy ? "처리 중…" : creating ? "가입하기" : "로그인"} <ArrowRight size={16} />
            </button>
          </form>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 border-t border-line pt-5 text-sm">
            <span className="text-muted">{creating ? "이미 계정이 있나요?" : "Cardy가 처음인가요?"}</span>
            <button type="button" className="font-bold text-accent hover:underline" disabled={busy}
              onClick={() => { setCreating(!creating); setError("") }}>
              {creating ? "로그인" : "회원가입"}
            </button>
          </div>
        </div>
      </section>
    </main>
  )
}
