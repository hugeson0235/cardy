import { CalendarDays } from "lucide-react"
import { compactMoney, dayLabel, dayNumber, money, netTotal, number } from "../format.js"

const weekdays = ["일", "월", "화", "수", "목", "금", "토"]
const spendLevels = [1, 2, 3, 4]

function spendingLevel(net, maxNet) {
  if (net < 0) return "negative"
  if (net > 0) return Math.ceil((net / maxNet) * spendLevels.length)
}

export default function SpendingCalendar({ month, days, today, currency, selected, onSelect }) {
  const start = new Date(`${month}-01T00:00:00Z`).getUTCDay()
  const dailyNet = days.map(({ totals }) => netTotal(totals, currency))
  const maxNet = Math.max(0, ...dailyNet)

  return (
    <section className="panel" aria-labelledby="calendar-title">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="section-title flex items-center gap-2" id="calendar-title">
          <CalendarDays size={17} className="text-accent" /> 지출 달력
        </h2>
        <div className="flex items-center gap-1 text-[10px] text-muted" role="img" aria-label="지출 강도 적음에서 많음">
          <span>적음</span>
          {spendLevels.map((level) => (
            <span className="calendar-spend-swatch" data-spend-level={level} key={level} />
          ))}
          <span>많음</span>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-7 gap-1 sm:gap-1.5">
        {weekdays.map((day, index) => (
          <div className={`py-1 text-center text-xs font-semibold ${index === 0 ? "text-rose-700" : "text-muted"}`}
            key={day}>{day}</div>
        ))}
        {Array.from({ length: start }, (_, index) => <div key={index} aria-hidden="true" />)}
        {days.map(({ date, totals }, index) => {
          const future = date > today
          const count = totals.reduce((sum, total) => sum + total.count, 0)
          const ordered = [...totals].sort((a, b) => Number(b.currency === currency) - Number(a.currency === currency))
          const amounts = ordered.map((row) => money(row.net_minor, row.currency))
          const description = [dayLabel(date), ...amounts, count ? `거래 ${number(count)}건` : ""].filter(Boolean).join(", ")
          return (
            <button type="button" className="calendar-day" key={date} disabled={future}
              data-spend-level={spendingLevel(dailyNet[index], maxNet)}
              aria-current={date === today ? "date" : undefined} aria-label={description}
              title={description} aria-pressed={date === selected} onClick={() => onSelect(date === selected ? "" : date)}>
              <span className={`grid size-5 place-items-center rounded-full text-[11px] font-semibold ${date === today ? "bg-accent text-white" : ""}`}>
                {dayNumber(date)}
              </span>
              {ordered.map((row) => (
                <span className={`w-full truncate text-[10px] font-bold sm:text-xs ${row.net_minor < 0 ? "text-emerald-800" : "text-blue-800"}`} key={row.currency}>
                  <span className="lg:hidden">{compactMoney(row.net_minor, row.currency)}</span>
                  <span className="hidden lg:inline">{money(row.net_minor, row.currency)}</span>
                </span>
              ))}
              {count > 0 && <span className="w-full truncate text-[10px] text-slate-700">{number(count)}건</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}
