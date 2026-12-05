import { cn } from "./cn.js"

const brandSizes = {
  sm: {
    box: "h-6 w-6 rounded-[6px]",
    icon: 14,
    text: "text-[15px]",
    gap: "gap-2",
  },
  default: {
    box: "h-7 w-7 rounded-[7px]",
    icon: 16,
    text: "text-[17px]",
    gap: "gap-2.5",
  },
  lg: {
    box: "h-8 w-8 rounded-[8px]",
    icon: 18,
    text: "text-[19px]",
    gap: "gap-2.5",
  },
}

/**
 * Architectural geometric ledger emblem and CardNote wordmark.
 */
export function Brand({ light = false, size = "default", className }) {
  const scale = brandSizes[size] ?? brandSizes.default
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap select-none", scale.gap, className)}>
      <span
        aria-hidden="true"
        className={cn(
          "inline-grid place-items-center shrink-0",
          scale.box,
          light ? "bg-white text-accent" : "bg-accent text-white",
        )}
      >
        <svg
          width={scale.icon}
          height={scale.icon}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
        >
          <rect x="3" y="4" width="14" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
          <line x1="7.5" y1="4" x2="7.5" y2="16" stroke="currentColor" strokeWidth="1.6" />
          <line x1="10.5" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="10.5" y1="11.5" x2="14" y2="11.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </span>
      <strong
        className={cn(
          "font-bold tracking-[-0.03em] leading-none",
          scale.text,
          light ? "text-white" : "text-ink",
        )}
      >
        CardNote
      </strong>
    </span>
  )
}
