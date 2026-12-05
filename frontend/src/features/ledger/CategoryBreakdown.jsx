import { useId, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { money } from "../../core/client.js"
import { buildAllCategoryChanges, buildCategoryBreakdown } from "../../core/transaction-utils.js"
import { ProfileAvatar } from "../../ui/Feedback.jsx"
import { cn } from "../../ui/cn.js"
import { memberName } from "./MemberTotals.jsx"

function formatSignedDelta(deltaMinor, currency) {
  if (deltaMinor === 0) return money(0, currency)
  return `${deltaMinor > 0 ? "+" : "-"}${money(Math.abs(deltaMinor), currency)}`
}

/**
 * Major/minor category breakdown with inline month-over-month deltas and full category comparison list.
 */
export function CategoryBreakdown({ data, taxonomy, currency, onDrill, onCompare, viewerId }) {
  const changesId = useId()
  const { items, total, allPositive } = buildCategoryBreakdown(data, currency)
  const allChanges = buildAllCategoryChanges(data, currency)

  const [expanded, setExpanded] = useState({})
  const [showAll, setShowAll] = useState(false)
  const [showChanges, setShowChanges] = useState(() => items.length === 0 && allChanges.length > 0)

  const displayPercent = (value) =>
    total !== 0 ? `${((value / total) * 100).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%` : "—"

  const comparisonLabel = data?.comparison_period?.from
    ? data.month === data.today?.slice(0, 7)
      ? "전월 동기간 대비"
      : "전월 대비"
    : ""
  const headerMeta = [currency !== "KRW" ? currency : "", items.length > 3 ? "상위 3개" : "", comparisonLabel]
    .filter(Boolean)
    .join(" · ")

  return (
    <section
      aria-labelledby="breakdown-heading"
      className="rounded-[var(--radius-panel)] border border-border bg-surface p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="breakdown-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
          카테고리별 지출
        </h2>
        {headerMeta && <span className="text-[13px] text-ink-tertiary">{headerMeta}</span>}
      </div>

      {items.length === 0 ? (
        <p className="py-5 text-sm text-ink-tertiary">이 통화로 결제한 내역이 없어요.</p>
      ) : (
        <>
          {!allPositive && (
            <p className="mt-2 text-[13px] text-ink-tertiary">
              {total === 0
                ? "전체 순결제액이 0원이어서 비중은 표시하지 않아요."
                : "취소·환급이 있으면 지출 비중이 음수이거나 100%를 넘을 수 있어요."}
            </p>
          )}

          <ul id="monthly-categories" className="mt-3 divide-y divide-border">
            {(showAll ? items : items.slice(0, 3)).map((item, index) => {
              const label = taxonomy.major[item.key] || (item.key === "unclassified" ? "미분류" : item.key)
              const members = item.members
                .map(({ member_id, amount }) => {
                  const found = data.members?.find((member) => member.id === member_id)
                  return { id: member_id, name: found?.name || "구성원", ...found, amount }
                })
                .sort((a, b) => b.amount - a.amount)
              const expandable = item.expenses.length > 0 || members.length > 0
              const isExpanded = Boolean(expanded[item.key])
              const barPercent = total > 0 ? Math.max(0, Math.min(100, (item.amount / total) * 100)) : 0

              return (
                <li key={item.key} className="py-1 first:pt-0 last:pb-0">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onDrill({ major_id: item.key, currency })}
                      className="-mx-2 grid w-[calc(100%+8px)] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1.5 rounded-[var(--radius-control)] px-2 py-2 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                    >
                      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="truncate text-sm font-semibold text-ink">{label}</span>
                        {item.delta_minor !== null && data?.comparison_period?.from && (
                          <span
                            className={cn(
                              "tabular-nums text-[13px] font-medium whitespace-nowrap",
                              item.delta_minor > 0
                                ? "text-negative"
                                : item.delta_minor < 0
                                  ? "text-positive"
                                  : "text-ink-tertiary",
                            )}
                          >
                            {formatSignedDelta(item.delta_minor, currency)}
                          </span>
                        )}
                      </span>

                      <span className="tabular-nums text-sm font-semibold text-ink whitespace-nowrap">
                        {money(item.amount, currency)}
                      </span>
                      <span className="min-w-[44px] text-right tabular-nums text-[13px] text-ink-tertiary whitespace-nowrap">
                        {displayPercent(item.amount)}
                      </span>

                      {allPositive && (
                        <span
                          aria-hidden="true"
                          className="col-span-full h-1 w-full overflow-hidden rounded-full bg-subtle"
                        >
                          <span
                            className={cn(
                              "block h-full rounded-full",
                              index === 0 ? "bg-accent" : "bg-ink-tertiary/65",
                            )}
                            style={{ width: `${barPercent}%` }}
                          />
                        </span>
                      )}
                    </button>

                    {expandable ? (
                      <button
                        type="button"
                        data-icon-button=""
                        aria-label={`${label} ${members.length ? "멤버별 금액" : "소분류"} ${isExpanded ? "닫기" : "열기"}`}
                        aria-expanded={isExpanded}
                        onClick={() => setExpanded((prev) => ({ ...prev, [item.key]: !prev[item.key] }))}
                        className="inline-grid h-9 w-9 place-items-center rounded-[var(--radius-control)] text-ink-tertiary transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink"
                      >
                        <ChevronDown
                          size={16}
                          strokeWidth={1.85}
                          aria-hidden="true"
                          className={cn(
                            "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                            isExpanded && "rotate-180",
                          )}
                        />
                      </button>
                    ) : (
                      <span className="w-9" aria-hidden="true" />
                    )}
                  </div>

                  {isExpanded && members.length > 0 && (
                    <div className="my-1 ml-3 border-l-2 border-accent/25 pl-3">
                      <span className="block py-1 text-[13px] font-medium text-ink-tertiary">멤버별 금액</span>
                      <ul className="grid gap-0.5">
                        {members.map((member) => (
                          <li key={member.id}>
                            <button
                              type="button"
                              onClick={() => onDrill({ major_id: item.key, member_id: member.id, currency })}
                              className="grid w-full grid-cols-[24px_minmax(0,1fr)_auto_15px] items-center gap-2 rounded-[var(--radius-pill)] px-2 py-1.5 text-left text-[13px] transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                            >
                              <ProfileAvatar name={member.display_name || member.name} src={member.avatar_url} size="sm" />
                              <strong className="truncate font-medium text-ink">{memberName(member, viewerId)}</strong>
                              <span className="tabular-nums font-medium text-ink whitespace-nowrap">
                                {money(member.amount, currency)}
                              </span>
                              <ChevronRight size={15} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {isExpanded && item.expenses.length > 0 && (
                    <ul className="mb-1.5 ml-3 border-l border-border pl-3">
                      {item.expenses.map((entry) => {
                        const child = entry.id === "unspecified" ? "소분류 미지정" : taxonomy.minor[entry.id] ?? entry.id
                        return (
                          <li key={entry.id}>
                            <button
                              type="button"
                              onClick={() => onDrill({ major_id: item.key, minor_id: entry.id, currency })}
                              className="grid w-full grid-cols-[minmax(0,1fr)_auto_44px] items-center gap-2 rounded-[var(--radius-pill)] px-2 py-1.5 text-left text-[13px] transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                            >
                              <span className="truncate text-ink-secondary">{child}</span>
                              <span className="tabular-nums font-medium text-ink whitespace-nowrap">
                                {money(entry.amount, currency)}
                              </span>
                              <span className="text-right tabular-nums text-[13px] text-ink-tertiary whitespace-nowrap">
                                {displayPercent(entry.amount)}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}

      {(items.length > 3 || allChanges.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          {items.length > 3 ? (
            <button
              type="button"
              aria-expanded={showAll}
              aria-controls="monthly-categories"
              onClick={() => setShowAll((prev) => !prev)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[var(--radius-pill)] px-1 text-[13px] font-semibold text-accent transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
            >
              <span>{showAll ? "상위 3개만 보기" : `카테고리 전체 ${items.length}개 보기`}</span>
              <ChevronDown
                size={15}
                strokeWidth={1.85}
                aria-hidden="true"
                className={cn(
                  "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                  showAll && "rotate-180",
                )}
              />
            </button>
          ) : (
            <span />
          )}

          {allChanges.length > 0 && (
            <button
              type="button"
              aria-expanded={showChanges}
              aria-controls={changesId}
              onClick={() => setShowChanges((prev) => !prev)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-[var(--radius-pill)] px-1 text-[13px] font-semibold text-ink-secondary transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink"
            >
              <span>전월 대비 변동 항목 전체 비교</span>
              <span className="tabular-nums text-accent">{allChanges.length}</span>
              <ChevronRight
                size={14}
                strokeWidth={1.85}
                aria-hidden="true"
                className={cn(
                  "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                  showChanges && "rotate-90",
                )}
              />
            </button>
          )}
        </div>
      )}

      {allChanges.length > 0 && (
        <div id={changesId} hidden={!showChanges} className="mt-2 border-t border-border pt-2">
          {showChanges && (
            <ul className="divide-y divide-border">
              {allChanges.map((entry) => {
                const label = taxonomy.major[entry.major_id] ?? (entry.major_id || "미분류")
                return (
                  <li key={entry.major_id ?? "unclassified"}>
                    <button
                      type="button"
                      onClick={() => onCompare(entry)}
                      className="-mx-2 grid w-[calc(100%+16px)] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-[var(--radius-control)] px-2 py-2.5 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                    >
                      <span className="min-w-0">
                        <strong className="block truncate text-sm font-semibold text-ink">{label}</strong>
                        <span className="block tabular-nums text-[13px] text-ink-tertiary">
                          이번 {money(entry.current_minor, currency)} · 지난 {money(entry.previous_minor, currency)}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "tabular-nums text-[13px] font-semibold whitespace-nowrap",
                          entry.delta_minor > 0 ? "text-negative" : "text-positive",
                        )}
                      >
                        {formatSignedDelta(entry.delta_minor, currency)}
                      </span>
                      <ChevronRight size={15} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
