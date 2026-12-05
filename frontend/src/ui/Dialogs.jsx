import { useEffect, useLayoutEffect, useRef } from "react"
import { X } from "lucide-react"
import { Dialog } from "radix-ui"
import { cn } from "./cn.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

function guardBusyDismiss(busy, event) {
  if (busy) {
    event.preventDefault()
  }
}

function useDialogFocusReturn(open, onCloseAutoFocus) {
  const triggerRef = useRef(null)
  const wasOpenRef = useRef(false)

  useIsomorphicLayoutEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    if (!wasOpen && open && typeof document !== "undefined") {
      const active = document.activeElement
      triggerRef.current =
        active && active !== document.body && typeof active.focus === "function" ? active : null
    }
  }, [open])

  return (event) => {
    if (onCloseAutoFocus) {
      onCloseAutoFocus(event)
      triggerRef.current = null
      return
    }
    const target = triggerRef.current
    triggerRef.current = null
    if (!event.defaultPrevented && target && target.isConnected) {
      event.preventDefault()
      target.focus()
    }
  }
}

/**
 * Accessible centered Swiss modal built on Radix Dialog with busy close-guard and focus return.
 */
export function Modal({
  open,
  onOpenChange,
  onCloseAutoFocus,
  title,
  description,
  busy = false,
  className,
  children,
}) {
  const handleCloseAutoFocus = useDialogFocusReturn(open, onCloseAutoFocus)
  const handleOpenChange = (nextOpen) => {
    if (busy && !nextOpen) return
    onOpenChange?.(nextOpen)
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/35 backdrop-blur-[1px] transition-opacity duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]" />
        <Dialog.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={handleCloseAutoFocus}
          onEscapeKeyDown={(event) => guardBusyDismiss(busy, event)}
          onPointerDownOutside={(event) => guardBusyDismiss(busy, event)}
          onInteractOutside={(event) => guardBusyDismiss(busy, event)}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[88dvh] w-[min(510px,calc(100vw-24px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto overscroll-contain rounded-[var(--radius-panel)] border border-border bg-surface p-5 text-ink shadow-[var(--shadow-overlay)] outline-none sm:p-6",
            className,
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base font-semibold tracking-[-0.02em] text-ink break-words">
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close
              type="button"
              disabled={busy}
              data-icon-button=""
              aria-label="닫기"
              onClick={(event) => guardBusyDismiss(busy, event)}
              className="-mt-1 -mr-1 inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-control)] text-ink-tertiary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
            >
              <X size={18} strokeWidth={1.85} aria-hidden="true" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/**
 * Accessible slide-over right drawer (>= 768px) / bottom sheet (< 768px) with sticky header & footer.
 */
export function Drawer({
  open,
  onOpenChange,
  onCloseAutoFocus,
  title,
  description,
  headerExtra,
  footer,
  busy = false,
  className,
  children,
}) {
  const handleCloseAutoFocus = useDialogFocusReturn(open, onCloseAutoFocus)
  const handleOpenChange = (nextOpen) => {
    if (busy && !nextOpen) return
    onOpenChange?.(nextOpen)
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-ink/30 backdrop-blur-[1px] transition-opacity duration-[180ms] ease-[cubic-bezier(0.22,1,0.36,1)]" />
        <Dialog.Content
          {...(description ? {} : { "aria-describedby": undefined })}
          onCloseAutoFocus={handleCloseAutoFocus}
          onEscapeKeyDown={(event) => guardBusyDismiss(busy, event)}
          onPointerDownOutside={(event) => guardBusyDismiss(busy, event)}
          onInteractOutside={(event) => guardBusyDismiss(busy, event)}
          className={cn(
            "fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] w-full flex-col rounded-t-[var(--radius-sheet)] border-t border-border bg-surface text-ink shadow-[var(--shadow-overlay)] outline-none",
            "md:inset-y-0 md:right-0 md:bottom-auto md:left-auto md:h-dvh md:max-h-dvh md:w-[460px] md:max-w-full md:rounded-none md:border-t-0 md:border-l",
            className,
          )}
        >
          <header className="shrink-0 border-b border-border bg-surface px-5 pt-4 pb-4 md:pt-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Dialog.Title className="text-base font-semibold tracking-[-0.02em] text-ink break-words">
                  {title}
                </Dialog.Title>
                {description && (
                  <Dialog.Description className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
                    {description}
                  </Dialog.Description>
                )}
              </div>
              <Dialog.Close
                type="button"
                disabled={busy}
                data-icon-button=""
                aria-label="닫기"
                onClick={(event) => guardBusyDismiss(busy, event)}
                className="-mt-1 -mr-1 inline-grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-control)] text-ink-tertiary transition-[background-color,color,opacity] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink disabled:pointer-events-none disabled:opacity-45"
              >
                <X size={18} strokeWidth={1.85} aria-hidden="true" />
              </Dialog.Close>
            </div>
            {headerExtra && <div className="mt-3">{headerExtra}</div>}
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
            {children}
          </div>

          {footer && (
            <footer className="shrink-0 border-t border-border bg-surface-footer px-5 pt-3.5 pb-[max(14px,env(safe-area-inset-bottom))]">
              {footer}
            </footer>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
