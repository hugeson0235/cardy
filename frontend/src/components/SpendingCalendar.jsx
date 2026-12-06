import { CalendarDays } from "lucide-react"
import { compactMoney, dayLabel, dayNumber, money, number } from "../format.js"

const weekdays = ["일", "월", "화", "수", "목", "금", "토"]

export default function SpendingCalendar({ month, days, today, currency, selected, onSelect, children }) {
  const start = new Date(`${month}-01T00:00:00Z`).getUTCDay()

  return (
    <section className="panel" aria-labelledby="calendar-title">
      <h2 className="section-title flex items-center gap-2" id="calendar-title">
        <CalendarDays size={17} className="text-accent" /> 지출 달력
      </h2>
      <p className="section-note">날짜를 선택하면 그날의 거래를 볼 수 있어요.</p>
      <div className="mt-4 grid grid-cols-7 gap-1 sm:gap-1.5">
        {weekdays.map((day, index) => (
          <div className={`py-1 text-center text-xs font-semibold ${index === 0 ? "text-rose-700" : "text-muted"}`}
            key={day}>{day}</div>
        ))}
        {Array.from({ length: start }, (_, index) => <div key={index} aria-hidden="true" />)}
        {days.map(({ date, totals }) => {
          const future = date > today
          const count = totals.reduce((sum, total) => sum + total.count, 0)
          const ordered = [...totals].sort((a, b) => Number(b.currency === currency) - Number(a.currency === currency))
          const amounts = ordered.map((row) => money(row.net_minor, row.currency))
          const description = [dayLabel(date), ...amounts, count ? `거래 ${number(count)}건` : ""].filter(Boolean).join(", ")
          return (
            <button type="button" className="calendar-day" key={date} disabled={future}
              aria-current={date === today ? "date" : undefined} aria-label={description}
              title={description} aria-pressed={date === selected} onClick={() => onSelect(date === selected ? "" : date)}>
              <span className={`grid size-5 place-items-center rounded-full text-[11px] font-semibold ${date === today ? "bg-accent text-white" : ""}`}>
                {dayNumber(date)}
              </span>
              {ordered.map((row) => (
                <span className={`w-full truncate text-[10px] font-bold sm:text-xs ${row.net_minor < 0 ? "text-emerald-700" : "text-blue-700"}`} key={row.currency}>
                  <span className="lg:hidden">{compactMoney(row.net_minor, row.currency)}</span>
                  <span className="hidden lg:inline">{money(row.net_minor, row.currency)}</span>
                </span>
              ))}
              {count > 0 && <span className="w-full truncate text-[10px] text-muted">{number(count)}건</span>}
            </button>
          )
        })}
      </div>
      {children}
    </section>
  )
}
