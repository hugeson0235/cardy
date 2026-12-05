import { CreditCard } from "lucide-react"
import { dateLabel, money } from "../../core/client.js"
import { categoryDisplay, shortCardLabel, typeLabels } from "../../core/transaction-utils.js"
import { ProfileAvatar, StatusBadge } from "../../ui/Feedback.jsx"

/**
 * Semantic inline review indicator shown only when a transaction needs user confirmation.
 */
export function ReviewStatusBadge({ category }) {
  if (category?.needs_review || category?.state === "review") {
    return <StatusBadge tone="warning">검토 필요</StatusBadge>
  }
  return null
}

/**
 * Compact panel showing up to four recent transactions opening the inspector drawer.
 */
export function RecentTransactions({ rows = [], taxonomy, group, onOpen }) {
  const recentRows = (rows ?? []).slice(0, 4)

  return (
    <section
      aria-labelledby="recent-heading"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
    >
      <h2 id="recent-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
        최근 거래
      </h2>

      {recentRows.length ? (
        <ul className="mt-3 divide-y divide-border">
          {recentRows.map((row) => {
            const ownerName = row.owner_display_name || row.owner_name
            const metaLine = `${dateLabel(row.occurred_on)} · ${
              group ? ownerName : categoryDisplay(row, taxonomy)
            } · ${shortCardLabel(row)}`

            return (
              <li key={row.id}>
                <button
                  type="button"
                  data-ledger-row={row.id}
                  onClick={() => onOpen(row)}
                  className="-mx-2 grid w-[calc(100%+16px)] grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                >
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

                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <strong className="truncate text-sm font-semibold text-ink">{row.merchant}</strong>
                      <ReviewStatusBadge category={row.category} />
                    </span>
                    <span className="mt-0.5 block truncate text-[13px] text-ink-tertiary">{metaLine}</span>
                  </span>

                  <span className="tabular-nums text-right whitespace-nowrap">
                    <strong className="block text-sm font-semibold text-ink">
                      {money(row.net_minor, row.currency)}
                    </strong>
                    {row.status !== "approved" && (
                      <span className="mt-0.5 block text-[13px] text-ink-tertiary">
                        {typeLabels[row.status] ?? row.status}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="mt-3 text-[13px] text-ink-tertiary">이 기간의 거래가 없어요.</p>
      )}
    </section>
  )
}
