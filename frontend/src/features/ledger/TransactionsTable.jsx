import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, CreditCard, Download, List } from "lucide-react"
import { dateLabel, formatNumber, money } from "../../core/client.js"
import {
  categoryDisplay,
  groupTransactionsByDate,
  shortCardLabel,
  shouldGroupTransactionsByDate,
  typeLabels,
} from "../../core/transaction-utils.js"
import { Button, buttonVariants } from "../../ui/Button.jsx"
import { EmptyState, ProfileAvatar } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { MoneyLine } from "./BalanceSheet.jsx"
import { ReviewStatusBadge } from "./RecentTransactions.jsx"
import { resolveOutOfRangeOffset } from "./ledger-utils.js"

function SortIcon({ direction }) {
  if (direction === "descending") return <ArrowDown size={14} strokeWidth={1.9} aria-hidden="true" />
  if (direction === "ascending") return <ArrowUp size={14} strokeWidth={1.9} aria-hidden="true" />
  return <ArrowUpDown size={14} strokeWidth={1.75} className="text-ink-tertiary" aria-hidden="true" />
}

function TransactionRowContent({ row, taxonomy, group, inlineDate }) {
  const ownerName = row.owner_display_name || row.owner_name
  const kindLabel = `${typeLabels[row.kind] ?? "카드 결제"}${row.status !== "approved" ? ` · ${typeLabels[row.status]}` : ""}`

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-center gap-2.5">
        {group ? (
          <ProfileAvatar name={ownerName} src={row.avatar_url} size="sm" />
        ) : (
          <span
            aria-hidden="true"
            className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
          >
            <CreditCard size={15} strokeWidth={1.8} />
          </span>
        )}
        <div className="min-w-0">
          <strong className="block truncate text-sm font-semibold text-ink">{row.merchant}</strong>
          <span className="mt-0.5 block truncate text-[13px] text-ink-tertiary">
            {inlineDate ? `${dateLabel(row.occurred_on, { weekday: "short" })} · ` : ""}
            {group ? `${ownerName} · ` : ""}
            {shortCardLabel(row)} · {kindLabel}
          </span>
        </div>
      </div>

      <div className="tabular-nums text-right whitespace-nowrap">
        <strong className="block text-sm font-semibold text-ink">{money(row.net_minor, row.currency)}</strong>
        {row.net_estimated && <span className="mt-0.5 block text-[13px] text-ink-tertiary">잠정</span>}
      </div>

      <div className="col-span-full flex flex-wrap items-center gap-2 pl-[42px] text-[13px] text-ink-secondary">
        <span>{categoryDisplay(row, taxonomy)}</span>
        <ReviewStatusBadge category={row.category} />
      </div>
    </div>
  )
}

/**
 * Semantic desktop transaction table with sortable headers, smart date grouping, and responsive stacked mobile rows.
 */
export function TransactionsTable({
  data,
  taxonomy,
  group,
  onOpen,
  offset = 0,
  onOffset,
  sort = "",
  onSort,
  emptyState,
  exportHref,
  selectedTransactionId,
  dense = false,
}) {
  const recoveryOffset = data ? resolveOutOfRangeOffset(data.total, data.limit, offset) : null
  if (recoveryOffset !== null) {
    return (
      <EmptyState
        icon={List}
        title="이 페이지의 거래가 바뀌었어요"
        description="현재 조건에 맞는 거래가 있는 페이지로 돌아갈 수 있어요."
        action={recoveryOffset === 0 ? "첫 페이지로 돌아가기" : "이전 거래 보기"}
        onAction={() => onOffset?.(recoveryOffset)}
      />
    )
  }

  if (!data?.total) {
    return (
      <EmptyState
        icon={List}
        {...(emptyState ?? {
          title: "해당 조건의 거래가 없어요",
          description: "조회 기간이나 필터를 변경해 보세요.",
        })}
      />
    )
  }

  const cellPadding = dense ? "px-2.5 py-2.5" : "px-4 py-3"
  const headPadding = dense ? "px-2.5 py-2" : "px-4 py-2.5"
  const groupedByDate = shouldGroupTransactionsByDate(sort)
  const dateGroups = groupedByDate ? groupTransactionsByDate(data.transactions) : null
  const dateAriaSort = sort === "" ? "descending" : sort === "oldest" ? "ascending" : "none"
  const amountAriaSort = sort === "amount_high" ? "descending" : sort === "amount_low" ? "ascending" : "none"

  const renderDesktopRow = (row, groupLabel = "") => {
    const ownerName = row.owner_display_name || row.owner_name
    const selected = selectedTransactionId === row.id
    const kindLine = `${typeLabels[row.kind] ?? "카드 결제"}${row.status !== "approved" ? ` · ${typeLabels[row.status]}` : ""}`
    const dateCell = groupedByDate ? (
      row.occurred_at ? (
        <>
          {groupLabel && <span className="sr-only">{groupLabel} </span>}
          {row.occurred_at.slice(0, 5)}
        </>
      ) : (
        dateLabel(row.occurred_on, { month: "numeric", day: "numeric" })
      )
    ) : (
      dateLabel(row.occurred_on, { weekday: "short" })
    )

    return (
      <tr
        key={row.id}
        data-selected={selected ? "true" : undefined}
        onClick={(event) => {
          if (event.target.closest("button")) return
          onOpen(row)
        }}
        className={cn(
          "cursor-pointer transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
          selected ? "bg-accent-soft" : "bg-surface hover:bg-hover",
        )}
      >
        <td className={cn(cellPadding, "align-middle tabular-nums text-[13px] text-ink-secondary whitespace-nowrap")}>
          {dateCell}
        </td>
        <td className={cn(cellPadding, "align-middle")}>
          <button
            type="button"
            data-ledger-row={row.id}
            aria-current={selected ? "true" : undefined}
            onClick={() => onOpen(row)}
            className="flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-pill)] text-left focus-visible:outline-2 focus-visible:outline-accent"
          >
            {!group && !dense && (
              <span
                aria-hidden="true"
                className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
              >
                <CreditCard size={15} strokeWidth={1.8} />
              </span>
            )}
            <span className="min-w-0">
              <strong className={cn("block truncate text-sm font-semibold text-ink", dense && "max-w-[132px]")}>
                {row.merchant}
              </strong>
              <span className="block truncate text-[13px] text-ink-tertiary">{kindLine}</span>
            </span>
          </button>
        </td>
        <td className={cn(cellPadding, "align-middle")}>
          <div className="flex min-w-0 items-center gap-2">
            {group && <ProfileAvatar name={ownerName} src={row.avatar_url} size="sm" />}
            <div className="min-w-0">
              {group && (
                <strong className={cn("block truncate text-sm font-medium text-ink", dense && "max-w-[96px]")}>
                  {ownerName}
                </strong>
              )}
              <span className={cn("block truncate text-[13px] text-ink-secondary", dense && "max-w-[110px]")}>
                {shortCardLabel(row)}
              </span>
            </div>
          </div>
        </td>
        <td className={cn(cellPadding, "align-middle")}>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="break-keep text-[13px] font-medium text-ink">{categoryDisplay(row, taxonomy)}</span>
            <ReviewStatusBadge category={row.category} />
          </div>
        </td>
        <td className={cn(cellPadding, "text-right align-middle tabular-nums whitespace-nowrap")}>
          <strong className="block text-sm font-semibold text-ink">{money(row.net_minor, row.currency)}</strong>
          {row.net_estimated && <span className="block text-[13px] text-ink-tertiary">잠정</span>}
        </td>
      </tr>
    )
  }

  const renderStackedGroup = (rows, key, headingDate) => (
    <div key={key}>
      {headingDate && (
        <h3 className="border-y border-border bg-surface-footer px-4 py-2 text-[13px] font-semibold text-ink-secondary">
          {dateLabel(headingDate, { weekday: "short" })}
        </h3>
      )}
      <ul className="divide-y divide-border">
        {rows.map((row) => {
          const selected = selectedTransactionId === row.id
          return (
            <li key={row.id}>
              <button
                type="button"
                data-ledger-row={row.id}
                aria-current={selected ? "true" : undefined}
                onClick={() => onOpen(row)}
                className={cn(
                  "block min-h-[56px] w-full px-4 py-3 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                  selected ? "bg-accent-soft" : "bg-surface hover:bg-hover",
                )}
              >
                <TransactionRowContent row={row} taxonomy={taxonomy} group={group} inlineDate={!groupedByDate} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )

  return (
    <section
      aria-label="거래 목록"
      className="overflow-hidden rounded-[var(--radius-panel)] border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
        <strong className="tabular-nums text-sm font-semibold text-ink">
          {formatNumber(data.total)}건의 거래
        </strong>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <MoneyLine totals={data.totals} className="text-sm font-semibold text-accent" />
          {exportHref && (
            <a
              download
              href={exportHref}
              aria-label="현재 필터로 CSV 내보내기"
              title="현재 필터로 CSV 내보내기"
              className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
            >
              <Download size={15} strokeWidth={1.85} aria-hidden="true" />
              <span>CSV</span>
            </a>
          )}
        </div>
      </div>

      <div className="hidden min-[761px]:block overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-border bg-subtle text-[13px] font-semibold text-ink-secondary">
            <tr>
              <th scope="col" aria-sort={dateAriaSort} className={cn(headPadding, "whitespace-nowrap")}>
                {onSort ? (
                  <button
                    type="button"
                    data-sort-column="date"
                    onClick={() => onSort(sort === "" ? "oldest" : "", "date")}
                    className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] py-0.5 text-[13px] font-semibold text-ink-secondary hover:text-ink"
                  >
                    <span>날짜</span>
                    <SortIcon direction={dateAriaSort} />
                  </button>
                ) : (
                  "날짜"
                )}
              </th>
              <th scope="col" className={headPadding}>
                가맹점
              </th>
              <th scope="col" className={headPadding}>
                {group ? "결제한 사람 · 카드" : "카드"}
              </th>
              <th scope="col" className={headPadding}>
                카테고리
              </th>
              <th scope="col" aria-sort={amountAriaSort} className={cn(headPadding, "text-right whitespace-nowrap")}>
                {onSort ? (
                  <button
                    type="button"
                    data-sort-column="amount"
                    onClick={() => onSort(sort === "amount_high" ? "amount_low" : "amount_high", "amount")}
                    className="ml-auto inline-flex items-center gap-1 rounded-[var(--radius-pill)] py-0.5 text-[13px] font-semibold text-ink-secondary hover:text-ink"
                  >
                    <span>순결제액</span>
                    <SortIcon direction={amountAriaSort} />
                  </button>
                ) : (
                  "순결제액"
                )}
              </th>
            </tr>
          </thead>
          {groupedByDate ? (
            dateGroups.map(({ date, rows }) => {
              const groupLabel = dateLabel(date, { weekday: "short" })
              return (
                <tbody key={`${date}-${rows[0].id}`} className="divide-y divide-border">
                  <tr className="bg-surface-footer">
                    <th
                      colSpan={5}
                      scope="rowgroup"
                      className={cn(
                        dense ? "px-2.5 py-2" : "px-4 py-2",
                        "text-left text-[13px] font-semibold text-ink-secondary",
                      )}
                    >
                      {groupLabel}
                    </th>
                  </tr>
                  {rows.map((row) => renderDesktopRow(row, groupLabel))}
                </tbody>
              )
            })
          ) : (
            <tbody className="divide-y divide-border">{data.transactions.map((row) => renderDesktopRow(row))}</tbody>
          )}
        </table>
      </div>

      <div className="min-[761px]:hidden">
        {groupedByDate
          ? dateGroups.map(({ date, rows }) => renderStackedGroup(rows, `${date}-${rows[0].id}`, date))
          : renderStackedGroup(data.transactions, "flat", null)}
      </div>

      {data.total > data.limit && (
        <div className="flex items-center justify-center gap-3 border-t border-border bg-surface-footer px-4 py-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!offset}
            onClick={() => onOffset(Math.max(0, offset - data.limit))}
          >
            <ChevronLeft size={15} strokeWidth={1.85} aria-hidden="true" />
            <span>이전</span>
          </Button>
          <span className="tabular-nums text-[13px] text-ink-secondary">
            {formatNumber(offset + 1)}–{formatNumber(Math.min(data.total, offset + data.limit))}건
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={offset + data.limit >= data.total}
            onClick={() => onOffset(offset + data.limit)}
          >
            <span>다음</span>
            <ChevronRight size={15} strokeWidth={1.85} aria-hidden="true" />
          </Button>
        </div>
      )}
    </section>
  )
}
