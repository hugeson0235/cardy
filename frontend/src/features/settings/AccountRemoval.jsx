import { useEffect, useId, useRef, useState } from "react"
import { ArrowRight, Trash2 } from "lucide-react"
import { request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import {
  isDeleteConfirmationValid,
  validateAccountDeleteInput,
} from "./settings-utils.js"

const FIELD_CLASS =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-control)] border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color,background-color] duration-[160ms] ease-[var(--ease-swiss)] focus:border-accent focus:outline-none disabled:bg-subtle disabled:text-ink-tertiary"

/**
 * Account deletion row and confirmation modal requiring password + literal `"계정 삭제"` phrase.
 */
export function AccountRemoval({ navigate, onAccountDeleted }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState(null)
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")

  const openerRef = useRef(null)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)
  const passwordId = useId()
  const confirmationId = useId()

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  function closeModal() {
    setOpen(false)
    setPassword("")
    setConfirmation("")
    setIssue(null)
  }

  function restoreToOpener(event) {
    const target = openerRef.current
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus()
  }

  async function remove(event) {
    event.preventDefault()
    if (busy) return
    const check = validateAccountDeleteInput({ password, confirmation })
    if (!check.ok) {
      setIssue({ message: check.error })
      return
    }

    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)

    setBusy(true)
    setIssue(null)
    try {
      await request("/account", {
        method: "DELETE",
        body: { password, confirmation },
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
      onAccountDeleted?.()
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        requestGenRef.current !== gen ||
        error?.name === "AbortError"
      ) {
        return
      }
      setIssue(error)
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  return (
    <div className="py-3.5 last:pb-0">
      <div className="grid grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-3">
        <span
          aria-hidden="true"
          className="inline-grid h-[34px] w-[34px] place-items-center rounded-[var(--radius-control)] bg-negative-soft text-negative"
        >
          <Trash2 size={17} strokeWidth={1.85} />
        </span>
        <div className="min-w-0">
          <strong className="block text-sm font-semibold text-ink">계정 삭제</strong>
          <span className="mt-0.5 block text-[13px] text-ink-secondary">
            개인 정보와 데이터 삭제
          </span>
        </div>
        <Button
          ref={openerRef}
          type="button"
          variant="danger"
          size="sm"
          onClick={() => {
            setPassword("")
            setConfirmation("")
            setIssue(null)
            setOpen(true)
          }}
        >
          삭제 절차 시작
        </Button>
      </div>

      <Modal
        open={open}
        busy={busy}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !busy) closeModal()
        }}
        onCloseAutoFocus={restoreToOpener}
        title="CardNote 계정을 삭제할까요?"
        description="카드사 연결을 모두 해제한 뒤 삭제할 수 있어요. 삭제하면 내 프로필, 카드와 거래, 그룹 참여 기록을 이 계정에서 복구할 수 없어요."
      >
        <form className="grid gap-4" onSubmit={remove} aria-busy={busy}>
          <div className="grid gap-1.5">
            <label htmlFor={passwordId} className="text-sm font-medium text-ink">
              현재 비밀번호
            </label>
            <input
              id={passwordId}
              className={FIELD_CLASS}
              name="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              disabled={busy}
            />
          </div>

          <div className="grid gap-1.5">
            <label htmlFor={confirmationId} className="text-sm font-medium text-ink">
              계정 삭제라고 입력해 주세요
            </label>
            <input
              id={confirmationId}
              className={FIELD_CLASS}
              name="confirmation"
              autoComplete="off"
              required
              value={confirmation}
              onChange={(event) => setConfirmation(event.currentTarget.value)}
              disabled={busy}
            />
          </div>

          {issue && (
            <p className="text-[13px] font-medium text-negative break-words" role="alert">
              {issue.message}
            </p>
          )}

          {issue?.code === "active_connections" && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => navigate("/cards")}
              className="justify-self-start"
            >
              <span>카드 관리 열기</span>
              <ArrowRight size={14} strokeWidth={1.85} aria-hidden="true" />
            </Button>
          )}

          {issue?.code === "older_connections" && (
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => navigate("/help?next=%2Fsettings")}
              className="justify-self-start"
            >
              <span>이전 연결 해제 문의</span>
              <ArrowRight size={14} strokeWidth={1.85} aria-hidden="true" />
            </Button>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" onClick={closeModal} disabled={busy}>
              취소
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={busy || !isDeleteConfirmationValid(confirmation)}
            >
              {busy ? "계정 삭제 중…" : "계정과 데이터 삭제"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
