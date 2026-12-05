import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

/**
 * Accessible Radix confirmation modal for destructive or irreversible group actions.
 */
export function ConfirmDialog({ open = Boolean(action), action, onClose, fallbackFocus }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const openerRef = useRef(null)
  const appliedRef = useRef(false)
  const focusPanelRef = useRef(false)
  const wasOpenRef = useRef(false)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  useIsomorphicLayoutEffect(() => {
    const wasOpen = wasOpenRef.current
    wasOpenRef.current = open
    if (!wasOpen && open) {
      if (typeof document !== "undefined") {
        const active = document.activeElement
        openerRef.current =
          active && active !== document.body && typeof active.focus === "function" ? active : null
      }
      appliedRef.current = false
      focusPanelRef.current = Boolean(action?.focusPanel)
      setError("")
      setBusy(false)
    } else if (wasOpen && !open) {
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    } else if (open) {
      focusPanelRef.current = Boolean(action?.focusPanel)
    }
  }, [open, action?.focusPanel])

  async function submit(event) {
    event.preventDefault()
    if (busy || !action?.run) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = requestGenRef.current
    setBusy(true)
    setError("")
    try {
      await action.run(controller.signal)
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      appliedRef.current = true
      onClose?.()
    } catch (failure) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        failure?.name === "AbortError"
      ) {
        return
      }
      setError(failure?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요.")
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  function handleCloseAutoFocus(event) {
    event.preventDefault()
    const opener = openerRef.current
    const shouldFocusPanel = appliedRef.current && focusPanelRef.current
    openerRef.current = null
    appliedRef.current = false
    focusPanelRef.current = false
    if (shouldFocusPanel) {
      fallbackFocus?.()
    } else if (opener && opener.isConnected && typeof opener.focus === "function") {
      opener.focus()
    } else {
      fallbackFocus?.()
    }
  }

  const confirmVariant = action?.variant === "default" ? "primary" : "danger"

  return (
    <Modal
      open={open}
      busy={busy}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busy) onClose?.()
      }}
      onCloseAutoFocus={handleCloseAutoFocus}
      title={action?.title ?? ""}
      description={action?.detail ?? ""}
    >
      <form onSubmit={submit} aria-busy={busy} className="grid gap-4">
        {error && (
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose?.()
            }}
          >
            취소
          </Button>
          <Button type="submit" variant={confirmVariant} disabled={busy}>
            {busy ? "처리 중…" : action?.label || "확인"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
