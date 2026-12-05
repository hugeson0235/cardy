import { useRef, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react"
import { Popover } from "radix-ui"
import { currentMonth, monthLabel, shiftMonth } from "../core/client.js"
import { cn } from "./cn.js"
import { canStepYear, formatMonth, monthGrid, parseMonth } from "./month-stepper-utils.js"

/**
 * Cross-browser month stepper pairing prev/next controls with a Radix Popover year/month grid.
 */
export function MonthStepper({ month, onChange, className }) {
  const [fallbackMonth] = useState(() => currentMonth())
  const parsed = parseMonth(month, fallbackMonth)
  const normalized = formatMonth(parsed.year, parsed.monthNumber)
  const [open, setOpen] = useState(false)
  const [displayYear, setDisplayYear] = useState(parsed.year)
  const cellRefs = useRef([])

  const atMin = normalized === "0001-01"
  const atMax = normalized === "9999-12"
  const label = monthLabel(normalized)
  const months = monthGrid(displayYear)

  const handleOpenChange = (nextOpen) => {
    if (nextOpen) {
      setDisplayYear(parsed.year)
    }
    setOpen(nextOpen)
  }

  const handleGridKeyDown = (index, event) => {
    const stepMap = {
      ArrowRight: 1,
      ArrowLeft: -1,
      ArrowDown: 3,
      ArrowUp: -3,
    }
    if (event.key === "Home") {
      event.preventDefault()
      cellRefs.current[0]?.focus()
      return
    }
    if (event.key === "End") {
      event.preventDefault()
      cellRefs.current[11]?.focus()
      return
    }
    const delta = stepMap[event.key]
    if (!delta) return
    event.preventDefault()
    const target = index + delta
    if (target >= 0 && target < 12) {
      cellRefs.current[target]?.focus()
      return
    }
    if (target < 0 && canStepYear(displayYear, -1)) {
      setDisplayYear((year) => year - 1)
      cellRefs.current[(target + 12) % 12]?.focus()
    } else if (target >= 12 && canStepYear(displayYear, 1)) {
      setDisplayYear((year) => year + 1)
      cellRefs.current[target % 12]?.focus()
    }
  }

  return (
    <div
      role="group"
      aria-label="조회 월"
      className={cn(
        "inline-flex h-10 items-center rounded-[var(--radius-control)] border border-border-strong bg-surface text-ink",
        className,
      )}
    >
      <button
        type="button"
        data-icon-button=""
        aria-label="이전 달"
        disabled={atMin}
        onClick={() => onChange?.(shiftMonth(normalized, -1))}
        className="inline-grid h-9 w-8 place-items-center rounded-l-[var(--radius-control)] text-ink-secondary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronLeft size={16} strokeWidth={1.85} aria-hidden="true" />
      </button>

      <Popover.Root open={open} onOpenChange={handleOpenChange}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`조회 월 선택, 현재 ${label}`}
            className="inline-flex h-9 items-center gap-1.5 px-2.5 text-[13px] font-semibold text-ink whitespace-nowrap transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
          >
            <CalendarDays size={15} strokeWidth={1.8} className="text-accent" aria-hidden="true" />
            <span className="tabular-nums">{label}</span>
          </button>
        </Popover.Trigger>

        <Popover.Portal>
          <Popover.Content
            aria-label="조회 월 선택"
            sideOffset={6}
            align="center"
            collisionPadding={12}
            className="z-50 w-[256px] max-w-[calc(100vw-24px)] rounded-[var(--radius-panel)] border border-border bg-surface p-3 text-ink shadow-[var(--shadow-overlay)] outline-none"
          >
            <div className="mb-2.5 flex items-center justify-between border-b border-border pb-2">
              <button
                type="button"
                data-icon-button=""
                aria-label="이전 연도"
                disabled={!canStepYear(displayYear, -1)}
                onClick={() => setDisplayYear((year) => year - 1)}
                className="inline-grid h-8 w-8 place-items-center rounded-[var(--radius-control)] text-ink-secondary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
              >
                <ChevronLeft size={16} strokeWidth={1.85} aria-hidden="true" />
              </button>
              <span className="tabular-nums text-sm font-semibold text-ink">
                {String(displayYear).padStart(4, "0")}년
              </span>
              <button
                type="button"
                data-icon-button=""
                aria-label="다음 연도"
                disabled={!canStepYear(displayYear, 1)}
                onClick={() => setDisplayYear((year) => year + 1)}
                className="inline-grid h-8 w-8 place-items-center rounded-[var(--radius-control)] text-ink-secondary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
              >
                <ChevronRight size={16} strokeWidth={1.85} aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={`${displayYear}년 월 목록`}>
              {months.map((item, index) => {
                const selected = item.value === normalized
                return (
                  <button
                    key={item.number}
                    ref={(node) => {
                      cellRefs.current[index] = node
                    }}
                    type="button"
                    aria-pressed={selected}
                    onKeyDown={(event) => handleGridKeyDown(index, event)}
                    onClick={() => {
                      onChange?.(item.value)
                      setOpen(false)
                    }}
                    className={cn(
                      "tabular-nums inline-flex h-9 items-center justify-center rounded-[var(--radius-pill)] border text-[13px] transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                      selected
                        ? "border-accent bg-accent font-semibold text-white"
                        : "border-transparent bg-transparent font-medium text-ink-secondary hover:bg-hover hover:text-ink",
                    )}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      <button
        type="button"
        data-icon-button=""
        aria-label="다음 달"
        disabled={atMax}
        onClick={() => onChange?.(shiftMonth(normalized, 1))}
        className="inline-grid h-9 w-8 place-items-center rounded-r-[var(--radius-control)] text-ink-secondary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-40"
      >
        <ChevronRight size={16} strokeWidth={1.85} aria-hidden="true" />
      </button>
    </div>
  )
}
