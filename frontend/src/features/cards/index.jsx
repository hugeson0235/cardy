import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button } from "../../ui/Button.jsx"
import { ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { CardDetail } from "./CardDetail.jsx"
import { CardPreview, IssuerMark } from "./CardPlate.jsx"
import { CardsOverview } from "./CardsOverview.jsx"
import { ConnectWizard } from "./ConnectWizard.jsx"
import { IssuerHoldings } from "./IssuerHoldings.jsx"
import { applyDisconnectFocusStep, useCardsWorkspace } from "./cards-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

export { CardDetail, CardPreview, CardsOverview, ConnectWizard, IssuerHoldings, IssuerMark }

/**
 * Non-blocking alert banner shown over cached card views when background revalidation fails.
 */
export function CardsRefreshBanner({ message, onRetry }) {
  if (!message) return null
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-control)] border border-negative/25 bg-negative-soft px-4 py-3 text-[13px] font-medium text-negative"
    >
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onRetry && (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          다시 시도
        </Button>
      )}
    </div>
  )
}

function CardsWorkspace({ route = "/cards", search = "", navigate, back, notify, user }) {
  const {
    routeKey,
    overview,
    error,
    refreshError,
    loadOverview,
    updateOverview,
    runMutation,
  } = useCardsWorkspace({
    route,
    search,
    userId: user?.id ?? "",
  })
  const [pendingDisconnectFromKey, setPendingDisconnectFromKey] = useState("")
  const workspaceRef = useRef(null)

  useIsomorphicLayoutEffect(() => {
    if (!pendingDisconnectFromKey) return
    applyDisconnectFocusStep({
      pendingFromKey: pendingDisconnectFromKey,
      currentRouteKey: routeKey,
      clearPending: () => setPendingDisconnectFromKey(""),
      container: workspaceRef.current,
    })
  }, [pendingDisconnectFromKey, routeKey, overview])

  let content
  if (!overview) {
    content = error ? (
      <ErrorState message={error} retry={() => loadOverview(true)} />
    ) : (
      <ScreenSkeleton title="카드 목록을 불러오는 중" />
    )
  } else if (route === "/cards/connect") {
    const query = new URLSearchParams(search)
    content = (
      <ConnectWizard
        key={search}
        overview={overview}
        startIssuer={query.get("issuer") || ""}
        reconnect={query.get("reconnect") === "1"}
        onChange={updateOverview}
        runMutation={runMutation}
        onClose={() => back("/cards")}
        onManage={() => navigate("/cards", { replace: true })}
        navigate={navigate}
      />
    )
  } else {
    const issuer = route.match(/^\/cards\/issuer\/(\d{4})$/)?.[1]
    const cardId = !issuer ? route.match(/^\/cards\/(\d+)$/)?.[1] : null

    if (issuer) {
      content = (
        <IssuerHoldings
          key={issuer}
          issuer={issuer}
          overview={overview}
          navigate={navigate}
          back={back}
          update={updateOverview}
          runMutation={runMutation}
          notify={notify}
          onDisconnected={() => setPendingDisconnectFromKey(routeKey)}
        />
      )
    } else if (cardId) {
      const card = overview.cards.find((item) => String(item.id) === cardId)
      const linked = overview.connections.some(
        (connection) => connection.issuer === card?.issuer && !connection.disconnect_pending,
      )
      content = (
        <CardDetail
          key={cardId}
          card={card}
          linked={linked}
          navigate={navigate}
          back={back}
          update={updateOverview}
          runMutation={runMutation}
          notify={notify}
        />
      )
    } else {
      content = <CardsOverview overview={overview} navigate={navigate} />
    }
  }

  return (
    <div ref={workspaceRef} tabIndex={-1} className="min-w-0 outline-none">
      {overview && (
        <CardsRefreshBanner message={refreshError} onRetry={() => loadOverview(false)} />
      )}
      {content}
    </div>
  )
}

/**
 * Cards workspace router managing CODEF onboarding, issuer holdings, card details, and overview.
 */
export default function Cards(props) {
  return <CardsWorkspace key={props.user?.id ?? ""} {...props} />
}
