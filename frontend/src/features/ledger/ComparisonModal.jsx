import { ChevronRight } from "lucide-react"
import { money } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { periodLabel } from "./BalanceSheet.jsx"

/**
 * Period comparison modal allowing one-click drill-down into current or prior month category transactions.
 */
export function ComparisonModal({ open = true, comparison, data, taxonomy, onClose, onDrill }) {
  if (!open || !comparison || !data) return null

  const categoryTitle = taxonomy.major[comparison.major_id] || "미분류"
  const periods = [
    { name: "이번 기간", period: data.period, net: comparison.current_minor },
    { name: "지난 기간", period: data.comparison_period, net: comparison.previous_minor },
  ]

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose?.()
      }}
      title={`${categoryTitle} 지출 비교`}
    >
      <div className="grid gap-2.5">
        {periods.map(({ name, period, net }) => (
          <div
            key={name}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-[var(--radius-control)] border border-border bg-subtle/60 px-4 py-3"
          >
            <strong className="col-span-full text-[13px] font-medium text-ink-secondary">
              {name} · {periodLabel(period)}
            </strong>
            <span className="tabular-nums text-lg font-bold tracking-[-0.02em] text-ink">
              {money(net, comparison.currency)}
            </span>
            {period?.from && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label={`${name} ${periodLabel(period)} 거래 보기`}
                onClick={() => onDrill(period)}
              >
                <span>거래 보기</span>
                <ChevronRight size={14} strokeWidth={1.85} aria-hidden="true" />
              </Button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}
