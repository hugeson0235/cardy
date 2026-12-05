import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { request } from "../../core/client.js"
import { ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { CardDetail } from "./CardDetail.jsx"
import { CardPreview, IssuerMark } from "./CardPlate.jsx"
import { CardsOverview } from "./CardsOverview.jsx"
import { ConnectWizard } from "./ConnectWizard.jsx"
import { IssuerHoldings } from "./IssuerHoldings.jsx"
import {
  applyDisconnectFocusStep,
  cardsRouteKey,
  resolveMutationFollowUp,
  useDocumentVisible,
} from "./cards-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

export { CardDetail, CardPreview, CardsOverview, ConnectWizard, IssuerHoldings, IssuerMark }

function CardsWorkspace({ route = "/cards", search = "", navigate, back, notify, user }) {
  const docVisible = useDocumentVisible()
  const routeKey = cardsRouteKey(route, search)
  const [overview, setOverview] = useState(null)
  const [error, setError] = useState("")
  const [pendingDisconnectFromKey, setPendingDisconnectFromKey] = useState("")

  const workspaceRef = useRef(null)
  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const mutationControllersRef = useRef(new Set())
  const requestGenRef = useRef(0)
  const activeUserIdRef = useRef(user?.id ?? "")
  const activeRouteKeyRef = useRef(routeKey)
  const docVisibleRef = useRef(docVisible)
  const overviewRef = useRef(null)
  const deferredRevalidateRef = useRef(false)

  useIsomorphicLayoutEffect(() => {
    overviewRef.current = overview
  }, [overview])

  useIsomorphicLayoutEffect(() => {
    activeUserIdRef.current = user?.id ?? ""
  }, [user?.id])

  useIsomorphicLayoutEffect(() => {
    activeRouteKeyRef.current = routeKey
  }, [routeKey])

  useIsomorphicLayoutEffect(() => {
    docVisibleRef.current = docVisible
  }, [docVisible])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
      for (const controller of mutationControllersRef.current) {
        controller.abort()
      }
      mutationControllersRef.current.clear()
    }
  }, [])

  useIsomorphicLayoutEffect(() => {
    if (!pendingDisconnectFromKey) return
    applyDisconnectFocusStep({
      pendingFromKey: pendingDisconnectFromKey,
      currentRouteKey: routeKey,
      clearPending: () => setPendingDisconnectFromKey(""),
      container: workspaceRef.current,
    })
  }, [pendingDisconnectFromKey, routeKey, overview])

  const loadOverview = useCallback((blocking = false) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    const expectedUserId = activeUserIdRef.current
    deferredRevalidateRef.current = false

    if (blocking || !overviewRef.current) {
      setError("")
    }

    request("/cards", { signal: controller.signal })
      .then((nextOverview) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestGenRef.current !== gen ||
          activeUserIdRef.current !== expectedUserId
        ) {
          return
        }
        overviewRef.current = nextOverview
        setError("")
        setOverview(nextOverview)
      })
      .catch((issue) => {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          requestGenRef.current !== gen ||
          activeUserIdRef.current !== expectedUserId ||
          issue?.name === "AbortError"
        ) {
          return
        }
        if (!overviewRef.current || blocking) {
          setError(issue.message)
        }
      })
      .finally(() => {
        if (controllerRef.current === controller) {
          controllerRef.current = null
        }
      })
  }, [])

  useEffect(() => {
    if (!docVisible) {
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
      return undefined
    }
    loadOverview(!overviewRef.current)
    return () => {
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [docVisible, routeKey, loadOverview])

  const updateOverview = useCallback((nextOverview) => {
    requestGenRef.current += 1
    controllerRef.current?.abort()
    controllerRef.current = null
    overviewRef.current = nextOverview
    setError("")
    setOverview(nextOverview)
  }, [])

  const runMutation = useCallback(
    async (operation, { recoverOnError = true } = {}) => {
      const controller = new AbortController()
      mutationControllersRef.current.add(controller)
      const expectedUserId = activeUserIdRef.current
      const startedRouteKey = activeRouteKeyRef.current

      try {
        const result = await operation(controller.signal)
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeUserIdRef.current !== expectedUserId
        ) {
          const aborted = new Error("Aborted")
          aborted.name = "AbortError"
          throw aborted
        }
        const hasOverview = Boolean(
          result &&
            typeof result === "object" &&
            Array.isArray(result.cards) &&
            Array.isArray(result.connections),
        )
        if (hasOverview) {
          updateOverview(result)
        }
        const followUp = resolveMutationFollowUp({
          routeChanged: activeRouteKeyRef.current !== startedRouteKey,
          hasOverviewResult: hasOverview,
          hadError: false,
          visible: docVisibleRef.current,
        })
        if (followUp === "revalidate") {
          loadOverview(false)
        } else if (followUp === "defer") {
          deferredRevalidateRef.current = true
        }
        return result
      } catch (issue) {
        if (
          controller.signal.aborted ||
          !mountedRef.current ||
          activeUserIdRef.current !== expectedUserId ||
          issue?.name === "AbortError"
        ) {
          throw issue
        }
        let freshOverview = null
        if (recoverOnError && issue?.status !== 409) {
          try {
            freshOverview = await request("/cards", { signal: controller.signal })
            if (
              !controller.signal.aborted &&
              mountedRef.current &&
              activeUserIdRef.current === expectedUserId
            ) {
              updateOverview(freshOverview)
            }
          } catch {
            // Preserve original mutation error.
          }
        }
        const followUp = resolveMutationFollowUp({
          routeChanged: activeRouteKeyRef.current !== startedRouteKey,
          hasOverviewResult: Boolean(freshOverview),
          hadError: true,
          visible: docVisibleRef.current,
        })
        if (!freshOverview) {
          if (followUp === "revalidate") {
            loadOverview(false)
          } else if (followUp === "defer") {
            deferredRevalidateRef.current = true
          }
        }
        if (freshOverview && issue && typeof issue === "object") {
          issue.freshOverview = freshOverview
        }
        throw issue
      } finally {
        mutationControllersRef.current.delete(controller)
      }
    },
    [loadOverview, updateOverview],
  )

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
