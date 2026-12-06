import type { RefObject } from "react"
import { ArrowUpIcon } from "lucide-react"
import { CardyLogo } from "@/components/cardy-logo"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { useChatSession } from "@/hooks/use-chat"
import type { ChatContext } from "@/lib/api"
import { suggestions } from "./chat-context"
import { ChatThread } from "./chat-thread"

export function ChatBody({ context, inputRef, fullscreen = false }: {
  context: ChatContext
  inputRef?: RefObject<HTMLTextAreaElement | null>
  fullscreen?: boolean
}) {
  const chat = useChatSession()
  const busy = chat.operation !== null
  const container = fullscreen ? "mx-auto w-full max-w-3xl" : "w-full"

  return <>
    {chat.configured === false && (
      <div className={container + (fullscreen ? " px-4 pt-3 md:px-6" : " px-4 pt-3")}>
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          에이전트 배포 연결 대기 중이에요. 배포가 완료되면 바로 대화할 수 있어요.
        </p>
      </div>
    )}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {chat.messages.length === 0 ? (
        <div className={container + " flex flex-1 flex-col justify-center"}>
          <Empty className={fullscreen ? "py-10 md:p-12" : "py-4 md:p-6"}>
            <EmptyHeader>
              <EmptyMedia variant="icon"><CardyLogo className="size-5" /></EmptyMedia>
              <EmptyTitle>무엇을 도와드릴까요?</EmptyTitle>
              <EmptyDescription>지출이나 카드, 함께 쓰는 가계부에 대해 물어보세요.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </div>
      ) : (
        <ChatThread
          messages={chat.messages}
          pending={chat.operation === "send"}
          error={chat.failure?.detail}
          fullscreen={fullscreen}
          onRetry={() => { if (chat.failure) void chat.send(chat.failure.prompt, true) }}
        />
      )}
    </div>
    <div className={container + (fullscreen ? " flex shrink-0 flex-col gap-3 px-4 pt-2 pb-6 md:px-6" : " flex shrink-0 flex-col gap-3 px-4 pt-2 pb-4")}>
      {chat.messages.length === 0 && (
        <div aria-label="추천 질문" role="group"
          className="flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {suggestions[context.page].map(message => (
            <Button key={message} type="button" variant="outline" size="sm" className="shrink-0"
              disabled={busy} onClick={() => void chat.send({ message, context })}>
              {message}
            </Button>
          ))}
        </div>
      )}
      <form onSubmit={event => {
        event.preventDefault()
        void chat.send({ message: chat.draft.trim(), context })
      }}>
        <InputGroup>
          <InputGroupTextarea ref={inputRef} rows={1} maxLength={4000} aria-label="메시지"
            placeholder="Cardy Agent에게 물어보세요…"
            className={fullscreen ? "max-h-40 min-h-12 p-3" : "max-h-28 min-h-10 p-3"}
            value={chat.draft}
            onChange={event => chat.setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
          <InputGroupAddon align="block-end">
            <InputGroupButton type="submit" size="icon-sm" variant="default" className="ml-auto rounded-full"
              aria-label="보내기" disabled={busy || !chat.draft.trim()}>
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  </>
}
