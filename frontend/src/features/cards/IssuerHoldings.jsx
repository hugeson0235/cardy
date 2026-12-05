import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ChevronRight, WalletCards } from "lucide-react"
import { dateLabel, formatNumber, request } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { EmptyState, ErrorState } from "../../ui/Feedback.jsx"
import { CardStatusBadge, ConnectionFreshness, IssuerMark } from "./CardPlate.jsx"
import { issuerSelectionPath } from "./cards-utils.js"

/**
 * Issuer connection management screen: refresh/discover retries, held card list, and disconnect confirmation modal.
 */
export function IssuerHoldings({
  issuer,
  overview,
  navigate,
  back,
  update,
  notify,
  onDisconnected,
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState("")
  const [issue, setIssue] = useState("")
  const [holdingsNotice, setHoldingsNotice] = useState("")

  const disconnectTriggerRef = useRef(null)
  const navigatingAwayRef = useRef(false)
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

  const connection = overview?.connections?.find((row) => row.issuer === issuer)

  if (!connection) {
    return (
      <section className="grid min-w-0 gap-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => back("/cards")}
          className="-ml-2 justify-self-start"
        >
          <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>카드 관리</span>
        </Button>
        <ErrorState message="연결한 카드사를 찾을 수 없어요." />
      </section>
    )
  }

  const cards = (overview?.cards ?? []).filter((card) => card.issuer === issuer)
  const registeredCount = cards.filter((card) => card.registered).length
  const disconnectLabel = connection.disconnect_pending ? "연결 해제 다시 시도" : "카드사 연결 해제"
  const canReauthenticate = (overview?.issuers ?? []).some((option) => option.code === issuer)

  async function runWithAbort(kind, fn) {
    if (busy) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    setBusy(kind)
    setIssue("")
    if (kind !== "disconnect") setHoldingsNotice("")
    try {
      await fn(controller, gen)
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
      }
      if (mountedRef.current && requestGenRef.current === gen) {
        setBusy("")
      }
    }
  }

  async function disconnect() {
    await runWithAbort("disconnect", async (controller, gen) => {
      try {
        const result = await request(`/cards/connections/${issuer}`, {
          method: "DELETE",
          signal: controller.signal,
        })
        if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
        navigatingAwayRef.current = true
        setConfirming(false)
        update(result)
        onDisconnected?.()
        notify(`${connection.issuer_name} 연결을 해제했어요.`)
        back("/cards")
      } catch (error) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestGenRef.current !== gen ||
          error?.name === "AbortError"
        ) {
          return
        }
        setIssue(error.message)
        if (error.status !== 409) {
          try {
            const fresh = await request("/cards", { signal: controller.signal })
            if (!controller.signal.aborted && mountedRef.current && requestGenRef.current === gen) {
              update(fresh)
            }
          } catch {
            // Preserve disconnect failure message.
          }
        }
      }
    })
  }

  async function refresh() {
    await runWithAbort("refresh", async (controller, gen) => {
      try {
        const result = await request(`/cards/refresh?issuer=${issuer}`, {
          method: "POST",
          signal: controller.signal,
        })
        if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
        update(result)
        notify("거래 내역을 갱신했어요.")
      } catch (error) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestGenRef.current !== gen ||
          error?.name === "AbortError"
        ) {
          return
        }
        setIssue(error.message)
        try {
          const fresh = await request("/cards", { signal: controller.signal })
          if (!controller.signal.aborted && mountedRef.current && requestGenRef.current === gen) {
            update(fresh)
          }
        } catch {
          // Preserve refresh error.
        }
      }
    })
  }

  async function reloadHoldings() {
    await runWithAbort("discover", async (controller, gen) => {
      try {
        const result = await request(`/cards/connections/${issuer}/discover`, {
          method: "POST",
          signal: controller.signal,
        })
        if (controller.signal.aborted || !mountedRef.current || requestGenRef.current !== gen) return
        update(result)
        const count = result.cards.filter(
          (card) => card.issuer === issuer && card.available && !card.registered,
        ).length
        setHoldingsNotice(
          `보유 카드 목록을 확인했어요. ${
            count ? `등록할 수 있는 카드가 ${formatNumber(count)}장 있어요.` : "추가로 등록할 카드가 없어요."
          }`,
        )
      } catch (error) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestGenRef.current !== gen ||
          error?.name === "AbortError"
        ) {
          return
        }
        setIssue(error.message)
        try {
          const fresh = await request("/cards", { signal: controller.signal })
          if (!controller.signal.aborted && mountedRef.current && requestGenRef.current === gen) {
            update(fresh)
          }
        } catch {
          // Preserve discover error.
        }
      }
    })
  }

  function handleCloseAutoFocus(event) {
    if (navigatingAwayRef.current) {
      event.preventDefault()
      return
    }
    const target = disconnectTriggerRef.current
    if (!target?.isConnected) return
    event.preventDefault()
    target.focus()
  }

  return (
    <section aria-labelledby="issuer-cards-title" className="grid min-w-0 gap-5">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => back("/cards")}
        className="-ml-2 justify-self-start"
      >
        <ArrowLeft size={16} strokeWidth={1.85} aria-hidden="true" />
        <span>카드 관리</span>
      </Button>

      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1
            id="issuer-cards-title"
            className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink"
          >
            보유 카드 관리
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">{connection.issuer_name}</p>
        </div>
        <IssuerMark code={issuer} name={connection.issuer_name} />
      </header>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-panel)] border border-border bg-surface p-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">
            {connection.disconnect_pending ? "연결 해제 확인 필요" : "카드사 연결됨"}
          </h2>
          <p className="tabular-nums mt-1 text-sm text-ink-secondary">
            {connection.disconnect_pending
              ? "새 거래 수집을 중단했어요. CODEF 연결 해제를 다시 시도할 수 있어요."
              : `연결일 ${dateLabel(connection.linked_at, { year: "numeric" })} · 등록 카드 ${formatNumber(registeredCount)}장`}
          </p>
          {!connection.disconnect_pending && <ConnectionFreshness connection={connection} />}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {connection.sync_status === "reauth" ? (
            canReauthenticate ? (
              <Button
                type="button"
                variant="primary"
                onClick={() => navigate(issuerSelectionPath(issuer, true))}
              >
                카드사 다시 인증
              </Button>
            ) : (
              <a
                href="#/help?topic=cards"
                onClick={(event) => {
                  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                  event.preventDefault()
                  navigate("/help?topic=cards")
                }}
                className="inline-flex min-h-[40px] items-center px-2 text-sm font-semibold text-accent underline-offset-4 hover:underline"
              >
                연결 문의
              </a>
            )
          ) : (
            !connection.disconnect_pending && (
              <>
                {connection.sync_status === "retry" &&
                  cards.some((card) => card.registered && card.available) && (
                    <Button
                      type="button"
                      variant="primary"
                      onClick={refresh}
                      disabled={Boolean(busy)}
                    >
                      {busy === "refresh" ? "갱신 중…" : "거래 조회 다시 시도"}
                    </Button>
                  )}
                {cards.some((card) => !card.registered && card.available) && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={Boolean(busy)}
                    onClick={() => navigate(issuerSelectionPath(issuer))}
                  >
                    등록할 카드 선택
                  </Button>
                )}
                <Button
                  type="button"
                  variant="secondary"
                  onClick={reloadHoldings}
                  disabled={Boolean(busy)}
                >
                  {busy === "discover" ? "보유 카드 확인 중…" : "보유 카드 다시 확인"}
                </Button>
              </>
            )
          )}
          <Button
            ref={disconnectTriggerRef}
            type="button"
            variant="danger"
            disabled={Boolean(busy)}
            onClick={() => {
              setIssue("")
              setHoldingsNotice("")
              setConfirming(true)
            }}
          >
            {disconnectLabel}
          </Button>
        </div>

        {issue && !confirming && (
          <p className="w-full text-[13px] font-medium text-negative break-words" role="alert">
            {issue}
          </p>
        )}
        {holdingsNotice && (
          <p className="w-full text-[13px] font-medium text-accent break-words" role="status">
            {holdingsNotice}
          </p>
        )}
      </div>

      {cards.length > 0 ? (
        <div className="divide-y divide-border overflow-hidden rounded-[var(--radius-panel)] border border-border bg-surface">
          {cards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => navigate(`/cards/${card.id}`)}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 bg-surface px-5 py-4 text-left transition-[background-color] duration-[160ms] ease-[var(--ease-swiss)] hover:bg-hover"
            >
              <div className="min-w-0">
                <strong className="block truncate text-sm font-semibold text-ink">
                  {card.label}
                </strong>
                <span className="tabular-nums mt-0.5 block truncate text-[13px] text-ink-secondary">
                  {card.masked_number || "카드번호 미제공"}
                  {!card.available && !connection.disconnect_pending && " · 카드사 조회 불가"}
                </span>
              </div>
              <CardStatusBadge card={card} />
              <ChevronRight size={16} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : (
        <EmptyState icon={WalletCards} title="조회된 보유 카드가 없어요" />
      )}

      <Modal
        open={confirming}
        busy={busy === "disconnect"}
        onOpenChange={(open) => {
          if (busy !== "disconnect") {
            if (!open) setIssue("")
            setConfirming(open)
          }
        }}
        onCloseAutoFocus={handleCloseAutoFocus}
        title={`${connection.issuer_name} 연결 해제`}
        description={`이 카드사의 모든 카드에서 새 거래 수집을 중단해요. ${
          overview?.mode === "mock" ? "" : "CODEF에 저장된 이 카드사의 인증 정보를 삭제해요. "
        }이미 가져온 거래와 확정된 그룹 공유 설정은 계속 이용할 수 있어요. 다시 수집하려면 카드사 연결과 카드 등록을 다시 해 주세요.`}
      >
        {issue && (
          <p className="text-[13px] font-medium text-negative break-words" role="alert">
            {issue}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={Boolean(busy)}
            onClick={() => {
              setIssue("")
              setConfirming(false)
            }}
          >
            취소
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={Boolean(busy)}
            onClick={disconnect}
          >
            {busy === "disconnect" ? "연결 해제 중…" : "연결 해제"}
          </Button>
        </div>
      </Modal>
    </section>
  )
}
