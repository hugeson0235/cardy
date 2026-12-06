import { createContext, useContext, useMemo, useState, type ComponentProps } from "react"
import { format, parseISO } from "date-fns"
import { ko } from "react-day-picker/locale"
import { Calendar, CalendarDayButton } from "@/components/ui/calendar"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import type { DashboardResponse, Total, Totals } from "@/lib/api"
import { formatMoney, primaryTotal } from "@/lib/format"
import { number, shortDate, won } from "./ledger-data"

const labels = { amount: "지출 금액", count: "거래 건수" }
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full" })
type Metric = keyof typeof labels
const compactOptions: Intl.NumberFormatOptions = { notation: "compact", maximumFractionDigits: 1, useGrouping: false }
const compact = new Intl.NumberFormat("ko-KR", compactOptions)
const heatScale = [1, 2, 3, 4] as const
const countOf = (totals: Totals) => totals.reduce((sum, total) => sum + total.count, 0)
const amountOf = (totals: Totals) => totals.map(total => formatMoney(total.net_minor, total.currency)).join(" · ") || won(0)

function compactAmount(total: Total) {
  let value = total.net_minor
  let formatter = compact
  if (total.currency !== "KRW") {
    const currency: Intl.NumberFormatOptions = { style: "currency", currency: total.currency, currencyDisplay: "narrowSymbol" }
    const digits = new Intl.NumberFormat("ko-KR", currency).resolvedOptions().maximumFractionDigits ?? 0
    value /= 10 ** digits
    formatter = new Intl.NumberFormat("ko-KR", { ...compactOptions, ...currency })
  }
  const parts = formatter.formatToParts(value)
  if (parts.some(part => part.type === "fraction") && parts.some(part => part.type === "integer" && part.value.length >= 3)) {
    return new Intl.NumberFormat("ko-KR", { ...formatter.resolvedOptions(), minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value)
  }
  return parts.map(part => part.value).join("")
}

function metricValue(totals: Totals, metric: Metric) {
  return metric === "count" ? countOf(totals) : primaryTotal(totals).net_minor
}

function heatLevels(values: number[]) {
  const distinct = [...new Set(values.filter(value => value > 0))].sort((a, b) => a - b)
  return new Map(distinct.map((value, index) => [value, distinct.length === 1 ? 2 : 1 + Math.round(3 * index / (distinct.length - 1))]))
}

function DayValue({ text }: { text: string }) {
  // Reserve a full em for currency symbols and Korean units, and 0.6 em for each tabular digit.
  const narrow = (text.match(/[\d.,-]/g) ?? []).length
  const widthInEm = text.length - narrow * 0.4
  return <span className="whitespace-nowrap" style={{ fontSize: `min(0.75rem, ${100 / widthInEm}cqi)` }}>{text}</span>
}

const CalendarData = createContext<{ days: Map<string, Totals>; metric: Metric; levels: Map<number, number> } | null>(null)

function SpendingDayButton({ children, day, modifiers, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const { days, metric, levels } = useContext(CalendarData)!
  const totals = days.get(day.isoDate) ?? []
  const count = countOf(totals)
  const amount = amountOf(totals)
  const countLabel = number(count) + "건"
  const level = levels.get(metricValue(totals, metric))
  const label = fullDate.format(day.date) + ", 지출 " + amount + ", " + countLabel
  return <CalendarDayButton {...props} day={day} modifiers={modifiers}
    aria-label={label} aria-current={modifiers.today ? "date" : undefined}
    title={count > 0 ? amount + " · " + countLabel : undefined}
    style={{ backgroundColor: level ? `var(--heat-${level})` : "transparent", color: level ? `var(--heat-${level}-foreground)` : "inherit" }}
    className={"ledger-day aspect-auto h-full min-h-[min(4rem,100cqi)] min-w-0 px-0 py-1 tabular-nums hover:inset-ring-1 hover:inset-ring-current focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-current disabled:opacity-100" + (level ? " [&>span]:opacity-100" : "")}>
    <time dateTime={day.isoDate} className={modifiers.today ? "font-bold underline underline-offset-2" : undefined}>{children}</time>
    {count > 0 && (metric === "count" ? <DayValue text={countLabel} />
      : totals.map(total => <DayValue key={total.currency} text={compactAmount(total)} />))}
  </CalendarDayButton>
}

export function DailyCalendar({ overview, selected, onSelect }: {
  overview: DashboardResponse; selected: string; onSelect: (date: string) => void
}) {
  const [metric, setMetric] = useState<Metric>("amount")
  const days = useMemo(() => new Map(overview.daily.map(day => [day.date, day.totals])), [overview.daily])
  const levels = useMemo(() => heatLevels(overview.daily.map(day => metricValue(day.totals, metric))), [overview.daily, metric])
  const peaks = new Map<string, { date: string; total: Total }>()
  for (const { date, totals } of overview.daily) {
    for (const total of totals) {
      if (total.net_minor > (peaks.get(total.currency)?.total.net_minor ?? 0)) peaks.set(total.currency, { date, total })
    }
  }
  const month = parseISO(overview.month + "-01")
  return <Card className="@container/card min-w-0 pt-0">
    <CardHeader className="flex flex-col items-stretch border-b p-0! @[630px]/card:flex-row">
      <div className="flex flex-1 flex-col justify-center gap-1 px-6 pt-5 pb-4 @[630px]/card:py-0">
        <CardTitle>일별 거래</CardTitle>
        <CardDescription>날짜별 지출 금액과 거래 건수</CardDescription>
      </div>
      <div className="flex">
        {(["amount", "count"] as const).map(key => (
          <button type="button" key={key} aria-pressed={metric === key} data-active={metric === key} onClick={() => setMetric(key)}
            className="flex flex-1 flex-col justify-center gap-1 border-t px-6 py-4 text-left even:border-l data-[active=true]:bg-muted/50 @[630px]/card:border-t-0 @[630px]/card:border-l">
            <span className="text-xs text-muted-foreground">{labels[key]}</span>
            <span className="text-lg leading-none font-bold tabular-nums @[420px]/card:text-2xl">{key === "amount" ? amountOf(overview.totals) : number(countOf(overview.totals)) + "건"}</span>
          </button>
        ))}
      </div>
    </CardHeader>
    <CardContent className="@container flex-1 px-3 sm:px-6">
      <CalendarData.Provider value={{ days, metric, levels }}>
        <Calendar mode="single" locale={ko} weekStartsOn={0} month={month} today={parseISO(overview.today)}
          startMonth={month} endMonth={month} hideNavigation disableNavigation showOutsideDays={false}
          selected={selected ? parseISO(selected) : undefined} onSelect={day => onSelect(day ? format(day, "yyyy-MM-dd") : "")}
          disabled={date => {
            const key = format(date, "yyyy-MM-dd")
            return key > overview.today || !countOf(days.get(key) ?? [])
          }}
          className="w-full p-0 [--cell-size:min(4rem,calc(100cqw/7))]"
          classNames={{
            day: "group/day @container relative min-w-0 flex-1 p-0 text-center select-none data-[selected=true]:z-20 focus-within:z-10",
            week: "mt-1 flex w-full gap-1", weekdays: "flex gap-1", today: "", month_caption: "text-center",
          }}
          components={{ DayButton: SpendingDayButton }}
        />
      </CalendarData.Provider>
      <div className="mt-4 flex items-center justify-center gap-1 text-xs text-muted-foreground" role="img" aria-label="적음에서 많음까지 4단계">
        <span className="mr-1">적음</span>
        {heatScale.map(level => <i key={level} className="size-3 rounded-xs" style={{ backgroundColor: `var(--heat-${level})` }} />)}
        <span className="ml-1">많음</span>
      </div>
    </CardContent>
    <CardFooter className="flex-col gap-2 text-center text-sm">
      {Array.from(peaks, ([currency, { date, total }]) => <div key={currency} className="leading-none font-medium">
        가장 많이 쓴 날 · {shortDate(date)} {formatMoney(total.net_minor, currency)}
      </div>)}
      <div className="break-keep leading-relaxed text-muted-foreground">
        {metric === "amount" ? "색이 진할수록 많이 쓴 날이에요." : "색이 진할수록 거래가 많은 날이에요."} 날짜를 누르면 그날의 거래를 볼 수 있어요.
      </div>
    </CardFooter>
  </Card>
}
