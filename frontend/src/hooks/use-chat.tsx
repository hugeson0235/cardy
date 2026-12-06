import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import {
  ApiError, dataChangedEvent, getChatStatus, resetChatConversation, sendChatMessage, type ChatContext,
} from "@/lib/api"
import { navigate, useRoute } from "@/lib/router"

type Prompt = { message: string; context: ChatContext }
export type ChatMessage = { id: string; role: "user" | "assistant"; text: string }

interface ChatSessionValue {
  configured: boolean | undefined
  messages: ChatMessage[]
  failure: { detail: string; prompt: Prompt } | null
  operation: "send" | "reset" | null
  draft: string
  setDraft: (value: string) => void
  send: (prompt: Prompt, retry?: boolean) => Promise<void>
  reset: () => Promise<void>
  floatingOpen: boolean
  setFloatingOpen: (open: boolean) => void
  maximize: () => void
  minimize: () => void
  lastLedgerContext: Pick<ChatContext, "month" | "group_id">
}

const ChatSessionContext = createContext<ChatSessionValue | null>(null)

export function ChatProvider({ children }: { children: ReactNode }) {
  const { path, params, query } = useRoute()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [configured, setConfigured] = useState<boolean>()
  const [failure, setFailure] = useState<{ detail: string; prompt: Prompt } | null>(null)
  const [operation, setOperation] = useState<"send" | "reset" | null>(null)
  const [draft, setDraft] = useState("")
  const [floatingOpen, setFloatingOpen] = useState(() => window.matchMedia("(min-width: 768px)").matches)
  const [lastLedgerContext, setLastLedgerContext] = useState<Pick<ChatContext, "month" | "group_id">>({})
  const returnTo = useRef("/")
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

  useEffect(() => {
    if (path === "/chat") return
    const current = window.location.hash.slice(1)
    if (current && current !== "/chat") returnTo.current = current
    const requested = query.get("month")
    const month = requested && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) ? requested : undefined
    const group_id = params.id ? Number(params.id) : undefined
    setLastLedgerContext(prev => (prev.month === month && prev.group_id === group_id ? prev : { month, group_id }))
  }, [path, params.id, query])

  function append(role: ChatMessage["role"], text: string) {
    const id = String(++nextId.current)
    setMessages(previous => [...previous, { id, role, text }])
  }

  const send = useCallback(async (prompt: Prompt, retry = false) => {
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
  }, [conversationId])

  const reset = useCallback(async () => {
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
  }, [conversationId])

  const maximize = useCallback(() => {
    navigate("/chat")
  }, [])

  const minimize = useCallback(() => {
    setFloatingOpen(true)
    navigate(returnTo.current || "/")
  }, [])

  return (
    <ChatSessionContext.Provider value={{
      configured, messages, failure, operation, draft, setDraft, send, reset,
      floatingOpen, setFloatingOpen, maximize, minimize, lastLedgerContext,
    }}>
      {children}
    </ChatSessionContext.Provider>
  )
}

export function useChatSession() {
  const value = useContext(ChatSessionContext)
  if (!value) throw new Error("ChatProvider is required")
  return value
}
