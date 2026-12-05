import { cn } from "./cn.js"

/**
 * Connected Swiss segmented view/mode switcher using button pressed semantics.
 */
export function SegmentedControl({ label, value, options = [], onChange, className }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-[var(--radius-control)] border border-border bg-subtle p-1",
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
              "inline-flex min-h-[32px] items-center justify-center rounded-[var(--radius-pill)] border px-3 text-[13px] whitespace-nowrap transition-[background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
              active
                ? "border-border bg-surface font-semibold text-ink shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
                : "border-transparent bg-transparent font-medium text-ink-secondary hover:text-ink",
            )}
          >
            <span>{option.label}</span>
            {hasCount && (
              <span
                className={cn(
                  "ml-1.5 tabular-nums text-[13px]",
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
