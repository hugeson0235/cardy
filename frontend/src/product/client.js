export async function request(path, { method = "GET", body, signal } = {}) {
  const response = await fetch(`./api/${path.replace(/^\/?(?:api\/)?/, "")}`, {
    method, signal, credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    const detail = data?.detail
    const message = typeof detail === "string" ? detail : detail?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요."
    throw Object.assign(new Error(message), { status: response.status, code: detail?.code, retryAfter: Number(response.headers.get("Retry-After")) || 0 })
  }
  return data
}

function currencyFormatter(currency) {
  return new Intl.NumberFormat("ko-KR", { style: "currency", currency })
}

export function majorAmount(minor, currency, formatter = currencyFormatter(currency)) {
  return minor / 10 ** formatter.resolvedOptions().maximumFractionDigits
}

export function money(minor = 0, currency = "KRW") {
  try {
    const number = currencyFormatter(currency)
    const value = majorAmount(minor, currency, number)
    if (currency === "KRW") return `${value.toLocaleString("ko-KR")}원`
    return number.format(value)
  } catch {
    return `${minor.toLocaleString("ko-KR")} ${currency}`
  }
}

export function dateLabel(value, options = {}) {
  if (!value) return "기록 없음"
  const timestamp = new Date(value.length === 10 ? `${value}T12:00:00+09:00` : value)
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", ...options }).format(timestamp)
}

export const formatNumber = (number) => new Intl.NumberFormat("ko-KR").format(number)

export function currentMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit" }).formatToParts(new Date())
  return parts.filter(({ type }) => ["year", "month"].includes(type)).map(({ value }) => value).join("-")
}

export function monthLabel(month) {
  const [year, number] = month.split("-")
  return `${year}년 ${Number(number)}월`
}

export function shiftMonth(month, step) {
  const [year, number] = month.split("-").map(Number)
  const shifted = new Date(0)
  shifted.setUTCFullYear(year, number - 1 + step, 1)
  if (shifted.getUTCFullYear() < 1 || shifted.getUTCFullYear() > 9999) return month
  return shifted.toISOString().slice(0, 7)
}
