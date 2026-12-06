import { useRef, type ReactNode } from "react"
import { Maximize2Icon, RotateCwIcon, XIcon } from "lucide-react"
import { CardyLogo } from "@/components/cardy-logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useChatSession } from "@/hooks/use-chat"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatMonth } from "@/lib/format"
import { useRoute } from "@/lib/router"
import { ChatBody } from "./chat-body"
import { pageLabels, useChatContext } from "./chat-context"

function HeaderButton({ label, children, disabled, onClick }: {
  label: string; children: ReactNode; disabled?: boolean; onClick: () => void
}) {
  return <Tooltip>
    <TooltipTrigger asChild><Button type="button" variant="ghost" size="icon-sm" aria-label={label}
      disabled={disabled} onClick={onClick}>{children}</Button></TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
}

export default function CardyChat({ currentMonth }: { currentMonth?: string }) {
  const { path } = useRoute()
  const mobile = useIsMobile()
  const launcher = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const chat = useChatSession()
  const context = useChatContext(currentMonth, chat.lastLedgerContext)
  const busy = chat.operation !== null

  if (path === "/chat") return null

  function toggle(next: boolean) {
    chat.setFloatingOpen(next)
    if (!next) requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
    else if (!mobile) requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }

  const fab = <Button ref={launcher} type="button" aria-label="Cardy Agent 채팅 열기" onClick={() => toggle(true)}
    className="fixed right-4 bottom-4 z-40 rounded-full shadow-lg"><CardyLogo className="size-4" />Cardy Agent</Button>

  const content = <>
    <header className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
      <CardyLogo className="size-4 shrink-0" />
      {mobile ? <DrawerTitle className="shrink-0 text-sm">Cardy Agent</DrawerTitle> : <h2 className="shrink-0 text-sm font-semibold">Cardy Agent</h2>}
      <Badge variant="secondary" className="min-w-0 shrink truncate text-muted-foreground">
        {pageLabels[context.page]}{context.month && " · " + formatMonth(context.month)}
      </Badge>
      <div className="ml-auto flex shrink-0 items-center">
        <HeaderButton label="전체 화면으로 열기" onClick={chat.maximize}><Maximize2Icon /></HeaderButton>
        <HeaderButton label="새 대화" disabled={busy} onClick={() => void chat.reset()}><RotateCwIcon /></HeaderButton>
        <HeaderButton label="채팅 닫기" onClick={() => toggle(false)}><XIcon /></HeaderButton>
      </div>
    </header>
    <ChatBody context={context} inputRef={input} />
  </>

  if (mobile) return <Drawer open={chat.floatingOpen} onOpenChange={toggle} autoFocus={false}>
    {!chat.floatingOpen && <DrawerTrigger asChild>{fab}</DrawerTrigger>}
    <DrawerContent aria-describedby={undefined}
      className="h-[82dvh] overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=bottom]:max-h-[82dvh]">
      {content}
    </DrawerContent>
  </Drawer>

  if (!chat.floatingOpen) return fab
  return <Card role="region" aria-label="Cardy Agent 채팅"
    className="fixed right-4 bottom-4 z-40 flex h-[min(560px,calc(100svh-5rem))] w-[min(400px,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-xl border bg-card py-0 text-card-foreground shadow-xl">
    {content}
  </Card>
}
