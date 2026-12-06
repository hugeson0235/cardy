import { Check, CircleAlert, CircleCheck, Clock3, KeyRound, Loader, TriangleAlert, Unplug } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Card, CardConnection } from "@/lib/api"
import { formatDate, formatDateTime } from "@/lib/format"
import { DetailList, Viewer } from "./management-layout"

export function CardStatus({ card }: { card: Card }) {
  if (card.unregistered_at && !card.registered) return <Badge variant="secondary">등록 해제됨</Badge>
  if (!card.available) return <Badge variant="outline"><CircleAlert />사용할 수 없음</Badge>
  return card.registered ? <Badge variant="outline"><Check />등록됨</Badge> : <Badge variant="secondary">등록 안 함</Badge>
}
const statuses = {
  current: [CircleCheck, "최신"], waiting: [Clock3, "첫 조회 대기"], retry: [CircleAlert, "재시도 필요"],
  reauth: [KeyRound, "재인증 필요"], unavailable: [TriangleAlert, "조회할 수 없는 카드 있음"],
  disconnect_pending: [Loader, "연결 해제 진행 중"],
} as const
export function ConnectionStatus({ connection }: { connection: CardConnection }) {
  const [Icon, label] = statuses[connection.sync_status]
  return <Badge variant="outline"><Icon className={connection.sync_status === "current" ? "text-green-600 dark:text-green-400" : undefined} />{label}</Badge>
}

function gapMessage(date: string) {
  return formatDate(date) + " 이전 거래는 카드사 조회 기간 제한으로 일부 빠질 수 있어요."
}
export function GapBadge({ date }: { date: string }) {
  return <Tooltip><TooltipTrigger asChild><button type="button" aria-label={gapMessage(date)}>
    <Badge variant="outline"><TriangleAlert />내역 공백</Badge>
  </button></TooltipTrigger><TooltipContent>{gapMessage(date)}</TooltipContent></Tooltip>
}
export function CardViewer({ card, onClose }: { card: Card; onClose: () => void }) {
  return <Viewer title={card.label} description={card.masked_number} onClose={onClose}>
    <DetailList items={[
      ["카드사", card.issuer_name], ["등록 상태", card.registered ? "등록됨" : card.unregistered_at ? "등록 해제됨" : "등록 안 함"],
      ["카드사 조회", card.available ? "조회 가능" : "사용할 수 없음"],
      ["내역 시작", formatDate(card.history_start)], ["가져온 날짜", formatDate(card.synced_through)],
      ...(card.unregistered_at ? [["등록 해제일", formatDateTime(card.unregistered_at)] as [string, string]] : []),
    ]} />
    {card.history_gap_before && <p className="flex gap-2 text-muted-foreground"><TriangleAlert className="size-4 shrink-0" />{gapMessage(card.history_gap_before)}</p>}
  </Viewer>
}
export function ConnectionViewer({ connection, onClose }: { connection: CardConnection; onClose: () => void }) {
  return <Viewer title={connection.issuer_name} description="카드사 계정의 연결 및 조회 기록이에요." onClose={onClose}>
    <DetailList items={[
      ["카드사 코드", connection.issuer], ["상태", <ConnectionStatus connection={connection} />],
      ["연결일", formatDateTime(connection.linked_at)], ["마지막 카드 목록 조회", formatDateTime(connection.last_discovered_at)],
      ["마지막 성공", formatDateTime(connection.last_success_at)], ["가져온 날짜", formatDate(connection.synced_through)],
      ["연결 해제", connection.disconnect_pending ? <Badge variant="outline"><Unplug />진행 중</Badge> : "요청 없음"],
    ]} />
  </Viewer>
}
