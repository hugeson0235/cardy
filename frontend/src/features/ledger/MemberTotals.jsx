import { ChevronRight } from "lucide-react"
import { Button } from "../../ui/Button.jsx"
import { ProfileAvatar } from "../../ui/Feedback.jsx"
import { MoneyLine } from "./BalanceSheet.jsx"

/**
 * Format a group member display label with ` · 나` suffix for the current viewer.
 */
export function memberName(member, viewerId) {
  if (!member) return "구성원"
  return `${member.display_name || member.name}${member.id === viewerId ? " · 나" : ""}`
}

/**
 * Group member monthly net spending list with click-to-focus filtering.
 */
export function MemberTotals({ members = [], viewerId, active, onMember, onClear }) {
  const visibleMembers = active ? members.filter((member) => String(member.id) === active) : members
  const canClear = Boolean(active && visibleMembers.some((member) => member.totals.length > 0))

  return (
    <section
      aria-labelledby="monthly-members-heading"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="monthly-members-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
          멤버별 월간 순결제액
        </h2>
        {canClear && (
          <Button type="button" variant="link" size="sm" onClick={onClear} className="px-0">
            모든 멤버 보기
          </Button>
        )}
      </div>

      <ul className="mt-3 divide-y divide-border">
        {visibleMembers.map((member) => (
          <li key={member.id}>
            <button
              type="button"
              onClick={() => onMember(member.id)}
              className="-mx-2 grid w-[calc(100%+16px)] grid-cols-[28px_minmax(0,1fr)_auto_16px] items-center gap-2.5 rounded-[var(--radius-control)] px-2 py-2.5 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
            >
              <ProfileAvatar name={member.display_name || member.name} src={member.avatar_url} size="sm" />
              <strong className="min-w-0 truncate text-sm font-medium text-ink">
                {memberName(member, viewerId)}
              </strong>
              {member.totals.length ? (
                <MoneyLine totals={member.totals} className="justify-end text-sm font-semibold text-ink" />
              ) : (
                <span className="text-[13px] text-ink-tertiary">공유 거래 없음</span>
              )}
              <ChevronRight size={16} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
