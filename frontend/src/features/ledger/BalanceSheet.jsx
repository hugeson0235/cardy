import { ArrowRight, CalendarDays, ChevronDown, ChevronRight } from "lucide-react"
import { dateLabel, formatNumber, money } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { EmptyState } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { SpendingTrendSvg } from "./SpendingTrendSvg.jsx"
import { buildAvailableCurrencyTotals } from "./ledger-utils.js"

/**
 * Find the net minor total for a given ISO currency code.
 */
export function sumFor(totals = [], currency) {
  return (totals ?? []).find((row) => row.currency === currency)?.net_minor ?? 0
}

/**
 * Format a period start–end range into readable Korean date text.
 */
export function periodLabel(period) {
  if (!period?.from) return "조회 기간 없음"
  const options = period.from.slice(0, 4) === period.to.slice(0, 4) ? {} : { year: "numeric" }
  return `${dateLabel(period.from, options)}–${dateLabel(period.to, options)}`
}

/**
 * Render one or more currency amounts in tabular numerals.
 */
export function MoneyLine({ totals = [], fallback = "KRW", className }) {
  return (
    <span className={cn("inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 tabular-nums", className)}>
      {totals.length ? (
        totals.map((row) => (
          <span key={row.currency} className="whitespace-nowrap">
            {money(row.net_minor, row.currency)}
          </span>
        ))
      ) : (
        <span className="whitespace-nowrap">{money(0, fallback)}</span>
      )}
    </span>
  )
}

/**
 * Collapsible disclosure listing non-active currencies for one-click switching.
 */
export function OtherCurrencies({ totals = [], currency, onSelect, align = "start" }) {
  const others = (totals ?? [])
    .map((entry) => (typeof entry === "string" ? { currency: entry, net_minor: 0 } : entry))
    .filter((entry) => entry?.currency && entry.currency !== currency)
  if (!others.length) return null

  return (
    <details className="group relative">
      <summary className="inline-flex min-h-[34px] cursor-pointer list-none items-center gap-1 rounded-[var(--radius-pill)] px-1 text-[13px] font-medium text-ink-secondary transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink">
        <span>다른 통화 {others.length}개</span>
        <ChevronDown
          size={14}
          strokeWidth={1.85}
          aria-hidden="true"
          className="transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180"
        />
      </summary>
      <ul
        className={cn(
          "mt-1.5 grid min-w-[180px] gap-0.5 rounded-[var(--radius-control)] border border-border bg-surface p-1 shadow-[var(--shadow-overlay)]",
          "sm:absolute sm:z-20 sm:top-full",
          align === "end" ? "sm:right-0" : "sm:left-0",
        )}
      >
        {others.map((row) => (
          <li key={row.currency}>
            <button
              type="button"
              onClick={() => onSelect(row.currency)}
              className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-pill)] px-2.5 py-2 text-left text-[13px] transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
            >
              <span className="text-ink-secondary">{row.currency}</span>
              <strong className="ml-auto tabular-nums font-semibold text-ink">
                {money(row.net_minor, row.currency)}
              </strong>
              <ChevronRight size={14} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * Primary Swiss balance sheet pairing monthly net spend KPI with the SVG spending trend.
 */
export function BalanceSheet({ data, currency, availableCurrencies, group, onDrill, onCurrency }) {
  if (!data?.period?.from) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="조회할 기간이 없어요"
        description="이미 지난 날짜가 포함된 월을 선택해 주세요."
      />
    )
  }

  const active = data.totals.find((entry) => entry.currency === currency)
  const previous = data.previous_totals.find((entry) => entry.currency === currency)
  const delta = (active?.net_minor ?? 0) - (previous?.net_minor ?? 0)
  const hasComparison = Boolean(data.comparison_period?.from && (active || previous))
  const comparisonScope = data.month === data.today?.slice(0, 7) ? "지난달 같은 기간" : "지난달"
  const showTrend = Boolean(active || previous)
  const currencyOptions = availableCurrencies?.length
    ? availableCurrencies
    : buildAvailableCurrencyTotals(data)
  const hasActions = data.total > 0 || currencyOptions.some((entry) => entry.currency !== currency)

  return (
    <section
      aria-labelledby="balance-heading"
      className={cn(
        "rounded-[var(--radius-panel)] border border-border bg-surface p-5 sm:p-7",
        showTrend
          ? "grid gap-5 min-[901px]:grid-cols-[minmax(290px,0.85fr)_1px_minmax(0,1.35fr)] min-[901px]:items-start min-[901px]:gap-7"
          : "grid grid-cols-1",
      )}
    >
      <div className="grid min-w-0 content-start justify-items-start">
        <h2
          id="balance-heading"
          tabIndex={-1}
          className="text-base font-semibold tracking-[-0.02em] text-ink-secondary outline-none"
        >
          {Number(data.month.slice(5, 7))}월 {group ? "공유 지출" : "카드 지출"}
        </h2>

        <strong className="mt-1.5 block tabular-nums text-[clamp(28px,3vw,38px)] leading-[1.12] font-bold tracking-[-0.035em] text-ink break-words">
          {money(active?.net_minor ?? 0, currency)}
        </strong>

        {hasComparison && (
          <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary break-keep">
            {comparisonScope}
            {delta === 0 ? (
              "과 같아요"
            ) : (
              <>
                보다{" "}
                <strong className={cn("font-semibold whitespace-nowrap", delta > 0 ? "text-negative" : "text-positive")}>
                  {money(Math.abs(delta), currency)}
                </strong>{" "}
                <span className={cn("font-medium", delta > 0 ? "text-negative" : "text-positive")}>
                  {delta > 0 ? "더 썼어요" : "덜 썼어요"}
                </span>
              </>
            )}
          </p>
        )}

        {!data.total && !hasComparison && (
          <p className="mt-2 text-[13px] text-ink-tertiary">
            이달의 {group ? "공유 " : ""}결제가 없어요.
          </p>
        )}

        {active?.estimated_count > 0 && (
          <p className="mt-1.5 text-[13px] text-ink-tertiary">
            잠정 순결제액 {formatNumber(active.estimated_count)}건 포함
          </p>
        )}

        {hasActions && (
          <div className="mt-5 flex w-full flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-3.5">
            {data.total > 0 && (
              <Button
                type="button"
                variant="link"
                size="sm"
                onClick={() => onDrill({}, { clearPeriod: true })}
                className="px-0"
              >
                <span>거래 내역 보기</span>
                <ArrowRight size={15} strokeWidth={1.85} aria-hidden="true" />
              </Button>
            )}
            <OtherCurrencies totals={currencyOptions} currency={currency} onSelect={onCurrency} />
          </div>
        )}
      </div>

      {showTrend && (
        <>
          <div aria-hidden="true" className="h-px bg-border min-[901px]:h-full min-[901px]:w-px" />
          <SpendingTrendSvg data={data} currency={currency} onDrill={onDrill} />
        </>
      )}
    </section>
  )
}
