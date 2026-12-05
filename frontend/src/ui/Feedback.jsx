import { createElement, isValidElement, useState } from "react"
import { AlertCircle, ArrowUpRight, X } from "lucide-react"
import { Button } from "./Button.jsx"
import { cn } from "./cn.js"

const avatarSizes = {
  sm: "h-7 w-7 text-[13px]",
  md: "h-[34px] w-[34px] text-sm",
  lg: "h-12 w-12 text-base",
}

/**
 * Circular avatar showing user image with automatic fallback to monogram when broken or changed.
 */
export function ProfileAvatar({ name, src, size = "md", className }) {
  const [brokenSource, setBrokenSource] = useState("")
  const initial = Array.from(name || "?")[0]?.toUpperCase() ?? "?"
  const showImage = Boolean(src) && brokenSource !== src

  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-accent-soft font-semibold text-accent select-none",
        avatarSizes[size] ?? avatarSizes.md,
        className,
      )}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          className="block h-full w-full object-cover"
          onError={() => setBrokenSource(src)}
        />
      ) : (
        initial
      )}
    </span>
  )
}

const badgeTones = {
  neutral: "border-border bg-subtle text-ink-secondary",
  positive: "border-[#A7F3D0] bg-positive-soft text-positive",
  negative: "border-[#FECACA] bg-negative-soft text-negative",
  warning: "border-warning-border bg-warning-soft text-warning",
}

/**
 * Semantic inline status marker reserved for verification, delta, and review states.
 */
export function StatusBadge({ tone = "neutral", children, className }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[var(--radius-pill)] border px-2 py-0.5 text-[12px] leading-tight font-medium whitespace-nowrap",
        badgeTones[tone] ?? badgeTones.neutral,
        className,
      )}
    >
      {children}
    </span>
  )
}

/**
 * Centered Swiss empty-state panel with optional icon and recovery action.
 */
export function EmptyState({ icon, title, description, action, onAction, className }) {
  const renderedIcon = isValidElement(icon)
    ? icon
    : icon
      ? createElement(icon, { size: 22, strokeWidth: 1.75, "aria-hidden": true })
      : null

  return (
    <div
      className={cn(
        "flex min-h-[210px] flex-col items-center justify-center gap-2.5 rounded-[var(--radius-panel)] border border-border bg-surface px-6 py-10 text-center",
        className,
      )}
    >
      {renderedIcon && (
        <span
          aria-hidden="true"
          className="mb-1 inline-grid h-11 w-11 place-items-center rounded-[var(--radius-control)] border border-border bg-subtle text-accent"
        >
          {renderedIcon}
        </span>
      )}
      <strong className="text-base font-semibold tracking-[-0.02em] text-ink">{title}</strong>
      {description && (
        <p className="max-w-[38ch] text-sm leading-relaxed text-ink-secondary">{description}</p>
      )}
      {action &&
        (isValidElement(action) ? (
          <div className="mt-1">{action}</div>
        ) : (
          <Button type="button" variant="secondary" size="sm" onClick={onAction} className="mt-1">
            <span>{action}</span>
            <ArrowUpRight size={14} strokeWidth={1.85} aria-hidden="true" />
          </Button>
        ))}
    </div>
  )
}

/**
 * Accessible alert panel for failed loads with optional retry action.
 */
export function ErrorState({ message, retry, className }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex min-h-[190px] flex-col items-center justify-center gap-3 rounded-[var(--radius-panel)] border border-[#FECACA] bg-surface px-6 py-9 text-center",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="inline-grid h-10 w-10 place-items-center rounded-[var(--radius-control)] bg-negative-soft text-negative"
      >
        <AlertCircle size={20} strokeWidth={1.85} />
      </span>
      <strong className="max-w-[44ch] text-sm leading-relaxed font-semibold text-ink break-words">
        {message}
      </strong>
      {retry && (
        <Button type="button" variant="secondary" size="sm" onClick={retry}>
          다시 시도
        </Button>
      )}
    </div>
  )
}

/**
 * Accessible loading skeleton placeholder matching Swiss panel proportions.
 */
export function ScreenSkeleton({ title = "장부를 불러오는 중", variant = "default", className }) {
  return (
    <div
      role="status"
      aria-label={title}
      className={cn("grid gap-4", className)}
    >
      <span className="sr-only">{title}</span>
      {variant === "compact" ? (
        <div className="h-32 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle" />
      ) : variant === "list" ? (
        <>
          <div className="h-14 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle" />
          <div className="h-64 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle" />
        </>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="h-48 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle md:col-span-2" />
          <div className="h-44 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle" />
          <div className="h-44 animate-pulse rounded-[var(--radius-panel)] border border-border bg-subtle" />
        </div>
      )}
    </div>
  )
}

/**
 * Dismissible status notice bar rendered inside the workspace live region.
 */
export function InlineNotice({ message, onDismiss, className }) {
  if (!message) return null
  return (
    <div
      className={cn(
        "mb-4 flex max-w-[560px] items-center justify-between gap-3 rounded-[var(--radius-control)] border border-[#C7D7EA] bg-accent-soft px-3.5 py-2 text-sm font-medium text-accent break-words",
        className,
      )}
    >
      <span className="min-w-0 flex-1">{message}</span>
      {onDismiss && (
        <button
          type="button"
          data-icon-button=""
          aria-label="알림 닫기"
          onClick={onDismiss}
          className="-mr-1 inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-pill)] text-accent transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-surface"
        >
          <X size={16} strokeWidth={1.85} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
