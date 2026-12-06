import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import {
  ApiError, dataChangedEvent, getChatStatus, resetChatConversation, sendChatMessage, type ChatContext,
} from "@/lib/api"

type Prompt = { message: string; context: ChatContext }
export type ChatMessage = { id: string; role: "user" | "assistant"; text: string }

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [configured, setConfigured] = useState<boolean>()
  const [failure, setFailure] = useState<{ detail: string; prompt: Prompt } | null>(null)
  const [operation, setOperation] = useState<"send" | "reset" | null>(null)
  const [draft, setDraft] = useState("")
  const locked = useRef(false)
  const mounted = useRef(false)
  const nextId = useRef(0)

  useEffect(() => {
    mounted.current = true
    getChatStatus().then(status => {
      if (mounted.current) setConfigured(status.configured)
    }).catch(() => { /* The send endpoint can still be used if the status check fails. */ })
    return () => { mounted.current = false }
  }, [])

  function append(role: ChatMessage["role"], text: string) {
    const id = String(++nextId.current)
    setMessages(previous => [...previous, { id, role, text }])
  }

  async function send(prompt: Prompt, retry = false) {
    if (locked.current || !prompt.message.trim()) return
    locked.current = true
    setOperation("send")
    setFailure(null)
    if (!retry) {
      append("user", prompt.message)
      setDraft("")
    }
    try {
      const response = await sendChatMessage({ ...prompt, conversation_id: conversationId })
      if (!mounted.current) return
      setConversationId(response.conversation_id)
      setConfigured(true)
      append("assistant", response.reply)
      window.dispatchEvent(new Event(dataChangedEvent))
    } catch (cause) {
      if (!mounted.current) return
      if (cause instanceof ApiError && cause.status === 503) setConfigured(false)
      setFailure({ prompt, detail: cause instanceof ApiError ? cause.detail : "답변을 받지 못했어요. 연결을 확인하고 다시 시도해 주세요." })
    } finally {
      locked.current = false
      if (mounted.current) setOperation(null)
    }
  }

  async function reset() {
    if (locked.current) return
    locked.current = true
    setOperation("reset")
    try {
      if (conversationId) await resetChatConversation(conversationId)
      if (!mounted.current) return
      setConversationId(null)
      setMessages([])
      setFailure(null)
      setDraft("")
    } catch (cause) {
      if (mounted.current) toast.error(cause instanceof ApiError ? cause.detail : "대화를 초기화하지 못했어요. 다시 시도해 주세요.")
    } finally {
      locked.current = false
      if (mounted.current) setOperation(null)
    }
  }

  return { configured, messages, failure, operation, draft, setDraft, send, reset }
}

