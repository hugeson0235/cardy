import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CreditCard, Eye, EyeOff, LockKeyhole, Plus, WalletCards } from "lucide-react"
import { request, dateLabel } from "./client"
import { Empty, Fail, Modal, ScreenSkeleton } from "./primitives"
import { assetUrl, issuerAssets, productAsset } from "./card-assets"
import "./cards.css"

const primaryIssuers = ["0304", "0303", "0306"]

function IssuerMark({ code, name }) {
  const [failedFile, setFailedFile] = useState(null)
  const { file, label } = issuerAssets[code] ?? {}
  const showImage = file && file !== failedFile
  return <span className="issuer-mark" aria-hidden="true">
    {showImage ? <img src={assetUrl(file)} alt="" onError={() => setFailedFile(file)} /> : label || name}
  </span>
}

function CardPreview({ card }) {
  const [failed, setFailed] = useState(false)
  const product = productAsset(card)
  if (product && !failed) return <figure className="real-card">
    <img src={assetUrl(product.file)} alt={`${card.issuer_name} ${product.name} 공식 이미지`} onError={() => setFailed(true)} />
    <figcaption>{product.caption} · {product.credit}</figcaption>
  </figure>
  return <div className={`fallback-card card-issuer-${card.issuer}`}>
    <div><IssuerMark code={card.issuer} name={card.issuer_name} /><CreditCard size={20} strokeWidth={1.6} aria-hidden="true" /></div>
    <div><span>CardNote</span><span>{card.masked_number || "••••"}</span></div>
  </div>
}

function transactionsPath(cards, start, end) {
  const query = new URLSearchParams({ view: "transactions" })
  query.set(cards.length === 1 ? "card" : "cards", cards.join(","))
  if (start) query.set("from", start)
  if (end) query.set("to", end)
  return "/ledger?" + query
}

function ConnectionHelp({ loginError = false }) {
  return <div className="connection-help">
    {!loginError && <details><summary>내 카드사가 없어요</summary><p>이 목록의 카드사만 현재 아이디와 비밀번호로 연결할 수 있어요. 다른 카드사의 지원 여부는 <a className="text-btn" href="#/help?topic=cards">도움말·문의</a>에서 물어볼 수 있어요.</p></details>}
    <details><summary>로그인이 안 돼요</summary><p>카드사 홈페이지에서 먼저 로그인해 보세요. 추가 인증을 요구하거나 오류가 계속되면 카드사와 오류 메시지를 <a className="text-btn" href="#/help?topic=cards">도움말·문의</a>로 알려 주세요.</p></details>
  </div>
}

function RegistrationSummary({ summary, navigate, onManage }) {
  const cards = summary.cards
  return <div className="registration-summary">
    <p><strong>{cards.length}장 등록 · {summary.transaction_count.toLocaleString("ko-KR")}건 가져옴</strong></p>
    <p>{dateLabel(summary.start)}~{dateLabel(summary.end)} 거래를 확인했어요.</p>
    <div className="choice-actions">
      <button type="button" className="btn btn-primary" onClick={() => navigate(transactionsPath(cards, summary.start, summary.end))}>가져온 거래 보기 <ArrowUpRight size={16} aria-hidden="true" /></button>
      {onManage && <button type="button" className="btn btn-secondary" onClick={onManage}>카드 관리</button>}
    </div>
  </div>
}

function ConnectFlow({ overview, startIssuer, reconnect, onChange, onClose, onManage, navigate }) {
  const [issuer, setIssuer] = useState(startIssuer)
  const activeLink = (code) => overview.connections.find((row) => row.issuer === code && !row.disconnect_pending)
  const supported = (code) => overview.issuers.some((row) => row.code === code)
  function stageFor(code, reauthenticate = false) {
    const connection = activeLink(code)
    const canConnect = supported(code)
    if (canConnect && (reauthenticate || connection?.sync_status === "reauth")) return 2
    return connection ? 3 : canConnect ? 2 : 1
  }
  const [stage, setStage] = useState(() => stageFor(startIssuer, reconnect))
  const [error, setError] = useState("")
  const [visible, setVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [chosen, setChosen] = useState([])
  const [summary, setSummary] = useState(null)
  const heading = useRef(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [stage, issuer])

  const labels = ["카드사 선택", "카드사 연결", "등록할 카드 선택"]
  const link = activeLink(issuer)
  const listed = overview.issuers.map((option) => ({ ...option }))
  for (const existing of overview.connections) {
    if (!listed.some((option) => option.code === existing.issuer)) listed.push({ code: existing.issuer, name: existing.issuer_name })
  }
  const issuers = listed.sort((a, b) => {
    const order = (code) => primaryIssuers.includes(code) ? primaryIssuers.indexOf(code) : primaryIssuers.length
    return order(a.code) - order(b.code)
  })

  function selectIssuer(code) {
    setIssuer(code)
    setError("")
    setVisible(false)
    setChosen([])
    setStage(stageFor(code))
  }

  function previousStep() {
    setError("")
    setVisible(false)
    setChosen([])
    setStage(1)
  }

  async function discover(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError("")
    try {
      const result = await request("/cards/connections", { method: "POST", body: { issuer, username: fields.get("id"), password: fields.get("password") } })
      onChange(result)
      setChosen([])
      setStage(3)
    } catch (issue) {
      setError(issue.message)
      if (issue.status !== 409) {
        await request("/cards").then((fresh) => {
          onChange(fresh)
          if (!link && fresh.connections.some((connection) => connection.issuer === issuer && !connection.disconnect_pending)) {
            setError(issue.message + " 카드사 연결은 저장됐어요. 보유 카드 확인을 다시 시도할 수 있어요.")
            setStage(3)
          }
        }).catch(() => {})
      }
    } finally {
      setBusy(false)
    }
  }

  async function loadChoices() {
    setError("")
    setReloading(true)
    try {
      const result = await request("/cards/connections/" + issuer + "/discover", { method: "POST" })
      const selectable = new Set(result.cards.filter((card) => card.issuer === issuer && card.available && !card.registered).map((card) => card.id))
      setChosen((ids) => ids.filter((id) => selectable.has(id)))
      onChange(result)
    } catch (issue) {
      setError(issue.message)
      await request("/cards").then(onChange).catch(() => {})
    } finally {
      setReloading(false)
    }
  }

  async function register(event) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      const result = await request("/cards/register", { method: "POST", body: { card_ids: chosen } })
      onChange(result)
      if (result.registration) {
        setSummary(result.registration)
        setStage(4)
      } else onManage()
    } catch (issue) {
      setError(issue.message)
      await request("/cards").then(onChange).catch(() => {})
    } finally {
      setBusy(false)
    }
  }

  const discovered = overview.cards.filter((card) => card.issuer === issuer && card.available)
  const options = discovered.filter((card) => !card.registered)
  const issuerName = issuers.find((option) => option.code === issuer)?.name
  const isMock = overview.mode === "mock"
  const title = stage === 1 ? "카드사 선택" : stage === 2 ? issuerName + " 연결" : stage === 3 ? "등록할 카드 선택" : "카드를 등록했어요"
  return <section className="connection-workspace paper" aria-labelledby="connect-title">
    <header className="connection-title"><h2 id="connect-title" ref={heading} tabIndex={-1}>{title}</h2>
      {stage < 4 && <button className="text-btn connection-exit" type="button" onClick={onClose} disabled={busy || reloading}>연결 화면 닫기</button>}
    </header>
    <ol className="connection-steps" aria-label="연결 단계">{labels.map((label, position) => <li key={label} aria-current={stage === position + 1 ? "step" : undefined}><span aria-hidden="true">{stage > position + 1 ? <Check size={12} /> : position + 1}</span>{label}</li>)}</ol>
    {stage === 1 && <>
      <div className="issuer-options" aria-label="카드사 선택">{issuers.map(({ code, name }) => {
        const existing = overview.connections.find((connection) => connection.issuer === code)
        return <button key={code} type="button" className="issuer-option" disabled={existing?.disconnect_pending} onClick={() => selectIssuer(code)}>
          <IssuerMark code={code} name={name} /><span>{name}{existing && <small>{existing.disconnect_pending ? "연결 해제 확인 필요" : existing.sync_status === "reauth" ? "다시 인증 필요" : "연결됨 · 카드 선택"}</small>}</span><ChevronRight size={16} aria-hidden="true" />
        </button>
      })}</div>
      <ConnectionHelp />
    </>}
    {stage === 2 && <form className="connector-form" onSubmit={discover}>
      <div className="connection-notice" id="connection-notice">
        <p><LockKeyhole size={15} aria-hidden="true" /> {isMock ? "테스트 모드 · 아이디와 비밀번호에 demo를 입력하세요." : "CODEF에 로그인 정보를 보내고 연결 ID를 암호화해 저장해요."}</p>
        <details><summary>전송·저장 정보 보기</summary>
          {isMock && <p>테스트 모드에서는 실제 카드사나 CODEF에 로그인 정보를 보내지 않아요.</p>}
          <p>실제 연결에서는 CODEF에 카드사 아이디와 암호화된 비밀번호를 보내요. 카드노트에 카드사 로그인 정보는 저장하지 않아요.</p>
          <p>보유 카드 목록을 저장하고, 등록한 카드의 거래를 첫 등록 때 최근 3개월 범위에서 가져와 이후에도 갱신해요.</p>
        </details>
      </div>
      <label className="field-label">카드사 아이디<input name="id" className="field-input" autoComplete="off" maxLength={512} required /></label>
      <div className="field-label"><label htmlFor="provider-password">카드사 비밀번호</label><span className="secret-field"><input id="provider-password" name="password" className="field-input" type={visible ? "text" : "password"} autoComplete="off" maxLength={1024} required /><button type="button" className="icon-btn" aria-label={visible ? "카드사 비밀번호 숨기기" : "카드사 비밀번호 표시"} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={17} /> : <Eye size={17}/>}</button></span></div>
      {error && <p className="error-line" role="alert">{error}</p>}
      <button className="btn btn-primary" aria-describedby="connection-notice" disabled={busy}>{busy ? "카드사 연결 중…" : "연결하고 보유 카드 확인"}<ArrowRight size={16} aria-hidden="true" /></button>
      <button type="button" className="text-btn connection-previous" onClick={previousStep} disabled={busy}><ArrowLeft size={16} aria-hidden="true" />이전 단계</button>
      {error && <ConnectionHelp loginError />}
    </form>}
    {stage === 3 && <form className="card-choices" onSubmit={register}>
      <div className="choice-heading"><h3>{issuerName} 연결됨</h3><p>등록할 카드만 선택하면 거래를 가져와요. 나중에 등록해도 카드사 연결은 유지돼요.</p></div>
      {!discovered.length && <p className="row-caption">{link?.last_discovered_at ? "조회된 카드가 없어요." : "보유 카드 목록을 다시 확인해 주세요."}</p>}
      {discovered.length > 0 && <div className="discovered-grid">{discovered.map((card) => <label key={card.id} className="discovered-card">
        <CardPreview card={card} />
        <span><strong>{card.label}</strong><small>{card.masked_number || card.issuer_name}</small></span>
        {card.registered ? <span className="already-registered">등록됨</span> : <input type="checkbox" checked={chosen.includes(card.id)} disabled={busy || reloading} onChange={(event) => setChosen(event.target.checked ? [...chosen, card.id] : chosen.filter((id) => id !== card.id))} aria-label={[card.label, card.masked_number, "선택"].filter(Boolean).join(" ")} />}
      </label>)}</div>}
      {error && <p className="error-line" role="alert">{error}</p>}
      {error && <ConnectionHelp loginError />}
      <div className="choice-actions">
        <button type="button" className="text-btn connection-previous" onClick={previousStep} disabled={busy || reloading}><ArrowLeft size={16} aria-hidden="true" />이전 단계</button>
        {options.length || !discovered.length ? <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy || reloading}>나중에 등록</button>
          : <button type="button" className="btn btn-primary" onClick={onManage} disabled={busy || reloading}>카드 관리</button>}
        <button type="button" className={`btn ${discovered.length ? "btn-secondary" : "btn-primary"}`} disabled={busy || reloading} onClick={loadChoices}>{reloading ? "보유 카드 확인 중…" : "보유 카드 다시 확인"}</button>
        {link?.sync_status === "reauth" && supported(issuer) && <button type="button" className="btn btn-secondary" disabled={busy || reloading} onClick={() => { setError(""); setStage(2) }}>카드사 다시 인증</button>}
        {options.length > 0 && <button className="btn btn-primary" disabled={busy || reloading || !chosen.length}>{busy ? "거래를 가져오는 중…" : chosen.length ? chosen.length + "장 등록하기" : "카드 등록"}<ArrowRight size={16} aria-hidden="true" /></button>}
      </div>
    </form>}
    {stage === 4 && <RegistrationSummary summary={summary} navigate={navigate} onManage={onManage} />}
  </section>
}

function CardStatus({ card }) {
  const state = card.registered ? "등록됨" : card.unregistered_at ? "등록 해제됨" : "미등록"
  return <span className={`card-status${card.registered ? " card-status-active" : ""}`}>{state}</span>
}

function RegisteredCard({ card, navigate }) {
  const path = `/cards/${card.id}`
  return <a className="paper wallet-card" href={`#${path}`} onClick={(event) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(path)
  }}>
    <CardPreview card={card} />
    <div className="wallet-card-label"><div><h3>{card.label}</h3><span>{card.issuer_name} · {card.masked_number || "카드번호 미제공"}</span></div><ChevronRight size={17} aria-hidden="true" /></div>
    {!card.available && <p className="error-line">카드사에서 조회되지 않아요.</p>}
  </a>
}

function issuerSelection(issuer, reconnect = false) {
  return `/cards/connect?issuer=${issuer}${reconnect ? "&reconnect=1" : ""}`
}

function ConnectionFreshness({ connection }) {
  const { last_success_at: last, synced_through: through, sync_status: status, last_discovered_at: discovered } = connection
  const issue = { disconnect_pending: "연결 해제 확인 필요", reauth: "다시 인증 필요", retry: "마지막 조회 실패", unavailable: "조회할 수 없는 등록 카드 있음" }[status]
  return <span className="connection-freshness">
    {last ? `마지막 갱신 ${dateLabel(last, { year: "numeric", hour: "numeric", minute: "2-digit" })}` : through ? "이전 갱신 시각 미기록" : discovered ? "첫 가져오기 대기 중" : "보유 카드 확인 대기 중"}
    {through && ` · 데이터 기준 ${dateLabel(through, { year: "numeric" })}`}
    {issue && <strong> · {issue}</strong>}
  </span>
}

function IssuerCards({ issuer, overview, navigate, back, update, notify }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState("")
  const [issue, setIssue] = useState("")
  const [holdingsNotice, setHoldingsNotice] = useState("")
  const disconnectTrigger = useRef(null)
  const connection = overview.connections.find((row) => row.issuer === issuer)

  async function disconnect() {
    setBusy("disconnect")
    setIssue("")
    try {
      const result = await request(`/cards/connections/${issuer}`, { method: "DELETE" })
      setConfirming(false)
      update(result)
      notify(`${connection.issuer_name} 연결을 해제했어요.`)
      back("/cards")
    } catch (error) {
      setIssue(error.message)
      if (error.status !== 409) await request("/cards").then(update).catch(() => {})
    } finally {
      setBusy("")
    }
  }

  async function refresh() {
    setBusy("refresh")
    setIssue("")
    setHoldingsNotice("")
    try {
      update(await request(`/cards/refresh?issuer=${issuer}`, { method: "POST" }))
      notify("거래 내역을 갱신했어요.")
    } catch (error) {
      setIssue(error.message)
      await request("/cards").then(update).catch(() => {})
    } finally {
      setBusy("")
    }
  }

  async function reloadHoldings() {
    setBusy("discover")
    setIssue("")
    setHoldingsNotice("")
    try {
      const result = await request(`/cards/connections/${issuer}/discover`, { method: "POST" })
      update(result)
      const count = result.cards.filter((card) => card.issuer === issuer && card.available && !card.registered).length
      setHoldingsNotice(`보유 카드 목록을 확인했어요. ${count ? `등록할 수 있는 카드가 ${count}장 있어요.` : "추가로 등록할 카드가 없어요."}`)
    } catch (error) {
      setIssue(error.message)
      await request("/cards").then(update).catch(() => {})
    } finally {
      setBusy("")
    }
  }

  if (!connection) return <section className="paper connection-workspace"><button className="text-btn wallet-back" onClick={() => back("/cards")}><ArrowLeft size={16} />카드 관리</button><Fail message="연결한 카드사를 찾을 수 없어요." /></section>
  const cards = overview.cards.filter((card) => card.issuer === issuer)
  const disconnectLabel = connection.disconnect_pending ? "연결 해제 다시 시도" : "카드사 연결 해제"
  const canReauthenticate = overview.issuers.some((option) => option.code === issuer)
  return <section className="wallet-page" aria-labelledby="issuer-cards-title">
    <button className="text-btn wallet-back" onClick={() => back("/cards")}><ArrowLeft size={16} />카드 관리</button>
    <header className="wallet-header"><div><h1 className="screen-heading" id="issuer-cards-title">보유 카드 관리</h1><p className="screen-description">{connection.issuer_name}</p></div><IssuerMark code={issuer} name={connection.issuer_name} /></header>
    <div className="paper issuer-connection-controls">
      <div><h2>{connection.disconnect_pending ? "연결 해제 확인 필요" : "카드사 연결됨"}</h2>
        <p>{connection.disconnect_pending ? "새 거래 수집을 중단했어요. CODEF 연결 해제를 다시 시도할 수 있어요." : `연결일 ${dateLabel(connection.linked_at, { year: "numeric" })} · 등록 카드 ${cards.filter((card) => card.registered).length}장`}</p>
        {!connection.disconnect_pending && <p><ConnectionFreshness connection={connection} /></p>}</div>
      <div className="issuer-actions">
        {connection.sync_status === "reauth" ? canReauthenticate ? <button type="button" className="btn btn-primary" onClick={() => navigate(issuerSelection(issuer, true))}>카드사 다시 인증</button> : <a className="text-btn" href="#/help?topic=cards">연결 문의</a> : !connection.disconnect_pending && <>
          {connection.sync_status === "retry" && cards.some((card) => card.registered && card.available) && <button type="button" className="btn btn-primary" onClick={refresh} disabled={Boolean(busy)}>{busy === "refresh" ? "갱신 중…" : "거래 조회 다시 시도"}</button>}
          {cards.some((card) => !card.registered && card.available) && <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => navigate(issuerSelection(issuer))}>등록할 카드 선택</button>}
          <button type="button" className="btn btn-secondary" onClick={reloadHoldings} disabled={Boolean(busy)}>{busy === "discover" ? "보유 카드 확인 중…" : "보유 카드 다시 확인"}</button>
        </>}
        <button ref={disconnectTrigger} type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={() => { setIssue(""); setHoldingsNotice(""); setConfirming(true) }}>{disconnectLabel}</button>
      </div>
      {issue && !confirming && <p className="error-line" role="alert">{issue}</p>}
      {holdingsNotice && <p className="issuer-holdings-notice" role="status">{holdingsNotice}</p>}
    </div>
    {cards.length ? <div className="paper wallet-connections issuer-card-list">{cards.map((card) => <button type="button" key={card.id} className="wallet-link managed-card-row" onClick={() => navigate(`/cards/${card.id}`)}>
      <div><strong>{card.label}</strong><span>{card.masked_number || "카드번호 미제공"}{!card.available && !connection.disconnect_pending && " · 카드사 조회 불가"}</span></div>
      <CardStatus card={card} /><ChevronRight size={16} aria-hidden="true" />
    </button>)}</div> : <Empty icon={WalletCards} title="조회된 보유 카드가 없어요" />}
    <Modal open={confirming} onOpenChange={(open) => { if (!busy) setConfirming(open) }} onCloseAutoFocus={(event) => restoreFocus(event, disconnectTrigger.current)} title={`${connection.issuer_name} 연결 해제`}
      description={`이 카드사의 모든 카드에서 새 거래 수집을 중단해요. ${overview.mode === "mock" ? "" : "CODEF에 저장된 이 카드사의 인증 정보를 삭제해요. "}이미 가져온 거래와 확정된 그룹 공유 설정은 계속 이용할 수 있어요. 다시 수집하려면 카드사 연결과 카드 등록을 다시 해 주세요.`}>
      {issue && <p className="error-line" role="alert">{issue}</p>}
      <div className="choice-actions card-confirm-actions"><button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>취소</button>
        <button type="button" className="btn btn-danger" disabled={Boolean(busy)} onClick={disconnect}>{busy === "disconnect" ? "연결 해제 중…" : "연결 해제"}</button></div>
    </Modal>
  </section>
}

function restoreFocus(event, target) {
  if (!target?.isConnected) return
  event.preventDefault()
  target.focus()
}

function CardDetails({ card, linked, navigate, back, update, notify }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [summary, setSummary] = useState(null)
  const registrationTrigger = useRef(null)
  const historyButton = useRef(null)
  const history = card?.registered || Boolean(card?.unregistered_at)

  async function changeRegistration() {
    setBusy(true)
    setError("")
    try {
      const result = card.registered
        ? await request(`/cards/${card.id}/registration`, { method: "DELETE" })
        : await request("/cards/register", { method: "POST", body: { card_ids: [card.id] } })
      update(result)
      setSummary(result.registration || null)
      if (card.registered) notify("카드 등록을 해제했어요.")
      setConfirming(false)
    } catch (issue) {
      setError(issue.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="wallet-page" aria-labelledby={card ? "card-detail-title" : undefined}>
    <button className="text-btn wallet-back" onClick={() => back("/cards")}><ArrowLeft size={16} />뒤로</button>
    {card ? <>
      <header className="wallet-header"><div><h1 className="screen-heading" id="card-detail-title">{card.label}</h1><p className="screen-description">{card.issuer_name} · {card.masked_number || "카드번호 미제공"}</p></div><div className="card-detail-identity"><IssuerMark code={card.issuer} name={card.issuer_name} /><CardStatus card={card} /></div></header>
      <div className="paper card-detail">
        <CardPreview card={card} />
        <div className="card-detail-actions">
          {!card.available && <p className="row-caption">{linked ? "현재 카드사에서 조회되지 않아요." : "카드사 연결이 해제됐어요. 저장된 거래는 계속 볼 수 있어요."}</p>}
          {card.history_gap_before && <p className="row-caption">{dateLabel(card.history_gap_before)} 이전 기록은 카드사 조회 범위에 없어요.</p>}
          {summary ? <RegistrationSummary summary={summary} navigate={navigate} /> : history && <button ref={historyButton} className="btn btn-primary" onClick={() => navigate(transactionsPath([card.id], card.registered ? undefined : card.history_start, card.registered ? undefined : card.synced_through))}>거래 내역 보기 <ArrowUpRight size={16} aria-hidden="true" /></button>}
          {!card.registered && card.available && <button className={`btn ${history ? "btn-secondary" : "btn-primary"}`} onClick={changeRegistration} disabled={busy}>{busy ? "거래를 가져오는 중…" : "카드 등록"}</button>}
          {error && !confirming && <p className="error-line" role="alert">{error}</p>}
        </div>
      </div>
      {card.registered && <details className="card-management paper"><summary>이 카드 관리</summary><button ref={registrationTrigger} type="button" className="text-btn" onClick={() => { setError(""); setConfirming(true) }}>등록 해제</button></details>}
      <Modal open={confirming} onOpenChange={(open) => { if (!busy) { setError(""); setConfirming(open) } }} onCloseAutoFocus={(event) => restoreFocus(event, registrationTrigger.current || historyButton.current)} title="카드 등록 해제"
        description="등록을 해제하면 새 거래 수집이 중단됩니다. 저장된 거래와 공유 설정은 유지됩니다.">
        {error && <p className="error-line" role="alert">{error}</p>}
        <div className="choice-actions card-confirm-actions"><button className="btn btn-secondary" onClick={() => { setError(""); setConfirming(false) }} disabled={busy}>취소</button>
          <button className="btn btn-danger" onClick={changeRegistration} disabled={busy}>{busy ? "등록 해제 중…" : "등록 해제"}</button></div>
      </Modal>
    </> : <Fail message="카드를 찾을 수 없어요." />}
  </section>
}

export default function Cards({ navigate, back, route = "/cards", search, notify }) {
  const [overview, setOverview] = useState(null)
  const [error, setError] = useState("")
  const load = useCallback(() => {
    setError("")
    request("/cards").then(setOverview).catch((error) => setError(error.message))
  }, [])
  useEffect(load, [load])

  if (!overview) return error ? <Fail message={error} retry={load} /> : <ScreenSkeleton title="카드 목록을 불러오는 중" />
  if (route === "/cards/connect") {
    const query = new URLSearchParams(search)
    return <ConnectFlow key={search} overview={overview} startIssuer={query.get("issuer")} reconnect={query.get("reconnect") === "1"}
      onChange={setOverview} onClose={() => back("/cards")} onManage={() => navigate("/cards", { replace: true })} navigate={navigate} />
  }
  const issuer = route.match(/^\/cards\/issuer\/(\d{4})$/)?.[1]
  if (issuer) return <IssuerCards key={issuer} issuer={issuer} overview={overview} navigate={navigate} back={back} update={setOverview} notify={notify} />
  const cardId = route.match(/^\/cards\/(\d+)$/)?.[1]
  if (cardId) {
    const card = overview.cards.find((item) => String(item.id) === cardId)
    const linked = overview.connections.some((connection) => connection.issuer === card?.issuer && !connection.disconnect_pending)
    return <CardDetails key={cardId} card={card} linked={linked} navigate={navigate} back={back} update={setOverview} notify={notify} />
  }

  const registered = overview.cards.filter((card) => card.registered)
  const connected = new Set(overview.connections.filter((row) => !row.disconnect_pending).map((row) => row.issuer))
  const archived = overview.cards.filter((card) => card.unregistered_at && !card.registered)
  const pending = overview.connections.filter((row) => !row.disconnect_pending && (row.sync_status === "reauth" || !row.last_discovered_at || overview.cards.some((card) => card.issuer === row.issuer && card.available && !card.registered)))
  const resume = !registered.length && pending.length > 0
  const resumeConnection = resume && pending.length === 1 ? pending[0] : null
  const reauthenticate = resumeConnection?.sync_status === "reauth" && overview.issuers.some((option) => option.code === resumeConnection.issuer)
  return <div className="wallet-page">
    <header className="wallet-header"><div><h1 className="screen-heading">카드 관리</h1><p className="screen-description">카드를 연결하고 가계부에 가져올 카드를 선택하세요.</p></div>
      <button className="btn btn-primary" onClick={() => navigate(resumeConnection ? issuerSelection(resumeConnection.issuer, reauthenticate) : "/cards/connect")}><Plus size={17} aria-hidden="true" />{reauthenticate ? "카드사 다시 인증" : resume ? "등록할 카드 선택" : "카드사 연결"}</button>
    </header>
    <section className="wallet-collection" aria-labelledby="registered-heading"><div className="wallet-section-title"><h2 id="registered-heading">등록 카드 <span>{registered.length}</span></h2></div>
      {!registered.length ? <Empty icon={WalletCards} title="아직 등록한 카드가 없어요" description={overview.connections.length ? "연결한 카드사의 보유 카드에서 등록할 카드를 선택하세요." : "카드사를 연결한 뒤 보유 카드 중 거래를 가져올 카드를 선택하세요."} /> :
        <div className="wallet-grid">{registered.map((card) => <RegisteredCard key={card.id} card={card} navigate={navigate} />)}</div>}
    </section>
    {archived.length > 0 && <details className="paper wallet-connections archived-cards"><summary>수집을 중단한 카드 <span>{archived.length}장</span></summary>{archived.map((card) => <div className="wallet-link" key={card.id}>
      <IssuerMark code={card.issuer} name={card.issuer_name} /><div><strong>{card.label}</strong><span>{card.issuer_name} · {card.masked_number || "카드번호 미제공"}</span><span>{connected.has(card.issuer) ? "등록 해제됨" : "연결 해제됨"}</span></div>
      <button className="btn btn-secondary" onClick={() => navigate(transactionsPath([card.id], card.history_start, card.synced_through))}>이전 거래 보기 <ArrowUpRight size={15} aria-hidden="true" /></button>
    </div>)}</details>}
    {overview.connections.length > 0 && <section className="wallet-connections paper" aria-labelledby="connected-heading"><h2 id="connected-heading">연결한 카드사</h2>{overview.connections.map((connection) => {
      const { issuer, issuer_name, sync_status } = connection
      return <div className="wallet-link connected-wallet-link" key={issuer}><IssuerMark code={issuer} name={issuer_name} /><div><strong>{issuer_name}</strong><ConnectionFreshness connection={connection} /></div><div className="issuer-actions">
        {connection !== resumeConnection && sync_status === "reauth" && overview.issuers.some((option) => option.code === issuer) && <button className="btn btn-secondary" onClick={() => navigate(issuerSelection(issuer, true))}>카드사 다시 인증</button>}
        {connection !== resumeConnection && sync_status !== "reauth" && pending.includes(connection) && <button className="btn btn-secondary" onClick={() => navigate(issuerSelection(issuer))}>등록할 카드 선택</button>}
        <button className="btn btn-secondary" onClick={() => navigate(`/cards/issuer/${issuer}`)}>보유 카드 관리 <ChevronRight size={15} aria-hidden="true" /></button>
      </div></div>
    })}</section>}
  </div>
}
