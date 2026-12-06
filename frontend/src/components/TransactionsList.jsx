import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, ReceiptText, Search, X } from "lucide-react"
import { getGroupDashboard, getPersonalDashboard, setCategory } from "../api.js"
import { dayLabel, money, number } from "../format.js"

const sourceLabels = { model: "AI 분류", manual: "수동 수정", rule: "규칙 분류", merchant: "가맹점 분류" }
const stateLabels = { pending: "분류 대기", failed: "분류 오류", unidentifiable: "미분류" }
const statusLabels = { canceled: "취소", partially_canceled: "부분 취소" }
const transactionColumns = "lg:grid-cols-[74px_minmax(0,1fr)_minmax(104px,0.7fr)_minmax(96px,0.65fr)_minmax(224px,1.1fr)]"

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
      ) : (
        <p className="break-words text-xs text-muted">
          {major ? `${major.name} · ${minor?.name ?? minor_id ?? "소분류 없음"}` : "미분류"}
        </p>
      )}
      {source && <span className={`tag mt-1 ${category_source === "model" ? "bg-violet-50 text-violet-800" : ""}`}>{source}</span>}
    </div>
  )
}

export default function TransactionsList({
  month, groupId, categories, cards = [], date, onClearDate, onEdit, revision,
}) {
  const [queryInput, setQueryInput] = useState("")
  const [query, setQuery] = useState("")
  const [major, setMajor] = useState("")
  const [minor, setMinor] = useState("")
  const [cardId, setCardId] = useState("")
  const [page, setPage] = useState({ date, offset: 0 })
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [editError, setEditError] = useState("")

  const offset = page.date === date ? page.offset : 0
  if (page.date !== date) setPage({ date, offset: 0 })

  const queryKey = JSON.stringify([month, groupId, date, query, major, minor, cardId, offset, attempt])
  const data = result?.key === queryKey ? result.data : null
  const loadError = error?.key === queryKey ? error.message : ""
  const pageSize = 100
  const selectedMajor = categories.find((category) => category.id === major)
  const canFilterMinor = major !== "unclassified" && categories.length > 0
  const hasFilters = Boolean(query || major || minor || cardId || date)
  const cardLabelCounts = new Map()
  const cardOptions = (result?.data.cards ?? cards).map(({ id, name, issuer_name, owner_name }) => {
    const label = [name, issuer_name !== name && issuer_name, groupId && owner_name].filter(Boolean).join(" · ")
    cardLabelCounts.set(label, (cardLabelCounts.get(label) ?? 0) + 1)
    return { id, label }
  })
  const duplicateCardIds = new Set(cardOptions.filter(({ label }) => cardLabelCounts.get(label) > 1).map(({ id }) => id))

  function setOffset(nextOffset) {
    setPage({ date, offset: nextOffset })
  }

  useEffect(() => {
    const controller = new AbortController()
    const filters = {
      month, date, q: query, major_id: major, minor_id: minor, card_id: cardId, limit: pageSize, offset,
    }
    const request = groupId
      ? getGroupDashboard(groupId, filters, controller.signal)
      : getPersonalDashboard(filters, controller.signal)
    request.then((data) => {
      if (controller.signal.aborted) return
      if (offset > 0 && offset >= data.total) {
        setPage({ date, offset: Math.floor(Math.max(0, data.total - 1) / pageSize) * pageSize })
      } else {
        setResult({ key: queryKey, data })
        setError(null)
      }
    }).catch((error) => {
      if (!controller.signal.aborted) setError({ key: queryKey, message: error.message })
    })
    return () => controller.abort()
  }, [month, groupId, date, query, major, minor, cardId, offset, pageSize, queryKey, revision])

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
    <div className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="section-title">{date ? `${dayLabel(date)} 거래내역` : "거래내역"}</h2>
        {date && (
          <button type="button" className="button" onClick={onClearDate}>
            {dayLabel(date)} 해제 <X size={14} />
          </button>
        )}
      </div>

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
          onChange={(event) => { setMajor(event.target.value); setMinor(""); setOffset(0) }}>
          <option value="">모든 대분류</option>
          <option value="unclassified">미분류</option>
          {categories.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select>
        <select className="input w-auto max-w-full" aria-label="소분류 필터" value={minor}
          disabled={!canFilterMinor}
          onChange={(event) => { setMinor(event.target.value); setOffset(0) }}>
          <option value="">모든 소분류</option>
          {canFilterMinor && <option value="unspecified">소분류 없음</option>}
          {selectedMajor
            ? selectedMajor.minors.map(({ id, name }) => <option value={id} key={id}>{name}</option>)
            : canFilterMinor && categories.filter(({ minors }) => minors.length).map(({ id, name, minors }) => (
              <optgroup key={id} label={name}>
                {minors.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
              </optgroup>
            ))}
        </select>
        <select className="input w-auto max-w-full" aria-label="카드 필터" value={cardId}
          disabled={!cardOptions.length}
          onChange={(event) => { setCardId(event.target.value); setOffset(0) }}>
          <option value="">모든 카드</option>
          {cardOptions.map(({ id, label }) => (
            <option value={String(id)} key={id}>
              {duplicateCardIds.has(id) ? `${label} · #${id}` : label}
            </option>
          ))}
        </select>
        {(hasFilters || queryInput) && (
          <button type="button" className="button" onClick={() => {
            setQueryInput(""); setQuery(""); setMajor(""); setMinor(""); setCardId(""); setOffset(0)
            if (date) onClearDate()
          }}>
            초기화 <X size={14} />
          </button>
        )}
      </form>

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
          <p>{hasFilters ? "검색 조건에 맞는 거래가 없어요." : "이 기간에 표시할 거래가 없어요."}</p>
        </div>
      )}
      {data?.transactions.length > 0 && (
        <>
          <p className="mt-4 text-xs font-medium text-muted">{number(data.total)}건</p>
          <div className={`mt-2 hidden gap-3 rounded-lg bg-surface px-3 py-2.5 text-xs font-semibold text-muted lg:grid ${transactionColumns}`}
            aria-hidden="true">
            <span>날짜</span><span>가맹점</span><span>카드명 · 카드사</span><span className="text-right">금액</span><span>대분류 · 소분류</span>
          </div>
          <ul className="mt-1 divide-y divide-line">
            {data.transactions.map((row) => (
              <li key={row.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-1 py-3 lg:px-3 ${transactionColumns}`}>
                <time className="text-xs text-muted lg:col-start-1 lg:row-start-1" dateTime={row.occurred_on}>{dayLabel(row.occurred_on)}</time>
                <div className="col-span-2 min-w-0 lg:col-start-2 lg:col-span-1 lg:row-start-1">
                  <p className="break-words text-sm font-bold">{row.merchant || "가맹점 정보 없음"}</p>
                  {groupId && <span className="tag mt-1 bg-accent-soft text-blue-800">{row.owner_name}</span>}
                </div>
                <div className="min-w-0 break-words text-xs text-muted lg:col-start-3 lg:row-start-1">
                  <p className="font-semibold text-ink">
                    {row.card_name || row.issuer_name}{duplicateCardIds.has(row.card_id) && ` · #${row.card_id}`}
                  </p>
                  {row.card_name && row.issuer_name !== row.card_name && <p className="mt-0.5">{row.issuer_name}</p>}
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
