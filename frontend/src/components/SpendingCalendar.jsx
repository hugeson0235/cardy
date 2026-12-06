import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { compactMoney, dayLabel, dayNumber, money, netTotal, number } from "../format.js"

const weekdays = ["일", "월", "화", "수", "목", "금", "토"]
const spendLevels = [
  "[--day-fill:color-mix(in_oklab,var(--primary)_8%,transparent)]",
  "[--day-fill:color-mix(in_oklab,var(--primary)_15%,transparent)]",
  "[--day-fill:color-mix(in_oklab,var(--primary)_24%,transparent)]",
  "[--day-fill:color-mix(in_oklab,var(--primary)_34%,transparent)]",
]

function spendingFill(net, maxNet) {
  if (net < 0) {
    return "[--day-fill:color-mix(in_oklab,var(--color-emerald-100)_75%,transparent)] dark:[--day-fill:color-mix(in_oklab,var(--color-emerald-950)_60%,transparent)]"
  }
  if (net > 0) return spendLevels[Math.ceil((net / maxNet) * spendLevels.length) - 1]
  return "[--day-fill:var(--background)]"
}

export default function SpendingCalendar({ month, days, today, currency, selected, onSelect }) {
  const start = new Date(`${month}-01T00:00:00Z`).getUTCDay()
  const dailyNet = days.map(({ totals }) => netTotal(totals, currency))
  const maxNet = Math.max(0, ...dailyNet)

  return (
    <Card className="min-w-0 gap-4 py-5" aria-labelledby="calendar-title">
      <CardHeader className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-6">
        <CardTitle><h2 id="calendar-title">지출 달력</h2></CardTitle>
        <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground" role="img" aria-label="지출 강도 적음에서 많음">
          <span>적음</span>
          <div className="flex gap-0.5" aria-hidden="true">
            {spendLevels.map((fill) => <span className={`size-2.5 rounded-[2px] bg-(--day-fill) ${fill}`} key={fill} />)}
          </div>
          <span>많음</span>
        </div>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        <div className="grid grid-cols-7 items-stretch gap-1 sm:gap-1.5">
          {weekdays.map((day) => (
            <div className="pb-1 text-center text-xs font-medium text-muted-foreground" key={day}>{day}</div>
          ))}
          {Array.from({ length: start }, (_, index) => <div key={index} aria-hidden="true" />)}
          {days.map(({ date, totals }, index) => {
            const future = date > today
            const count = totals.reduce((sum, total) => sum + total.count, 0)
            const ordered = [...totals].sort((a, b) => Number(b.currency === currency) - Number(a.currency === currency))
            const amounts = ordered.map((row) => money(row.net_minor, row.currency))
            const description = [dayLabel(date), ...amounts, count ? `거래 ${number(count)}건` : ""].filter(Boolean).join(", ")
            const fill = future ? "[--day-fill:var(--muted)]" : spendingFill(dailyNet[index], maxNet)
            return (
              <Button
                key={date}
                type="button"
                variant="ghost"
                className={`h-auto min-h-14 min-w-0 flex-col items-start justify-start gap-0.5 rounded-md border border-border/80 bg-(--day-fill) px-0.5 py-1 text-left whitespace-normal hover:bg-(--day-fill) hover:text-foreground enabled:cursor-pointer enabled:hover:border-primary/60 aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary disabled:text-muted-foreground disabled:opacity-100 sm:min-h-17 sm:px-2 sm:py-1.5 dark:hover:bg-(--day-fill) ${fill}`}
                disabled={future}
                aria-current={date === today ? "date" : undefined}
                aria-label={description}
                title={description}
                aria-pressed={date === selected}
                onClick={() => onSelect(date === selected ? "" : date)}
              >
                <span className={`grid size-5 place-items-center rounded-full text-[11px] font-medium ${date === today ? "bg-primary text-primary-foreground" : ""}`}>
                  {dayNumber(date)}
                </span>
                {ordered.map((row) => (
                  <span className={`w-full truncate text-[10px] font-semibold tabular-nums sm:text-xs ${row.net_minor < 0 ? "text-emerald-800 dark:text-emerald-200" : ""}`} key={row.currency}>
                    <span className="lg:hidden">{compactMoney(row.net_minor, row.currency)}</span>
                    <span className="hidden lg:inline">{money(row.net_minor, row.currency)}</span>
                  </span>
                ))}
                {count > 0 && <span className="w-full truncate text-[10px] tabular-nums">{number(count)}건</span>}
              </Button>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
