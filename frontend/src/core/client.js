/**
 * Perform a same-origin JSON API request under `./api/` with CardNote error normalization.
 */
export async function request(path, { method = "GET", body, signal } = {}) {
  const response = await fetch(`./api/${path.replace(/^\/?(?:api\/)?/, "")}`, {
    method,
    signal,
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (!response.ok) {
    const detail = data?.detail
    const message = typeof detail === "string" ? detail : detail?.message || "요청을 처리하지 못했어요. 다시 시도해 주세요."
    throw Object.assign(new Error(message), {
      status: response.status,
      code: detail?.code,
      retryAfter: Number(response.headers.get("Retry-After")) || 0,
    })
  }
  return data
}

function currencyFormatter(currency) {
  return new Intl.NumberFormat("ko-KR", { style: "currency", currency })
}

/**
 * Convert minor currency units (e.g. cents) to major units using currency fraction digits.
 */
export function majorAmount(minor, currency, formatter = currencyFormatter(currency)) {
  return minor / 10 ** formatter.resolvedOptions().maximumFractionDigits
}

/**
 * Format minor currency units into Korean display money text.
 */
export function money(minor = 0, currency = "KRW") {
  const safeMinor = minor ?? 0
  try {
    const number = currencyFormatter(currency)
    const value = majorAmount(safeMinor, currency, number)
    if (currency === "KRW") return `${value.toLocaleString("ko-KR")}원`
    return number.format(value)
  } catch {
    return `${safeMinor.toLocaleString("ko-KR")} ${currency}`
  }
}

/**
 * Format an ISO date or timestamp in Asia/Seoul (KST).
 */
export function dateLabel(value, options = {}) {
  if (!value) return "기록 없음"
  // Anchor YYYY-MM-DD at noon KST to prevent UTC midnight timezone day shifts.
  const timestamp = new Date(typeof value === "string" && value.length === 10 ? `${value}T12:00:00+09:00` : value)
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", ...options }).format(timestamp)
}

export const formatNumber = (number) => new Intl.NumberFormat("ko-KR").format(number)

/**
 * Return the current YYYY-MM in Asia/Seoul (KST).
 */
export function currentMonth() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit" }).formatToParts(new Date())
  return parts.filter(({ type }) => ["year", "month"].includes(type)).map(({ value }) => value).join("-")
}

/**
 * Format YYYY-MM as `YYYY년 M월`.
 */
export function monthLabel(month) {
  const [year, number] = String(month || "").split("-")
  return `${year}년 ${Number(number)}월`
}

/**
 * Clamp year and monthNumber independently into the supported `0001-01`..`9999-12` range.
 */
export function clampMonth(year, monthNumber) {
  const parsedYear = Math.trunc(Number(year))
  const parsedMonth = Math.trunc(Number(monthNumber))
  const safeYear = Number.isFinite(parsedYear) ? Math.min(9999, Math.max(1, parsedYear)) : 1
  const safeMonth = Number.isFinite(parsedMonth) ? Math.min(12, Math.max(1, parsedMonth)) : 1
  return `${String(safeYear).padStart(4, "0")}-${String(safeMonth).padStart(2, "0")}`
}

/**
 * Shift a YYYY-MM string by `step` months, clamping safely within `0001-01`..`9999-12`.
 */
export function shiftMonth(month, step) {
  const [year, number] = String(month || "").split("-").map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(number) || !Number.isFinite(step)) return currentMonth()
  const shifted = new Date(0)
  shifted.setUTCFullYear(year, number - 1 + step, 1)
  const shiftedYear = shifted.getUTCFullYear()
  if (shiftedYear < 1) return "0001-01"
  if (shiftedYear > 9999) return "9999-12"
  return shifted.toISOString().slice(0, 7)
}
