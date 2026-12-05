export const typeLabels = {
  purchase: "일시불",
  installment: "할부",
  cash_advance: "현금서비스",
  approved: "승인",
  canceled: "취소",
  partially_canceled: "부분취소",
}

export const categoryStatus = {
  pending: "분류 대기",
  failed: "분류 오류",
  unidentifiable: "식별 불가",
}

/**
 * Format a concise `카드명 · 끝 4자리` label from a transaction or card record.
 */
export function shortCardLabel(row) {
  const label = row?.card_label || row?.label || "등록 카드"
  const tail = (row?.card_masked_number || row?.masked_number || "").match(/[0-9]{4}$/)?.[0]
  return tail ? `${label} · ${tail}` : label
}

/**
 * Return the Korean attribution label for how a transaction category was set.
 */
export function categorySource(category) {
  if (category?.reviewed) return "내가 확인"
  if (category?.source === "manual") return "내가 수정"
  if (category?.source === "merchant") return "가맹점 매핑"
  if (category?.source === "model") return "자동 분류"
  return "아직 분류되지 않음"
}

/**
 * Resolve the display label for a transaction's assigned category or classification state.
 */
export function categoryDisplay(row, taxonomy) {
  const category = row?.category
  if (!category) return "분류 대기"
  if (category.minor_id) return taxonomy?.minor?.[category.minor_id] || taxonomy?.major?.[category.major_id] || "카테고리"
  if (category.major_id) return taxonomy?.major?.[category.major_id] || "카테고리"
  return categoryStatus[category.state] || "미분류"
}

/**
 * Aggregate major/minor category spending, member subtotals, and matching month-over-month deltas.
 */
export function buildCategoryBreakdown(data, currency) {
  const changesByKey = new Map(
    (data?.category_changes ?? [])
      .filter((entry) => entry.currency === currency)
      .map((entry) => [entry.major_id ?? "unclassified", entry.delta_minor]),
  )
  const groups = new Map()
  let hasNegativeSubtotal = false
  for (const entry of data?.categories ?? []) {
    const subtotal = entry.totals.find((row) => row.currency === currency)
    if (!subtotal) continue
    if (subtotal.net_minor < 0) hasNegativeSubtotal = true
    const key = entry.major_id ?? "unclassified"
    const current = groups.get(key) ?? {
      key,
      major_id: entry.major_id ?? null,
      amount: 0,
      delta_minor: changesByKey.get(key) ?? null,
      expenses: [],
      members: new Map(),
    }
    current.amount += subtotal.net_minor
    for (const member of entry.members ?? []) {
      const match = member.totals.find((value) => value.currency === currency)
      if (match) {
        if (match.net_minor < 0) hasNegativeSubtotal = true
        current.members.set(member.member_id, (current.members.get(member.member_id) ?? 0) + match.net_minor)
      }
    }
    if (entry.major_id) {
      current.expenses.push({ id: entry.minor_id ?? "unspecified", amount: subtotal.net_minor })
    }
    groups.set(key, current)
  }

  const items = [...groups.values()]
    .map((item) => ({
      ...item,
      expenses: item.expenses.sort((a, b) => b.amount - a.amount),
      members: [...item.members.entries()]
        .map(([member_id, amount]) => ({ member_id, amount }))
        .sort((a, b) => b.amount - a.amount),
    }))
    .sort((a, b) => b.amount - a.amount)

  const total = (data?.totals ?? []).find((row) => row.currency === currency)?.net_minor ?? 0
  const allPositive = total > 0 && !hasNegativeSubtotal && items.every((item) => item.amount >= 0)
  return { items, total, allPositive }
}

/**
 * Return all currency-matched category changes sorted by absolute delta descending.
 */
export function buildAllCategoryChanges(data, currency) {
  return (data?.category_changes ?? [])
    .filter((entry) => entry.currency === currency)
    .slice()
    .sort((a, b) => {
      const diff = Math.abs(b.delta_minor) - Math.abs(a.delta_minor)
      if (diff !== 0) return diff
      return (a.major_id ?? "").localeCompare(b.major_id ?? "")
    })
}

/**
 * Group chronologically sorted transaction lists by date, omitting dividers for amount sorts.
 */
export function shouldGroupTransactionsByDate(sort = "") {
  return sort !== "amount_high" && sort !== "amount_low"
}

/**
 * Group consecutive transaction rows sharing the same `occurred_on` date.
 */
export function groupTransactionsByDate(rows = []) {
  const groups = []
  for (const row of rows ?? []) {
    if (groups.at(-1)?.date === row.occurred_on) groups.at(-1).rows.push(row)
    else groups.push({ date: row.occurred_on, rows: [row] })
  }
  return groups
}
