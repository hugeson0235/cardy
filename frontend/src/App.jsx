import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  createGroupsCoordinator,
  createSessionCoordinator,
  deriveAppRouteState,
  isSameSessionScope,
  resolveAuthUpdateKind,
  shouldFocusWorkArea,
  shouldRedirectAuthLanding,
} from "./app-utils.js"
import { request } from "./core/client.js"
import { carriesAccountHistory, currentRoute, routeTarget } from "./core/navigation.js"
import { accountUpdateKey, announceAccountUpdate, safeCurrentRoute } from "./core/session.js"
import Account, { Verification } from "./features/auth/index.jsx"
import Cards from "./features/cards/index.jsx"
import { GroupDirectory, GroupSpace, Invitation } from "./features/groups/index.jsx"
import Dashboard from "./features/ledger/index.jsx"
import Settings from "./features/settings/index.jsx"
import { AppShell } from "./ui/AppShell.jsx"
import { Brand } from "./ui/Brand.jsx"
import { buttonVariants } from "./ui/Button.jsx"
import { ErrorState, ScreenSkeleton } from "./ui/Feedback.jsx"
import { cn } from "./ui/cn.js"

function subscribeVisibility(callback) {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", callback)
  return () => document.removeEventListener("visibilitychange", callback)
}

function getVisibilitySnapshot() {
  return typeof document === "undefined" ? true : !document.hidden
}

function getVisibilityServerSnapshot() {
  return true
}

function RouteRecovery({ destination, navigate, signedIn = false }) {
  return (
    <section className="grid justify-items-start gap-3 rounded-[var(--radius-panel)] border border-border bg-surface p-6 sm:p-8">
      <h1 className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink">
        페이지를 찾을 수 없어요
      </h1>
      <p className="text-sm leading-relaxed text-ink-secondary">
        {signedIn
          ? "주소를 다시 확인하거나 내 가계부로 이동해 주세요."
          : "받은 링크를 다시 확인하거나 로그인해 주세요."}
      </p>
      <a
        href={`#${destination}`}
        onClick={(event) => {
          if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          navigate(destination)
        }}
        className={cn(buttonVariants({ variant: "primary" }), "mt-1")}
      >
        {signedIn ? "내 가계부로 가기" : "로그인"}
      </a>
    </section>
  )
}

/**
 * Root CardNote application orchestrating session lifecycle, cross-tab sync, hash routing, and AppShell views.
 */
export default function Application() {
  const [route, setRoute] = useState(currentRoute)
  const [sessionState, setSessionState] = useState({ user: undefined, generation: 0 })
  const [verifyDelivery, setVerifyDelivery] = useState(null)
  const [groups, setGroups] = useState([])
  const [issue, setIssue] = useState("")
  const [notice, setNotice] = useState(null)
  const [signingOut, setSigningOut] = useState(false)
  const [ledgerDestination, setLedgerDestination] = useState("/ledger")

  const visible = useSyncExternalStore(
    subscribeVisibility,
    getVisibilitySnapshot,
    getVisibilityServerSnapshot,
  )

  const surfaceFocusedRef = useRef("")
  const lastFocusedMainRef = useRef(null)
  const workAreaRef = useRef(null)
  const sessionRef = useRef({ user: undefined, generation: 0 })
  const mountedRef = useRef(true)
  const visibleRef = useRef(visible)
  const sessionCoordinatorRef = useRef(null)
  const groupsCoordinatorRef = useRef(null)

  const { user, generation: renderedGeneration } = sessionState
  const userId = user?.id
  const historyScope = user?.history_scope
  const verified = user?.email_verified !== false
  const scopeStateRef = useRef({ userId, verified, historyScope })

  const notify = useCallback((message) => {
    if (typeof message === "string") setNotice({ message })
    else if (message?.message) setNotice(message)
  }, [])

  const navigate = useCallback((target, { replace = false, scroll = true } = {}) => {
    const url = new URL(location.href)
    url.searchParams.delete("invite")
    url.hash = target
    if (url.href === location.href) return
    const previous = currentRoute()
    const state = replace
      ? { ...history.state }
      : { cardnotePrevious: routeTarget(previous.path, previous.search) }
    const activeScope = sessionRef.current.user?.history_scope
    if (activeScope && carriesAccountHistory(target.split("?", 1)[0])) {
      state.cardnoteOwner = activeScope
    } else {
      delete state.cardnoteOwner
    }
    history[replace ? "replaceState" : "pushState"](state, "", url)
    setRoute(currentRoute())
    if (scroll) window.scrollTo(0, 0)
  }, [])

  const isLiveVisible = useCallback(() => {
    if (typeof document !== "undefined" && document.hidden) return false
    return visibleRef.current
  }, [])

  const getGroupsCoordinator = useCallback(() => {
    if (!groupsCoordinatorRef.current) {
      groupsCoordinatorRef.current = createGroupsCoordinator({
        requestFn: request,
        isVisible: isLiveVisible,
        isMounted: () => mountedRef.current,
        isSigningOut: () => Boolean(sessionCoordinatorRef.current?.getState().signingOut),
        getSession: () => sessionRef.current,
        setGroups,
      })
    }
    return groupsCoordinatorRef.current
  }, [isLiveVisible])

  const applyUser = useCallback(
    (next) => {
      const prevUser = sessionRef.current.user
      const previousId = prevUser?.id
      const identityChanged = !isSameSessionScope(prevUser, next)
      const nextGeneration = identityChanged
        ? sessionRef.current.generation + 1
        : sessionRef.current.generation

      sessionRef.current = { user: next, generation: nextGeneration }

      if (identityChanged) {
        getGroupsCoordinator().reset()
        setVerifyDelivery(null)
        setNotice(null)
        setLedgerDestination("/ledger")
        surfaceFocusedRef.current = ""
        lastFocusedMainRef.current = null
      }

      if (previousId || next !== undefined) {
        const nextRoute = safeCurrentRoute(next?.history_scope, {
          reset: previousId != null && identityChanged,
        })
        setRoute((current) =>
          current.path === nextRoute.path && current.search === nextRoute.search ? current : nextRoute,
        )
      }

      setSessionState({ user: next, generation: nextGeneration })
    },
    [getGroupsCoordinator],
  )

  const getSessionCoordinator = useCallback(() => {
    if (!sessionCoordinatorRef.current) {
      sessionCoordinatorRef.current = createSessionCoordinator({
        requestFn: request,
        isVisible: isLiveVisible,
        getSession: () => sessionRef.current,
        applyUser,
        setIssue,
        setSigningOut,
        announceUpdate: announceAccountUpdate,
        navigate,
        notify,
        onLogoutStart: () => getGroupsCoordinator().reset(),
      })
    }
    return sessionCoordinatorRef.current
  }, [applyUser, getGroupsCoordinator, isLiveVisible, navigate, notify])

  useEffect(() => {
    scopeStateRef.current = { userId, verified, historyScope }
  }, [userId, verified, historyScope])

  useEffect(() => {
    mountedRef.current = true
    const sessionCoordinator = getSessionCoordinator()
    const groupsCoordinator = getGroupsCoordinator()
    sessionCoordinator.resetMount()
    return () => {
      mountedRef.current = false
      sessionCoordinator.dispose()
      groupsCoordinator.abort()
    }
  }, [getGroupsCoordinator, getSessionCoordinator])

  useEffect(() => {
    visibleRef.current = visible
    const sessionCoordinator = getSessionCoordinator()
    const groupsCoordinator = getGroupsCoordinator()
    if (!visible) {
      groupsCoordinator.abort({ markPendingIfActive: true })
    }
    sessionCoordinator.handleVisibilityChange()
    return () => {
      sessionCoordinator.abortUserRequest()
    }
  }, [visible, getGroupsCoordinator, getSessionCoordinator])

  useEffect(() => {
    const sessionCoordinator = getSessionCoordinator()
    const groupsCoordinator = getGroupsCoordinator()

    const onVisibilityChange = () => {
      visibleRef.current = typeof document === "undefined" ? true : !document.hidden
      if (!visibleRef.current) {
        sessionCoordinator.handleVisibilityChange()
        groupsCoordinator.handleVisibilityChange(scopeStateRef.current)
      }
    }
    const verifyVisibleSession = () => {
      if (isLiveVisible()) {
        sessionCoordinator.handleFocusOrPageshow()
      }
    }
    const restoreSession = (event) => {
      if (event.persisted) verifyVisibleSession()
    }
    const otherTabChanged = (event) => {
      if (event.key !== accountUpdateKey() || !event.newValue) return
      sessionCoordinator.handleStorageValue(event.newValue)
    }

    document.addEventListener("visibilitychange", onVisibilityChange)
    window.addEventListener("focus", verifyVisibleSession)
    window.addEventListener("pageshow", restoreSession)
    window.addEventListener("storage", otherTabChanged)
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange)
      window.removeEventListener("focus", verifyVisibleSession)
      window.removeEventListener("pageshow", restoreSession)
      window.removeEventListener("storage", otherTabChanged)
    }
  }, [getGroupsCoordinator, getSessionCoordinator, isLiveVisible])

  const back = useCallback(
    (fallback = "/ledger") => {
      if (history.state?.cardnotePrevious) history.back()
      else navigate(fallback, { replace: true })
    },
    [navigate],
  )

  useEffect(() => {
    const onRoute = () => setRoute(safeCurrentRoute(sessionRef.current.user?.history_scope))
    window.addEventListener("popstate", onRoute)
    window.addEventListener("hashchange", onRoute)
    return () => {
      window.removeEventListener("popstate", onRoute)
      window.removeEventListener("hashchange", onRoute)
    }
  }, [])

  useEffect(() => {
    const groupsCoordinator = getGroupsCoordinator()
    if (!userId || !verified || !visible) {
      groupsCoordinator.abort({ markPendingIfActive: !visible && Boolean(userId && verified) })
      return undefined
    }
    groupsCoordinator.refresh({ userId, verified, historyScope })
    return () => {
      groupsCoordinator.abort()
    }
  }, [userId, verified, historyScope, visible, route.path, getGroupsCoordinator])

  const handleGroupChanged = useCallback(() => {
    getGroupsCoordinator().refresh(scopeStateRef.current)
  }, [getGroupsCoordinator])

  useEffect(() => {
    if (historyScope && carriesAccountHistory(route.path) && history.state?.cardnoteOwner !== historyScope) {
      history.replaceState({ ...history.state, cardnoteOwner: historyScope }, "", location.href)
    }
    if (userId && route.path.startsWith("/ledger")) {
      setLedgerDestination(routeTarget("/ledger", route.search))
    }
  }, [userId, historyScope, route.path, route.search])

  useEffect(() => {
    if (!notice) return undefined
    const timer = setTimeout(() => setNotice(null), 4800)
    return () => clearTimeout(timer)
  }, [notice])

  const loadUser = useCallback(
    (blocking = true) => getSessionCoordinator().loadUser(blocking),
    [getSessionCoordinator],
  )

  const clearSession = useCallback(
    () => getSessionCoordinator().clearSession(),
    [getSessionCoordinator],
  )

  const logout = useCallback(
    (options) => getSessionCoordinator().logout(options),
    [getSessionCoordinator],
  )

  const onAuth = useCallback(
    (result, delivery) => {
      const value = result.user ?? result
      const kind = resolveAuthUpdateKind(sessionRef.current.user, value)
      getSessionCoordinator().beginExternalAuth(value)
      announceAccountUpdate(kind)
      setVerifyDelivery(delivery ?? result.verification ?? null)

      const live = currentRoute()
      const liveState = deriveAppRouteState({ path: live.path, search: live.search, user: value })
      if (
        value.email_verified !== false &&
        liveState.authLanding &&
        !liveState.verificationToken
      ) {
        navigate(liveState.verifyNext, { replace: true })
      }
    },
    [getSessionCoordinator, navigate],
  )

  const onSessionAccountChange = useCallback(
    (result) => {
      const value = result?.user ?? result
      if (!value) return false
      const current = sessionRef.current
      if (
        current.generation !== renderedGeneration ||
        !isSameSessionScope(current.user, value)
      ) {
        return false
      }
      onAuth(result)
      return true
    },
    [renderedGeneration, onAuth],
  )

  const { path, search } = route
  const routeState = deriveAppRouteState({ path, search, user, groups })
  const {
    verificationToken,
    invited,
    invitation,
    verifyNext,
    groupId,
    transactionId,
    active,
    accountSurface,
    authLanding,
    pageKey,
    pageLabel,
    documentTitle,
    emailToken,
  } = routeState

  const shellMounted = Boolean(
    !issue &&
      user !== undefined &&
      user?.id &&
      !accountSurface &&
      !verificationToken &&
      verified,
  )

  useEffect(() => {
    document.title = documentTitle
  }, [documentTitle])

  useEffect(() => {
    if (shouldRedirectAuthLanding({ userId, verified, authLanding, verificationToken })) {
      navigate(verifyNext, { replace: true })
    }
  }, [authLanding, navigate, userId, verified, verificationToken, verifyNext])

  useEffect(() => {
    if (!shellMounted) {
      surfaceFocusedRef.current = ""
      lastFocusedMainRef.current = null
      return
    }
    const currentMain = workAreaRef.current
    if (
      !shouldFocusWorkArea({
        shellMounted,
        currentMain,
        lastFocusedMain: lastFocusedMainRef.current,
        previousFocusedPath: surfaceFocusedRef.current,
        path,
        transactionId,
      })
    ) {
      return
    }
    surfaceFocusedRef.current = path
    lastFocusedMainRef.current = currentMain
    currentMain.focus({ preventScroll: true })
  }, [shellMounted, path, transactionId])

  if (issue) {
    return (
      <main className="mx-auto grid min-h-dvh w-full max-w-[560px] content-center gap-5 px-5 py-10">
        <div className="justify-self-start">
          <Brand />
        </div>
        <ErrorState message={issue} retry={() => loadUser(true)} />
      </main>
    )
  }

  if (user === undefined) {
    return (
      <main className="mx-auto grid min-h-dvh w-full max-w-[560px] content-center gap-5 px-5 py-10">
        <div className="justify-self-start">
          <Brand />
        </div>
        <ScreenSkeleton title="계정을 확인하는 중" />
      </main>
    )
  }

  if (!userId && active === "/not-found") {
    return (
      <main className="mx-auto grid min-h-dvh w-full max-w-[560px] content-center gap-5 px-5 py-10">
        <div className="justify-self-start">
          <Brand />
        </div>
        <RouteRecovery destination="/login" navigate={navigate} />
      </main>
    )
  }

  if (!user?.id || accountSurface) {
    return (
      <Account
        path={path}
        search={search}
        navigate={navigate}
        onAuth={onAuth}
        invitation={invitation}
        verificationToken={verificationToken}
        onReset={clearSession}
        user={user}
      />
    )
  }

  if (verificationToken || !verified) {
    return (
      <Verification
        key={verificationToken || "pending"}
        user={user}
        verificationToken={verificationToken}
        onVerified={(account) => {
          if (onSessionAccountChange(account)) navigate(verifyNext, { replace: true })
        }}
        onAccountChange={onSessionAccountChange}
        navigate={navigate}
        verifyNext={verifyNext}
        invitation={invitation}
        delivery={verifyDelivery}
        onLogout={(reportError) => logout({ stay: true, reportError })}
      />
    )
  }

  return (
    <AppShell
      key={historyScope || userId}
      user={user}
      active={active}
      groupId={groupId}
      groups={groups}
      ledgerDestination={ledgerDestination}
      pageLabel={pageLabel}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
      navigate={navigate}
      workAreaRef={workAreaRef}
    >
      <Fragment key={`${historyScope || userId}:${pageKey}`}>
        {invited ? (
          <Invitation
            token={invited}
            user={user}
            navigate={navigate}
            notify={notify}
            onSwitchAccount={() => logout({ stay: true })}
          />
        ) : groupId ? (
          <GroupSpace
            groupId={groupId}
            user={user}
            navigate={navigate}
            notify={notify}
            back={back}
            routeSearch={search}
            transactionId={transactionId}
            onGroupChanged={handleGroupChanged}
          />
        ) : active === "/groups" ? (
          <GroupDirectory
            navigate={navigate}
            notify={notify}
            onGroupChanged={handleGroupChanged}
          />
        ) : active === "/cards" ? (
          <Cards
            route={path}
            search={search}
            navigate={navigate}
            back={back}
            notify={notify}
            user={user}
          />
        ) : active === "/settings" ? (
          <Settings
            user={user}
            onUserChange={onSessionAccountChange}
            navigate={navigate}
            onAccountDeleted={() => {
              clearSession()
              navigate("/login", { replace: true })
            }}
            onLogout={logout}
            signingOut={signingOut}
            back={back}
            emailToken={emailToken}
          />
        ) : active === "/not-found" ? (
          <RouteRecovery destination={ledgerDestination} navigate={navigate} signedIn />
        ) : (
          <Dashboard
            user={user}
            notify={notify}
            navigate={navigate}
            back={back}
            routeSearch={search}
            transactionId={transactionId}
          />
        )}
      </Fragment>
    </AppShell>
  )
}
