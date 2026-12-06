import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, CircleAlert, CircleCheck, CreditCard, Link2, RefreshCw, Unlink2 } from "lucide-react"
import ConfirmDialog from "@/components/ConfirmDialog.jsx"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
  const requestInFlight = useRef(false)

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
    if (requestInFlight.current) return
    requestInFlight.current = true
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
      requestInFlight.current = false
      setBusy("")
    }
  }

  function connect(event) {
    event.preventDefault()
    if (!issuerCode) return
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

  function changeSelection(id, checked) {
    setSelected((current) => checked ? [...current, id] : current.filter((selectedId) => selectedId !== id))
  }

  const issuer = overview?.issuers.find(({ code }) => code === issuerCode)
  const cards = overview?.cards ?? []
  const registerableCards = cards.filter((card) => card.available && !card.registered)
  const cardIds = registerableCards.filter((card) => selected.includes(card.id)).map(({ id }) => id)
  const canRefresh = cards.some((card) => card.registered && card.available)

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">카드 관리</h1>
        <Button type="button" variant="outline" disabled={Boolean(busy) || !canRefresh} onClick={refresh}>
          <RefreshCw aria-hidden="true" className={busy === "refresh" ? "animate-spin motion-reduce:animate-none" : ""} />
          {busy === "refresh" ? "갱신 중…" : "거래 갱신"}
        </Button>
      </header>

      {(error || notice) && (
        <div className="space-y-2">
          {error && (
            <Alert variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription className="whitespace-pre-line [overflow-wrap:anywhere]">{error}</AlertDescription>
            </Alert>
          )}
          {notice && (
            <Alert role="status">
              <CircleCheck aria-hidden="true" />
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
        </div>
      )}
      {!overview && (
        error ? (
          <Button type="button" variant="outline" onClick={() => {
            setError("")
            setRevision((value) => value + 1)
          }}>
            다시 불러오기
          </Button>
        ) : <p role="status" className="text-sm text-muted-foreground">카드 정보를 불러오고 있어요.</p>
      )}
      {overview && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.2fr)]">
          <Card className="min-w-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2">
                <Link2 className="size-4 text-muted-foreground" aria-hidden="true" />
                <h2>카드사 연결</h2>
              </CardTitle>
              {overview.mode === "mock" && <Badge variant="secondary">체험 모드</Badge>}
            </CardHeader>
            <CardContent>
              <form className="grid gap-4" onSubmit={connect}>
                <div className="grid gap-2">
                  <Label htmlFor="card-issuer">카드사</Label>
                  <Select name="issuer" value={issuerCode} onValueChange={setIssuerCode} disabled={Boolean(busy)} required>
                    <SelectTrigger id="card-issuer" className="w-full">
                      <SelectValue placeholder="카드사를 선택하세요" />
                    </SelectTrigger>
                    <SelectContent>
                      {overview.issuers.map(({ code, name }) => <SelectItem key={code} value={code}>{name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="card-username">카드사 아이디</Label>
                  <Input id="card-username" name="username" autoComplete="username" maxLength={512} required />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="card-password">카드사 비밀번호</Label>
                  <Input id="card-password" name="password" type="password" autoComplete="current-password"
                    maxLength={1024} required />
                  {issuer && (
                    <a href={issuer.help_url} target="_blank" rel="noreferrer"
                      className="inline-flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-foreground underline decoration-muted-foreground underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                      {issuer.name} 아이디·비밀번호 찾기 <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
                    </a>
                  )}
                </div>
                <Button className="w-full" type="submit" disabled={Boolean(busy) || !issuer}>
                  {busy === "connect" ? "연결 중…" : "카드사 연결"}
                </Button>
              </form>
            </CardContent>
          </Card>

          <div className="grid min-w-0 gap-4">
            <Card className="min-w-0">
              <CardHeader>
                <CardTitle><h2>연결된 카드사</h2></CardTitle>
                {overview.last_sync_at && <CardDescription>마지막 갱신 {dateTime(overview.last_sync_at)}</CardDescription>}
              </CardHeader>
              <CardContent>
                {overview.connections.length ? (
                  <ul className="divide-y divide-border">
                    {overview.connections.map((connection) => {
                      const action = `disconnect-${connection.issuer}`
                      const label = connection.disconnect_pending ? "해제 다시 시도" : "연결 해제"

                      return (
                        <li className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0"
                          key={connection.issuer}>
                          <div className="min-w-0 space-y-1.5">
                            <p className="text-sm font-semibold [overflow-wrap:anywhere]">{connection.issuer_name}</p>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="outline">{syncLabels[connection.sync_status] ?? "연결됨"}</Badge>
                              {connection.synced_through && (
                                <span className="text-xs text-muted-foreground">{connection.synced_through}까지 조회</span>
                              )}
                            </div>
                          </div>
                          <ConfirmDialog
                            trigger={(
                              <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)}>
                                <Unlink2 aria-hidden="true" />
                                {busy === action ? "해제 중…" : label}
                              </Button>
                            )}
                            title={`${connection.issuer_name} 연결을 해제할까요?`}
                            description="기존 거래는 가계부에 남아요."
                            confirmLabel={label}
                            onConfirm={() => run(action, () => disconnectCards(connection.issuer),
                              () => setNotice("카드사 연결을 해제했어요."))}
                            destructive
                          />
                        </li>
                      )
                    })}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">연결된 카드사가 없어요.</p>}
              </CardContent>
            </Card>

            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle><h2>보유 카드</h2></CardTitle>
                {registerableCards.length > 0 && (
                  <Button type="button" size="sm" disabled={Boolean(busy) || !cardIds.length}
                    onClick={() => run("register", () => registerCards(cardIds),
                      ({ synced_count }) => setNotice(`카드를 등록하고 거래 ${number(synced_count)}건을 가져왔어요.`))}>
                    {busy === "register" ? "등록 중…" : `선택한 카드 등록 (${cardIds.length})`}
                  </Button>
                )}
              </CardHeader>
              <CardContent>
                {cards.length ? (
                  <ul className="divide-y divide-border">
                    {cards.map((card) => {
                      const selectable = !card.registered && card.available
                      const action = `unregister-${card.id}`
                      const meta = [card.issuer_name, card.masked_number, !card.available && "조회 불가"]
                        .filter(Boolean)
                        .join(" · ")

                      return (
                        <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" key={card.id}>
                          {selectable ? (
                            <Checkbox
                              id={`card-${card.id}`}
                              aria-label={`${card.label} ${card.masked_number} 등록 선택`}
                              checked={selected.includes(card.id)}
                              disabled={Boolean(busy)}
                              onCheckedChange={(checked) => changeSelection(card.id, checked === true)}
                            />
                          ) : <CreditCard className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                          <div className="min-w-0 flex-1">
                            {selectable ? (
                              <Label htmlFor={`card-${card.id}`} className="leading-snug [overflow-wrap:anywhere]">{card.label}</Label>
                            ) : <p className="text-sm font-medium [overflow-wrap:anywhere]">{card.label}</p>}
                            <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{meta}</p>
                          </div>
                          {card.registered && (
                            <ConfirmDialog
                              trigger={(
                                <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)}>
                                  {busy === action ? "해제 중…" : "등록 해제"}
                                </Button>
                              )}
                              title={`${card.label} 등록을 해제할까요?`}
                              description="기존 거래는 가계부에 남아요."
                              confirmLabel="등록 해제"
                              onConfirm={() => run(action, () => unregisterCard(card.id),
                                () => setNotice("카드 등록을 해제했어요."))}
                              destructive
                            />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                ) : <p className="text-sm text-muted-foreground">카드사를 연결하면 여기에 카드가 표시돼요.</p>}
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
