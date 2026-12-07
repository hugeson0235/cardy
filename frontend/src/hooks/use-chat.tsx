import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import {
  ApiError, dataChangedEvent, getChatStatus, resetChatConversation, sendChatMessage,
  type ChatContext, type ChatImagePayload,
} from "@/lib/api"
import { navigate, useRoute } from "@/lib/router"

export const MAX_CHAT_IMAGES = 4
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_TOTAL_IMAGE_BYTES = 15 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set<ChatImagePayload["mime_type"]>([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
])

export interface ChatAttachment extends ChatImagePayload {
  id: string
  previewUrl: string
  size: number
}

type Prompt = { message: string; context: ChatContext; images?: ChatAttachment[] }
export type ChatMessage = { id: string; role: "user" | "assistant"; text: string; images?: ChatAttachment[] }

interface ChatSessionValue {
  configured: boolean | undefined
  messages: ChatMessage[]
  failure: { detail: string; prompt: Prompt } | null
  operation: "send" | "reset" | null
  draft: string
  setDraft: (value: string) => void
  attachments: ChatAttachment[]
  addAttachments: (files: FileList | File[]) => Promise<void>
  removeAttachment: (id: string) => void
  send: (prompt: Prompt, retry?: boolean) => Promise<void>
  reset: () => Promise<void>
  floatingOpen: boolean
  setFloatingOpen: (open: boolean) => void
  maximize: () => void
  minimize: () => void
  lastLedgerContext: Pick<ChatContext, "month" | "group_id">
}

const ChatSessionContext = createContext<ChatSessionValue | null>(null)

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result)
      else reject(new Error("read failed"))
    }
    reader.onerror = () => reject(new Error("read failed"))
    reader.readAsDataURL(file)
  })
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const { path, params, query } = useRoute()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [configured, setConfigured] = useState<boolean>()
  const [failure, setFailure] = useState<{ detail: string; prompt: Prompt } | null>(null)
  const [operation, setOperation] = useState<"send" | "reset" | null>(null)
  const [draft, setDraft] = useState("")
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [floatingOpen, setFloatingOpen] = useState(() => window.matchMedia("(min-width: 768px)").matches)
  const [lastLedgerContext, setLastLedgerContext] = useState<Pick<ChatContext, "month" | "group_id">>({})
  const returnTo = useRef("/")
  const locked = useRef(false)
  const mounted = useRef(false)
  const nextId = useRef(0)
  const generation = useRef(0)
  const attachmentsRef = useRef<ChatAttachment[]>([])
  attachmentsRef.current = attachments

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

  function append(role: ChatMessage["role"], text: string, images?: ChatAttachment[]) {
    const id = String(++nextId.current)
    setMessages(previous => [...previous, { id, role, text, ...(images?.length ? { images } : {}) }])
  }

  const addAttachments = useCallback(async (input: FileList | File[]) => {
    const selected = Array.from(input)
    if (!selected.length) return
    const startGen = generation.current
    const readItems: ChatAttachment[] = []
    for (const file of selected) {
      if (!ALLOWED_IMAGE_TYPES.has(file.type as ChatImagePayload["mime_type"])) {
        toast.error("JPG, PNG, WebP, GIF 형식의 사진만 첨부할 수 있어요.")
        continue
      }
      if (file.size <= 0) {
        toast.error("빈 이미지 파일은 첨부할 수 없어요.")
        continue
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error("사진은 장당 5MB 이하만 첨부할 수 있어요.")
        continue
      }
      try {
        const previewUrl = await readAsDataUrl(file)
        if (!mounted.current || generation.current !== startGen) return
        const comma = previewUrl.indexOf(",")
        if (comma < 0) continue
        const data_base64 = previewUrl.slice(comma + 1)
        readItems.push({
          id: `${Date.now()}-${++nextId.current}`,
          filename: file.name || `photo-${nextId.current}.png`,
          mime_type: file.type as ChatImagePayload["mime_type"],
          data_base64,
          previewUrl,
          size: file.size,
        })
      } catch {
        toast.error("사진을 읽지 못했어요. 다시 선택해 주세요.")
      }
    }
    if (!readItems.length || !mounted.current || generation.current !== startGen) return
    let hitMaxCount = false
    let hitMaxTotal = false
    setAttachments(prev => {
      const next = [...prev]
      let total = prev.reduce((sum, item) => sum + item.size, 0)
      for (const item of readItems) {
        if (next.length >= MAX_CHAT_IMAGES) {
          hitMaxCount = true
          break
        }
        if (total + item.size > MAX_TOTAL_IMAGE_BYTES) {
          hitMaxTotal = true
          continue
        }
        next.push(item)
        total += item.size
      }
      return next
    })
    if (hitMaxCount) toast.error(`사진은 한 번에 최대 ${MAX_CHAT_IMAGES}장까지 첨부할 수 있어요.`)
    if (hitMaxTotal) toast.error("첨부 사진 전체 용량은 15MB 이하여야 해요.")
  }, [])

  const removeAttachment = useCallback((id: string) => {
    setAttachments(prev => prev.filter(item => item.id !== id))
  }, [])

  const send = useCallback(async (prompt: Prompt, retry = false) => {
    const trimmed = prompt.message.trim()
    const imgs = prompt.images ?? []
    if (locked.current || (!trimmed && imgs.length === 0)) return
    locked.current = true
    setOperation("send")
    setFailure(null)
    if (!retry) {
      generation.current += 1
      append("user", trimmed, imgs)
      setDraft("")
      setAttachments([])
    }
    try {
      const payloadImages: ChatImagePayload[] | undefined = imgs.length
        ? imgs.map(({ filename, mime_type, data_base64 }) => ({ filename, mime_type, data_base64 }))
        : undefined
      const response = await sendChatMessage({
        message: trimmed,
        context: prompt.context,
        conversation_id: conversationId,
        ...(payloadImages ? { images: payloadImages } : {}),
      })
      if (!mounted.current) return
      setConversationId(response.conversation_id)
      setConfigured(true)
      append("assistant", response.reply)
      window.dispatchEvent(new Event(dataChangedEvent))
    } catch (cause) {
      if (!mounted.current) return
      if (cause instanceof ApiError && cause.status === 503) setConfigured(false)
      setFailure({ prompt: { ...prompt, message: trimmed, images: imgs }, detail: cause instanceof ApiError ? cause.detail : "답변을 받지 못했어요. 연결을 확인하고 다시 시도해 주세요." })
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
      generation.current += 1
      setConversationId(null)
      setMessages([])
      setFailure(null)
      setDraft("")
      setAttachments([])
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
      configured, messages, failure, operation, draft, setDraft,
      attachments, addAttachments, removeAttachment,
      send, reset, floatingOpen, setFloatingOpen, maximize, minimize, lastLedgerContext,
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
