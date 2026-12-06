import { getCategories, type DashboardResponse, type GroupDashboardResponse, type Period } from "@/lib/api"
import { formatMoney, primaryTotal } from "@/lib/format"

let categoryRequest: ReturnType<typeof getCategories> | undefined
export function loadCategories() {
  categoryRequest ??= getCategories().catch((error) => {
    categoryRequest = undefined
    throw error
  })
  return categoryRequest
}

export function isGroup(data: DashboardResponse): data is GroupDashboardResponse {
  return "group" in data
}

export const won = (minor: number) => formatMoney(minor, "KRW")
export const number = (value: number) => value.toLocaleString("ko-KR")
export const percent = (value: number) => value.toLocaleString("ko-KR", { maximumFractionDigits: 1 }) + "%"

export function shortDate(date: string) {
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`
}

export function rangeText(period: Period) {
  return period.from && period.to ? shortDate(period.from) + "–" + shortDate(period.to) : "—"
}

export function dailySeries(overview: DashboardResponse) {
  const previous = new Map(overview.comparison_daily.map(day => [day.date.slice(-2), primaryTotal(day.totals).net_minor]))
  const previousEnd = overview.comparison_period.to?.slice(-2)
  let cumulative = 0
  let priorCumulative = 0
  return overview.daily.filter(day => overview.period.to && day.date <= overview.period.to).map(day => {
    const dayNumber = day.date.slice(-2)
    cumulative += primaryTotal(day.totals).net_minor
    priorCumulative += previous.get(dayNumber) ?? 0
    return { date: day.date, current: cumulative, previous: previousEnd && dayNumber <= previousEnd ? priorCumulative : null }
  })
}

export type LedgerDay = ReturnType<typeof dailySeries>[number]
export type Filters = { q: string; major: string; minor: string; member: string; card: string; date: string }
export const emptyFilters: Filters = { q: "", major: "", minor: "", member: "", card: "", date: "" }

