import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react"
import { AppSidebar } from "@/components/app-sidebar"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Spinner } from "@/components/ui/spinner"
import { useAuth } from "@/hooks/use-auth"
import { ChatProvider } from "@/hooks/use-chat"
import { GroupsProvider } from "@/hooks/use-groups"
import { navigate, useRoute } from "@/lib/router"
import { LedgerSkeleton } from "@/components/ledger/ledger-states"
import { LoadingSections } from "@/components/loading-sections"

const LoginForm = lazy(() => import("@/components/login-form").then(m => ({ default: m.LoginForm })))
const CardyChat = lazy(() => import("@/components/chat/cardy-chat"))
const ChatPage = lazy(() => import("@/pages/chat-page").then(m => ({ default: m.ChatPage })))
const SignupForm = lazy(() => import("@/components/signup-form").then(m => ({ default: m.SignupForm })))
const CardsPage = lazy(() => import("@/pages/cards-page").then(m => ({ default: m.CardsPage })))
const GroupDetailPage = lazy(() => import("@/pages/group-detail-page").then(m => ({ default: m.GroupDetailPage })))
const GroupsPage = lazy(() => import("@/pages/groups-page").then(m => ({ default: m.GroupsPage })))
const LedgerPage = lazy(() => import("@/pages/ledger-page").then(m => ({ default: m.LedgerPage })))

function Redirect({ to }: { to: string }) {
  useEffect(() => { navigate(to, { replace: true }) }, [to])
  return null
}

export function App() {
  const { path, params } = useRoute()
  const { user, loading } = useAuth()
  const [currentMonth, setCurrentMonth] = useState<string>()
  if (loading) return <div className="grid min-h-svh place-items-center"><Spinner aria-label="불러오는 중" /></div>
  const authPage = path === "/login" || path === "/signup"
  if (!user) {
    if (!authPage) return <Redirect to="/login" />
    return (
      <main className="flex min-h-svh w-full items-center justify-center p-6 md:p-10">
        <div className="w-full max-w-sm">
          <Suspense fallback={<Card role="status" aria-label="불러오는 중">
            <CardHeader><Skeleton className="h-5 w-20" /><Skeleton className="h-4 w-48" /></CardHeader>
            <CardContent className="grid gap-5"><Skeleton className="h-9" /><Skeleton className="h-9" /></CardContent>
          </Card>}>
            {path === "/login" ? <LoginForm /> : <SignupForm />}
          </Suspense>
        </div>
      </main>
    )
  }

  const id = Number(params.id)
  let page
  if (!window.location.hash) return <Redirect to="/" />
  if (path === "/") page = <LedgerPage onCurrentMonth={setCurrentMonth} />
  else if (path === "/chat") page = <ChatPage currentMonth={currentMonth} />
  else if (path === "/cards") page = <CardsPage />
  else if (path === "/groups") page = <GroupsPage />
  else if (params.id && path.endsWith("/ledger")) page = <LedgerPage groupId={id} onCurrentMonth={setCurrentMonth} />
  else if (params.id) page = <GroupDetailPage groupId={id} />
  else return <Redirect to="/" />

  return (
    <GroupsProvider key={user.id}>
      <ChatProvider>
        <SidebarProvider style={{
          "--sidebar-width": "calc(var(--spacing) * 72)",
          "--header-height": "calc(var(--spacing) * 12)",
        } as CSSProperties}>
          <AppSidebar variant="inset" />
          <SidebarInset className="min-w-0">
            <Suspense fallback={path === "/chat"
              ? <div className="grid min-h-svh place-items-center"><Spinner aria-label="불러오는 중" /></div>
              : <div className="@container/main py-4 md:py-6">
                {path === "/" || path.endsWith("/ledger") ? <LedgerSkeleton /> : <LoadingSections count={path === "/groups" || path === "/cards" ? 3 : 4} />}
              </div>}>
              {page}
            </Suspense>
          </SidebarInset>
          <Suspense fallback={null}><CardyChat currentMonth={currentMonth} /></Suspense>
        </SidebarProvider>
      </ChatProvider>
    </GroupsProvider>
  )
}
