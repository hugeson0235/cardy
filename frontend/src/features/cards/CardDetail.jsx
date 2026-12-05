import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowUpRight } from "lucide-react"
import { dateLabel, request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { ErrorState } from "../../ui/Feedback.jsx"
import { CardPreview, CardStatusBadge, IssuerMark } from "./CardPlate.jsx"
import { RegistrationSummary } from "./ConnectWizard.jsx"
import { transactionsPath } from "./cards-utils.js"

/**
 * Individual card detail view with transaction navigation, registration, and unregister confirmation modal.
 */
export function CardDetail({ card, linked, navigate, back, update, runMutation, notify }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [summary, setSummary] = useState(null)

  const registrationTriggerRef = useRef(null)
  const historyButtonRef = useRef(null)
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

  const history = Boolean(card?.registered || card?.unregistered_at)

  async function executeLocalMutation(operation) {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      const result = await operation(controller.signal)
      if (controller.signal.aborted || !mountedRef.current) {
        const aborted = new Error("Aborted")
        aborted.name = "AbortError"
        throw aborted
      }
      update?.(result)
      return result
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
    }
  }

  const executeMutation = runMutation ?? executeLocalMutation

  async function changeRegistration() {
    if (!card || busy) return
    const gen = (requestGenRef.current += 1)
    const wasRegistered = Boolean(card.registered)

    setBusy(true)
    setError("")
    try {
      const result = await executeMutation(
        (signal) =>
          wasRegistered
            ? request(`/cards/${card.id}/registration`, {
                method: "DELETE",
                signal,
              })
            : request("/cards/register", {
                method: "POST",
                body: { card_ids: [card.id] },
                signal,
              }),
        { recoverOnError: false },
      )
      if (!mountedRef.current || requestGenRef.current !== gen) return
      setSummary(result.registration || null)
      if (wasRegistered) notify("카드 등록을 해제했어요.")
      setConfirming(false)
    } catch (issue) {
      if (!mountedRef.current || requestGenRef.current !== gen || issue?.name === "AbortError") {
        return
      }
      setError(issue.message)
    } finally {
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy(false)
      }
    }
  }

  function handleCloseAutoFocus(event) {
    const target = registrationTriggerRef.current?.isConnected
      ? registrationTriggerRef.current
      : historyButtonRef.current?.isConnected
        ? historyButtonRef.current
        : null
    if (!target) return
    event.preventDefault()
    target.focus()
  }

  return (
    <section
      aria-labelledby={card ? "card-detail-title" : undefined}
      className="grid min-w-0 gap-5"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => back("/cards")}
        className="-ml-2 justify-self-start"
      >
        <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
        <span>뒤로</span>
      </Button>

      {card ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <h1
                id="card-detail-title"
                tabIndex={-1}
                data-cards-heading=""
                className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink break-words outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
              >
                {card.label}
              </h1>
              <p className="tabular-nums mt-1 text-sm text-ink-secondary">
                {card.issuer_name} · {card.masked_number || "카드번호 미제공"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <IssuerMark code={card.issuer} name={card.issuer_name} />
              <CardStatusBadge card={card} />
            </div>
          </header>

          <div className="grid items-start gap-6 rounded-[var(--radius-panel)] border border-border bg-surface p-5 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            <CardPreview card={card} className="w-full max-w-[340px]" />

            <div className="grid justify-items-start gap-3">
              {!card.available && (
                <p className="text-sm text-ink-secondary">
                  {linked
                    ? "현재 카드사에서 조회되지 않아요."
                    : "카드사 연결이 해제됐어요. 저장된 거래는 계속 볼 수 있어요."}
                </p>
              )}

              {card.history_gap_before && (
                <p className="tabular-nums text-sm text-ink-secondary">
                  {dateLabel(card.history_gap_before)} 이전 기록은 카드사 조회 범위에 없어요.
                </p>
              )}

              {summary ? (
                <RegistrationSummary summary={summary} navigate={navigate} />
              ) : (
                history && (
                  <Button
                    ref={historyButtonRef}
                    type="button"
                    variant="primary"
                    onClick={() =>
                      navigate(
                        transactionsPath(
                          [card.id],
                          card.registered ? undefined : card.history_start,
                          card.registered ? undefined : card.synced_through,
                        ),
                      )
                    }
                  >
                    <span>거래 내역 보기</span>
                    <ArrowUpRight size={16} strokeWidth={1.85} aria-hidden="true" />
                  </Button>
                )
              )}

              {!card.registered && card.available && (
                <Button
                  type="button"
                  variant={history ? "secondary" : "primary"}
                  onClick={changeRegistration}
                  disabled={busy}
                >
                  {busy ? "거래를 가져오는 중…" : "카드 등록"}
                </Button>
              )}

              {error && !confirming && (
                <p className="text-[13px] font-medium text-negative break-words" role="alert">
                  {error}
                </p>
              )}
            </div>
          </div>

          {card.registered && (
            <details className="rounded-[var(--radius-panel)] border border-border bg-surface px-5 py-4 text-sm">
              <summary className="cursor-pointer font-semibold text-ink">이 카드 관리</summary>
              <div className="mt-3">
                <Button
                  ref={registrationTriggerRef}
                  type="button"
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    setError("")
                    setConfirming(true)
                  }}
                >
                  등록 해제
                </Button>
              </div>
            </details>
          )}

          <Modal
            open={confirming}
            busy={busy}
            onOpenChange={(open) => {
              if (!busy) {
                setError("")
                setConfirming(open)
              }
            }}
            onCloseAutoFocus={handleCloseAutoFocus}
            title="카드 등록 해제"
            description="등록을 해제하면 새 거래 수집이 중단됩니다. 저장된 거래와 공유 설정은 유지됩니다."
          >
            {error && (
              <p className="text-[13px] font-medium text-negative break-words" role="alert">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setError("")
                  setConfirming(false)
                }}
                disabled={busy}
              >
                취소
              </Button>
              <Button
                type="button"
                variant="danger"
                onClick={changeRegistration}
                disabled={busy}
              >
                {busy ? "등록 해제 중…" : "등록 해제"}
              </Button>
            </div>
          </Modal>
        </>
      ) : (
        <ErrorState message="카드를 찾을 수 없어요." />
      )}
    </section>
  )
}
