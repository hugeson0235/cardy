import { createContext, useContext, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Separator } from "@/components/ui/separator"
import { useAuth } from "@/hooks/use-auth"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatDate, formatMoney, formatTime } from "@/lib/format"
import type { Category, Transaction } from "@/lib/api"

export const CategoryEditing = createContext<{
  categories: Category[]
  saving: ReadonlySet<number>
  save: (id: number, major: string | null, minor: string | null) => void
} | null>(null)

const states = { pending: "분류 중", classified: "분류 완료", review: "검토 필요", unidentifiable: "분류 불가", failed: "분류 실패", unclassified: "미분류" }
const sources = { manual: "직접 지정", merchant: "가맹점 규칙", model: "AI 분류", none: "없음" }
const statuses = { approved: "승인", canceled: "취소", partially_canceled: "부분 취소" }
const kinds = { purchase: "일시불", installment: "할부", cash_advance: "현금서비스" }

export function StatusBadges({ item }: { item: Transaction }) {
  const labels = []
  if (item.status !== "approved") labels.push(statuses[item.status])
  if (item.kind !== "purchase") labels.push(kinds[item.kind])
  if (item.net_estimated) labels.push("금액 추정")
  if (item.category_state === "pending") labels.push("분류 중")
  if (["review", "failed", "unidentifiable"].includes(item.category_state)) labels.push("검토 필요")
  return labels.length ? <div className="flex flex-wrap gap-1">{labels.map(label => <Badge key={label} variant="outline" className="px-1.5 text-muted-foreground">{label}</Badge>)}</div>
    : <span className="text-muted-foreground">승인</span>
}

export function CategorySelect({ item }: { item: Transaction }) {
  const editing = useContext(CategoryEditing)!
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const locked = item.owner_id != null && item.owner_id !== user?.id
  const major = editing.categories.find(category => category.id === item.major_id)
  const minor = major?.minors.find(category => category.id === item.minor_id)
  const label = minor ? major?.name + " · " + minor.name : major?.name ?? "분류 없음"
  const trigger = (
    <Select open={open} onOpenChange={setOpen} disabled={locked || editing.saving.has(item.id)}
      value={JSON.stringify([item.major_id, item.minor_id])} onValueChange={value => {
        const [majorId, minorId] = JSON.parse(value) as [string | null, string | null]
        editing.save(item.id, majorId, minorId)
      }}>
      <SelectTrigger size="sm" className="max-w-48" aria-label={item.merchant + " 분류"}><SelectValue>{label}</SelectValue></SelectTrigger>
      {open && <SelectContent position="popper" align="start" className="max-h-72">
        <SelectItem value="[null,null]">분류 없음</SelectItem>
        {editing.categories.map(category => <SelectGroup key={category.id}>
          <SelectLabel>{category.name}</SelectLabel>
          <SelectItem value={JSON.stringify([category.id, null])}>{category.name}</SelectItem>
          {category.minors.map(sub => <SelectItem key={sub.id} value={JSON.stringify([category.id, sub.id])}>{category.name} · {sub.name}</SelectItem>)}
        </SelectGroup>)}
      </SelectContent>}
    </Select>
  )
  return locked ? <Tooltip><TooltipTrigger asChild><span tabIndex={0} className="inline-block" aria-label="다른 구성원의 거래예요">{trigger}</span></TooltipTrigger>
    <TooltipContent>다른 구성원의 거래예요</TooltipContent></Tooltip> : trigger
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-start justify-between gap-4"><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="text-right font-medium">{value}</dd></div>
}

export function TableCellViewer({ item }: { item: Transaction }) {
  const mobile = useIsMobile()
  return <Drawer direction={mobile ? "bottom" : "right"}>
    <DrawerTrigger asChild><Button variant="link" className="h-auto max-w-48 justify-start px-0 py-1 text-left text-inherit"><span className="truncate">{item.merchant}</span></Button></DrawerTrigger>
    <DrawerContent>
      <DrawerHeader className="gap-1">
        <DrawerTitle>{item.merchant}</DrawerTitle>
        <DrawerDescription>{formatDate(item.occurred_on)} {formatTime(item.occurred_at)}</DrawerDescription>
      </DrawerHeader>
      <div className="flex flex-col gap-5 overflow-y-auto px-4 py-2 text-sm">
        <dl className="grid gap-3">
          <Detail label="금액" value={<span className="text-xl tabular-nums">{formatMoney(item.net_minor, item.currency)}</span>} />
          {item.net_minor !== item.amount_minor && <Detail label="원래 금액" value={formatMoney(item.amount_minor, item.currency)} />}
          <Detail label="카드" value={item.card_name} /><Detail label="카드사" value={item.issuer_name} />
          {item.owner_id != null && <Detail label="구성원" value={item.owner_name} />}
          <Detail label="거래 상태" value={statuses[item.status]} /><Detail label="거래 유형" value={kinds[item.kind]} />
          {item.net_estimated && <Detail label="금액 추정" value="추정 금액" />}
        </dl>
        <Separator />
        <dl className="grid gap-3">
          <Detail label="분류" value={<CategorySelect item={item} />} />
          <Detail label="분류 출처" value={sources[item.category_source]} /><Detail label="분류 상태" value={states[item.category_state]} />
        </dl>
      </div>
      <DrawerFooter><DrawerClose asChild><Button variant="outline">닫기</Button></DrawerClose></DrawerFooter>
    </DrawerContent>
  </Drawer>
}

