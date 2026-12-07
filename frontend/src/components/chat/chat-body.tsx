import { useRef, useState, type RefObject } from "react"
import { ArrowUpIcon, ImagePlusIcon, XIcon } from "lucide-react"
import { CardyLogo } from "@/components/cardy-logo"
import {
  Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia, AttachmentTitle,
} from "@/components/ui/attachment"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { MAX_CHAT_IMAGES, useChatSession } from "@/hooks/use-chat"
import type { ChatContext } from "@/lib/api"
import { suggestions } from "./chat-context"
import { ChatThread } from "./chat-thread"

export function ChatBody({ context, inputRef, fullscreen = false }: {
  context: ChatContext
  inputRef?: RefObject<HTMLTextAreaElement | null>
  fullscreen?: boolean
}) {
  const chat = useChatSession()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const busy = chat.operation !== null
  const canSend = !busy && (chat.draft.trim().length > 0 || chat.attachments.length > 0)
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
              <EmptyDescription>지출이나 카드, 영수증 사진, 함께 쓰는 가계부에 대해 물어보세요.</EmptyDescription>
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
              disabled={busy} onClick={() => void chat.send({ message, context, images: chat.attachments })}>
              {message}
            </Button>
          ))}
        </div>
      )}
      <form
        onSubmit={event => {
          event.preventDefault()
          if (!canSend) return
          void chat.send({ message: chat.draft.trim(), context, images: chat.attachments })
        }}
        onDragOver={event => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => {
          setDragging(false)
          if (event.dataTransfer.files?.length) {
            event.preventDefault()
            void chat.addAttachments(event.dataTransfer.files)
          }
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label="사진 파일 선택"
          onChange={event => {
            if (event.target.files?.length) void chat.addAttachments(event.target.files)
            event.target.value = ""
          }}
        />
        <InputGroup className={dragging ? "ring-2 ring-ring" : undefined}>
          {chat.attachments.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-3 pt-2.5 pb-0">
              {chat.attachments.map(item => (
                <Attachment key={item.id} size="sm" className="max-w-48">
                  <AttachmentMedia variant="image">
                    <img src={item.previewUrl} alt={item.filename} />
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{item.filename}</AttachmentTitle>
                  </AttachmentContent>
                  <AttachmentActions>
                    <AttachmentAction
                      type="button"
                      aria-label={`${item.filename} 제거`}
                      disabled={busy}
                      onClick={() => chat.removeAttachment(item.id)}
                    >
                      <XIcon />
                    </AttachmentAction>
                  </AttachmentActions>
                </Attachment>
              ))}
            </InputGroupAddon>
          )}
          <InputGroupTextarea ref={inputRef} rows={1} maxLength={4000} aria-label="메시지"
            placeholder="Cardy Agent에게 물어보세요…"
            className={fullscreen ? "max-h-40 min-h-12 p-3" : "max-h-28 min-h-10 p-3"}
            value={chat.draft}
            onChange={event => chat.setDraft(event.target.value)}
            onPaste={event => {
              const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith("image/"))
              if (files.length) {
                event.preventDefault()
                void chat.addAttachments(files)
              }
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
          <InputGroupAddon align="block-end">
            <InputGroupButton
              type="button"
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              aria-label="사진 첨부"
              title="사진 첨부 (최대 4장)"
              disabled={busy || chat.attachments.length >= MAX_CHAT_IMAGES}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlusIcon />
            </InputGroupButton>
            <InputGroupButton type="submit" size="icon-sm" variant="default" className="ml-auto rounded-full"
              aria-label="보내기" disabled={!canSend}>
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  </>
}
