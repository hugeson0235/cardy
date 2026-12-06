const amountFormat = new Intl.NumberFormat("ko-KR")
const compactFormat = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 })
const seoulDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" })
const seoulTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short",
})
const percentFormat = new Intl.NumberFormat("ko-KR", {
  style: "percent", maximumFractionDigits: 1, signDisplay: "exceptZero",
})

const currencyFormatters = new Map()
const ZERO_DECIMAL = new Set("BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" "))
const THREE_DECIMAL = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "))
const FOUR_DECIMAL = new Set(["CLF", "UYW"])

function minorDigits(currency) {
  if (ZERO_DECIMAL.has(currency)) return 0
  if (THREE_DECIMAL.has(currency)) return 3
  if (FOUR_DECIMAL.has(currency)) return 4
  return 2
}

function currencyFormat(currency) {
  if (!currencyFormatters.has(currency)) {
    const digits = minorDigits(currency)
    currencyFormatters.set(currency, new Intl.NumberFormat("ko-KR", {
      style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    }))
  }
  return currencyFormatters.get(currency)
}

// Match ledger/codef.py minor-unit storage scale for both conversion and display precision.
export function money(minor, currency = "KRW") {
  if (currency === "KRW") return `${number(minor)}원`
  const digits = minorDigits(currency)
  return currencyFormat(currency).format(minor / 10 ** digits)
}

export function compactMoney(minor, currency) {
  if (currency !== "KRW") return money(minor, currency)
  return `${compactFormat.format(minor)}원`
}

export const number = (value) => amountFormat.format(value)
export const percent = (ratio) => percentFormat.format(ratio)
export const todayInSeoul = () => seoulDate.format(new Date())
export const dateTime = (value) => seoulTime.format(new Date(value))
export const dayNumber = (date) => Number(date.slice(-2))

export function monthLabel(month) {
  const [year, number] = month.split("-")
  return `${year}년 ${Number(number)}월`
}

export function dayLabel(date) {
  const [, month, day] = date.split("-")
  return `${Number(month)}월 ${Number(day)}일`
}

export function shiftMonth(month, amount) {
  const date = new Date(`${month}-01T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + amount)
  return date.toISOString().slice(0, 7)
}

export function netTotal(totals, currency) {
  return totals.find((total) => total.currency === currency)?.net_minor ?? 0
}

export function primaryCurrency(totals, previousTotals) {
  const pool = totals.length ? totals : previousTotals
  if (pool.some(({ currency }) => currency === "KRW")) return "KRW"
  return [...pool].sort((a, b) => b.count - a.count)[0]?.currency ?? "KRW"
}

function cumulative(days, period, currency) {
  if (!period.from || !period.to) return []
  const byDate = new Map(days.map(({ date, totals }) => [date, netTotal(totals, currency)]))
  const result = []
  const date = new Date(`${period.from}T00:00:00Z`)
  let net = 0

  while (date.toISOString().slice(0, 10) <= period.to) {
    const key = date.toISOString().slice(0, 10)
    net += byDate.get(key) ?? 0
    result.push({ date: key, net })
    date.setUTCDate(date.getUTCDate() + 1)
  }
  return result
}

export function spendingTrend(dashboard, currency) {
  const current = cumulative(dashboard.daily, dashboard.period, currency)
  const previous = cumulative(dashboard.comparison_daily, dashboard.comparison_period, currency)
  return Array.from({ length: Math.max(current.length, previous.length) }, (_, index) => ({
    day: dayNumber((current[index] ?? previous[index]).date),
    current: current[index]?.net ?? null,
    previous: previous[index]?.net ?? null,
  }))
}
