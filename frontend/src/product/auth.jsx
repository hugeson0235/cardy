import { useEffect, useId, useRef, useState } from "react"
import { ArrowRight, CreditCard, Eye, EyeOff, LockKeyhole, Mail, MoveUpRight, UsersRound } from "lucide-react"
import { dateLabel, request } from "./client"
import { returnDestination, routeTarget } from "./navigation"
import { Brand } from "./primitives"
import "./auth.css"

const tokenPattern = /^[A-Za-z0-9_-]{43}$/

function authTarget(path, { invitation, verificationToken, next, account } = {}) {
  const query = new URLSearchParams()
  if (tokenPattern.test(invitation || "")) query.set("invite", invitation)
  if (tokenPattern.test(verificationToken || "")) query.set("verify", verificationToken)
  if (next) query.set("next", next)
  if (account) query.set("account", account)
  return query.size ? path + "?" + query : path
}

function AuthLink({ to, navigate, children, className = "text-btn" }) {
  return <a className={className} href={"#" + to} onClick={(event) => {
    if (!navigate || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }}>{children}</a>
}

function AccountLayout({ children, navigate, context }) {
  return <main className="account-layout" aria-label="CardNote 계정">
    <aside className="account-story">
      <Brand light />
      <div className="account-story-content">
        <h2>내 카드 지출을<br />한눈에.</h2>
        <p>카드 거래를 월별로 정리하고, 필요한 내역만 그룹과 공유하세요.</p>
        <div className="account-story-art" aria-hidden="true">
          <div className="story-card story-card-back"><UsersRound size={25} /></div>
          <div className="story-card story-card-front"><div><CreditCard size={25} /><MoveUpRight size={21} /></div><span>카드 가계부</span><strong>₩ 248,500</strong><div className="story-bars"><i /><i /><i /><i /><i /><i /></div></div>
        </div>
      </div>
      <p className="story-security"><LockKeyhole size={15} /> 확인한 범위만 그룹에 공유됩니다</p>
    </aside>
    <section className="account-form-side">
      <div className="account-mobile-brand"><Brand /></div>
      <div className="account-mobile-intro"><p>카드 지출을 월별로 정리하는 가계부예요.</p><p><LockKeyhole size={13} aria-hidden="true" /> 확인한 범위만 그룹에 공유됩니다.</p><details><summary>사용 예시 보기</summary><p>이번 달 식비 중 가족과 함께 쓴 거래만 골라 가족 가계부에 공유할 수 있어요.</p></details></div>
      <div className="account-form">{children}
        <nav className="auth-footer" aria-label="서비스 안내">
          <AuthLink to={authTarget("/privacy", context)} navigate={navigate}>개인정보 처리방침</AuthLink>
          <AuthLink to={authTarget("/terms", context)} navigate={navigate}>이용약관</AuthLink>
          <AuthLink to={authTarget("/help", context)} navigate={navigate}>도움말·문의</AuthLink>
        </nav>
      </div>
    </section>
  </main>
}

function Heading({ children }) {
  const heading = useRef(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [children])
  return <h1 tabIndex={-1} ref={heading}>{children}</h1>
}

function PasswordField({ name = "password", label = "비밀번호", create = false }) {
  const [visible, setVisible] = useState(false)
  const id = useId()
  return <div className="field-label"><label htmlFor={id}>{label}</label><span className="secret-field">
    <input id={id} className="field-input" name={name} type={visible ? "text" : "password"} autoComplete={create ? "new-password" : "current-password"} placeholder={create ? "8자 이상 입력" : "비밀번호 입력"} required minLength={create ? 8 : undefined} maxLength={1024} />
    <button className="icon-btn" type="button" aria-label={label + (visible ? " 숨기기" : " 표시")} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
  </span></div>
}

export default function Account({ path = "/login", search, user, navigate, onAuth, invitation, verificationToken, onReset }) {
  const [email, setEmail] = useState("")
  const query = new URLSearchParams(search)
  const resetToken = path.match(/^\/reset\/([^/]+)$/)?.[1]
  const create = path === "/register"
  const next = returnDestination(query.get("next")) || returnDestination(routeTarget(path, search))
  const context = { invitation, verificationToken, next: next === "/ledger" ? "" : next, account: create || query.get("account") === "register" ? "register" : undefined }
  const target = (to) => authTarget(to, { invitation, verificationToken, next: context.next })
  const result = path === "/privacy" || path === "/terms"
    ? <ServicePolicy path={path} help={target("/help")} navigate={navigate} />
    : path === "/help" ? <PublicHelp email={email || user?.email} cards={query.get("topic") === "cards"} />
    : path === "/forgot" || path === "/reset" || resetToken ? <RecoveryForm key={resetToken || path} resetToken={resetToken || (path === "/reset" ? "invalid" : undefined)}
      email={email} setEmail={setEmail} login={target("/login")} forgot={target("/forgot")} navigate={navigate} onReset={onReset} />
    : <CredentialsForm key={create ? "register" : "login"} create={create} email={email} setEmail={setEmail} onAuth={onAuth} invitation={invitation}
      verificationToken={verificationToken} navigate={navigate} forgot={target("/forgot")} alternate={target(create ? "/login" : "/register")} />
  const article = ["/privacy", "/terms", "/help"].includes(path)
  const fallback = user?.id ? (next || (query.get("topic") === "cards" ? "/cards/connect" : "/ledger")) : target(context.account === "register" ? "/register" : "/login")
  return <AccountLayout navigate={navigate} context={context}>{result}
    {article && <div className="auth-switch"><AuthLink to={fallback} navigate={navigate} className="btn btn-secondary">돌아가기</AuthLink></div>}
  </AccountLayout>
}

function CredentialsForm({ create, email, setEmail, onAuth, invitation, verificationToken, navigate, forgot, alternate }) {
  const [issue, setIssue] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setIssue("")
    setBusy(true)
    const data = new FormData(event.currentTarget)
    const body = { email: data.get("email"), password: data.get("password") }
    if (create) {
      body.name = data.get("name")
      if (tokenPattern.test(invitation || "")) body.invite_token = invitation
    }
    try {
      onAuth(await request(create ? "/auth/register" : "/auth/login", { method: "POST", body }))
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Heading>{create ? "회원가입" : "로그인"}</Heading>
    <p>{verificationToken && !create ? "인증 메일을 받은 계정으로 로그인해 주세요." : invitation ? "초대받은 이메일로 로그인하거나 가입해 주세요." : create ? "카드노트에서 카드 지출을 정리해 보세요." : "이메일과 비밀번호로 카드노트에 접속하세요."}</p>
    <form onSubmit={submit}>
      {create && <label className="field-label">표시 이름<input className="field-input" name="name" autoComplete="name" maxLength={80} placeholder="그룹에 표시할 이름" required pattern={".*\\S.*"} /></label>}
      <label className="field-label">이메일<input className="field-input" name="email" type="email" autoComplete="email" placeholder="name@example.com" required maxLength={320} value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <PasswordField create={create} />
      {!create && <AuthLink to={forgot} navigate={navigate} className="text-btn auth-forgot">비밀번호를 잊으셨나요?</AuthLink>}
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <button className="btn btn-primary auth-submit" disabled={busy}>{busy ? "처리 중…" : create ? "회원가입" : "로그인"}<ArrowRight size={17} aria-hidden="true" /></button>
    </form>
    <div className="auth-switch"><span>{create ? "이미 계정이 있나요?" : "처음 이용하시나요?"}</span><AuthLink to={alternate} navigate={navigate}>{create ? "로그인" : "회원가입"}</AuthLink></div>
  </>
}

function RecoveryForm({ resetToken, email, setEmail, login, forgot, navigate, onReset }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(!resetToken || tokenPattern.test(resetToken) ? "" : "expired")
  const [issue, setIssue] = useState("")

  async function submit(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = data.get("password")
    setIssue("")
    if (resetToken && password !== data.get("confirmation")) {
      setIssue("입력한 비밀번호가 서로 달라요.")
      event.currentTarget.elements.confirmation.focus()
      return
    }
    setBusy(true)
    try {
      if (resetToken) {
        await request("/auth/password-reset/confirm", { method: "POST", body: { token: resetToken, password } })
        setResult("done")
        onReset?.()
      } else {
        await request("/auth/password-reset/request", { method: "POST", body: { email } })
        setResult("requested")
      }
    } catch (error) {
      if (resetToken && error.status === 410) setResult("expired")
      else setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  if (result === "done") return <><Heading>비밀번호를 변경했어요</Heading><p role="status">다른 기기에서도 로그아웃되었어요. 새 비밀번호로 다시 로그인해 주세요.</p><div className="auth-switch"><AuthLink to={login} navigate={navigate} className="btn btn-primary">로그인</AuthLink></div></>
  if (result === "expired") return <><Heading>재설정 링크가 만료됐어요</Heading><p>이미 사용했거나 유효 기간이 지난 링크예요.</p><div className="auth-switch"><AuthLink to={forgot} navigate={navigate} className="btn btn-primary">새 재설정 메일 요청</AuthLink><AuthLink to={login} navigate={navigate}>로그인</AuthLink></div></>
  if (result === "requested") return <><Heading>이메일을 확인해 주세요</Heading><p role="status">인증을 마친 로그인 주소와 일치하면 비밀번호 재설정 링크가 도착해요. 링크는 30분 동안 사용할 수 있어요.</p><p>메일이 보이지 않으면 스팸함을 확인해 주세요.</p><div className="auth-switch"><button className="text-btn" type="button" onClick={() => setResult("")}>주소 다시 입력</button><AuthLink to={login} navigate={navigate}>로그인</AuthLink></div></>
  return <>
    <Heading>{resetToken ? "새 비밀번호 설정" : "비밀번호 재설정"}</Heading>
    <p>{resetToken ? "카드노트에서 사용할 새 비밀번호를 입력해 주세요." : "재설정 링크를 받으려면 인증을 마친 로그인 이메일을 입력해 주세요."}</p>
    <form onSubmit={submit}>
      {resetToken ? <><PasswordField label="새 비밀번호" create /><PasswordField name="confirmation" label="새 비밀번호 확인" create /></> : <label className="field-label">이메일<input className="field-input" type="email" autoComplete="email" value={email} maxLength={320} onChange={(event) => setEmail(event.target.value)} required /></label>}
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <button className="btn btn-primary auth-submit" disabled={busy}>{busy ? "처리 중…" : resetToken ? "새 비밀번호 저장" : "재설정 메일 요청"}<ArrowRight size={17} aria-hidden="true" /></button>
    </form>
    <div className="auth-switch"><AuthLink to={login} navigate={navigate}>로그인으로 돌아가기</AuthLink></div>
  </>
}

function ServicePolicy({ path, help, navigate }) {
  const privatePolicy = path === "/privacy"
  return <><Heading>{privatePolicy ? "개인정보 처리방침" : "이용약관"}</Heading><div className="auth-policy">
    {privatePolicy ? <>
      <h2>계정과 문의</h2><p>로그인과 본인 확인에 이메일 주소와 비밀번호의 해시를 사용해요. 표시 이름과 프로필 사진은 참여 중인 그룹 구성원에게 보일 수 있어요. 문의할 때 제공한 회신 주소와 메시지는 문의 대응에 사용해요.</p>
      <h2>카드 연결과 거래</h2><p>카드사 연결 시 금융 데이터 연동사 CODEF에 카드사 아이디와 암호화된 비밀번호를 보내요. 카드노트는 연결 ID와 카드 조회 식별자를 암호화해 저장해요. 카드 등록이나 연결을 해제하면 새 수집이 중단되고 기존 거래는 계속 조회할 수 있어요.</p>
      <h2>자동 분류와 그룹 공유</h2><p>자동 분류가 필요한 경우 Letsur에 정규화한 가맹점명과 거래 유형 정보를 보낼 수 있어요. 공유 범위 해석에는 입력한 문장과 등록 카드 이름, 내부 ID, 카드사 코드가 사용될 수 있어요. 확인한 공유 조건에 포함된 거래가 해당 그룹에 표시돼요.</p>
    </> : <>
      <h2>카드노트 계정</h2><p>카드노트는 개인의 카드 지출을 정리하고 사용자가 선택한 범위의 거래를 그룹과 공유하는 가계부예요. 본인이 사용할 수 있는 이메일과 카드사 계정을 연결해 주세요.</p>
      <h2>가계부 이용</h2><p>조회 가능 기간과 거래 반영 시점은 카드사와 데이터 연동 상태에 따라 달라요. 승인과 취소를 확인할 때는 카드사의 실제 청구 내역을 함께 확인해 주세요.</p>
      <h2>그룹에 거래 공유</h2><p>그룹에서 공유 범위를 확정하면 그 조건에 해당하는 거래를 그룹 구성원이 볼 수 있어요. 확정 전에는 공유될 거래와 필터 조건을 확인해 주세요.</p>
    </>}
    <p>계정과 서비스 이용에 관한 문의는 <AuthLink to={help} navigate={navigate}>도움말·문의</AuthLink>에서 접수할 수 있어요.</p>
  </div></>
}

export function PublicHelp({ email = "", cards = false }) {
  const [contact, setContact] = useState("")
  const [issue, setIssue] = useState("")
  const [reference, setReference] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { request("/auth/help").then((info) => setContact(info.email)).catch(() => {}) }, [])

  async function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setIssue("")
    try {
      const result = await request("/auth/help", { method: "POST", body: { email: fields.get("email"), message: fields.get("message") } })
      setReference(result.reference)
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Heading>도움말·문의</Heading>
    <p>{cards ? "연결 화면에는 현재 지원되는 카드사만 표시돼요. 연결 오류가 계속되면 카드사 이름과 화면의 오류 메시지를 알려 주세요." : "가입, 계정 복구, 카드 연결이나 거래 공유에 관해 문의할 수 있어요."}</p>
    {contact && <p><a className="text-btn" href={"mailto:" + contact}>{contact}</a></p>}
    {reference ? <p role="status">문의가 접수됐어요. 접수 번호는 <strong>{reference}</strong>예요.</p> : <form onSubmit={submit}>
      <label className="field-label">답변 받을 이메일<input className="field-input" name="email" type="email" defaultValue={email} maxLength={320} autoComplete="email" required /></label>
      <label className="field-label">문의 내용<textarea className="field-input" name="message" maxLength={2000} rows={4} placeholder="비밀번호나 전체 카드번호는 입력하지 마세요." required /></label>
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <button className="btn btn-primary auth-submit" disabled={busy}>{busy ? "접수 중…" : "문의 보내기"}</button>
    </form>}
  </>
}

export function Verification({ user, verificationToken, onVerified, navigate, verifyNext, invitation, delivery, onLogout, onAccountChange }) {
  const [localDelivery, setLocalDelivery] = useState(null)
  const [verifying, setVerifying] = useState(Boolean(verificationToken))
  const [retryLink, setRetryLink] = useState(false)
  const [checking, setChecking] = useState(false)
  const [sending, setSending] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [issue, setIssue] = useState("")
  const [notice, setNotice] = useState("")
  const [editing, setEditing] = useState(false)
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const attempted = useRef(null)
  const pendingCheck = useRef(false)
  const next = verifyNext || "/ledger"
  const verification = localDelivery || delivery || user?.verification
  const email = verification?.email || user?.email
  const status = verification?.status || user?.verification_status
  const retryAt = verification?.retry_at
  const remaining = Math.max(0, (retryAt || 0) - now)

  async function verifyLink() {
    setVerifying(true)
    setIssue("")
    setRetryLink(false)
    try {
      const { user: account } = await request("/auth/verify-email", { method: "POST", body: { token: verificationToken } })
      onVerified(account)
    } catch (error) {
      setIssue(error.message)
      setRetryLink(error.status === 409)
    } finally {
      setVerifying(false)
    }
  }

  useEffect(() => {
    if (!verificationToken || !user?.id || attempted.current === verificationToken) return
    attempted.current = verificationToken
    verifyLink()
  }, [verificationToken, user?.id, onVerified])

  useEffect(() => {
    if (!retryAt || retryAt <= Math.floor(Date.now() / 1000)) return
    const tick = () => {
      const timestamp = Math.floor(Date.now() / 1000)
      setNow(timestamp)
      if (timestamp >= retryAt) clearInterval(timer)
    }
    const timer = setInterval(tick, 1000)
    tick()
    return () => clearInterval(timer)
  }, [retryAt])

  async function checkVerification(manual = false) {
    if (pendingCheck.current || user?.email_verified || verifying) return
    pendingCheck.current = true
    if (manual) {
      setChecking(true)
      setIssue("")
      setNotice("")
    }
    try {
      const { user: account } = await request("/auth/me")
      if (account?.id !== user?.id) {
        if (manual) setIssue("이 계정으로 다시 로그인한 뒤 인증을 확인해 주세요.")
      } else if (account?.email_verified) onVerified(account)
      else {
        if (account?.verification) setLocalDelivery(account.verification)
        if (manual) setNotice("아직 인증을 확인하지 못했어요. 메일의 인증 링크를 열어 주세요.")
      }
    } catch (error) {
      if (manual) setIssue(error.message)
    } finally {
      pendingCheck.current = false
      if (manual) setChecking(false)
    }
  }

  useEffect(() => {
    if (user?.email_verified || verifying) return
    function recheck() { if (document.visibilityState === "visible") checkVerification() }
    window.addEventListener("focus", recheck)
    document.addEventListener("visibilitychange", recheck)
    return () => {
      window.removeEventListener("focus", recheck)
      document.removeEventListener("visibilitychange", recheck)
    }
  }, [user?.id, user?.email_verified, verifying, onVerified])

  const context = { invitation, verificationToken, next }
  const invitationBody = tokenPattern.test(invitation || "") ? { invite_token: invitation } : {}

  async function resend() {
    setSending(true)
    setIssue("")
    setNotice("")
    try {
      const { verification: updated } = await request("/auth/verification/resend", { method: "POST", body: invitationBody })
      setLocalDelivery(updated)
      if (updated.status === "sent") setNotice("새 인증 메일을 보냈어요. 새 메일의 링크를 열어 주세요.")
      if (updated.status === "verified") await checkVerification()
    } catch (error) {
      if (error.retryAfter > 0) {
        const timestamp = Math.floor(Date.now() / 1000)
        setNow(timestamp)
        setLocalDelivery({ ...verification, retry_at: timestamp + error.retryAfter })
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
      const result = await request("/auth/verification/email", { method: "PATCH", body: { email: fields.get("email"), ...invitationBody } })
      setLocalDelivery(result.verification)
      setEditing(false)
      setNotice(result.verification.status === "sent" ? "수정한 이메일에 인증 링크를 보냈어요." : "이메일 주소를 수정했어요.")
      onAccountChange?.(result)
      if (verificationToken) navigate(authTarget("/login", { invitation, next }), { replace: true })
    } catch (error) {
      setIssue(error.message)
    } finally {
      setSending(false)
    }
  }

  async function switchAccount() {
    setSwitching(true)
    setIssue("")
    setNotice("")
    try {
      await onLogout(setIssue)
    } catch (error) {
      setIssue(error.message)
    } finally {
      setSwitching(false)
    }
  }

  const unavailable = status === "unavailable" || status === "failed"
  return <AccountLayout navigate={navigate} context={context}>
    <Mail size={25} aria-hidden="true" />
    <Heading>{verifying ? "이메일을 확인하는 중이에요" : user?.email_verified ? "이메일 인증" : editing ? "이메일 주소 수정" : "이메일을 인증해 주세요"}</Heading>
    {verifying ? <p role="status">인증 링크를 확인하고 있어요.</p> : <>
      <p>{user?.email_verified ? "로그인한 계정의 이메일 인증은 완료되어 있어요." : editing ? <><strong>{email}</strong> 대신 인증 메일을 받을 주소를 입력해 주세요.</> : unavailable
        ? <><strong>{email}</strong>으로 인증 메일을 보내지 못했어요. {verification?.last_sent_at ? "이전에 받은 인증 링크는 유효 기간까지 사용할 수 있어요." : "잠시 후 다시 요청해 주세요."}</>
        : status === "sending" ? <><strong>{email}</strong>으로 인증 메일을 보내는 중이에요.</>
        : <><strong>{email}</strong>으로 보낸 메일에서 인증 링크를 열어 주세요.</>}</p>
      {!editing && !user?.email_verified && verification?.last_sent_at && <p className="auth-delivery">최근 발송 {dateLabel(new Date(verification.last_sent_at * 1000).toISOString(), { hour: "numeric", minute: "2-digit" })} · {email}</p>}
      {issue && <p className="error-line" role="alert">{issue}</p>}
      {notice && <p role="status">{notice}</p>}
      {editing ? <form onSubmit={changeEmail}>
        <label className="field-label">새 이메일<input className="field-input" name="email" type="email" autoComplete="email" maxLength={320} defaultValue={email} required /></label>
        <button type="submit" className="btn btn-primary" disabled={sending}>{sending ? "처리 중…" : "주소 수정하고 인증 메일 보내기"}</button>
        <button type="button" className="text-btn" disabled={sending} onClick={() => { setEditing(false); setIssue("") }}>취소</button>
      </form> : <div className="auth-verification-actions">
        {user?.email_verified ? <button type="button" className="btn btn-primary" onClick={() => navigate(next, { replace: true })}>계속</button> : <>
          {retryLink ? <button type="button" className="btn btn-primary" onClick={verifyLink}>인증 링크 다시 확인</button> :
            <button type="button" className="btn btn-primary" onClick={() => checkVerification(true)} disabled={checking}>{checking ? "확인하는 중…" : "인증 완료 확인"}</button>}
          <div className="auth-resend"><button type="button" className="btn btn-secondary" onClick={resend} disabled={sending || remaining > 0}>{sending ? "보내는 중…" : "인증 메일 다시 보내기"}</button>
            {remaining > 0 && <span>{remaining}초 후 재전송 가능</span>}</div>
          <div className="auth-verification-help"><button type="button" className="text-btn" disabled={sending} onClick={() => { setEditing(true); setIssue(""); setNotice("") }}>주소 수정</button>
            <details><summary className="text-btn">스팸함 확인</summary><p>스팸함과 프로모션함에서 ‘카드노트’를 검색해 보세요. 메일이 여러 통이라면 가장 최근 링크를 열어 주세요.</p></details>
          </div>
        </>}
        {onLogout && <button type="button" className="text-btn auth-other-account" disabled={switching} onClick={switchAccount}>{switching ? "로그아웃 중…" : "다른 계정으로 로그인"}</button>}
      </div>}
    </>}
  </AccountLayout>
}
