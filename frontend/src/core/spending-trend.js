const dayMs = 24 * 60 * 60 * 1000

function accumulateDaily(rows, period, currency) {
  if (!period?.from || !period?.to) return []
  const daily = new Map((rows ?? []).map(({ date, totals }) => [date, totals.find((entry) => entry.currency === currency)]))
  const start = Date.parse(`${period.from}T00:00:00Z`)
  const end = Date.parse(`${period.to}T00:00:00Z`)
  const result = []
  let cumulative = 0
  for (let timestamp = start; timestamp <= end; timestamp += dayMs) {
    const date = new Date(timestamp).toISOString().slice(0, 10)
    const day = daily.get(date)
    const net = day?.net_minor ?? 0
    cumulative += net
    result.push({ date, net, cumulative, count: day?.count ?? 0 })
  }
  return result
}

/**
 * Build aligned daily cumulative spending series for current and comparison periods.
 */
export function buildSpendingTrend(data, currency) {
  const current = accumulateDaily(data?.daily, data?.period, currency)
  const previous = accumulateDaily(data?.comparison_daily ?? [], data?.comparison_period, currency)
  return Array.from({ length: Math.max(current.length, previous.length) }, (_, index) => ({
    current: current[index] ?? null,
    previous: previous[index] ?? null,
  }))
}
