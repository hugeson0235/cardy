import { useRef, useState, type ReactNode } from "react"
import { ArrowUpIcon, RotateCwIcon, XIcon } from "lucide-react"
import { CardyLogo } from "@/components/cardy-logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Drawer, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import { formatMonth } from "@/lib/format"
import { pageLabels, suggestions, useChatContext } from "./chat-context"
import { ChatThread } from "./chat-thread"
import { useChat } from "./use-chat"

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
  const mobile = useIsMobile()
  const [open, setOpen] = useState(() => window.matchMedia("(min-width: 768px)").matches)
  const launcher = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const chat = useChat()
  const context = useChatContext(currentMonth)
  const busy = chat.operation !== null

  function toggle(next: boolean) {
    setOpen(next)
    if (!next) requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }))
    else if (!mobile) requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }

  const fab = <Button ref={launcher} type="button" aria-label="Cardy 채팅 열기" onClick={() => toggle(true)}
    className="fixed right-4 bottom-4 z-40 rounded-full shadow-lg"><CardyLogo className="size-4" />Cardy</Button>

  const content = <>
    <header className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
      <CardyLogo className="size-4 shrink-0" />
      {mobile ? <DrawerTitle className="text-sm">Cardy</DrawerTitle> : <h2 className="text-sm font-semibold">Cardy</h2>}
      <Badge variant="secondary" className="shrink truncate text-muted-foreground">
        {pageLabels[context.page]}{context.month && " · " + formatMonth(context.month)}
      </Badge>
      <div className="ml-auto flex items-center">
        <HeaderButton label="새 대화" disabled={busy} onClick={() => void chat.reset()}><RotateCwIcon /></HeaderButton>
        <HeaderButton label="채팅 닫기" onClick={() => toggle(false)}><XIcon /></HeaderButton>
      </div>
    </header>
    {chat.configured === false && <p role="status" className="mx-4 mt-3 rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      에이전트 배포 연결 대기 중이에요. 배포가 완료되면 바로 대화할 수 있어요.
    </p>}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
      {chat.messages.length === 0 ? <Empty className="py-4 md:p-6"><EmptyHeader>
        <EmptyMedia variant="icon"><CardyLogo className="size-5" /></EmptyMedia>
        <EmptyTitle>무엇을 도와드릴까요?</EmptyTitle>
        <EmptyDescription>지출이나 카드, 함께 쓰는 가계부에 대해 물어보세요.</EmptyDescription>
      </EmptyHeader></Empty> : <ChatThread messages={chat.messages} pending={chat.operation === "send"}
        error={chat.failure?.detail} onRetry={() => { if (chat.failure) void chat.send(chat.failure.prompt, true) }} />}
    </div>
    <div className="flex shrink-0 flex-col gap-3 px-4 pt-2 pb-4">
      {chat.messages.length === 0 && <div aria-label="추천 질문" role="group"
        className="flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {suggestions[context.page].map(message => <Button key={message} type="button" variant="outline" size="sm"
          className="shrink-0" disabled={busy} onClick={() => void chat.send({ message, context })}>{message}</Button>)}
      </div>}
      <form onSubmit={event => {
        event.preventDefault()
        void chat.send({ message: chat.draft.trim(), context })
      }}>
        <InputGroup>
          <InputGroupTextarea ref={input} rows={1} maxLength={4000} aria-label="메시지" placeholder="Cardy에게 물어보세요…"
            className="max-h-28 min-h-10 p-3" value={chat.draft} onChange={event => chat.setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
          <InputGroupAddon align="block-end">
            <InputGroupButton type="submit" size="icon-sm" variant="default" className="ml-auto rounded-full"
              aria-label="보내기" disabled={busy || !chat.draft.trim()}><ArrowUpIcon /></InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  </>

  if (mobile) return <Drawer open={open} onOpenChange={toggle} autoFocus={false}>
    {!open && <DrawerTrigger asChild>{fab}</DrawerTrigger>}
    <DrawerContent aria-describedby={undefined}
      className="h-[82dvh] overflow-hidden bg-card pb-[env(safe-area-inset-bottom)] data-[vaul-drawer-direction=bottom]:max-h-[82dvh]">
      {content}
    </DrawerContent>
  </Drawer>

  if (!open) return fab
  return <Card role="region" aria-label="Cardy 채팅"
    className="fixed right-4 bottom-4 z-40 flex h-[min(560px,calc(100svh-5rem))] w-[min(400px,calc(100vw-2rem))] flex-col gap-0 overflow-hidden rounded-xl border bg-card py-0 text-card-foreground shadow-xl">
    {content}
  </Card>
}

