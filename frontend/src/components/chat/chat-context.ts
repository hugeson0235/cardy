import { useRoute } from "@/lib/router"
import type { ChatContext } from "@/lib/api"

export const pageLabels: Record<ChatContext["page"], string> = {
  personal: "내 가계부",
  group: "그룹 가계부",
  cards: "카드 관리",
  groups: "그룹 관리",
  "group-detail": "그룹 상세",
  chat: "Cardy Agent",
}

export const suggestions: Record<ChatContext["page"], string[]> = {
  personal: ["이번 달 지출 요약해 줘", "미분류 거래 확인해 줘", "거래 내역 새로고침해 줘", "그룹 가계부 목록 보여 줘"],
  group: ["그룹 지출 요약해 줘", "멤버별 지출 비교해 줘", "가장 큰 거래 찾아 줘", "미분류 거래 확인해 줘"],
  cards: ["등록한 카드 보여 줘", "카드별 지출 비교해 줘", "카드 연결 상태 알려 줘", "거래 내역 새로고침해 줘"],
  groups: ["그룹 목록 보여 줘", "내가 만든 그룹 찾아 줘", "그룹 만드는 법 알려 줘", "초대 코드 사용법 알려 줘"],
  "group-detail": ["그룹 멤버 보여 줘", "그룹장 알려 줘", "초대 방법 알려 줘", "그룹 지출 요약해 줘"],
  chat: ["이번 달 지출 요약해 줘", "미분류 거래 확인해 줘", "거래 내역 새로고침해 줘", "그룹 가계부 목록 보여 줘"],
}

export function useChatContext(currentMonth?: string, fallback?: Pick<ChatContext, "month" | "group_id">): ChatContext {
  const { path, params, query } = useRoute()
  if (path === "/chat") return { page: "chat", month: fallback?.month ?? currentMonth, ...(fallback?.group_id ? { group_id: fallback.group_id } : {}) }
  if (path === "/cards") return { page: "cards" }
  if (path === "/groups") return { page: "groups" }
  const group = params.id ? { group_id: Number(params.id) } : {}
  if (params.id && !path.endsWith("/ledger")) return { page: "group-detail", ...group }
  const requested = query.get("month")
  const month = requested && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) ? requested : currentMonth
  return { page: params.id ? "group" : "personal", month, ...group }
}

