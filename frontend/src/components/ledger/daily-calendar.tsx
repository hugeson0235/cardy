import { createContext, useContext, useMemo, useState, type ComponentProps } from "react"
import { format, parseISO } from "date-fns"
import { ko } from "react-day-picker/locale"
import { Calendar, CalendarDayButton } from "@/components/ui/calendar"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import type { DashboardResponse, Total, Totals } from "@/lib/api"
import { formatMoney } from "@/lib/format"
import { number, shortDate, won } from "./ledger-data"

const labels = { amount: "지출 금액", count: "거래 건수" }
const fullDate = new Intl.DateTimeFormat("ko-KR", { dateStyle: "full" })
const compact = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1, useGrouping: false })
const countOf = (totals: Totals) => totals.reduce((sum, total) => sum + total.count, 0)
const amountOf = (totals: Totals) => totals.map(total => formatMoney(total.net_minor, total.currency)).join(" · ") || won(0)

function compactAmount(total: Total) {
  if (total.currency === "KRW") return compact.format(total.net_minor)
  const formatter = new Intl.NumberFormat("ko-KR", { style: "currency", currency: total.currency })
  const unit = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 0)
  return new Intl.NumberFormat("ko-KR", {
    style: "currency", currency: total.currency, currencyDisplay: "narrowSymbol", notation: "compact", maximumFractionDigits: 1,
  }).format(total.net_minor / unit)
}

const CalendarData = createContext<{ days: Map<string, Totals>; metric: keyof typeof labels } | null>(null)

function SpendingDayButton({ children, day, modifiers, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const { days, metric } = useContext(CalendarData)!
  const totals = days.get(day.isoDate) ?? []
  const count = countOf(totals)
  const label = fullDate.format(day.date) + ", 지출 " + amountOf(totals) + ", " + number(count) + "건"
  return <CalendarDayButton {...props} day={day} modifiers={modifiers}
    aria-label={label} aria-current={modifiers.today ? "date" : undefined}
    className="aspect-auto h-full min-h-(--cell-size) min-w-0 px-0 py-1 tabular-nums disabled:opacity-100 [&>span]:max-w-full [&>span]:break-all [&>span]:whitespace-normal">
    {children}
    {count > 0 && (metric === "count" ? <span>{number(count)}건</span>
      : totals.map(total => <span key={total.currency}>{compactAmount(total)}</span>))}
  </CalendarDayButton>
}

export function DailyCalendar({ overview, selected, onSelect }: {
  overview: DashboardResponse; selected: string; onSelect: (date: string) => void
}) {
  const [metric, setMetric] = useState<keyof typeof labels>("amount")
  const days = useMemo(() => new Map(overview.daily.map(day => [day.date, day.totals])), [overview.daily])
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
            className="flex min-w-0 flex-1 flex-col justify-center gap-1 border-t px-6 py-4 text-left even:border-l data-[active=true]:bg-muted/50 @[630px]/card:border-t-0 @[630px]/card:border-l">
            <span className="text-xs text-muted-foreground">{labels[key]}</span>
            <span className="text-lg leading-none font-bold tabular-nums @[420px]/card:text-2xl">{key === "amount" ? amountOf(overview.totals) : number(countOf(overview.totals)) + "건"}</span>
          </button>
        ))}
      </div>
    </CardHeader>
    <CardContent className="@container flex-1 px-3 sm:px-6">
      <CalendarData.Provider value={{ days, metric }}>
        <Calendar mode="single" locale={ko} weekStartsOn={0} month={month} today={parseISO(overview.today)}
          startMonth={month} endMonth={month} hideNavigation disableNavigation showOutsideDays={false}
          selected={selected ? parseISO(selected) : undefined} onSelect={day => onSelect(day ? format(day, "yyyy-MM-dd") : "")}
          disabled={date => {
            const key = format(date, "yyyy-MM-dd")
            return key > overview.today || !countOf(days.get(key) ?? [])
          }}
          className="w-full p-0 [--cell-size:min(4rem,calc(100cqw/7))]"
          classNames={{ day: "group/day relative min-w-0 flex-1 p-0 text-center select-none", month_caption: "text-center" }}
          components={{ DayButton: SpendingDayButton }}
        />
      </CalendarData.Provider>
    </CardContent>
    <CardFooter className="flex-col gap-2 text-center text-sm">
      {Array.from(peaks, ([currency, { date, total }]) => <div key={currency} className="leading-none font-medium">
        가장 많이 쓴 날 · {shortDate(date)} {formatMoney(total.net_minor, currency)}
      </div>)}
      <div className="leading-relaxed text-muted-foreground">날짜를 누르면 그날의 거래를 볼 수 있어요.</div>
    </CardFooter>
  </Card>
}
