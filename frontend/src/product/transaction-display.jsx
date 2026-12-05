export const typeLabels = { purchase: "일시불", installment: "할부", cash_advance: "현금서비스", approved: "승인", canceled: "취소", partially_canceled: "부분취소" }
export const categoryStatus = { pending: "분류 대기", failed: "분류 오류", unidentifiable: "식별 불가" }

export function shortCardLabel(row) {
  const label = row.card_label || row.label || "등록 카드"
  const tail = (row.card_masked_number || row.masked_number || "").match(/[0-9]{4}$/)?.[0]
  return tail ? `${label} · ${tail}` : label
}

export function categorySource(category) {
  if (category?.reviewed) return "내가 확인"
  if (category?.source === "manual") return "내가 수정"
  if (category?.source === "merchant") return "가맹점 매핑"
  if (category?.source === "model") return "자동 분류"
  return "아직 분류되지 않음"
}

export function categoryDisplay(row, taxonomy) {
  const category = row.category
  if (!category) return "분류 대기"
  if (category.minor_id) return taxonomy.minor[category.minor_id] || taxonomy.major[category.major_id] || "카테고리"
  if (category.major_id) return taxonomy.major[category.major_id] || "카테고리"
  return categoryStatus[category.state] || "미분류"
}

export function ReviewMarker({ category }) {
  if (category?.needs_review || category?.state === "review") return <span className="transaction-review">검토 필요</span>
  return null
}

