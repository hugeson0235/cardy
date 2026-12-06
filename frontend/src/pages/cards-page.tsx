import { useState } from "react"
import { CircleCheck, Clock3, CreditCard, Plus, RefreshCw, Unplug } from "lucide-react"
import { toast } from "sonner"
import { LoadingSections } from "@/components/loading-sections"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Spinner } from "@/components/ui/spinner"
import { ApiError, disconnectIssuer, getCards, refreshCards, registerCards, unregisterCard, type Card, type CardConnection } from "@/lib/api"
import { formatDate, formatDateTime, formatRefreshResult } from "@/lib/format"
import { CardStatus, CardViewer, ConnectionStatus, ConnectionViewer, GapBadge } from "@/components/cards/card-details"
import { ConnectDrawer } from "@/components/cards/connect-drawer"
import { Confirm, EmptyList, errorText, LoadError, PageBody, RowMenu, SectionCards, useResource } from "@/components/cards/management-layout"
import { ManagementTable, type TableColumn } from "@/components/cards/management-table"

type Panel = { kind: "connect"; issuer?: string } | { kind: "card" | "unregister"; card: Card } | { kind: "connection" | "disconnect"; connection: CardConnection }

export function CardsPage() {
  const { data, error, reload } = useResource(getCards)
  const [tab, setTab] = useState("cards")
  const [panel, setPanel] = useState<Panel | null>(null)
  const [busy, setBusy] = useState("")
  const close = () => setPanel(null)

  async function mutate(key: string, action: () => Promise<void>, refresh = false) {
    if (busy) return
    setBusy(key)
    try {
      await action()
    } catch (failure) {
      if (refresh && failure instanceof ApiError && failure.status === 409) toast.info(failure.detail)
      else toast.error(errorText(failure))
    } finally {
      await reload()
      setBusy("")
    }
  }
  function sync(issuer?: string) {
    return mutate(issuer ?? "all", async () => {
      const result = await refreshCards(issuer)
      toast.success(formatRefreshResult(result.synced_count))
      result.results.filter((item) => !item.ok).forEach((item) =>
        toast.warning((data?.issuer_names[item.issuer] ?? item.issuer) + " · " + (item.message || "거래를 가져오지 못했어요.")))
    }, true)
  }
  function register(card: Card) {
    return mutate(String(card.id), async () => {
      const { synced_count } = await registerCards([card.id])
      toast.success("카드 1장을 등록하고 거래 " + synced_count.toLocaleString("ko-KR") + "건을 가져왔어요")
    })
  }

  const cardColumns: TableColumn<Card>[] = [
    { label: "카드", fixed: true, render: (card) => <Button variant="link" className="h-auto max-w-80 flex-col items-start gap-0 px-0 text-left text-foreground" onClick={() => setPanel({ kind: "card", card })}>
      <span className="max-w-full truncate">{card.label}</span><span className="text-xs font-normal text-muted-foreground tabular-nums">{card.masked_number}</span>
    </Button> },
    { label: "카드사", render: (card) => card.issuer_name },
    { label: "상태", render: (card) => <CardStatus card={card} /> },
    { label: "내역 시작", render: (card) => <div className="flex items-center gap-2">{formatDate(card.history_start)}{card.history_gap_before && <GapBadge date={card.history_gap_before} />}</div> },
    { label: "가져온 날짜", render: (card) => formatDate(card.synced_through) },
    { label: "작업", action: true, render: (card) => (card.available || card.registered) && <RowMenu label={card.label} busy={busy === String(card.id)}>
      {card.registered ? <DropdownMenuItem variant="destructive" disabled={!!busy} onSelect={() => setPanel({ kind: "unregister", card })}>등록 해제</DropdownMenuItem>
        : <DropdownMenuItem disabled={!!busy} onSelect={() => void register(card)}>등록</DropdownMenuItem>}
    </RowMenu> },
  ]
  const connectionColumns: TableColumn<CardConnection>[] = [
    { label: "카드사", fixed: true, render: (connection) => <Button variant="link" className="w-fit px-0 text-foreground" onClick={() => setPanel({ kind: "connection", connection })}>{connection.issuer_name}</Button> },
    { label: "상태", render: (connection) => <ConnectionStatus connection={connection} /> },
    { label: "연결일", render: (connection) => formatDate(connection.linked_at) },
    { label: "마지막 성공", render: (connection) => formatDateTime(connection.last_success_at) },
    { label: "가져온 날짜", render: (connection) => formatDate(connection.synced_through) },
    { label: "작업", action: true, render: (connection) => !connection.disconnect_pending && <RowMenu label={connection.issuer_name} busy={busy === connection.issuer}>
      <DropdownMenuItem disabled={!!busy || !data?.cards.some((card) => card.issuer === connection.issuer && card.registered && card.available)} onSelect={() => void sync(connection.issuer)}>새로고침</DropdownMenuItem>
      {data?.issuers.some((issuer) => issuer.code === connection.issuer) && <DropdownMenuItem disabled={!!busy} onSelect={() => setPanel({ kind: "connect", issuer: connection.issuer })}>다시 연결</DropdownMenuItem>}
      <DropdownMenuSeparator /><DropdownMenuItem variant="destructive" disabled={!!busy} onSelect={() => setPanel({ kind: "disconnect", connection })}>연결 해제</DropdownMenuItem>
    </RowMenu> },
  ]
  const connect = <Button size="sm" disabled={!!busy} onClick={() => setPanel({ kind: "connect" })}><Plus />카드 연결</Button>
  const tabs = [{ value: "cards", label: "카드", count: data?.cards.length ?? 0 }, { value: "connections", label: "카드사 연결", count: data?.connections.length ?? 0 }]
  const tableProps = { tab, tabs, onTab: setTab, actions: connect, empty: <EmptyList title="카드사를 연결하면 카드가 여기에 나와요">{connect}</EmptyList> }
  const available = data?.cards.filter((card) => card.available).length ?? 0
  const attention = data?.connections.filter((c) => ["retry", "reauth", "unavailable"].includes(c.sync_status)).length ?? 0
  const modes = { mock: "모의 모드", sandbox: "샌드박스", demo: "데모", live: "실제 연결" }
  return <>
    <SiteHeader title="카드 관리">{!!data?.connections.length && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void sync()}>
      {busy === "all" ? <Spinner /> : <RefreshCw />}전체 새로고침</Button>}</SiteHeader>
    <PageBody>
      {error && <LoadError error={error} retry={reload} />}
      {!data && !error && <LoadingSections />}
      {data && <>
        <SectionCards cards={[
          { label: "연결된 카드사", value: data.connections.length + "곳", badge: modes[data.mode], caption: "카드사 계정 연결", detail: data.connections.length ? data.connections.map((c) => c.issuer_name).join(" · ") : "먼저 카드사를 연결해 주세요." },
          { label: "등록된 카드", value: data.cards.filter((c) => c.registered).length + "장", badge: <CreditCard />, caption: "조회 가능한 카드 " + available + "장 중", detail: "등록한 카드의 거래를 가져와요." },
          { label: "마지막 동기화", value: data.last_sync_at ? formatDate(data.last_sync_at) : "아직 없음", badge: <Clock3 />, caption: data.last_sync_at ? formatDateTime(data.last_sync_at) : "동기화 기록이 없어요", detail: "카드 거래를 마지막으로 가져온 시간이에요." },
          { label: "확인이 필요한 연결", value: attention + "곳", badge: attention ? <Unplug /> : <CircleCheck />, caption: attention ? "연결 상태를 확인해 주세요" : "확인할 연결이 없어요", detail: attention ? "카드사 연결에서 새로고침하거나 다시 연결해 주세요." : "오류가 생기면 카드사 연결에서 확인할 수 있어요." },
        ]} />
        {tab === "cards" ? <ManagementTable {...tableProps} data={data.cards} columns={cardColumns} getId={(card) => String(card.id)} />
          : <ManagementTable {...tableProps} data={data.connections} columns={connectionColumns} getId={(c) => c.issuer} />}
      </>}
    </PageBody>
    {panel?.kind === "connect" && data && <ConnectDrawer data={data} initialIssuer={panel.issuer} reload={reload} onClose={close} />}
    {panel?.kind === "card" && <CardViewer card={panel.card} onClose={close} />}
    {panel?.kind === "connection" && <ConnectionViewer connection={panel.connection} onClose={close} />}
    {panel?.kind === "unregister" && <Confirm title="카드 등록을 해제할까요?" description={panel.card.label + "의 새 거래 수집이 중단돼요. 이미 가져온 거래는 가계부에 남아요."} action="등록 해제" busy={!!busy} onCancel={close}
      onConfirm={() => void mutate(String(panel.card.id), async () => { await unregisterCard(panel.card.id); toast.success("카드 등록을 해제했어요"); close() })} />}
    {panel?.kind === "disconnect" && <Confirm title="카드사 연결을 해제할까요?" description={panel.connection.issuer_name + "의 모든 카드 등록이 해제되고 새 거래 수집이 중단돼요. 이미 가져온 거래는 가계부에 남아요."} action="연결 해제" busy={!!busy} onCancel={close}
      onConfirm={() => void mutate(panel.connection.issuer, async () => { await disconnectIssuer(panel.connection.issuer); toast.success("카드사 연결을 해제했어요"); close() })} />}
  </>
}
