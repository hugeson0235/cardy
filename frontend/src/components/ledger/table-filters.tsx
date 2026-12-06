import { Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Category, DashboardCard, DashboardResponse } from "@/lib/api"
import { primaryTotal } from "@/lib/format"
import { number, shortDate, won, type Filters } from "./ledger-data"

export interface FilterControls {
  filters: Filters
  change: (values: Partial<Filters>) => void
  search: string
  onSearch: (value: string) => void
  clear: () => void
}

const cardName = (card: DashboardCard) => card.owner_name ? card.owner_name + " · " + card.name : card.name

export function TableFilters({ filters, change, search, onSearch, clear, categories, cards, result }: FilterControls & {
  categories: Category[]; cards: DashboardCard[]; result: DashboardResponse
}) {
  const unclassified = filters.major === "unclassified"
  const selectedCard = cards.find(card => String(card.id) === filters.card)
  const labels: Record<keyof Filters, string> = {
    q: filters.q,
    major: unclassified ? "미분류" : categories.find(category => category.id === filters.major)?.name ?? "",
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
        <SelectTrigger aria-label="분류 필터" className="min-w-24"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="all">전체 분류</SelectItem>{categories.map(category => <SelectItem key={category.id} value={category.id}>{category.name}</SelectItem>)}</SelectContent>
      </Select>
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

