import { useEffect, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"
import { toast } from "sonner"
import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Button } from "@/components/ui/button"
import { Message, MessageContent, MessageFooter } from "@/components/ui/message"
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem,
  MessageScrollerProvider, MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { Spinner } from "@/components/ui/spinner"
import { ReplyText } from "./reply-text"
import type { ChatMessage } from "@/hooks/use-chat"

function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      toast.error("답변을 복사하지 못했어요.")
    }
  }
  return <Button type="button" variant="ghost" size="icon-sm" aria-label={copied ? "복사됨" : "복사"} onClick={copy}>
    {copied ? <CheckIcon /> : <CopyIcon />}
  </Button>
}

export function ChatThread({ messages, pending, error, fullscreen = false, onRetry }: {
  messages: ChatMessage[]
  pending: boolean
  error?: string
  fullscreen?: boolean
  onRetry: () => void
}) {
  return <MessageScrollerProvider autoScroll>
    <MessageScroller>
      <MessageScrollerViewport aria-label="대화 내역">
        <MessageScrollerContent aria-live="polite" aria-busy={pending}
          className={fullscreen ? "mx-auto w-full max-w-3xl gap-4 px-4 py-6 md:px-6" : "gap-4 p-4"}>
          {messages.map(msg => <MessageScrollerItem key={msg.id} messageId={msg.id} scrollAnchor={msg.role === "user"}>
            {msg.role === "user"
              ? <Message align="end"><MessageContent><Bubble align="end" variant="muted" className="flex flex-col gap-2">
                {msg.images && msg.images.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {msg.images.map(img => (
                      <img key={img.id} src={img.previewUrl} alt={img.filename}
                        className="h-24 w-24 rounded-lg border border-border/60 object-cover" />
                    ))}
                  </div>
                )}
                {msg.text && <BubbleContent className="whitespace-pre-wrap">{msg.text}</BubbleContent>}
              </Bubble></MessageContent></Message>
              : <Message><MessageContent className="gap-2">
                <ReplyText text={msg.text} />
                <MessageFooter><CopyReply text={msg.text} /></MessageFooter>
              </MessageContent></Message>}
          </MessageScrollerItem>)}
          {pending && <MessageScrollerItem messageId="pending"><Message><MessageContent>
            <div role="status" className="flex items-center gap-2 text-muted-foreground"><Spinner />답변을 준비하고 있어요...</div>
          </MessageContent></Message></MessageScrollerItem>}
          {error && <MessageScrollerItem messageId="error"><Message><MessageContent>
            <p role="alert" className="text-destructive">{error}</p>
            <Button type="button" size="sm" variant="outline" className="self-start" onClick={onRetry}>다시 시도</Button>
          </MessageContent></Message></MessageScrollerItem>}
        </MessageScrollerContent>
      </MessageScrollerViewport>
      <MessageScrollerButton aria-label="마지막 메시지로 이동" />
    </MessageScroller>
  </MessageScrollerProvider>
}

