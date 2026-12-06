import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, ReceiptText, Search, X } from "lucide-react"
import { getGroupDashboard, getPersonalDashboard, setCategory } from "../api.js"
import { dayLabel, money, number } from "../format.js"

const sourceLabels = { model: "AI 분류", manual: "수동 수정", rule: "규칙 분류", merchant: "가맹점 분류" }
const stateLabels = { pending: "분류 대기", failed: "분류 오류", unidentifiable: "미분류" }
const statusLabels = { canceled: "취소", partially_canceled: "부분 취소" }

function Categories({ transaction, categories, editable, busy, onChange }) {
  const { id, merchant, major_id, minor_id, category_source, category_state } = transaction
  const major = categories.find((category) => category.id === major_id)
  const minors = major?.minors ?? []
  const minor = minors.find((category) => category.id === minor_id)
  const source = sourceLabels[category_source] ?? stateLabels[category_state]

  return (
    <div className="col-span-2 min-w-0 lg:col-start-5 lg:col-span-1 lg:row-start-1">
      {editable && categories.length ? (
        <div className="grid grid-cols-2 gap-1.5">
          <select className="input min-h-8 px-1.5 py-1 text-xs" value={major_id ?? ""} disabled={busy}
            aria-label={`${merchant} 대분류`} onChange={(event) => onChange(id, event.target.value || null, null)}>
            <option value="">미분류</option>
            {categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
          <select className="input min-h-8 px-1.5 py-1 text-xs" value={minor_id ?? ""} disabled={busy || !minors.length}
            aria-label={`${merchant} 소분류`} onChange={(event) => onChange(id, major_id, event.target.value || null)}>
            <option value="">소분류 없음</option>
            {minors.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
        </div>
      ) : <p className="text-xs text-muted">{[major?.name, minor?.name].filter(Boolean).join(" · ") || "미분류"}</p>}
      {source && <span className={`tag mt-1 ${category_source === "model" ? "bg-violet-50 text-violet-800" : ""}`}>{source}</span>}
    </div>
  )
}

export default function TransactionsList({
  month, groupId, categories, date, onClearDate, onEdit, revision, compact = false,
}) {
  const [queryInput, setQueryInput] = useState("")
  const [query, setQuery] = useState("")
  const [major, setMajor] = useState("")
  const [offset, setOffset] = useState(0)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [editError, setEditError] = useState("")

  const queryKey = JSON.stringify([month, groupId, date, query, major, offset, attempt])
  const data = result?.key === queryKey ? result.data : null
  const loadError = error?.key === queryKey ? error.message : ""
  const pageSize = compact ? 10 : 100

  useEffect(() => {
    const controller = new AbortController()
    const filters = { month, date, q: query, major_id: major, limit: pageSize, offset }
    const request = groupId
      ? getGroupDashboard(groupId, filters, controller.signal)
      : getPersonalDashboard(filters, controller.signal)
    request.then((data) => {
      if (controller.signal.aborted) return
      if (offset > 0 && offset >= data.total) {
        setOffset(Math.floor(Math.max(0, data.total - 1) / pageSize) * pageSize)
      } else {
        setResult({ key: queryKey, data })
        setError(null)
      }
    }).catch((error) => {
      if (!controller.signal.aborted) setError({ key: queryKey, message: error.message })
    })
    return () => controller.abort()
  }, [month, groupId, date, query, major, offset, pageSize, queryKey, revision])

  async function edit(id, major_id, minor_id) {
    setEditing(true)
    setEditError("")
    try {
      const update = await setCategory(id, major_id, minor_id)
      setResult((previous) => previous?.key === queryKey ? {
        ...previous,
        data: {
          ...previous.data,
          transactions: previous.data.transactions.map((row) => row.id === id ? {
            ...row, major_id: update.major_id, minor_id: update.minor_id, category_source: update.category_source,
          } : row),
        },
      } : previous)
      onEdit()
    } catch (error) {
      setEditError(error.message)
    } finally {
      setEditing(false)
    }
  }

  return (
    <div className={compact ? "mt-4 border-t border-line pt-4" : "panel"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-title">{compact ? `${dayLabel(date)} 거래` : "거래내역"}</h2>
        {date && (
          <button type="button" className="button" onClick={() => { setOffset(0); onClearDate() }}>
            {compact ? "선택 해제" : `${dayLabel(date)} 필터 해제`} <X size={14} />
          </button>
        )}
      </div>

      {!compact && (
        <form className="mt-4 flex flex-wrap gap-2" role="search" aria-label="거래 내역 검색" onSubmit={(event) => {
          event.preventDefault()
          setQuery(queryInput.trim())
          setOffset(0)
        }}>
          <div className="relative min-w-36 flex-1">
            <Search size={16} className="pointer-events-none absolute left-3 top-3 text-muted" />
            <input className="input pl-9" type="search" aria-label="가맹점 검색" placeholder="가맹점 검색"
              maxLength={150} value={queryInput} onChange={(event) => {
                setQueryInput(event.target.value)
                if (!event.target.value) { setQuery(""); setOffset(0) }
              }} />
          </div>
          <button type="submit" className="button">검색</button>
          <select className="input w-auto max-w-full" aria-label="대분류 필터" value={major}
            onChange={(event) => { setMajor(event.target.value); setOffset(0) }}>
            <option value="">모든 대분류</option>
            <option value="unclassified">미분류</option>
            {categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
        </form>
      )}

      {editError && <p className="notice-error mt-4" role="alert">{editError}</p>}
      {loadError && (
        <div className="mt-4">
          <p className="notice-error" role="alert">{loadError}</p>
          <button className="button mt-2" type="button" onClick={() => setAttempt((value) => value + 1)}>다시 불러오기</button>
        </div>
      )}
      {!data && !loadError && <p className="mt-4 text-sm text-muted" role="status">거래를 불러오고 있어요.</p>}
      {data?.total === 0 && (
        <div className="mt-4 grid justify-items-center gap-2 rounded-xl bg-surface/65 px-4 py-8 text-center text-sm text-muted">
          <ReceiptText size={21} />
          <p>{query || major ? "검색 조건에 맞는 거래가 없어요." : "이 기간에 표시할 거래가 없어요."}</p>
        </div>
      )}
      {data?.transactions.length > 0 && (
        <>
          <p className="mt-4 text-xs font-medium text-muted">거래 {number(data.total)}건 · 금액은 순지출 기준</p>
          <div className="mt-2 hidden grid-cols-[78px_minmax(0,1fr)_minmax(0,0.72fr)_minmax(90px,0.72fr)_minmax(160px,1fr)]
            gap-3 rounded-lg bg-surface px-3 py-2.5 text-xs font-semibold text-muted lg:grid" aria-hidden="true">
            <span>날짜</span><span>가맹점</span><span>카드</span><span className="text-right">금액</span><span>분류</span>
          </div>
          <ul className="mt-1 divide-y divide-line">
            {data.transactions.map((row) => (
              <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-1 py-3
                lg:grid-cols-[78px_minmax(0,1fr)_minmax(0,0.72fr)_minmax(90px,0.72fr)_minmax(160px,1fr)] lg:px-3">
                <time className="text-xs text-muted lg:col-start-1 lg:row-start-1" dateTime={row.occurred_on}>{dayLabel(row.occurred_on)}</time>
                <div className="col-span-2 min-w-0 lg:col-start-2 lg:col-span-1 lg:row-start-1">
                  <p className="break-words text-sm font-bold">{row.merchant || "가맹점 정보 없음"}</p>
                  {groupId && <span className="tag mt-1 bg-accent-soft text-blue-800">{row.owner_name}</span>}
                </div>
                <div className="min-w-0 break-words text-xs text-muted lg:col-start-3 lg:row-start-1">
                  <p>{row.card_name}</p>
                  <p className="mt-0.5">{row.issuer_name}</p>
                </div>
                <div className="col-start-2 row-start-1 text-right lg:col-start-4">
                  <p className={`break-words text-sm font-bold ${row.net_minor < 0 ? "text-emerald-700" : ""}`}>
                    {money(row.net_minor, row.currency)}
                  </p>
                  {(row.net_estimated || statusLabels[row.status]) && (
                    <p className="mt-0.5 text-[11px] text-muted">
                      {[statusLabels[row.status], row.net_estimated && "잠정"].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
                <Categories transaction={row} categories={categories} editable={!groupId} busy={editing} onChange={edit} />
              </li>
            ))}
          </ul>
          {data.total > data.limit && (
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3 text-xs text-muted">
              <span>{number(data.offset + 1)}–{number(data.offset + data.transactions.length)} / {number(data.total)}</span>
              <div className="flex gap-1">
                <button type="button" className="icon-button" aria-label="이전 거래 페이지" disabled={!offset}
                  onClick={() => setOffset(offset - data.limit)}><ArrowLeft size={17} /></button>
                <button type="button" className="icon-button" aria-label="다음 거래 페이지"
                  disabled={offset + data.limit >= data.total} onClick={() => setOffset(offset + data.limit)}>
                  <ArrowRight size={17} />
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
