import type { Total, Totals } from "./api"

const currencyFormats = new Map<string, Intl.NumberFormat>()

export function formatMoney(minor: number, currency: string) {
  let format = currencyFormats.get(currency)
  if (!format) {
    format = new Intl.NumberFormat("ko-KR", { style: "currency", currency })
    currencyFormats.set(currency, format)
  }
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 0))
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
