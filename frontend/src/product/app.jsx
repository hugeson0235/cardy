import { useCallback, useEffect, useRef, useState } from "react"
import { BookOpen, ChevronDown, ChevronRight, CreditCard, UsersRound, X } from "lucide-react"
import { request } from "./client"
import { Brand, Fail, ProfileAvatar, ScreenSkeleton } from "./primitives"
import Account, { Verification } from "./auth"
import Cards from "./cards"
import Dashboard from "./dashboard"
import { GroupDirectory, GroupSpace, Invitation } from "./groups"
import { Settings } from "./settings"
import { currentRoute, returnDestination, routeTarget } from "./navigation"

const pages = [
  { path: "/ledger", label: "내 가계부", icon: BookOpen },
  { path: "/cards", label: "카드 관리", icon: CreditCard },
  { path: "/groups", label: "그룹", icon: UsersRound },
]

function accountUpdateKey() {
  const mount = location.pathname.replace(/\/+$/, "") || "/"
  return `cardnote:account-update:${mount}`
}

function announceAccountUpdate(kind) {
  try {
    localStorage.setItem(accountUpdateKey(), `${kind}:${Date.now()}:${Math.random()}`)
  } catch {
    // Focus and page restore still recheck the session when storage is unavailable.
  }
}

function carriesAccountHistory(path) {
  return /^\/(?:ledger|cards|groups|settings)(?:\/|$)/.test(path) && !path.startsWith("/settings/email/")
}

function safeCurrentRoute(historyScope, { reset = false } = {}) {
  const route = currentRoute()
  const routeOwner = history.state?.cardnoteOwner
  if (carriesAccountHistory(route.path) && (reset || (routeOwner != null && routeOwner !== historyScope))) {
    const url = new URL(location.href)
    url.searchParams.delete("invite")
    url.hash = "/ledger"
    history.replaceState(null, "", url)
    return currentRoute()
  }
  return route
}

function InternalLink({ to, navigate, children, ...props }) {
  return <a {...props} href={`#${to}`} onClick={(event) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }}>{children}</a>
}

function Navigation({ active, groupId, groups, navigate, ledgerDestination, mobile = false }) {
  const container = useRef(null)
  const [expanded, setExpanded] = useState(active === "/groups")
  useEffect(() => { if (active === "/groups") setExpanded(true) }, [active, groupId])
  useEffect(() => {
    const nav = container.current
    const current = !mobile && expanded && groupId && nav?.querySelector("li a[aria-current=page]")
    if (!current) return
    const row = current.getBoundingClientRect()
    const area = nav.getBoundingClientRect()
    if (row.top < area.top) nav.scrollTop += row.top - area.top
    if (row.bottom > area.bottom) nav.scrollTop += row.bottom - area.bottom
  }, [expanded, groupId, groups, mobile])
  return <nav ref={container} className={mobile ? "bottom-nav" : "side-nav"} aria-label={mobile ? "모바일 메뉴" : "주 메뉴"}>
    {pages.map(({ path, label, icon: Icon }) => path === "/groups" && !mobile
      ? <div className="side-group-tree" key={path}>
          <div className="side-group-parent" data-active={active === path ? true : undefined}>
            <InternalLink to={path} navigate={navigate} aria-current={active === path && !groupId ? "page" : undefined}><Icon size={19} strokeWidth={1.8} /><span>{label}</span></InternalLink>
            <button type="button" className="icon-btn side-group-toggle" aria-label={expanded ? "가입한 그룹 접기" : "가입한 그룹 펼치기"} aria-expanded={expanded} aria-controls="side-group-list" onClick={() => setExpanded(!expanded)}><ChevronDown size={15} /></button>
          </div>
          <ul id="side-group-list" hidden={!expanded}>{groups.map((group) => <li key={group.id}>
            <InternalLink to={`/groups/${group.id}`} navigate={navigate} aria-current={groupId === group.id ? "page" : undefined}><span>{group.name}</span></InternalLink>
          </li>)}</ul>
        </div>
      : <InternalLink key={path} to={path === "/ledger" ? ledgerDestination : path} navigate={navigate} aria-current={active === path ? "page" : undefined}><Icon size={19} strokeWidth={1.8} /><span>{label}</span></InternalLink>)}
  </nav>
}

function AccountLink({ user, active, navigate, mobile = false }) {
  const name = user.name || user.email
  return <InternalLink to="/settings" navigate={navigate} className={mobile ? "mobile-profile" : "rail-account"}
    aria-label="내 계정" aria-current={active === "/settings" ? "page" : undefined}
    title={mobile ? "내 계정" : `${name} · ${user.email}`}>
    <ProfileAvatar className="account-avatar" name={name} src={user.avatar_url} />
    {!mobile && <><div><strong>{name}</strong><span>내 계정</span></div><ChevronRight size={15} aria-hidden="true" /></>}
  </InternalLink>
}

function RouteRecovery({ destination, navigate, signedIn = false }) {
  return <section className="paper route-recovery">
    <h1 className="screen-heading">페이지를 찾을 수 없어요</h1>
    <p>{signedIn ? "주소를 다시 확인하거나 내 가계부로 이동해 주세요." : "받은 링크를 다시 확인하거나 로그인해 주세요."}</p>
    <InternalLink className="btn btn-primary" to={destination} navigate={navigate}>{signedIn ? "내 가계부로 가기" : "로그인"}</InternalLink>
  </section>
}

export default function Application() {
  const [route, setRoute] = useState(currentRoute)
  const [user, setUser] = useState()
  const [verifyDelivery, setVerifyDelivery] = useState(null)
  const [groups, setGroups] = useState([])
  const [issue, setIssue] = useState("")
  const [notice, setNotice] = useState(null)
  const [signingOut, setSigningOut] = useState(false)
  const [ledgerDestination, setLedgerDestination] = useState("/ledger")
  const surfaceFocused = useRef("")
  const workArea = useRef(null)
  const groupRequest = useRef(null)
  const userRequest = useRef(null)
  const sessionUser = useRef()
  const sessionGeneration = useRef(0)

  const notify = useCallback((message) => {
    if (typeof message === "string") setNotice({ message })
    else if (message?.message) setNotice(message)
  }, [])

  const applyUser = useCallback((next) => {
    const previousId = sessionUser.current?.id
    const identityChanged = previousId !== next?.id || sessionUser.current?.history_scope !== next?.history_scope
    if (identityChanged) {
      sessionGeneration.current += 1
      groupRequest.current?.abort()
      setGroups([])
      setVerifyDelivery(null)
      setNotice(null)
      setLedgerDestination("/ledger")
      surfaceFocused.current = ""
    }
    if (previousId || next !== undefined) {
      const nextRoute = safeCurrentRoute(next?.history_scope, { reset: previousId != null && identityChanged })
      setRoute((current) => current.path === nextRoute.path && current.search === nextRoute.search ? current : nextRoute)
    }
    sessionUser.current = next
    setUser(next)
  }, [])

  const loadUser = useCallback((blocking = true) => {
    userRequest.current?.abort()
    const controller = new AbortController()
    userRequest.current = controller
    if (blocking) setIssue("")
    request("/auth/me", { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) {
        setIssue("")
        applyUser(data?.user ?? null)
      }
    }).catch((error) => {
      if (blocking && !controller.signal.aborted) setIssue(error.message)
    })
  }, [applyUser])

  useEffect(() => {
    loadUser()
    const verifyVisibleSession = () => {
      if (!document.hidden) loadUser(sessionUser.current === undefined)
    }
    const restoreSession = (event) => {
      if (event.persisted) verifyVisibleSession()
    }
    const otherTabChanged = (event) => {
      if (event.key !== accountUpdateKey() || !event.newValue) return
      if (event.newValue.startsWith("session:")) {
        applyUser(undefined)
        loadUser()
      } else if (event.newValue.startsWith("profile:")) {
        loadUser(sessionUser.current === undefined)
      }
    }
    window.addEventListener("focus", verifyVisibleSession)
    window.addEventListener("pageshow", restoreSession)
    window.addEventListener("storage", otherTabChanged)
    document.addEventListener("visibilitychange", verifyVisibleSession)
    return () => {
      userRequest.current?.abort()
      window.removeEventListener("focus", verifyVisibleSession)
      window.removeEventListener("pageshow", restoreSession)
      window.removeEventListener("storage", otherTabChanged)
      document.removeEventListener("visibilitychange", verifyVisibleSession)
    }
  }, [applyUser, loadUser])

  const navigate = useCallback((target, { replace = false, scroll = true } = {}) => {
    const url = new URL(location.href)
    url.searchParams.delete("invite")
    url.hash = target
    if (url.href === location.href) return
    const previous = currentRoute()
    const state = replace ? { ...history.state } : { cardnotePrevious: routeTarget(previous.path, previous.search) }
    if (sessionUser.current?.history_scope && carriesAccountHistory(target.split("?", 1)[0])) {
      state.cardnoteOwner = sessionUser.current.history_scope
    } else {
      delete state.cardnoteOwner
    }
    history[replace ? "replaceState" : "pushState"](state, "", url)
    setRoute(currentRoute())
    if (scroll) window.scrollTo(0, 0)
  }, [])

  const back = useCallback((fallback = "/ledger") => {
    if (history.state?.cardnotePrevious) history.back()
    else navigate(fallback, { replace: true })
  }, [navigate])

  useEffect(() => {
    const onRoute = () => setRoute(safeCurrentRoute(sessionUser.current?.history_scope))
    window.addEventListener("popstate", onRoute)
    window.addEventListener("hashchange", onRoute)
    return () => {
      window.removeEventListener("popstate", onRoute)
      window.removeEventListener("hashchange", onRoute)
    }
  }, [])

  const userId = user?.id
  const historyScope = user?.history_scope
  const renderedGeneration = sessionGeneration.current
  const verified = user?.email_verified !== false
  const loadGroups = useCallback(() => {
    if (!userId || !verified) return undefined
    groupRequest.current?.abort()
    const controller = new AbortController()
    groupRequest.current = controller
    request("/groups", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setGroups(result.groups)
    }).catch(() => {})
    return () => controller.abort()
  }, [userId, verified, historyScope])
  useEffect(() => {
    return loadGroups()
  }, [loadGroups, route.path])

  useEffect(() => {
    if (historyScope && carriesAccountHistory(route.path) && history.state?.cardnoteOwner !== historyScope) {
      history.replaceState({ ...history.state, cardnoteOwner: historyScope }, "", location.href)
    }
    if (userId && route.path.startsWith("/ledger")) setLedgerDestination(routeTarget("/ledger", route.search))
  }, [userId, historyScope, route.path, route.search])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4800)
    return () => clearTimeout(timer)
  }, [notice])

  function clearSession() {
    userRequest.current?.abort()
    applyUser(null)
    announceAccountUpdate("session")
  }

  async function logout({ stay = false, reportError = notify } = {}) {
    setSigningOut(true)
    try {
      await request("/auth/logout", { method: "POST" })
      clearSession()
      if (!stay) navigate("/ledger", { replace: true })
    } catch (error) {
      reportError(error.message)
    } finally {
      setSigningOut(false)
    }
  }

  function onAuth(result, delivery) {
    const value = result.user ?? result
    const kind = sessionUser.current?.history_scope && sessionUser.current.history_scope === value.history_scope ? "profile" : "session"
    userRequest.current?.abort()
    applyUser(value)
    announceAccountUpdate(kind)
    setVerifyDelivery(delivery ?? result.verification ?? null)
    if (value.email_verified !== false && ["/login", "/register", "/forgot"].includes(route.path) && !verificationToken) {
      navigate(verifyNext, { replace: true })
    }
  }

  function onSessionAccountChange(result) {
    const value = result.user ?? result
    if (sessionGeneration.current !== renderedGeneration || sessionUser.current?.id !== value.id ||
        sessionUser.current?.history_scope !== value.history_scope) return false
    onAuth(result)
    return true
  }

  const { path, search } = route
  const data = new URLSearchParams(search)
  const queryToken = (key) => /^[A-Za-z0-9_-]{43}$/.test(data.get(key) || "") ? data.get(key) : undefined
  const verificationToken = path.match(/^\/verify\/(.+)$/)?.[1] || queryToken("verify")
  const invited = path.match(/^\/invite\/(.+)$/)?.[1]
  const invitation = invited || queryToken("invite")
  const verifyNext = invitation ? `/invite/${invitation}` : returnDestination(data.get("next")) || "/ledger"
  const groupId = Number(path.match(/^\/groups\/(\d+)/)?.[1]) || 0
  const transactionId = Number(path.match(/\/transactions\/(\d+)$/)?.[1]) || 0
  const active = invited ? "/groups" : "/" + path.split("/")[1]
  const groupName = groups.find((group) => group.id === groupId)?.name
  const publicInfo = { "/help": "도움말", "/privacy": "개인정보 처리", "/terms": "이용 안내" }[path]
  const accountSurface = Boolean(publicInfo) || path === "/reset" || path.startsWith("/reset/")
  const authLanding = ["/login", "/register", "/forgot"].includes(path)
  const pageKey = groupId ? `group:${groupId}` : invited ? `invite:${invited}` : active
  const pageLabel = accountSurface ? (publicInfo || "비밀번호 재설정")
    : active === "/not-found" ? "페이지를 찾을 수 없어요"
    : !userId ? ({ "/register": "회원가입", "/forgot": "비밀번호 찾기" }[path] || "로그인")
    : verificationToken || !verified ? "이메일 인증"
    : invited ? "그룹 초대" : active === "/settings" ? "내 계정"
    : transactionId ? (groupName ? `거래 상세 · ${groupName}` : "거래 상세 · 내 가계부")
    : groupId ? (groupName || "그룹 가계부")
    : pages.find((entry) => entry.path === active)?.label || "카드 가계부"

  useEffect(() => { document.title = `${pageLabel} · CardNote` }, [pageLabel])

  useEffect(() => {
    if (userId && verified && authLanding && !verificationToken) navigate(verifyNext, { replace: true })
  }, [authLanding, navigate, userId, verified, verificationToken, verifyNext])

  useEffect(() => {
    if (!workArea.current || surfaceFocused.current === path || transactionId || path === "/cards/connect") return
    surfaceFocused.current = path
    workArea.current.focus({ preventScroll: true })
  }, [path, transactionId, userId, verified])

  if (issue) return <main className="boot-screen"><Brand /><Fail message={issue} retry={() => loadUser()} /></main>
  if (user === undefined) return <main className="boot-screen"><Brand /><ScreenSkeleton title="계정을 확인하는 중" /></main>
  if (!userId && active === "/not-found") return <main className="boot-screen"><Brand /><RouteRecovery destination="/login" navigate={navigate} /></main>
  if (!user?.id || accountSurface) return <Account path={path} search={search} navigate={navigate} onAuth={onAuth}
    invitation={invitation} verificationToken={verificationToken} onReset={clearSession} user={user} />
  if (verificationToken || !verified) {
    return <Verification key={verificationToken || "pending"} user={user} verificationToken={verificationToken}
      onVerified={(account) => { if (onSessionAccountChange(account)) navigate(verifyNext, { replace: true }) }}
      onAccountChange={onSessionAccountChange} navigate={navigate} verifyNext={verifyNext} invitation={invitation}
      delivery={verifyDelivery} onLogout={(reportError) => logout({ stay: true, reportError })} />
  }

  return <div className="product-shell">
    <a className="skip-control" href="#work-area" onClick={(event) => {
      event.preventDefault()
      document.getElementById("work-area")?.focus()
    }}>본문으로 이동</a>
    <aside className="side-rail">
      <InternalLink to={ledgerDestination} navigate={navigate} aria-label="CardNote 홈" className="side-logo"><Brand /></InternalLink>
      <Navigation active={active} groupId={groupId} groups={groups} navigate={navigate} ledgerDestination={ledgerDestination} />
      <AccountLink user={user} active={active} navigate={navigate} />
    </aside>
    <div className="main-column">
      <main className="work-area" id="work-area" aria-label={pageLabel} tabIndex={-1} key={`${historyScope || userId}:${pageKey}`} ref={workArea}>
        {active !== "/settings" && <AccountLink user={user} active={active} navigate={navigate} mobile />}
        <div className="app-status" aria-live="polite" aria-atomic="true">{notice && <div className="inline-notice">
          <span>{notice.message}</span><button type="button" className="icon-btn" aria-label="알림 닫기" onClick={() => setNotice(null)}><X size={17} /></button>
        </div>}</div>
        {invited ? <Invitation token={invited} user={user} navigate={navigate} notify={notify} onSwitchAccount={() => logout({ stay: true })} />
          : groupId ? <GroupSpace groupId={groupId} user={user} navigate={navigate} notify={notify} back={back}
            routeSearch={search} transactionId={transactionId} onGroupChanged={loadGroups} />
          : active === "/groups" ? <GroupDirectory navigate={navigate} notify={notify} />
          : active === "/cards" ? <Cards route={path} search={search} navigate={navigate} back={back} notify={notify} />
          : active === "/settings" ? <Settings user={user} onUserChange={onSessionAccountChange} navigate={navigate} onAccountDeleted={() => {
            clearSession()
            navigate("/login", { replace: true })
          }} onLogout={logout} signingOut={signingOut} back={back} emailToken={path.match(/^\/settings\/email\/(.+)$/)?.[1]} />
          : active === "/not-found" ? <RouteRecovery destination={ledgerDestination} navigate={navigate} signedIn />
          : <Dashboard user={user} notify={notify} navigate={navigate} back={back} routeSearch={search} transactionId={transactionId} />}
      </main>
    </div>
    <Navigation active={active} groupId={groupId} groups={groups} navigate={navigate} ledgerDestination={ledgerDestination} mobile />
  </div>
}
