import type { Total, Totals } from "./api"

const currencyFormats = new Map<string, Intl.NumberFormat>()
const ZERO_DECIMAL = new Set([
  "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF",
])
const THREE_DECIMAL = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"])
const FOUR_DECIMAL = new Set(["CLF", "UYW"])

export function currencyPlaces(currency: string) {
  const code = currency.toUpperCase()
  if (ZERO_DECIMAL.has(code)) return 0
  if (THREE_DECIMAL.has(code)) return 3
  if (FOUR_DECIMAL.has(code)) return 4
  return 2
}

export function formatMoney(minor: number, currency: string) {
  const code = currency.toUpperCase()
  let format = currencyFormats.get(code)
  if (!format) {
    const places = currencyPlaces(code)
    format = new Intl.NumberFormat("ko-KR", {
      style: "currency",
      currency: code,
      minimumFractionDigits: places === 0 ? 0 : Math.min(places, 2),
      maximumFractionDigits: places,
    })
    currencyFormats.set(code, format)
  }
  return format.format(minor / 10 ** currencyPlaces(code))
}

export function primaryTotal(totals: Totals): Total {
  return totals.find((total) => total.currency === "KRW")
    ?? { currency: "KRW", net_minor: 0, count: 0, estimated_count: 0 }
}

const dateFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" })
const dateTimeFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "Asia/Seoul" })

// Transaction times are already local wall-clock values.
export function formatTime(time: string) {
  return time.slice(0, 5)
}

export function formatRefreshResult(count: number) {
  return count ? `새 거래 ${count.toLocaleString("ko-KR")}건을 가져왔어요` : "새 거래가 없어요"
}

export function formatDate(date: string | null) {
  return date ? dateFormat.format(new Date(date)) : "—"
}

export function formatDateTime(date: string | null) {
  return date ? dateTimeFormat.format(new Date(date)) : "—"
}

export function formatMonth(month: string) {
  const [year, number] = month.split("-")
  return `${year}년 ${Number(number)}월`
}

export function shiftMonth(month: string, amount: number) {
  const date = new Date(month + "-01T00:00:00Z")
  date.setUTCMonth(date.getUTCMonth() + amount)
  return date.toISOString().slice(0, 7)
}
