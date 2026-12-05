import { useRef, useState } from "react"
import { ChevronRight } from "lucide-react"
import { dateLabel, majorAmount, money } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { ErrorState, ProfileAvatar, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { MoneyLine, OtherCurrencies, sumFor } from "./BalanceSheet.jsx"
import { memberName } from "./MemberTotals.jsx"
import { TransactionsTable } from "./TransactionsTable.jsx"

const compactAmount = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 })
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"]

function DayBreakdown({ data, day, onMember, onClear, viewerId }) {
  const memberTotals = data?.daily?.find((entry) => entry.date === day)?.members ?? []

  return (
    <section
      aria-labelledby="day-total-heading"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id="day-total-heading"
            tabIndex={-1}
            data-day-result=""
            className="text-base font-semibold tracking-[-0.02em] text-ink outline-none"
          >
            {dateLabel(day, { weekday: "short" })} 결제 내역
          </h2>
          {data?.total > 0 && (
            <MoneyLine totals={data.totals} className="mt-1 text-sm font-semibold text-accent" />
          )}
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={onClear}>
          날짜 해제
        </Button>
      </div>

      {memberTotals.length > 0 && (
        <ul className="mt-3 divide-y divide-border border-t border-border pt-2">
          {memberTotals.map(({ member_id: id, totals }) => {
            const member = data.members?.find((item) => item.id === id)
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => onMember(id)}
                  aria-label={`${memberName(member, viewerId)}의 이 날짜 거래 보기`}
                  className="-mx-2 grid w-[calc(100%+16px)] grid-cols-[28px_minmax(0,1fr)_auto_16px] items-center gap-2.5 rounded-[var(--radius-control)] px-2 py-2 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                >
                  <ProfileAvatar name={member?.display_name || member?.name} src={member?.avatar_url} size="sm" />
                  <strong className="truncate text-sm font-medium text-ink">
                    {memberName(member, viewerId)}
                  </strong>
                  <MoneyLine totals={totals} className="justify-end text-sm font-semibold text-ink" />
                  <ChevronRight size={16} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/**
 * Unified monthly calendar grid + desktop split-pane day breakdown for personal and group ledgers.
 */
export function CalendarSplitView({
  data,
  currency,
  availableCurrencies,
  onCurrency,
  onDay,
  selected,
  onToday,
  dayDetail,
  dayError,
  onRetryDay,
  onClearDay,
  onMember,
  taxonomy,
  group,
  viewerId,
  onOpenTransaction,
  offset,
  onOffset,
  sort,
  onSort,
  emptyState,
  selectedTransactionId,
}) {
  const now = data.today
  const [cursor, setCursor] = useState("")
  const refs = useRef(new Map())
  const active = [cursor, selected, now].find((value) => value?.startsWith(data.month)) || data.daily[0]?.date
  const padding = data.daily.length ? new Date(`${data.daily[0].date}T12:00:00Z`).getUTCDay() : 0

  function navigateDate(event, index) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    const step = steps[event.key]
    if (step === undefined && event.key !== "Home" && event.key !== "End") return
    event.preventDefault()
    const weekday = (index + padding) % 7
    const next =
      event.key === "Home"
        ? index - weekday
        : event.key === "End"
          ? index + 6 - weekday
          : index + step
    const clamped = Math.max(0, Math.min(data.daily.length - 1, next))
    refs.current.get(data.daily[clamped]?.date)?.focus()
  }

  return (
    <div
      className={cn(
        "grid min-w-0 items-start gap-4",
        selected && "min-[1024px]:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)]",
      )}
    >
      <section
        aria-labelledby="calendar-heading"
        className="min-w-0 overflow-hidden rounded-[var(--radius-panel)] border border-border bg-surface"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <h2 id="calendar-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
              날짜별 지출
            </h2>
            <strong className="mt-1 block tabular-nums text-[clamp(20px,2.8vw,26px)] leading-tight font-bold tracking-[-0.03em] text-ink break-words">
              <span className="sr-only">월간 순결제액 </span>
              {data.period?.from ? money(sumFor(data.totals, currency), currency) : "—"}
            </strong>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <OtherCurrencies
              totals={availableCurrencies?.length ? availableCurrencies : data.totals}
              currency={currency}
              onSelect={onCurrency}
              align="end"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setCursor(now)
                onToday(now)
                refs.current.get(now)?.focus()
              }}
            >
              오늘
            </Button>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="grid grid-cols-7 border-y border-border bg-subtle text-center text-[13px] font-semibold text-ink-secondary"
        >
          {WEEKDAYS.map((weekday) => (
            <span key={weekday} className="py-2">
              {weekday}
            </span>
          ))}
        </div>

        <div className="-mb-px grid grid-cols-7">
          {Array.from({ length: padding }, (_, index) => (
            <span
              key={`pad-${index}`}
              aria-hidden="true"
              className="min-h-[68px] border-r border-b border-border bg-surface-footer sm:min-h-[84px]"
            />
          ))}

          {data.daily.map((dayItem, index) => {
            const future = dayItem.date > now
            const isToday = dayItem.date === now
            const isSelected = dayItem.date === selected
            const count = dayItem.totals.reduce((sum, total) => sum + total.count, 0)
            const adjustments = data.calendar_adjustments?.[dayItem.date] ?? 0
            const primary = dayItem.totals.find((entry) => entry.currency === currency)
            const description = future
              ? "예정 날짜"
              : count
                ? `${count}건 · ${dayItem.totals.map((entry) => money(entry.net_minor, entry.currency)).join(", ")}${adjustments ? ` · 취소·환급 ${adjustments}건` : ""}`
                : "거래 없음"

            return (
              <button
                key={dayItem.date}
                type="button"
                data-calendar-date={dayItem.date}
                tabIndex={dayItem.date === active ? 0 : -1}
                ref={(node) => {
                  if (node) refs.current.set(dayItem.date, node)
                  else refs.current.delete(dayItem.date)
                }}
                aria-current={isToday ? "date" : undefined}
                aria-pressed={isSelected}
                aria-disabled={future || undefined}
                aria-label={`${dateLabel(dayItem.date)} · ${description}`}
                onClick={() => {
                  if (!future) onDay(dayItem.date)
                }}
                onFocus={() => setCursor(dayItem.date)}
                onKeyDown={(event) => navigateDate(event, index)}
                className={cn(
                  "flex min-h-[68px] min-w-0 flex-col items-start gap-1 border-r border-b border-border p-1.5 text-left tabular-nums transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] [&:nth-child(7n)]:border-r-0 sm:min-h-[84px] sm:p-2",
                  future
                    ? "cursor-default bg-canvas text-ink-tertiary"
                    : isSelected
                      ? "bg-accent-soft ring-1 ring-inset ring-accent"
                      : "bg-surface hover:bg-hover",
                )}
              >
                <span
                  className={cn(
                    "inline-grid h-6 w-6 place-items-center rounded-full text-[13px] font-semibold",
                    isToday ? "bg-accent text-white" : future ? "text-ink-tertiary" : "text-ink",
                  )}
                >
                  {Number(dayItem.date.slice(-2))}
                </span>

                {primary && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "w-full truncate text-[13px] font-medium sm:hidden",
                      primary.net_minor < 0 ? "text-negative" : "text-accent",
                    )}
                  >
                    {compactAmount.format(majorAmount(primary.net_minor, currency))}
                    {dayItem.totals.length > 1 ? "·" : ""}
                  </span>
                )}

                {!primary && count > 0 && (
                  <span aria-hidden="true" className="w-full truncate text-[13px] text-ink-tertiary sm:hidden">
                    외화
                  </span>
                )}

                <div className="hidden w-full gap-0.5 sm:grid">
                  {dayItem.totals.map(({ currency: curr, net_minor }) => (
                    <span
                      key={curr}
                      className={cn(
                        "block truncate text-[13px] leading-tight font-medium",
                        net_minor < 0 ? "text-negative" : "text-accent",
                      )}
                    >
                      {money(net_minor, curr)}
                    </span>
                  ))}
                </div>

                {(future || adjustments > 0) && (
                  <span
                    className={cn(
                      "text-[13px] leading-tight font-medium",
                      future ? "text-ink-tertiary" : "text-warning",
                    )}
                  >
                    {future ? "예정" : "취소"}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {data.total > 0 && (
          <p className="border-t border-border px-4 py-2.5 text-[13px] text-ink-tertiary sm:hidden">
            날짜별 금액은 {currency === "KRW" ? "원화" : currency} 기준
            {data.totals.length > 1 && " · 다른 통화는 날짜를 선택해 확인"}
          </p>
        )}
      </section>

      {selected && (
        <div className="grid min-w-0 gap-3.5">
          <DayBreakdown
            data={dayDetail}
            day={selected}
            onMember={(id) => onMember({ day: selected, member_id: id })}
            onClear={onClearDay}
            viewerId={viewerId}
          />
          {dayError ? (
            <ErrorState message={dayError} retry={onRetryDay} />
          ) : dayDetail ? (
            <TransactionsTable
              data={dayDetail}
              taxonomy={taxonomy}
              group={group}
              onOpen={onOpenTransaction}
              offset={offset}
              onOffset={onOffset}
              sort={sort}
              onSort={onSort}
              dense
              selectedTransactionId={selectedTransactionId}
              emptyState={emptyState}
            />
          ) : (
            <ScreenSkeleton title="이 날짜의 결제를 불러오는 중" variant="list" />
          )}
        </div>
      )}
    </div>
  )
}
