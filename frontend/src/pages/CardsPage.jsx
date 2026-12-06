import { useEffect, useState } from "react"
import { ArrowUpRight, CreditCard, Link2, RefreshCw, Unlink2 } from "lucide-react"
import { connectCards, disconnectCards, getCards, refreshCards, registerCards, unregisterCard } from "../api.js"
import { dateTime, number } from "../format.js"

const syncLabels = {
  current: "동기화 완료",
  waiting: "첫 동기화 대기",
  unavailable: "일부 카드 조회 불가",
  disconnect_pending: "연결 해제 진행 중",
  reauth: "다시 연결 필요",
  retry: "갱신 재시도 필요",
}

export default function CardsPage() {
  const [overview, setOverview] = useState(null)
  const [issuerCode, setIssuerCode] = useState("")
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getCards(controller.signal)
      .then(setOverview)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message)
      })
    return () => controller.abort()
  }, [revision])

  async function run(action, mutate, feedback) {
    setBusy(action)
    setError("")
    setNotice("")
    try {
      const result = await mutate()
      feedback(result)
      setSelected([])
    } catch (error) {
      setError(error.message)
    } finally {
      // A provider error can leave a connection pending disconnection.
      try {
        setOverview(await getCards())
      } catch (error) {
        setError((previous) => previous || error.message)
      }
      setBusy("")
    }
  }

  function connect(event) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const body = { issuer: issuerCode, username: values.get("username").trim(), password: values.get("password") }
    run("connect", () => connectCards(body), () => {
      form.reset()
      setIssuerCode("")
      setNotice("카드사를 연결했어요. 아래에서 가계부에 등록할 카드를 선택하세요.")
    })
  }

  function refresh() {
    run("refresh", refreshCards, ({ synced_count, results }) => {
      const issues = results.filter(({ ok }) => !ok)
      setNotice(`거래 ${number(synced_count)}건을 갱신했어요.`)
      if (issues.length) {
        setError(issues.map(({ issuer, message }) => {
          const name = overview.issuers.find(({ code }) => code === issuer)?.name ?? issuer
          return `${name}: ${message ?? "갱신에 실패했어요."}`
        }).join("\n"))
      }
    })
  }

  const issuer = overview?.issuers.find(({ code }) => code === issuerCode)
  const cards = overview?.cards ?? []
  const cardIds = cards.filter((card) => card.available && !card.registered && selected.includes(card.id))
    .map((card) => card.id)
  const canRefresh = cards.some((card) => card.registered && card.available)

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">카드 관리</h1>
          <p className="mt-2 text-sm leading-6 text-muted">카드사를 연결하고 가계부에 가져올 카드를 선택하세요.</p>
        </div>
        <button type="button" className="button" disabled={Boolean(busy) || !canRefresh} onClick={refresh}>
          <RefreshCw size={15} className={busy === "refresh" ? "animate-spin motion-reduce:animate-none" : ""} />
          {busy === "refresh" ? "갱신 중…" : "거래 갱신"}
        </button>
      </div>

      {error && <p className="notice-error mb-4 whitespace-pre-line" role="alert">{error}</p>}
      {notice && <p className="notice-success mb-4" role="status">{notice}</p>}
      {!overview && (
        error ? <button className="button" type="button" onClick={() => {
          setError("")
          setRevision((value) => value + 1)
        }}>다시 불러오기</button> : <p role="status" className="text-sm text-muted">카드 정보를 불러오고 있어요.</p>
      )}
      {overview && (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(280px,0.85fr)_minmax(0,1.15fr)]">
          <section className="panel self-start">
            <h2 className="section-title flex items-center gap-2"><Link2 size={17} className="text-accent" /> 카드사 연결</h2>
            {overview.mode === "mock" && <p className="section-note">체험 모드에서는 임의의 아이디와 비밀번호로 예시 거래를 확인할 수 있어요.</p>}
            <form className="mt-5 space-y-4" onSubmit={connect}>
              <label className="field">
                카드사
                <select className="input" required value={issuerCode} disabled={Boolean(busy)}
                  onChange={(event) => setIssuerCode(event.target.value)}>
                  <option value="">카드사를 선택하세요</option>
                  {overview.issuers.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                </select>
              </label>
              <label className="field">
                카드사 아이디
                <input className="input" name="username" autoComplete="username" maxLength={512} required />
              </label>
              <label className="field">
                카드사 비밀번호
                <input className="input" name="password" type="password" autoComplete="current-password"
                  maxLength={1024} required />
              </label>
              {issuer && (
                <div className="rounded-lg bg-accent-soft p-3 text-xs leading-relaxed">
                  <a href={issuer.help_url} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1 font-bold text-blue-800 hover:underline">
                    {issuer.name} 아이디·비밀번호 찾기 <ArrowUpRight size={13} />
                  </a>
                  {issuer.help_note && <p className="mt-1 text-muted">{issuer.help_note}</p>}
                </div>
              )}
              <button className="button button-primary w-full" type="submit" disabled={Boolean(busy) || !issuer}>
                {busy === "connect" ? "연결 중…" : "카드사 연결"}
              </button>
            </form>
          </section>

          <div className="min-w-0 space-y-4">
            <section className="panel">
              <h2 className="section-title">연결된 카드사</h2>
              {overview.last_sync_at && <p className="section-note">마지막 갱신 {dateTime(overview.last_sync_at)}</p>}
              {!overview.connections.length && <p className="mt-4 text-sm text-muted">연결된 카드사가 없어요.</p>}
              <ul className="mt-2 divide-y divide-line">
                {overview.connections.map((connection) => (
                  <li className="flex flex-wrap items-center justify-between gap-2 py-3 last:pb-0" key={connection.issuer}>
                    <div>
                      <p className="text-sm font-bold">{connection.issuer_name}</p>
                      <p className="section-note">
                        {syncLabels[connection.sync_status] ?? "연결됨"}
                        {connection.synced_through && ` · ${connection.synced_through}까지 조회`}
                      </p>
                    </div>
                    <button type="button" className="button button-danger" disabled={Boolean(busy)} onClick={() => {
                      if (!connection.disconnect_pending && !window.confirm(
                        `${connection.issuer_name} 연결을 해제할까요? 기존 거래는 가계부에 남아요.`,
                      )) return
                      run(`disconnect-${connection.issuer}`, () => disconnectCards(connection.issuer),
                        () => setNotice("카드사 연결을 해제했어요."))
                    }}>
                      <Unlink2 size={14} />
                      {busy === `disconnect-${connection.issuer}` ? "해제 중…" :
                        connection.disconnect_pending ? "해제 다시 시도" : "연결 해제"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="section-title">보유 카드</h2>
                  <p className="section-note">등록한 카드의 거래를 가계부에 자동으로 가져와요.</p>
                </div>
                {cards.some((card) => card.available && !card.registered) && (
                  <button className="button button-primary" type="button" disabled={Boolean(busy) || !cardIds.length}
                    onClick={() => run("register", () => registerCards(cardIds),
                      ({ synced_count }) => setNotice(`카드를 등록하고 거래 ${number(synced_count)}건을 가져왔어요.`))}>
                    {busy === "register" ? "등록 중…" : `선택한 카드 등록 (${cardIds.length})`}
                  </button>
                )}
              </div>
              {!cards.length && <p className="mt-4 text-sm text-muted">카드사를 연결하면 여기에 카드가 표시돼요.</p>}
              <ul className="mt-2 divide-y divide-line">
                {cards.map((card) => (
                  <li className="flex items-center gap-3 py-3 last:pb-0" key={card.id}>
                    {!card.registered && card.available ? (
                      <input className="size-4 shrink-0 accent-accent" id={`card-${card.id}`} type="checkbox"
                        aria-label={`${card.label} ${card.masked_number} 등록 선택`}
                        checked={selected.includes(card.id)} disabled={Boolean(busy)}
                        onChange={(event) => setSelected(event.target.checked
                          ? [...selected, card.id] : selected.filter((id) => id !== card.id))} />
                    ) : <CreditCard size={18} className="shrink-0 text-muted" />}
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-bold">{card.label}</p>
                      <p className="section-note">
                        {[card.issuer_name, card.masked_number, !card.available && "조회 불가"].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {card.registered && (
                      <button className="button" type="button" disabled={Boolean(busy)} onClick={() => {
                        if (!window.confirm(`${card.label} 등록을 해제할까요? 기존 거래는 가계부에 남아요.`)) return
                        run(`unregister-${card.id}`, () => unregisterCard(card.id),
                          () => setNotice("카드 등록을 해제했어요."))
                      }}>{busy === `unregister-${card.id}` ? "해제 중…" : "등록 해제"}</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </>
  )
}
