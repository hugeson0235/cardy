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
  shouldAcceptGetSnapshot,
  shouldAcceptMutationSnapshot,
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
  const overviewControllerRef = useRef(null)
  const mutationControllersRef = useRef(new Set())
  const overviewGenRef = useRef(0)
  const mutationEpochRef = useRef(0)
  const latestSnapshotEpochRef = useRef(0)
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
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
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
    overviewControllerRef.current?.abort()
    const controller = new AbortController()
    overviewControllerRef.current = controller
    const gen = (overviewGenRef.current += 1)
    const startedAtEpoch = latestSnapshotEpochRef.current
    const expectedUserId = activeUserIdRef.current
    deferredRevalidateRef.current = false

    if (blocking || !overviewRef.current) {
      setError("")
    }

    return request("/cards", { signal: controller.signal })
      .then((nextOverview) => {
        if (
          !shouldAcceptGetSnapshot({
            aborted: controller.signal.aborted,
            mounted: mountedRef.current,
            sameUser: activeUserIdRef.current === expectedUserId,
            requestGen: gen,
            activeGen: overviewGenRef.current,
            startedAtEpoch,
            latestSnapshotEpoch: latestSnapshotEpochRef.current,
          })
        ) {
          return null
        }
        overviewRef.current = nextOverview
        setError("")
        setOverview(nextOverview)
        return nextOverview
      })
      .catch((issue) => {
        if (
          !shouldAcceptGetSnapshot({
            aborted: controller.signal.aborted || issue?.name === "AbortError",
            mounted: mountedRef.current,
            sameUser: activeUserIdRef.current === expectedUserId,
            requestGen: gen,
            activeGen: overviewGenRef.current,
            startedAtEpoch,
            latestSnapshotEpoch: latestSnapshotEpochRef.current,
          })
        ) {
          return null
        }
        if (!overviewRef.current || blocking) {
          setError(issue.message)
        }
        return null
      })
      .finally(() => {
        if (overviewControllerRef.current === controller) {
          overviewControllerRef.current = null
        }
      })
  }, [])

  useEffect(() => {
    if (!docVisible) {
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
      return undefined
    }
    loadOverview(!overviewRef.current)
    return () => {
      overviewGenRef.current += 1
      overviewControllerRef.current?.abort()
      overviewControllerRef.current = null
    }
  }, [docVisible, routeKey, loadOverview])

  const commitSnapshot = useCallback((nextOverview, mutationEpoch = null) => {
    if (
      mutationEpoch !== null &&
      !shouldAcceptMutationSnapshot({
        mounted: mountedRef.current,
        sameUser: true,
        mutationEpoch,
        latestSnapshotEpoch: latestSnapshotEpochRef.current,
      })
    ) {
      return false
    }
    if (mutationEpoch !== null) {
      latestSnapshotEpochRef.current = mutationEpoch
    }
    overviewGenRef.current += 1
    overviewControllerRef.current?.abort()
    overviewControllerRef.current = null
    overviewRef.current = nextOverview
    setError("")
    setOverview(nextOverview)
    return true
  }, [])

  const updateOverview = useCallback(
    (nextOverview) => {
      commitSnapshot(nextOverview, (mutationEpochRef.current += 1))
    },
    [commitSnapshot],
  )

  const runMutation = useCallback(
    async (operation, { recoverOnError = true } = {}) => {
      const controller = new AbortController()
      mutationControllersRef.current.add(controller)
      const expectedUserId = activeUserIdRef.current
      const startedRouteKey = activeRouteKeyRef.current
      const mutationEpoch = (mutationEpochRef.current += 1)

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
        let staleMutationSnapshot = false
        if (hasOverview) {
          const accepted = commitSnapshot(result, mutationEpoch)
          if (!accepted) staleMutationSnapshot = true
        }
        const followUp = resolveMutationFollowUp({
          routeChanged: activeRouteKeyRef.current !== startedRouteKey,
          hasOverviewResult: hasOverview,
          staleMutationSnapshot,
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
        const routeChanged = activeRouteKeyRef.current !== startedRouteKey
        const shouldRecover = (recoverOnError && issue?.status !== 409) || routeChanged
        let freshOverview = null
        if (shouldRecover) {
          if (docVisibleRef.current) {
            freshOverview = await loadOverview(false)
          } else {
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
    [commitSnapshot, loadOverview],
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
