import { useCallback, useEffect, useRef, useState } from "react"
import { request } from "../../core/client.js"
import { ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { CardDetail } from "./CardDetail.jsx"
import { CardPreview, IssuerMark } from "./CardPlate.jsx"
import { CardsOverview } from "./CardsOverview.jsx"
import { ConnectWizard } from "./ConnectWizard.jsx"
import { IssuerHoldings } from "./IssuerHoldings.jsx"
import { useDocumentVisible } from "./cards-utils.js"

export { CardDetail, CardPreview, CardsOverview, ConnectWizard, IssuerHoldings, IssuerMark }

function CardsWorkspace({ route = "/cards", search = "", navigate, back, notify, user }) {
  const docVisible = useDocumentVisible()
  const [overview, setOverview] = useState(null)
  const [error, setError] = useState("")
  const [focusOverviewHeading, setFocusOverviewHeading] = useState(false)

  const mountedRef = useRef(true)
  const controllerRef = useRef(null)
  const requestGenRef = useRef(0)
  const activeUserIdRef = useRef(user?.id ?? "")
  const overviewRef = useRef(null)

  useEffect(() => {
    overviewRef.current = overview
  }, [overview])

  useEffect(() => {
    activeUserIdRef.current = user?.id ?? ""
  }, [user?.id])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      requestGenRef.current += 1
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [])

  const loadOverview = useCallback((blocking = false) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const gen = (requestGenRef.current += 1)
    const expectedUserId = activeUserIdRef.current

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
  }, [docVisible, route, search, loadOverview])

  const updateOverview = useCallback((nextOverview) => {
    requestGenRef.current += 1
    controllerRef.current?.abort()
    controllerRef.current = null
    overviewRef.current = nextOverview
    setError("")
    setOverview(nextOverview)
  }, [])

  if (!overview) {
    return error ? (
      <ErrorState message={error} retry={() => loadOverview(true)} />
    ) : (
      <ScreenSkeleton title="카드 목록을 불러오는 중" />
    )
  }

  if (route === "/cards/connect") {
    const query = new URLSearchParams(search)
    return (
      <ConnectWizard
        key={search}
        overview={overview}
        startIssuer={query.get("issuer") || ""}
        reconnect={query.get("reconnect") === "1"}
        onChange={updateOverview}
        onClose={() => back("/cards")}
        onManage={() => navigate("/cards", { replace: true })}
        navigate={navigate}
      />
    )
  }

  const issuer = route.match(/^\/cards\/issuer\/(\d{4})$/)?.[1]
  if (issuer) {
    return (
      <IssuerHoldings
        key={issuer}
        issuer={issuer}
        overview={overview}
        navigate={navigate}
        back={back}
        update={updateOverview}
        notify={notify}
        onDisconnected={() => setFocusOverviewHeading(true)}
      />
    )
  }

  const cardId = route.match(/^\/cards\/(\d+)$/)?.[1]
  if (cardId) {
    const card = overview.cards.find((item) => String(item.id) === cardId)
    const linked = overview.connections.some(
      (connection) => connection.issuer === card?.issuer && !connection.disconnect_pending,
    )
    return (
      <CardDetail
        key={cardId}
        card={card}
        linked={linked}
        navigate={navigate}
        back={back}
        update={updateOverview}
        notify={notify}
      />
    )
  }

  return (
    <CardsOverview
      overview={overview}
      navigate={navigate}
      focusHeading={focusOverviewHeading}
      onHeadingFocused={() => setFocusOverviewHeading(false)}
    />
  )
}

/**
 * Cards workspace router managing CODEF onboarding, issuer holdings, card details, and overview.
 */
export default function Cards(props) {
  return <CardsWorkspace key={props.user?.id ?? ""} {...props} />
}
