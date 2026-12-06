import { useEffect, useState } from "react"
import { BookOpen, CreditCard, LogOut, Menu, Settings, Users, Wallet, X } from "lucide-react"
import { getGroups, getSession, logout } from "./api.js"
import AuthPage from "./pages/AuthPage.jsx"
import CardsPage from "./pages/CardsPage.jsx"
import GroupsPage from "./pages/GroupsPage.jsx"
import LedgerPage from "./pages/LedgerPage.jsx"

function currentPage() {
  const hash = window.location.hash.slice(1)
  if (/^(group|groups)\/[1-9]\d*$/.test(hash)) return hash
  if (hash === "cards" || hash === "groups") return hash
  return "ledger"
}

function NavLink({ icon: Icon, page, active, onClick, children }) {
  return (
    <a className="nav-link" href={`#${page}`} aria-current={active ? "page" : undefined} onClick={onClick}>
      <Icon size={17} aria-hidden="true" />
      <span className="truncate">{children}</span>
    </a>
  )
}

function Workspace({ user, onSignOut }) {
  const [page, setPage] = useState(currentPage)
  const [drawer, setDrawer] = useState(false)
  const [groups, setGroups] = useState([])
  const [groupRevision, setGroupRevision] = useState(0)
  const [groupError, setGroupError] = useState("")
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState("")

  useEffect(() => {
    function onHashChange() {
      setPage(currentPage())
      setDrawer(false)
      document.getElementById("main-content")?.scrollTo(0, 0)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getGroups(controller.signal)
      .then(({ groups }) => {
        setGroups(groups)
        setGroupError("")
      })
      .catch((error) => {
        if (!controller.signal.aborted) setGroupError(error.message)
      })
    return () => controller.abort()
  }, [groupRevision])

  function reloadGroups() {
    setGroupRevision((value) => value + 1)
  }

  function closeDrawer() {
    setDrawer(false)
  }

  async function signOut() {
    setSigningOut(true)
    setSignOutError("")
    try {
      await logout()
      window.location.hash = "ledger"
      onSignOut()
    } catch (error) {
      setSignOutError(error.message)
      setSigningOut(false)
    }
  }

  const [section, id] = page.split("/")
  const group = groups.find((group) => String(group.id) === id)
  const pageLabel = { ledger: "내 가계부", cards: "카드 관리", groups: "그룹 관리" }
  const title = section === "group" ? group?.name ?? "그룹 가계부" : pageLabel[section]

  return (
    <div className="workspace">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        document.getElementById("main-content").focus()
      }}>본문으로 건너뛰기</a>
      {drawer && <button className="drawer-backdrop" type="button" onClick={closeDrawer} aria-label="메뉴 닫기" />}
      <aside id="workspace-sidebar" className="sidebar" data-open={drawer} aria-label="서비스 메뉴"
        onKeyDown={(event) => { if (event.key === "Escape") closeDrawer() }}>
        <div className="flex items-center justify-between px-2 pt-1">
          <a className="brand" href="#ledger" onClick={closeDrawer}>
            <span className="brand-icon"><Wallet size={18} aria-hidden="true" /></span>
            Cardy
          </a>
          <button type="button" className="icon-button md:hidden" onClick={closeDrawer} aria-label="메뉴 닫기">
            <X size={18} />
          </button>
        </div>

        <nav className="mt-10 min-h-0 flex-1 overflow-y-auto" aria-label="가계부 메뉴">
          <div className="space-y-1">
            <NavLink icon={BookOpen} page="ledger" active={section === "ledger"} onClick={closeDrawer}>내 가계부</NavLink>
            <NavLink icon={CreditCard} page="cards" active={section === "cards"} onClick={closeDrawer}>카드 관리</NavLink>
          </div>
          <div className="mt-8 space-y-1">
            <h2 className="mb-2 px-3 text-xs font-semibold text-muted">그룹</h2>
            {groups.map((group) => (
              <NavLink key={group.id} icon={Users} page={`group/${group.id}`}
                active={page === `group/${group.id}`} onClick={closeDrawer}>
                {group.name}
              </NavLink>
            ))}
            <NavLink icon={Settings} page="groups" active={section === "groups"} onClick={closeDrawer}>
              그룹 관리 및 참여
            </NavLink>
            {groupError && (
              <button type="button" className="mx-3 my-2 text-xs text-accent underline" onClick={reloadGroups}>
                그룹 목록 다시 불러오기
              </button>
            )}
          </div>
        </nav>

        <div className="mt-6 border-t border-line pt-4">
          <div className="flex items-center gap-2.5 px-1">
            <span className="avatar" aria-hidden="true">{Array.from(user.name)[0]}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{user.name}</p>
              <p className="truncate text-xs text-muted" title={user.email}>{user.email}</p>
            </div>
            <button className="icon-button shrink-0" title="로그아웃" aria-label="로그아웃"
              type="button" onClick={signOut} disabled={signingOut}>
              <LogOut size={17} />
            </button>
          </div>
          {signOutError && <p className="mt-2 text-xs text-danger" role="alert">{signOutError}</p>}
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="workspace-header">
          <button className="icon-button md:hidden" type="button" aria-label="메뉴 열기"
            aria-expanded={drawer} aria-controls="workspace-sidebar" onClick={() => setDrawer(true)}>
            <Menu size={20} />
          </button>
          <div className="min-w-0 truncate text-[13px] text-muted">
            <span>Cardy</span>
            <span className="mx-2.5 text-slate-300" aria-hidden="true">/</span>
            <span className="font-medium text-ink">{title}</span>
          </div>
        </header>
        {section === "ledger" || section === "group" ? (
          <main className="ledger-snap" id="main-content" tabIndex={-1}>
            <LedgerPage key={page} groupId={id} groupName={group?.name} onAccessLost={reloadGroups} />
          </main>
        ) : (
          <main className="min-h-0 flex-1 overflow-y-auto" id="main-content" tabIndex={-1}>
            <div className="page">
              {section === "cards" && <CardsPage />}
              {section === "groups" && (
                <GroupsPage groupId={id} groups={groups} userId={user.id} onGroupsChange={reloadGroups} />
              )}
            </div>
          </main>
        )}
      </div>
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState(undefined)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getSession(controller.signal)
      .then(({ user }) => setUser(user))
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message)
      })
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    function syncSession() {
      if (document.visibilityState === "hidden") return
      getSession().then(({ user: next }) => {
        setUser((current) => (current?.id === next?.id ? current : next))
      }).catch(() => {})
    }
    window.addEventListener("focus", syncSession)
    document.addEventListener("visibilitychange", syncSession)
    return () => {
      window.removeEventListener("focus", syncSession)
      document.removeEventListener("visibilitychange", syncSession)
    }
  }, [])

  if (user === undefined) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        {error ? (
          <div className="panel max-w-sm text-center">
            <p className="text-sm text-danger" role="alert">{error}</p>
            <button className="button mt-4" type="button" onClick={() => {
              setError("")
              setAttempt((value) => value + 1)
            }}>다시 시도</button>
          </div>
        ) : <p className="text-sm text-muted" role="status">로그인 상태를 확인하고 있어요.</p>}
      </main>
    )
  }

  if (!user) return <AuthPage onSignIn={setUser} />
  return <Workspace key={user.id} user={user} onSignOut={() => setUser(null)} />
}
