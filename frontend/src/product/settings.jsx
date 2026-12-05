import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Camera, Check, Download, LifeBuoy, LogOut, Mail, ShieldCheck, Trash2 } from "lucide-react"
import { dateLabel, request } from "./client"
import { Modal, ProfileAvatar } from "./primitives"
import "./settings.css"

const photoAccept = "image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
const maxPhotoSize = 5 * 1024 * 1024
const photoDimensions = 320

function loadPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = reject
    reader.onload = () => {
      const image = new Image()
      image.onerror = reject
      image.onload = () => resolve(image)
      image.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

function renderCrop(canvas, image, zoom, x, y) {
  const context = canvas.getContext("2d")
  const size = canvas.width
  const scale = size / Math.min(image.naturalWidth, image.naturalHeight) * zoom
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  context.clearRect(0, 0, size, size)
  context.drawImage(image, (size - width) * x / 100, (size - height) * y / 100, width, height)
}

function PhotoEditor({ user, onUserChange }) {
  const picker = useRef(null)
  const opener = useRef(null)
  const removeButton = useRef(null)
  const canvas = useRef(null)
  const [candidate, setCandidate] = useState(null)
  const [removing, setRemoving] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [horizontal, setHorizontal] = useState(50)
  const [vertical, setVertical] = useState(50)
  const [busy, setBusy] = useState("")
  const [issue, setIssue] = useState("")
  const [saved, setSaved] = useState("")
  const name = user.name || user.email

  useEffect(() => {
    if (!candidate) return
    const frame = requestAnimationFrame(() => {
      if (canvas.current) renderCrop(canvas.current, candidate, zoom, horizontal, vertical)
    })
    return () => cancelAnimationFrame(frame)
  }, [candidate, zoom, horizontal, vertical])

  async function select(event) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ""
    if (!file) return
    setIssue("")
    setSaved("")
    if (file.size > maxPhotoSize) {
      setIssue("사진이 5MB를 넘어요. 파일 크기를 줄인 뒤 다시 선택해 주세요.")
      return
    }
    setBusy("load")
    try {
      setCandidate(await loadPhoto(file))
      setZoom(1)
      setHorizontal(50)
      setVertical(50)
    } catch {
      setIssue("이 기기에서 사진을 열 수 없어요. HEIC·HEIF 사진은 JPG로 변환하거나 JPG, PNG, WebP 파일을 선택해 주세요.")
    } finally {
      setBusy("")
    }
  }

  function closeEditor(restoreRemove = false) {
    setCandidate(null)
    setRemoving(false)
    setIssue("")
    requestAnimationFrame(() => (restoreRemove ? removeButton.current || opener.current : opener.current)?.focus())
  }

  async function savePhoto() {
    if (!canvas.current || !candidate || busy) return
    setBusy("save")
    setIssue("")
    try {
      renderCrop(canvas.current, candidate, zoom, horizontal, vertical)
      const photo = await new Promise((resolve) => canvas.current.toBlob(resolve, "image/webp", .93))
      if (!photo) throw new Error("사진 미리보기를 저장할 수 없어요. 다른 사진을 선택해 주세요.")
      const response = await fetch("./api/auth/avatar", { method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": photo.type }, body: photo })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.detail || "사진을 저장하지 못했어요.")
      onUserChange(data.user)
      setSaved(user.avatar_url ? "프로필 사진을 변경했어요." : "프로필 사진을 등록했어요.")
      closeEditor()
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy("")
    }
  }

  async function deletePhoto() {
    setBusy("remove")
    setIssue("")
    try {
      const result = await request("/auth/avatar", { method: "DELETE" })
      onUserChange(result.user)
      setSaved("프로필 사진을 삭제했어요.")
      closeEditor()
    } catch (error) {
      setIssue(error.message)
    } finally {
      setBusy("")
    }
  }

  return <div className="profile-photo" aria-busy={Boolean(busy)}>
    <input ref={picker} type="file" name="photo" accept={photoAccept} hidden onChange={select} />
    <button ref={opener} type="button" className="profile-photo-trigger"
      aria-label={user.avatar_url ? "프로필 사진 변경" : "프로필 사진 등록"} disabled={!!busy} onClick={() => picker.current?.click()}>
      <ProfileAvatar className="settings-avatar" name={name} src={user.avatar_url} />
      <span className="profile-camera" aria-hidden="true"><Camera size={16} /></span>
    </button>
    <div className="profile-photo-context">
      <strong>프로필 사진</strong>
      <p className="row-caption">사진과 표시 이름은 그룹의 멤버 목록과 공유 거래에 보여요.</p>
      {busy === "load" && <p className="row-caption" role="status">사진을 불러오는 중…</p>}
      {user.avatar_url && <button ref={removeButton} type="button" className="text-btn profile-photo-remove"
        onClick={() => { setIssue(""); setSaved(""); setRemoving(true) }} disabled={!!busy}><Trash2 size={15} /> 사진 삭제</button>}
      {saved && <p className="settings-success" role="status">{saved}</p>}
      {issue && !candidate && !removing && <p className="error-line" role="alert">{issue}</p>}
    </div>
    {candidate && <Modal open onOpenChange={(open) => { if (!open && !busy) closeEditor() }}
      title="프로필 사진 미리보기" description="그룹에 표시될 원형 사진을 확인하고 위치를 맞춰 주세요." className="photo-dialog">
      <canvas ref={canvas} width={photoDimensions} height={photoDimensions} className="profile-crop"
        aria-label="선택한 프로필 사진의 원형 미리보기" role="img" />
      <div className="photo-crop-controls">
        <label className="field-label">확대<input type="range" min="1" max="3" step=".05" value={zoom} disabled={!!busy}
          onChange={(event) => setZoom(Number(event.currentTarget.value))} /></label>
        <label className="field-label">가로 위치<input type="range" min="0" max="100" value={horizontal} disabled={!!busy}
          onChange={(event) => setHorizontal(Number(event.currentTarget.value))} /></label>
        <label className="field-label">세로 위치<input type="range" min="0" max="100" value={vertical} disabled={!!busy}
          onChange={(event) => setVertical(Number(event.currentTarget.value))} /></label>
      </div>
      <p className="row-caption">JPG, PNG, WebP 또는 이 기기에서 열 수 있는 HEIC · 최대 5MB</p>
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <div className="modal-actions"><button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => closeEditor()}>취소</button>
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={savePhoto}>{busy ? "저장 중…" : "사진 저장"}</button></div>
    </Modal>}
    {removing && <Modal open onOpenChange={(open) => { if (!open && !busy) closeEditor(true) }} title="프로필 사진을 삭제할까요?"
      description="그룹과 내 계정에서 사진 대신 표시 이름의 첫 글자가 보여요.">
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <div className="modal-actions"><button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => closeEditor(true)}>취소</button>
        <button type="button" className="btn btn-danger" disabled={!!busy} onClick={deletePhoto}>{busy ? "삭제 중…" : "사진 삭제"}</button></div>
    </Modal>}
  </div>
}

function NameEditor({ user, onUserChange }) {
  const [draft, setDraft] = useState(null)
  const name = draft ?? user.name
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState("")
  const [saved, setSaved] = useState(false)

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    setSaved(false)
    setIssue("")
    try {
      const { user: updated } = await request("/account/profile", { method: "PATCH", body: { name } })
      setDraft(null)
      onUserChange(updated)
      setSaved(true)
    } catch (error) { setIssue(error.message) }
    finally { setBusy(false) }
  }

  return <form className="profile-name-form" onSubmit={save}>
    <div className="settings-form-row">
      <label className="field-label">표시 이름<input className="field-input" name="display-name" autoComplete="nickname" required
        value={name} maxLength={80} onChange={(event) => { setDraft(event.currentTarget.value); setIssue(""); setSaved(false) }} /></label>
      <button className="btn btn-primary" disabled={busy || !name.trim() || name.trim() === user.name}>{busy ? "저장 중…" : "이름 저장"}</button>
    </div>
    {saved && <p className="settings-success" role="status">표시 이름을 저장했어요.</p>}
    {issue && <p className="error-line" role="alert">{issue}</p>}
  </form>
}

function emailDeadline(epoch) {
  return dateLabel(new Date(epoch * 1000).toISOString(), { hour: "numeric", minute: "2-digit" })
}

function EmailEditor({ user, emailToken, onUserChange, navigate, onLogout, signingOut }) {
  const [editor, setEditor] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState(null)
  const [notice, setNotice] = useState("")
  const [status, setStatus] = useState(null)
  const [statusError, setStatusError] = useState("")
  const [statusRevision, setStatusRevision] = useState(0)
  const [preview, setPreview] = useState(null)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [canceling, setCanceling] = useState(null)
  const emailButton = useRef(null)
  const cancelButton = useRef(null)
  const verified = user.verification_status === "verified"
  const confirmation = Boolean(emailToken)
  const displayed = confirmation || editor
  const reviewed = preview?.token === emailToken ? preview : null
  const pending = status?.pending
  const refreshStatus = () => setStatusRevision((generation) => generation + 1)

  useEffect(() => {
    const controller = new AbortController()
    function load() {
      request("/account/email", { signal: controller.signal }).then((next) => {
        if (!controller.signal.aborted) {
          setStatus(next)
          setStatusError("")
        }
      }).catch((error) => {
        if (!controller.signal.aborted) setStatusError(error.message)
      })
    }
    load()
    window.addEventListener("focus", load)
    return () => {
      controller.abort()
      window.removeEventListener("focus", load)
    }
  }, [user.email, statusRevision])

  useEffect(() => {
    if (!status?.sending) return
    const check = setTimeout(() => setStatusRevision((generation) => generation + 1), 2000)
    return () => clearTimeout(check)
  }, [status])

  useEffect(() => {
    if (!emailToken) return
    const controller = new AbortController()
    request("/account/email/preview", { method: "POST", body: { token: emailToken }, signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setPreview({ token: emailToken, data })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPreview({ token: emailToken, error })
      })
    return () => controller.abort()
  }, [emailToken, previewRevision])

  function close() {
    setEditor(false)
    setIssue(null)
    if (confirmation) navigate("/settings", { replace: true, scroll: false })
    requestAnimationFrame(() => emailButton.current?.focus())
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || signingOut || (confirmation && !reviewed?.data)) return
    const openedAt = location.hash
    const data = new FormData(event.currentTarget)
    setIssue(null)
    setNotice("")
    setBusy(true)
    try {
      if (confirmation) {
        const result = await request("/account/email/confirm", { method: "POST", body: { token: emailToken } })
        if (!onUserChange(result.user) || location.hash !== openedAt) return
        setStatus({ pending: null, sending: false })
        setNotice(result.user.email === user.email ? "로그인 이메일을 인증했어요." : "로그인 이메일을 변경하고 인증했어요.")
      } else {
        const result = await request("/account/email", { method: "POST", body: { email: data.get("email"), password: data.get("password") } })
        setStatus({ pending: { email: result.email, expires_at: result.expires_at }, sending: false })
        setNotice("확인 메일을 보냈어요.")
      }
      refreshStatus()
      close()
    } catch (error) {
      if (confirmation && [409, 410].includes(error.status)) setPreview({ token: emailToken, error })
      else setIssue(error)
      refreshStatus()
    } finally { setBusy(false) }
  }

  function closeCancel() {
    setCanceling(null)
    setIssue(null)
    requestAnimationFrame(() => (cancelButton.current || emailButton.current)?.focus())
  }

  async function cancelRequest() {
    if (busy || !canceling) return
    setBusy(true)
    setIssue(null)
    try {
      await request("/account/email", { method: "DELETE", body: canceling })
      setStatus({ pending: null, sending: false })
      setNotice("이메일 변경 요청을 취소했어요.")
      closeCancel()
    } catch (error) { setIssue(error) }
    finally {
      refreshStatus()
      setBusy(false)
    }
  }

  const formError = issue || reviewed?.error
  return <>
    <div className="account-setting-row">
      <span className="settings-row-icon"><Mail size={17} aria-hidden="true" /></span>
      <div className="account-setting-label"><strong>로그인 이메일</strong><span>{user.email}</span>
        <span className={verified ? "account-tag verified-tag" : "account-tag"}>{verified && <Check size={12} aria-hidden="true" />}
          {verified ? "이메일 인증 완료" : "이메일 인증 필요"}</span>
      </div>
      <button ref={emailButton} type="button" className="btn btn-secondary" onClick={() => {
        setIssue(null)
        setEditor(true)
      }}>
        {verified ? (pending ? "다른 주소 요청" : "이메일 변경") : "이메일 확인"}
      </button>
    </div>
    {pending && <section className="email-pending" aria-label="이메일 변경 대기">
      <div><strong>확인 대기 중</strong><p>{pending.email}</p>
        <p className="row-caption">{emailDeadline(pending.expires_at)}까지 새 주소로 받은 링크를 열어 주세요.</p>
      </div>
      <button ref={cancelButton} type="button" className="text-btn" onClick={() => {
        setIssue(null)
        setCanceling(pending)
      }}>변경 취소</button>
    </section>}
    {status?.sending && <p className="row-caption" role="status">새 확인 메일을 보내고 있어요.</p>}
    {statusError && <div className="settings-feedback"><p className="error-line" role="alert">{statusError}</p>
      <button type="button" className="text-btn" onClick={refreshStatus}>상태 다시 확인</button></div>}
    {notice && <p className="settings-success" role="status">{notice}</p>}
    {displayed && <Modal open onOpenChange={(open) => { if (!open && !busy && !signingOut) close() }}
      title={confirmation ? "로그인 이메일 변경 완료하기" : verified ? "로그인 이메일 변경" : "로그인 이메일 확인"}
      description={confirmation ? "어느 주소로 로그인할지 확인해 주세요."
        : verified ? "새 이메일로 보낸 확인 링크를 열면 로그인 주소가 바뀌어요."
        : "현재 이메일을 확인하거나 새 로그인 주소를 인증할 수 있어요."}>
      <form className="settings-dialog-form" onSubmit={submit}>
        {confirmation ? (
          reviewed?.data ? <dl className="email-review">
            <div><dt>현재 로그인 이메일</dt><dd>{reviewed.data.current_email}</dd></div>
            <div><dt>변경할 이메일</dt><dd><strong>{reviewed.data.pending.email}</strong></dd></div>
            <div><dt>확인 기한</dt><dd>{emailDeadline(reviewed.data.pending.expires_at)}</dd></div>
          </dl> : !reviewed && <p className="row-caption" role="status">변경할 이메일을 확인하고 있어요…</p>
        ) : <>
          <label className="field-label">{verified ? "새 이메일" : "확인할 이메일"}<input className="field-input" name="email" type="email"
            required maxLength={254} autoComplete="email" defaultValue={verified ? "" : user.email} /></label>
          <label className="field-label">현재 비밀번호<input className="field-input" name="password" type="password" required autoComplete="current-password" /></label>
        </>}
        {formError && <p className="error-line" role="alert">{formError.message}</p>}
        {confirmation && reviewed?.error?.status === 410 && <button type="button" className="text-btn settings-recover-link"
          disabled={signingOut} onClick={() => onLogout({ stay: true, reportError: (message) => setIssue({ status: 410, message }) })}>
          {signingOut ? "로그아웃 중…" : "다른 계정으로 로그인"}
        </button>}
        {confirmation && reviewed?.error && reviewed.error.status !== 410 && <button type="button" className="text-btn settings-recover-link"
          onClick={() => {
            setIssue(null)
            setPreview(null)
            setPreviewRevision((generation) => generation + 1)
          }}>링크 다시 확인</button>}
        <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={close} disabled={busy || signingOut}>돌아가기</button>
          <button className="btn btn-primary" disabled={busy || signingOut || (confirmation && !reviewed?.data)}>
            {busy ? "처리 중…" : confirmation ? "이메일 변경 완료" : "확인 메일 보내기"}
          </button></div>
      </form>
    </Modal>}
    {canceling && <Modal open onOpenChange={(open) => { if (!open && !busy) closeCancel() }}
      title="이메일 변경 요청을 취소할까요?" description="취소하면 해당 이메일의 확인 링크가 만료돼요.">
      <p className="email-cancel-target">{canceling.email}</p>
      {issue && <p className="error-line" role="alert">{issue.message}</p>}
      <div className="modal-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={closeCancel}>돌아가기</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={cancelRequest}>{busy ? "취소 중…" : "요청 취소"}</button>
      </div>
    </Modal>}
  </>
}

function RecoveryLink({ email, verified }) {
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  async function send() {
    if (!verified) return
    setBusy(true)
    setFeedback(null)
    try {
      await request("/auth/password-reset/request", { method: "POST", body: { email } })
      setFeedback({ success: true, message: "로그인 이메일로 재설정 링크를 요청했어요. 받은편지함과 스팸함을 확인해 주세요." })
    } catch (error) {
      setFeedback({ message: error.message })
    } finally { setBusy(false) }
  }

  return <>
    <div className="account-setting-row">
      <span className="settings-row-icon"><ShieldCheck size={17} aria-hidden="true" /></span>
      <div className="account-setting-label"><strong>비밀번호 재설정</strong>
        <span>{verified ? "로그인 이메일로 재설정 링크 받기" : "먼저 로그인 이메일을 인증해 주세요."}</span>
      </div>
      {verified && <button type="button" className="btn btn-secondary" onClick={send} disabled={busy}>{busy ? "요청 중…" : "재설정 메일 요청"}</button>}
    </div>
    {feedback && <p className={feedback.success ? "settings-success" : "error-line"} role={feedback.success ? "status" : "alert"}>{feedback.message}</p>}
  </>
}

function AccountExport() {
  const operation = useRef(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  useEffect(() => () => operation.current?.abort(), [])

  async function download(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (operation.current) return
    const href = event.currentTarget.href
    const controller = new AbortController()
    operation.current = controller
    setBusy(true)
    setFeedback(null)
    try {
      const response = await fetch(href, { credentials: "same-origin", signal: controller.signal })
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        const detail = result?.detail
        throw new Error((typeof detail === "string" ? detail : detail?.message) || "데이터를 준비하지 못했어요. 다시 시도해 주세요.")
      }
      if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        throw new Error("다운로드 응답을 확인할 수 없어요. 다시 시도해 주세요.")
      }
      const blob = await response.blob()
      if (controller.signal.aborted) return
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
      if (!controller.signal.aborted) setFeedback({ message: error.message || "데이터를 준비하지 못했어요." })
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <>
    <div className="account-setting-row">
      <span className="settings-row-icon"><Download size={17} aria-hidden="true" /></span>
      <div className="account-setting-label"><strong>내 데이터 다운로드</strong><span>프로필과 카드·거래·공유 설정 JSON</span></div>
      <a className="btn btn-secondary" href="./api/account/export" download aria-disabled={busy || undefined} onClick={download}>
        {busy ? "준비 중…" : "다운로드"}
      </a>
    </div>
    {feedback && <p className={feedback.good ? "settings-success" : "error-line"}
      role={feedback.good ? "status" : "alert"}>{feedback.message}</p>}
  </>
}

function AccountRemoval({ navigate, onAccountDeleted }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState(null)
  const [confirmation, setConfirmation] = useState("")
  const opener = useRef(null)

  function close() {
    setOpen(false)
    setConfirmation("")
    setIssue(null)
    requestAnimationFrame(() => opener.current?.focus())
  }

  async function remove(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setIssue(null)
    try {
      await request("/account", { method: "DELETE", body: { password: data.get("password"), confirmation } })
      onAccountDeleted()
    } catch (error) { setIssue(error) }
    finally { setBusy(false) }
  }

  return <>
    <div className="account-setting-row">
      <span className="settings-row-icon"><Trash2 size={17} aria-hidden="true" /></span>
      <div className="account-setting-label"><strong>계정 삭제</strong><span>개인 정보와 데이터 삭제</span></div>
      <button ref={opener} type="button" className="btn btn-danger" onClick={() => setOpen(true)}>삭제 절차 시작</button>
    </div>
    {open && <Modal open onOpenChange={(value) => { if (!value && !busy) close() }} title="CardNote 계정을 삭제할까요?"
      description="카드사 연결을 모두 해제한 뒤 삭제할 수 있어요. 삭제하면 내 프로필, 카드와 거래, 그룹 참여 기록을 이 계정에서 복구할 수 없어요.">
      <form className="settings-dialog-form" onSubmit={remove}>
        <label className="field-label">현재 비밀번호<input className="field-input" name="password" type="password" required autoComplete="current-password" /></label>
        <label className="field-label">계정 삭제라고 입력해 주세요
          <input className="field-input" name="confirmation" value={confirmation} onChange={(event) => setConfirmation(event.currentTarget.value)} autoComplete="off" required />
        </label>
        {issue && <p className="error-line" role="alert">{issue.message}</p>}
        {issue?.code === "active_connections" && <button type="button" className="text-btn settings-recover-link"
          onClick={() => navigate("/cards")}>카드 관리 열기 <ArrowRight size={14} /></button>}
        {issue?.code === "older_connections" && <button type="button" className="text-btn settings-recover-link"
          onClick={() => navigate("/help?next=%2Fsettings")}>이전 연결 해제 문의 <ArrowRight size={14} /></button>}
        <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>취소</button>
          <button className="btn btn-danger" disabled={busy || confirmation !== "계정 삭제"}>{busy ? "계정 삭제 중…" : "계정과 데이터 삭제"}</button></div>
      </form>
    </Modal>}
  </>
}

export function Settings({ user, onUserChange, navigate, onAccountDeleted, onLogout, signingOut, back, emailToken }) {
  const [logoutIssue, setLogoutIssue] = useState("")
  return <div className="settings-screen">
    <button type="button" className="settings-back" onClick={() => back("/ledger")}><ArrowLeft size={17} aria-hidden="true" /> 뒤로</button>
    <header className="settings-title"><h1 className="screen-heading">내 계정</h1></header>
    <section className="paper account-section settings-profile" aria-labelledby="settings-profile-heading">
      <h2 id="settings-profile-heading">프로필</h2>
      <PhotoEditor user={user} onUserChange={onUserChange} />
      <NameEditor key={user.id} user={user} onUserChange={onUserChange} />
    </section>
    <section className="paper account-section" aria-labelledby="security-heading">
      <h2 id="security-heading">로그인 및 보안</h2>
      <EmailEditor user={user} emailToken={emailToken} onUserChange={onUserChange} navigate={navigate}
        onLogout={onLogout} signingOut={signingOut} />
      <RecoveryLink email={user.email} verified={user.verification_status === "verified"} />
      <div className="account-setting-row">
        <span className="settings-row-icon"><LogOut size={17} aria-hidden="true" /></span>
        <div className="account-setting-label"><strong>로그아웃</strong><span>현재 기기에서 계정 나가기</span></div>
        <button type="button" className="btn btn-secondary" onClick={() => {
          setLogoutIssue("")
          onLogout({ reportError: setLogoutIssue })
        }} disabled={signingOut}>{signingOut ? "로그아웃 중…" : "로그아웃"}</button>
      </div>
      {logoutIssue && <p className="error-line" role="alert">{logoutIssue}</p>}
    </section>
    <section className="paper account-section" aria-labelledby="data-heading">
      <h2 id="data-heading">데이터 관리</h2>
      <AccountExport />
      <AccountRemoval navigate={navigate} onAccountDeleted={onAccountDeleted} />
    </section>
    <button type="button" className="settings-help" onClick={() => navigate("/help?next=%2Fsettings")}>
      <LifeBuoy size={17} aria-hidden="true" /> 도움말 및 문의 <ArrowRight size={16} aria-hidden="true" />
    </button>
  </div>
}
