import { cn } from "./cn.js"

/**
 * Connected Swiss segmented view/mode switcher using button pressed semantics.
 */
export function SegmentedControl({
  label,
  value,
  options = [],
  onChange,
  layout = "inline",
  className,
}) {
  const isGrid = layout === "grid"
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        isGrid
          ? "grid w-full grid-cols-3 items-stretch gap-1 rounded-[var(--radius-control)] border border-border bg-subtle p-1"
          : "inline-flex max-w-full items-center gap-1 rounded-[var(--radius-control)] border border-border bg-subtle p-1",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.id === value
        const hasCount = typeof option.count === "number"
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange?.(option.id)}
            className={cn(
              isGrid
                ? "flex min-h-[38px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-[var(--radius-pill)] border px-1.5 py-2 text-center text-[13px] leading-snug whitespace-normal break-keep transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] xl:flex-row xl:gap-1.5 xl:px-3 xl:py-1.5"
                : "inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-[var(--radius-pill)] border px-3 text-[13px] whitespace-nowrap transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              active
                ? "border-border bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                : "border-transparent bg-transparent font-medium text-ink-secondary hover:text-ink",
            )}
          >
            <span>{option.label}</span>
            {hasCount && (
              <span
                className={cn(
                  "tabular-nums text-[13px]",
                  active ? "text-accent" : "text-ink-tertiary",
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
