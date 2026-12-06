async function request(path, method = "GET", { body, signal } = {}) {
  let response
  try {
    response = await fetch(`./api/${path}`, {
      method,
      credentials: "same-origin",
      signal,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new Error("서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    const detail = data?.detail
    throw new Error(typeof detail === "string" ? detail : "요청을 처리하지 못했어요. 다시 시도해 주세요.")
  }
  return data
}

export const register = (body) => request("auth/register", "POST", { body })
export const login = (body) => request("auth/login", "POST", { body })
export const logout = () => request("auth/logout", "POST")
export const getSession = (signal) => request("auth/me", "GET", { signal })

export const getCards = (signal) => request("cards", "GET", { signal })
export const connectCards = (body) => request("cards/connections", "POST", { body })
export const disconnectCards = (issuer) => request(`cards/connections/${issuer}`, "DELETE")
export const registerCards = (card_ids) => request("cards/register", "POST", { body: { card_ids } })
export const unregisterCard = (cardId) => request(`cards/${cardId}/registration`, "DELETE")
export const refreshCards = () => request("cards/refresh", "POST")

export const getCategories = (signal) => request("categories", "GET", { signal })
export const setCategory = (id, major_id, minor_id) =>
  request(`transactions/${id}/category`, "PUT", { body: { major_id, minor_id } })

function dashboard(path, { month, q, major_id, minor_id, card_id, date, limit = 100, offset = 0 }, signal) {
  const query = new URLSearchParams({ month, limit, offset })
  if (q) query.set("q", q)
  if (major_id) query.set("major_id", major_id)
  if (minor_id) query.set("minor_id", minor_id)
  if (card_id) query.set("card_id", card_id)
  if (date) query.set("date", date)
  return request(`dashboard/${path}?${query}`, "GET", { signal })
}

export const getPersonalDashboard = (filters, signal) => dashboard("personal", filters, signal)
export const getGroupDashboard = (id, filters, signal) => dashboard(`groups/${id}`, filters, signal)

export const getGroups = (signal) => request("groups", "GET", { signal })
export const createGroup = (name) => request("groups", "POST", { body: { name } })
export const getGroup = (id, signal) => request(`groups/${id}`, "GET", { signal })
export const issueInvite = (id) => request(`groups/${id}/invite-code`, "POST")
export const joinGroup = (invite_code) => request("groups/join", "POST", { body: { invite_code } })
export const leaveGroup = (id) => request(`groups/${id}/leave`, "POST")
export const removeMember = (id, userId) => request(`groups/${id}/members/${userId}`, "DELETE")
