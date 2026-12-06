import { useEffect, useRef } from "react"
import { Minimize2Icon, RotateCwIcon } from "lucide-react"
import { ChatBody } from "@/components/chat/chat-body"
import { useChatContext } from "@/components/chat/chat-context"
import { SiteHeader } from "@/components/site-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useChatSession } from "@/hooks/use-chat"
import { formatMonth } from "@/lib/format"

export function ChatPage({ currentMonth }: { currentMonth?: string }) {
  const chat = useChatSession()
  const context = useChatContext(currentMonth, chat.lastLedgerContext)
  const input = useRef<HTMLTextAreaElement>(null)
  const busy = chat.operation !== null

  useEffect(() => {
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
  }, [])

  return (
    <div className="flex h-svh max-h-svh min-h-0 flex-col md:h-[calc(100svh-1rem)]">
      <SiteHeader title="Cardy Agent">
        {context.month && (
          <Badge variant="secondary" className="hidden text-muted-foreground sm:inline-flex">
            {formatMonth(context.month)} 기준
          </Badge>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="outline" size="sm" aria-label="새 대화" disabled={busy}
              className="max-sm:size-8 max-sm:px-0" onClick={() => void chat.reset()}>
              <RotateCwIcon />
              <span className="hidden sm:inline">새 대화</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent>새 대화</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button type="button" variant="outline" size="icon-sm" aria-label="플로팅 채팅으로 돌아가기"
              onClick={chat.minimize}>
              <Minimize2Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>플로팅 채팅으로 돌아가기</TooltipContent>
        </Tooltip>
      </SiteHeader>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <ChatBody context={context} inputRef={input} fullscreen />
      </div>
    </div>
  )
}
