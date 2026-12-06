import { Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Category, DashboardCard, DashboardResponse } from "@/lib/api"
import { useAuth } from "@/hooks/use-auth"
import { primaryTotal } from "@/lib/format"
import { isGroup, number, shortDate, won, type Filters } from "./ledger-data"

export interface FilterControls {
  filters: Filters
  change: (values: Partial<Filters>) => void
  search: string
  onSearch: (value: string) => void
  clear: () => void
}

const cardName = (card: DashboardCard) => card.owner_name ? card.owner_name + " · " + card.name : card.name

export function TableFilters({ filters, change, search, onSearch, clear, categories, overview, result }: FilterControls & {
  categories: Category[]; overview: DashboardResponse; result: DashboardResponse
}) {
  const { user } = useAuth()
  const members = isGroup(overview) ? overview.members : undefined
  const memberName = (member: { id: number; name: string }) => member.id === user?.id ? member.name + " (나)" : member.name
  const unclassified = filters.major === "unclassified"
  const major = categories.find(category => category.id === filters.major)
  const selectedMember = members?.find(member => String(member.id) === filters.member)
  const cards = overview.cards.filter(card => !filters.member || String(card.owner_id) === filters.member)
  const selectedCard = cards.find(card => String(card.id) === filters.card)
  const labels: Record<keyof Filters, string> = {
    q: filters.q,
    major: unclassified ? "미분류" : major?.name ?? "",
    minor: filters.minor === "unspecified" ? "소분류 없음" : major?.minors.find(minor => minor.id === filters.minor)?.name ?? "",
    member: selectedMember ? memberName(selectedMember) : filters.member,
    card: selectedCard ? cardName(selectedCard) : filters.card,
    date: filters.date ? shortDate(filters.date) : "",
  }
  const active = (Object.keys(filters) as (keyof Filters)[]).filter(key => filters[key])
  const filteredTotal = primaryTotal(result.totals)
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <InputGroup className="w-full @xl/main:max-w-64">
        <InputGroupInput aria-label="가맹점 검색" placeholder="가맹점 검색" maxLength={150} value={search} onChange={event => onSearch(event.target.value)} />
        <InputGroupAddon><Search /></InputGroupAddon>
      </InputGroup>
      <Select disabled={unclassified} value={unclassified ? "all" : filters.major || "all"} onValueChange={value => change({ major: value === "all" ? "" : value })}>
        <SelectTrigger aria-label="대분류 필터" className="min-w-24"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">전체 대분류</SelectItem>{categories.map(category => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}</SelectContent>
      </Select>
      <Select disabled={!major} value={filters.minor || "all"} onValueChange={value => change({ minor: value === "all" ? "" : value })}>
        <SelectTrigger aria-label="소분류 필터" className="min-w-24"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">전체 소분류</SelectItem>
          {major?.minors.map(minor => <SelectItem key={minor.id} value={minor.id}>{minor.name}</SelectItem>)}
          <SelectItem value="unspecified">소분류 없음</SelectItem>
        </SelectContent>
      </Select>
      {members && <Select value={filters.member || "all"} onValueChange={value => {
        const member = value === "all" ? "" : value
        change({ member, card: member && String(selectedCard?.owner_id) !== member ? "" : filters.card })
      }}>
        <SelectTrigger aria-label="구성원 필터" className="min-w-24 max-w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">전체 구성원</SelectItem>
          {members.map(member => <SelectItem key={member.id} value={String(member.id)}>{memberName(member)}</SelectItem>)}
        </SelectContent>
      </Select>}
      <Select value={filters.card || "all"} onValueChange={value => change({ card: value === "all" ? "" : value })}>
        <SelectTrigger aria-label="카드 필터" className="min-w-24 max-w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">전체 카드</SelectItem>{cards.map(card => <SelectItem key={card.id} value={String(card.id)}>{cardName(card)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
    {active.length > 0 && <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {active.map(key => <Badge key={key} asChild variant="secondary">
          <button type="button" className="max-w-full" aria-label={labels[key] + " 필터 삭제"} onClick={() => change({ [key]: "" })}>
            <span className="truncate">{labels[key]}</span><X />
          </button>
        </Badge>)}
        <Button size="sm" variant="ghost" onClick={clear}>필터 지우기</Button>
      </div>
      <p aria-live="polite" className="text-sm text-muted-foreground tabular-nums">필터 결과 {number(filteredTotal.count)}건 · {won(filteredTotal.net_minor)}</p>
    </div>}
  </>
}

