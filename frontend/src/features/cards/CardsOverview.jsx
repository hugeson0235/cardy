import { useEffect, useLayoutEffect, useRef } from "react"
import { ArrowUpRight, ChevronRight, Plus, WalletCards } from "lucide-react"
import { formatNumber } from "../../core/client.js"
import { Button } from "../../ui/Button.jsx"
import { EmptyState, StatusBadge } from "../../ui/Feedback.jsx"
import { CardPreview, ConnectionFreshness, IssuerMark } from "./CardPlate.jsx"
import { buildOverviewDerivation, issuerSelectionPath, transactionsPath } from "./cards-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

function RegisteredCard({ card, navigate }) {
  const path = `/cards/${card.id}`
  return (
    <a
      href={`#${path}`}
      onClick={(event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        navigate(path)
      }}
      className="grid content-start gap-2.5 rounded-[var(--radius-panel)] p-1.5 text-ink transition-[background-color] duration-[160ms] ease-[var(--ease-swiss)] hover:bg-hover/70 focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
    >
      <CardPreview card={card} />
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold tracking-[-0.01em] text-ink">
            {card.label}
          </h3>
          <span className="tabular-nums mt-0.5 block truncate text-[13px] text-ink-secondary">
            {card.issuer_name} · {card.masked_number || "카드번호 미제공"}
          </span>
        </div>
        <ChevronRight size={17} strokeWidth={1.85} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
      </div>
      {!card.available && (
        <p className="text-[13px] font-medium text-negative">카드사에서 조회되지 않아요.</p>
      )}
    </a>
  )
}

/**
 * Cards overview workspace displaying registered card plates, archived cards disclosure, and connected issuers.
 */
export function CardsOverview({
  overview,
  navigate,
  focusHeading = false,
  onHeadingFocused,
}) {
  const headingRef = useRef(null)

  useIsomorphicLayoutEffect(() => {
    if (!focusHeading) return
    headingRef.current?.focus({ preventScroll: true })
    onHeadingFocused?.()
  }, [focusHeading, onHeadingFocused])

  const {
    registered,
    connected,
    archived,
    pending,
    resume,
    resumeConnection,
    reauthenticate,
  } = buildOverviewDerivation(overview)

  const connections = overview?.connections ?? []
  const issuers = overview?.issuers ?? []

  return (
    <div className="grid min-w-0 gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1
            ref={headingRef}
            tabIndex={-1}
            data-cards-heading=""
            className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink outline-none focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
          >
            카드 관리
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            카드를 연결하고 가계부에 가져올 카드를 선택하세요.
          </p>
        </div>

        <Button
          type="button"
          variant="primary"
          onClick={() =>
            navigate(
              resumeConnection
                ? issuerSelectionPath(resumeConnection.issuer, reauthenticate)
                : "/cards/connect",
            )
          }
        >
          <Plus size={16} strokeWidth={1.85} aria-hidden="true" />
          <span>
            {reauthenticate ? "카드사 다시 인증" : resume ? "등록할 카드 선택" : "카드사 연결"}
          </span>
        </Button>
      </header>

      <section aria-labelledby="registered-heading" className="grid gap-3">
        <div className="flex items-baseline gap-2">
          <h2 id="registered-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
            등록 카드
          </h2>
          <span className="tabular-nums text-sm font-semibold text-accent">
            {formatNumber(registered.length)}
          </span>
        </div>

        {!registered.length ? (
          <EmptyState
            icon={WalletCards}
            title="아직 등록한 카드가 없어요"
            description={
              connections.length
                ? "연결한 카드사의 보유 카드에서 등록할 카드를 선택하세요."
                : "카드사를 연결한 뒤 보유 카드 중 거래를 가져올 카드를 선택하세요."
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {registered.map((card) => (
              <RegisteredCard key={card.id} card={card} navigate={navigate} />
            ))}
          </div>
        )}
      </section>

      {archived.length > 0 && (
        <details className="overflow-hidden rounded-[var(--radius-panel)] border border-border bg-surface">
          <summary className="flex cursor-pointer items-center justify-between gap-2 px-5 py-4 text-base font-semibold tracking-[-0.02em] text-ink">
            <span>
              수집을 중단한 카드{" "}
              <span className="tabular-nums ml-1 text-sm font-medium text-ink-secondary">
                {formatNumber(archived.length)}장
              </span>
            </span>
          </summary>

          <div className="divide-y divide-border border-t border-border">
            {archived.map((card) => (
              <div
                key={card.id}
                className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-5 py-3.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
              >
                <IssuerMark code={card.issuer} name={card.issuer_name} />
                <div className="min-w-0">
                  <strong className="block truncate text-sm font-semibold text-ink">
                    {card.label}
                  </strong>
                  <span className="tabular-nums mt-0.5 block truncate text-[13px] text-ink-secondary">
                    {card.issuer_name} · {card.masked_number || "카드번호 미제공"}
                  </span>
                  <div className="mt-1">
                    <StatusBadge tone="neutral">
                      {connected.has(card.issuer) ? "등록 해제됨" : "연결 해제됨"}
                    </StatusBadge>
                  </div>
                </div>
                <div className="col-start-2 justify-self-start sm:col-start-auto sm:justify-self-end">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      navigate(
                        transactionsPath([card.id], card.history_start, card.synced_through),
                      )
                    }
                  >
                    <span>이전 거래 보기</span>
                    <ArrowUpRight size={15} strokeWidth={1.85} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {connections.length > 0 && (
        <section
          aria-labelledby="connected-heading"
          className="overflow-hidden rounded-[var(--radius-panel)] border border-border bg-surface"
        >
          <header className="border-b border-border px-5 py-4">
            <h2 id="connected-heading" className="text-base font-semibold tracking-[-0.02em] text-ink">
              연결한 카드사
            </h2>
          </header>

          <div className="divide-y divide-border">
            {connections.map((connection) => {
              const { issuer, issuer_name: issuerName, sync_status: syncStatus } = connection
              return (
                <div
                  key={issuer}
                  className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-5 py-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
                >
                  <IssuerMark code={issuer} name={issuerName} />
                  <div className="min-w-0">
                    <strong className="block truncate text-sm font-semibold text-ink">
                      {issuerName}
                    </strong>
                    <ConnectionFreshness connection={connection} />
                  </div>
                  <div className="col-start-2 flex flex-wrap items-center gap-2 sm:col-start-auto sm:justify-end">
                    {connection !== resumeConnection &&
                      syncStatus === "reauth" &&
                      issuers.some((option) => option.code === issuer) && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => navigate(issuerSelectionPath(issuer, true))}
                        >
                          카드사 다시 인증
                        </Button>
                      )}
                    {connection !== resumeConnection &&
                      syncStatus !== "reauth" &&
                      pending.includes(connection) && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => navigate(issuerSelectionPath(issuer))}
                        >
                          등록할 카드 선택
                        </Button>
                      )}
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => navigate(`/cards/issuer/${issuer}`)}
                    >
                      <span>보유 카드 관리</span>
                      <ChevronRight size={15} strokeWidth={1.85} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
