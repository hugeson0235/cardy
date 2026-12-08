export interface User { id: number; email: string; name: string }
export interface LoginRequest { email: string; password: string }
export interface RegisterRequest extends LoginRequest { name?: string }
export interface AuthResponse { user: User }
export interface MeResponse { user: User | null }
export interface OkResponse { ok: true }

export interface Issuer { code: string; name: string; help_url: string; help_note: string }
export type SyncStatus = "current" | "waiting" | "retry" | "reauth" | "unavailable" | "disconnect_pending"
export interface CardConnection {
  issuer: string
  issuer_name: string
  linked_at: string
  disconnect_pending: boolean
  last_discovered_at: string | null
  last_success_at: string | null
  synced_through: string | null
  sync_status: SyncStatus
}
export interface Card {
  id: number
  issuer: string
  issuer_name: string
  label: string
  masked_number: string
  registered: boolean
  available: boolean
  history_start: string | null
  history_gap_before: string | null
  synced_through: string | null
  unregistered_at: string | null
}
export interface CardsOverview {
  mode: "mock" | "sandbox" | "demo" | "live"
  last_sync_at: string | null
  issuers: Issuer[]
  issuer_names: Record<string, string>
  connections: CardConnection[]
  cards: Card[]
}
export interface ConnectCardsRequest { issuer: string; username: string; password: string }
export interface ConnectCardsResponse { connection: CardConnection; cards: Card[] }
export interface DisconnectIssuerResponse extends OkResponse { issuer: string }
export interface RegisterCardsRequest { card_ids: number[] }
export interface RegisterCardsResponse { cards: Card[]; synced_count: number }
export interface UnregisterCardResponse extends OkResponse { card_id: number }
export interface RefreshResult { issuer: string; ok: boolean; synced_count: number; message?: string }
export interface RefreshCardsResponse { refreshed_at: string; results: RefreshResult[]; synced_count: number }

export interface MinorCategory { id: string; name: string }
export interface Category extends MinorCategory { minors: MinorCategory[] }
export interface CategoriesResponse { categories: Category[] }
export interface UpdateCategoryRequest { major_id: string | null; minor_id: string | null }
export interface UpdateCategoryResponse extends UpdateCategoryRequest { transaction_id: number; category_source: "manual" }

export interface DashboardQuery {
  month?: string
  q?: string
  major_id?: string
  minor_id?: string
  member_id?: number
  card_id?: number
  date?: string
  limit?: number
  offset?: number
}
export interface Total { currency: string; net_minor: number; count: number; estimated_count: number }
export type Totals = Total[]
export interface Period { from: string | null; to: string | null }
export interface DailyTotal { date: string; totals: Totals }
export interface CategoryTotal extends UpdateCategoryRequest { totals: Totals }
export interface DashboardCard {
  id: number
  name: string
  issuer: string
  issuer_name: string
  owner_id?: number
  owner_name?: string
}
export interface Transaction extends UpdateCategoryRequest {
  id: number
  occurred_on: string
  occurred_at: string
  merchant: string
  currency: string
  amount_minor: number
  net_minor: number
  status: "approved" | "canceled" | "partially_canceled"
  kind: "purchase" | "installment" | "cash_advance"
  net_estimated: boolean
  original_currency?: string | null
  original_amount_minor?: number | null
  fx_rate?: number | null
  fx_rate_date?: string | null
  fx_source?: string
  entry_source?: "sync" | "manual"
  card_id: number
  card_name: string
  issuer: string
  issuer_name: string
  category_source: "none" | "manual" | "merchant" | "model"
  category_state: "pending" | "classified" | "review" | "unidentifiable" | "failed" | "unclassified"
  owner_id?: number
  owner_name?: string
}
export interface DashboardResponse {
  month: string
  today: string
  period: Period
  comparison_period: Period
  totals: Totals
  previous_totals: Totals
  daily: DailyTotal[]
  comparison_daily: DailyTotal[]
  categories: CategoryTotal[]
  cards: DashboardCard[]
  transactions: Transaction[]
  total: number
  limit: number
  offset: number
}
export type Role = "owner" | "member"
export interface Group { id: number; name: string; role: Role }
export interface GroupSummary extends Group { member_count: number }
export interface GroupMember { id: number; name: string; role: Role; email?: string }
export interface GroupMemberTotal extends GroupMember { totals: Totals; transaction_count: number }
export interface GroupDashboardResponse extends DashboardResponse {
  group: Group
  members: GroupMemberTotal[]
  cards: (DashboardCard & { owner_id: number; owner_name: string })[]
  transactions: (Transaction & { owner_id: number; owner_name: string })[]
}
export interface GroupsResponse { groups: GroupSummary[] }
export interface CreateGroupRequest { name: string }
export interface CreateGroupResponse { group: GroupSummary }
export interface JoinGroupRequest { invite_code: string }
export interface JoinGroupResponse extends CreateGroupResponse { already_member: boolean }
export interface GroupDetail { group: Group & { invite_code: string | null }; members: GroupMember[] }
export interface InviteCodeResponse { group_id: number; invite_code: string }
export interface LeaveGroupResponse extends OkResponse { group_id: number }
export interface RemoveGroupMemberResponse extends LeaveGroupResponse { user_id: number }

export class ApiError extends Error {
  constructor(public status: number, public detail: string) {
    super(detail)
    this.name = "ApiError"
  }
}

export const sessionExpiredEvent = "cardy:session-expired"
export const dataChangedEvent = "cardy:data-changed"

export interface ChatContext {
  page: "personal" | "group" | "cards" | "groups" | "group-detail" | "chat"
  month?: string
  group_id?: number
}

export interface ChatImagePayload {
  filename: string
  mime_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif"
  data_base64: string
}

export interface ChatRequest {
  message: string
  conversation_id?: string | null
  context?: ChatContext
  images?: ChatImagePayload[]
}

export function getChatStatus() {
  return request<{ configured: boolean }>("chat/status")
}

export function sendChatMessage(body: ChatRequest) {
  return request<{ conversation_id: string; reply: string }>("chat", "POST", body)
}

export function resetChatConversation(id: string) {
  return request<OkResponse>("chat/" + encodeURIComponent(id), "DELETE")
}

async function request<T>(path: string, method = "GET", body?: object): Promise<T> {
  const response = await fetch(new URL("api/" + path, document.baseURI), {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.status === 401 && !["auth/me", "auth/login", "auth/register"].includes(path)) {
      window.dispatchEvent(new Event(sessionExpiredEvent))
      window.location.replace("#/login")
    }
    const error = await response.json().catch(() => null)
    const fallback = response.status === 413
      ? "요청 용량이 너무 커요. 첨부 파일의 크기나 개수를 줄여 다시 시도해 주세요."
      : "요청을 처리하지 못했어요."
    throw new ApiError(response.status, typeof error?.detail === "string" ? error.detail : fallback)
  }
  return response.json() as Promise<T>
}

function search(query: DashboardQuery | { issuer?: string }) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value != null && value !== "") params.set(key, String(value))
  }
  return params.size ? "?" + params.toString() : ""
}

export async function getMe() {
  return request<MeResponse>("auth/me")
}

export async function login(data: LoginRequest) {
  return request<AuthResponse>("auth/login", "POST", data)
}

export async function register(data: RegisterRequest) {
  return request<AuthResponse>("auth/register", "POST", data)
}

export async function logout() {
  return request<OkResponse>("auth/logout", "POST")
}

export async function getCards() {
  return request<CardsOverview>("cards")
}

export async function connectCards(data: ConnectCardsRequest) {
  return request<ConnectCardsResponse>("cards/connections", "POST", data)
}

export async function disconnectIssuer(issuer: string) {
  return request<DisconnectIssuerResponse>("cards/connections/" + encodeURIComponent(issuer), "DELETE")
}

export async function registerCards(cardIds: number[]) {
  const body: RegisterCardsRequest = { card_ids: cardIds }
  return request<RegisterCardsResponse>("cards/register", "POST", body)
}

export async function unregisterCard(id: number) {
  return request<UnregisterCardResponse>(`cards/${id}/registration`, "DELETE")
}

export async function refreshCards(issuer?: string) {
  return request<RefreshCardsResponse>("cards/refresh" + search({ issuer }), "POST")
}

export async function getCategories() {
  return request<CategoriesResponse>("categories")
}

export async function updateTransactionCategory(id: number, majorId: string | null, minorId: string | null) {
  const body: UpdateCategoryRequest = { major_id: majorId, minor_id: minorId }
  return request<UpdateCategoryResponse>(`transactions/${id}/category`, "PUT", body)
}

export async function getPersonalDashboard(query: DashboardQuery = {}) {
  return request<DashboardResponse>("dashboard/personal" + search(query))
}

export async function getGroupDashboard(groupId: number, query: DashboardQuery = {}) {
  return request<GroupDashboardResponse>(`dashboard/groups/${groupId}` + search(query))
}

export async function listGroups() {
  return request<GroupsResponse>("groups")
}

export async function createGroup(name: string) {
  const body: CreateGroupRequest = { name }
  return request<CreateGroupResponse>("groups", "POST", body)
}

export async function joinGroup(inviteCode: string) {
  const body: JoinGroupRequest = { invite_code: inviteCode }
  return request<JoinGroupResponse>("groups/join", "POST", body)
}

export async function getGroup(groupId: number) {
  return request<GroupDetail>(`groups/${groupId}`)
}

export async function issueInviteCode(groupId: number) {
  return request<InviteCodeResponse>(`groups/${groupId}/invite-code`, "POST")
}

export async function leaveGroup(groupId: number) {
  return request<LeaveGroupResponse>(`groups/${groupId}/leave`, "POST")
}

export async function removeGroupMember(groupId: number, userId: number) {
  return request<RemoveGroupMemberResponse>(`groups/${groupId}/members/${userId}`, "DELETE")
}
