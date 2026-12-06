import { useEffect, useState } from "react"
import { ChevronDown, CircleAlert, LogOut, Menu } from "lucide-react"
import { getGroups, getSession, logout } from "./api.js"
import ThemeToggle from "@/components/ThemeToggle"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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

const activeNav = "bg-accent text-accent-foreground"

function NavLink({ route, active, children }) {
  return (
    <Button asChild variant="ghost" size="sm" className={active ? activeNav : "text-muted-foreground"}>
      <a href={`#${route}`} aria-current={active ? "page" : undefined}>{children}</a>
    </Button>
  )
}

function MenuLink({ route, active, children }) {
  return (
    <DropdownMenuItem asChild className={active ? activeNav : undefined}>
      <a href={`#${route}`} aria-current={active ? "page" : undefined}>
        <span className="truncate">{children}</span>
      </a>
    </DropdownMenuItem>
  )
}

function GroupLinks({ page, groups, groupError, reloadGroups }) {
  const managingGroups = page === "groups" || page.startsWith("groups/")
  return (
    <>
      {groups.map((group) => (
        <MenuLink key={group.id} route={`group/${group.id}`} active={page === `group/${group.id}`}>
          {group.name}
        </MenuLink>
      ))}
      {groupError && <DropdownMenuItem onSelect={reloadGroups}>그룹 목록 다시 불러오기</DropdownMenuItem>}
      {(groups.length > 0 || groupError) && <DropdownMenuSeparator />}
      <MenuLink route="groups" active={managingGroups}>그룹 관리 및 참여</MenuLink>
    </>
  )
}

function WorkspaceHeader({ user, page, groupLinks, signOut, signingOut, signOutError }) {
  const inGroups = page.startsWith("group/") || page === "groups" || page.startsWith("groups/")

  return (
    <header className="sticky top-0 z-40 h-14 shrink-0 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-5">
          <Button variant="ghost" asChild className="-ml-2 px-2 text-base font-semibold tracking-tight">
            <a href="#ledger">Cardy</a>
          </Button>
          <nav className="hidden items-center gap-1 sm:flex" aria-label="가계부 메뉴">
            <NavLink route="ledger" active={page === "ledger"}>내 가계부</NavLink>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className={inGroups ? activeNav : "text-muted-foreground"}>
                  그룹 <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-[min(24rem,65dvh)] w-56">
                <GroupLinks {...groupLinks} />
              </DropdownMenuContent>
            </DropdownMenu>
            <NavLink route="cards" active={page === "cards"}>카드 관리</NavLink>
          </nav>
          <nav className="sm:hidden" aria-label="가계부 메뉴">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" aria-label="가계부 메뉴 열기">
                  <Menu aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-[min(24rem,65dvh)] w-56">
                <MenuLink route="ledger" active={page === "ledger"}>내 가계부</MenuLink>
                <MenuLink route="cards" active={page === "cards"}>카드 관리</MenuLink>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>그룹</DropdownMenuLabel>
                <GroupLinks {...groupLinks} />
              </DropdownMenuContent>
            </DropdownMenu>
          </nav>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="sm" className="gap-2 px-1.5"
                aria-label="계정 메뉴">
                <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">
                  {Array.from(user.name.trim())[0] ?? user.email[0].toUpperCase()}
                </span>
                <span className="hidden max-w-28 truncate md:inline">{user.name}</span>
                <ChevronDown className="hidden md:inline" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="grid gap-0.5">
                <span className="truncate">{user.name}</span>
                <span className="truncate text-xs font-normal text-muted-foreground" title={user.email}>{user.email}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={signOut} disabled={signingOut}>
                <LogOut aria-hidden="true" />
                {signingOut ? "로그아웃 중…" : "로그아웃"}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {signOutError && (
        <Alert variant="destructive" className="absolute top-16 right-4 w-[calc(100%-2rem)] max-w-sm shadow-sm sm:right-6">
          <CircleAlert />
          <AlertDescription>{signOutError}</AlertDescription>
        </Alert>
      )}
    </header>
  )
}

function Workspace({ user, onSignOut }) {
  const [page, setPage] = useState(currentPage)
  const [groups, setGroups] = useState([])
  const [groupsLoading, setGroupsLoading] = useState(true)
  const [groupRevision, setGroupRevision] = useState(0)
  const [groupError, setGroupError] = useState("")
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState("")

  useEffect(() => {
    function onHashChange() {
      setPage(currentPage())
      window.scrollTo(0, 0)
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getGroups(controller.signal)
      .then(({ groups }) => {
        if (controller.signal.aborted) return
        setGroups(groups)
        setGroupError("")
      })
      .catch((error) => {
        if (!controller.signal.aborted) setGroupError(error.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setGroupsLoading(false)
      })
    return () => controller.abort()
  }, [groupRevision])

  function reloadGroups() {
    setGroupsLoading(true)
    setGroupError("")
    setGroupRevision((value) => value + 1)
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

  return (
    <div className="flex min-h-dvh flex-col">
      <Button asChild size="sm" className="sr-only z-50 focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
        <a href="#main-content" onClick={(event) => {
          event.preventDefault()
          document.getElementById("main-content")?.focus()
        }}>본문으로 건너뛰기</a>
      </Button>
      <WorkspaceHeader user={user} page={page} groupLinks={{ page, groups, groupError, reloadGroups }}
        signOut={signOut} signingOut={signingOut} signOutError={signOutError} />
      <main className="min-h-0 min-w-0 flex-1 outline-none" id="main-content" tabIndex={-1}>
        {(section === "ledger" || section === "group") && (
          <LedgerPage key={page} groupId={id} groupName={group?.name} onAccessLost={reloadGroups} />
        )}
        {section === "cards" && <CardsPage />}
        {section === "groups" && (
          <GroupsPage groupId={id} groups={groups} groupsLoading={groupsLoading} groupsError={groupError}
            userId={user.id} onGroupsChange={reloadGroups} />
        )}
      </main>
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
        setUser((current) => (current !== undefined && current?.id === next?.id ? current : next))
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
          <Card className="w-full max-w-sm">
            <CardContent className="grid gap-4">
              <Alert variant="destructive">
                <CircleAlert />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
              <Button type="button" onClick={() => {
                setError("")
                setAttempt((value) => value + 1)
              }}>다시 시도</Button>
            </CardContent>
          </Card>
        ) : <p className="text-sm text-muted-foreground" role="status">로그인 상태 확인 중…</p>}
      </main>
    )
  }

  if (!user) return <AuthPage onSignIn={setUser} />
  return <Workspace key={user.id} user={user} onSignOut={() => setUser(null)} />
}
