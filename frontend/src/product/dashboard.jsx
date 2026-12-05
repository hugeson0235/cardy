import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, CreditCard, Download, List, RefreshCw, Search, SlidersHorizontal, Tags, X } from "lucide-react"
import { dateLabel, formatNumber, majorAmount, money, monthLabel, request, shiftMonth } from "./client"
import { Empty, Fail, Modal, ProfileAvatar, ScreenSkeleton } from "./primitives"
import { ledgerFilters, ledgerQuery } from "./ledger-filters"
import { routeTarget } from "./navigation"
import { categoryDisplay, categoryStatus, ReviewMarker, shortCardLabel, typeLabels } from "./transaction-display"
import { TransactionModal } from "./transaction-modal"
import { SpendingTrend } from "./spending-trend.jsx"
import "./dashboard.css"

const views = [
  { id: "stats", name: "통계" },
  { id: "calendar", name: "달력" },
  { id: "transactions", name: "거래 내역" },
]
const compactAmount = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 })
const sumFor = (totals, currency) => totals.find((row) => row.currency === currency)?.net_minor ?? 0
const periodLabel = (period) => {
  if (!period?.from) return "조회 기간 없음"
  const options = period.from.slice(0, 4) === period.to.slice(0, 4) ? {} : { year: "numeric" }
  return `${dateLabel(period.from, options)}–${dateLabel(period.to, options)}`
}
const memberName = (member, viewerId) => `${member.display_name || member.name}${member.id === viewerId ? " · 나" : ""}`
const withoutDates = ({ day: _day, from: _from, to: _to, ...scope }) => scope

function MoneyLine({ totals, fallback = "KRW" }) {
  return <span className="money-line">{totals.length ? totals.map((row) => <span key={row.currency} className="money-part">{money(row.net_minor, row.currency)}</span>) : <span className="money-part">{money(0, fallback)}</span>}</span>
}

function OtherCurrencies({ totals, currency, onSelect }) {
  const others = totals.filter((entry) => entry.currency !== currency)
  if (!others.length) return null
  return <details className="balance-currencies">
    <summary>다른 통화 {others.length}개</summary>
    <ul>{others.map((row) => <li key={row.currency}><button type="button" onClick={() => onSelect(row.currency)}>
      <span>{row.currency}</span><strong>{money(row.net_minor, row.currency)}</strong><ChevronRight size={14} aria-hidden="true" />
    </button></li>)}</ul>
  </details>
}

function FilterChip({ label, onClear }) {
  return <button type="button" aria-label={`${label} 필터 해제`} onClick={onClear}>{label}<X size={13} aria-hidden="true" /></button>
}

function useLedger(endpoint, query, revision, enabled = true) {
  const signature = new URLSearchParams(query).toString()
  const key = `${endpoint}?${signature}`
  const [state, setState] = useState({ key: null, revision: null, data: null, error: "" })
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const controller = new AbortController()
    request(key, { signal: controller.signal }).then((data) => {
      if (alive) setState({ key, revision, data, error: "" })
    }).catch((error) => {
      if (alive) setState((previous) => ({ key, revision, data: previous.key === key ? previous.data : null, error: error.message, status: error.status }))
    })
    return () => { alive = false; controller.abort() }
  }, [key, revision, enabled])
  return state.key === key ? state : { data: null, error: "", scope: state.data }
}

function MonthControls({ month, onChange }) {
  return <div className="month-control" role="group" aria-label="조회 월">
    <button className="icon-btn" aria-label="이전 달" disabled={month === "0001-01"} onClick={() => onChange(shiftMonth(month, -1))}><ChevronLeft size={16} /></button>
    <label className="month-label"><CalendarDays size={15} /><span>{monthLabel(month)}</span><input type="month" aria-label="월 직접 선택" value={month} min="0001-01" max="9999-12" onChange={(event) => { if (/^\d{4}-\d{2}$/.test(event.target.value)) onChange(event.target.value) }} /></label>
    <button className="icon-btn" aria-label="다음 달" disabled={month === "9999-12"} onClick={() => onChange(shiftMonth(month, 1))}><ChevronRight size={16} /></button>
  </div>
}

function Overview({ data, currency, group, onDrill, onCurrency }) {
  if (!data.period.from) return <Empty icon={CalendarDays} title="조회할 기간이 없어요" description="이미 지난 날짜가 포함된 월을 선택해 주세요." />
  const active = data.totals.find((entry) => entry.currency === currency)
  const previous = data.previous_totals.find((entry) => entry.currency === currency)
  const delta = (active?.net_minor ?? 0) - (previous?.net_minor ?? 0)
  const hasComparison = data.comparison_period.from && (active || previous)
  const comparisonScope = data.month === data.today.slice(0, 7) ? "지난달 같은 기간" : "지난달"
  return <section className="paper balance-sheet" aria-labelledby="balance-heading">
    <div className="balance-main">
      <h2 className="balance-label" id="balance-heading" tabIndex={-1}>{Number(data.month.slice(5, 7))}월 {group ? "공유 지출" : "카드 지출"}</h2>
      <strong className="balance-total">{money(active?.net_minor ?? 0, currency)}</strong>
      {hasComparison && <p className="balance-compare">{comparisonScope}{delta === 0 ? "과 같아요" : <>보다 <strong>{money(Math.abs(delta), currency)}</strong> {delta > 0 ? "더 썼어요" : "덜 썼어요"}</>}</p>}
      {!data.total && !hasComparison && <p className="balance-note">이달의 {group ? "공유 " : ""}결제가 없어요.</p>}
      {active?.estimated_count > 0 && <p className="balance-note">잠정 순결제액 {formatNumber(active.estimated_count)}건 포함</p>}
      <div className="balance-actions">
        {data.total > 0 && <button className="balance-link" onClick={() => onDrill({}, { clearPeriod: true })}>거래 내역 보기 <ArrowRight size={15} /></button>}
        <OtherCurrencies totals={data.totals} currency={currency} onSelect={onCurrency} />
      </div>
    </div>
    {(active || previous) && <SpendingTrend data={data} currency={currency} onDrill={onDrill} />}
  </section>
}

function CategoryBreakdown({ data, taxonomy, currency, onDrill, onCompare, viewerId }) {
  const [expanded, setExpanded] = useState({})
  const [showAll, setShowAll] = useState(false)
  const groups = new Map()
  for (const entry of data.categories) {
    const subtotal = entry.totals.find((row) => row.currency === currency)
    if (!subtotal) continue
    const key = entry.major_id ?? "unclassified"
    const current = groups.get(key) ?? { key, amount: 0, expenses: [], members: new Map() }
    current.amount += subtotal.net_minor
    for (const member of entry.members ?? []) {
      const match = member.totals.find((value) => value.currency === currency)
      if (match) current.members.set(member.member_id, (current.members.get(member.member_id) ?? 0) + match.net_minor)
    }
    if (entry.major_id) current.expenses.push({ id: entry.minor_id ?? "unspecified", amount: subtotal.net_minor })
    groups.set(key, current)
  }
  const items = [...groups.values()].sort((a, b) => b.amount - a.amount)
  const total = sumFor(data.totals, currency)
  const allPositive = total > 0 && items.every((item) => item.amount >= 0)
  const changes = (data.category_changes ?? []).filter((item) => item.currency === currency).slice(0, 2)
  const displayPercent = (value) => total !== 0 ? `${(value / total * 100).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%` : "—"
  return <section className="paper insight-card category-paper" aria-labelledby="breakdown-heading">
    <div className="insight-heading"><h2 id="breakdown-heading">카테고리별 지출</h2>{currency !== "KRW" && <span className="row-caption">{currency}</span>}</div>
    {items.length === 0 && <p className="insight-empty">이 통화로 결제한 내역이 없어요.</p>}
    {items.length > 0 && <>
      {!allPositive && <p className="category-denominator">{total === 0 ? "전체 순결제액이 0원이어서 비중은 표시하지 않아요." : "취소·환급이 있으면 지출 비중이 음수이거나 100%를 넘을 수 있어요."}</p>}
      <ul className="category-list" id="monthly-categories">{(showAll ? items : items.slice(0, 3)).map((item, index) => {
        const label = taxonomy.major[item.key] || (item.key === "unclassified" ? "미분류" : item.key)
        const members = [...item.members].map(([id, amount]) => ({ ...data.members.find((member) => member.id === id), amount })).sort((a, b) => b.amount - a.amount)
        const expandable = item.expenses.length || members.length
        return <li key={item.key}>
          <div className="category-major">
            <button onClick={() => onDrill({ major_id: item.key, currency })}><span>{label}</span><span className="category-amount">{money(item.amount, currency)}</span><span className="category-share">{displayPercent(item.amount)}</span>
              {allPositive && <span className="category-track" data-leading={index === 0} aria-hidden="true"><i style={{ width: `${item.amount / total * 100}%` }} /></span>}</button>
            {expandable ? <button className="icon-btn category-expand" aria-label={`${label} ${members.length ? "멤버별 금액" : "소분류"} ${expanded[item.key] ? "닫기" : "열기"}`} aria-expanded={!!expanded[item.key]} onClick={() => setExpanded({ ...expanded, [item.key]: !expanded[item.key] })}><ChevronDown size={16} aria-hidden="true" /></button> : <span />}
          </div>
          {expanded[item.key] && members.length > 0 && <div className="category-members">
            <span className="row-caption">멤버별 금액</span>
            <ul>{members.map((member) => <li key={member.id}><button onClick={() => onDrill({ major_id: item.key, member_id: member.id, currency })}>
              <ProfileAvatar name={member.name} src={member.avatar_url} /><strong>{memberName(member, viewerId)}</strong><span>{money(member.amount, currency)}</span><ChevronRight size={15} />
            </button></li>)}</ul>
          </div>}
          {expanded[item.key] && <ul className="category-children">{item.expenses.sort((a, b) => b.amount - a.amount).map((entry) => {
            const child = entry.id === "unspecified" ? "소분류 미지정" : taxonomy.minor[entry.id] ?? entry.id
            return <li key={entry.id}><button onClick={() => onDrill({ major_id: item.key, minor_id: entry.id, currency })}><span>{child}</span><span>{money(entry.amount, currency)}</span><span>{displayPercent(entry.amount)}</span></button></li>
          })}</ul>}
        </li>
      })}</ul>
      {items.length > 3 && <button type="button" className="text-btn category-more" aria-expanded={showAll} aria-controls="monthly-categories" onClick={() => setShowAll(!showAll)}>{showAll ? "상위 3개만 보기" : `카테고리 전체 ${items.length}개 보기`} <ChevronDown size={15} aria-hidden="true" /></button>}
    </>}
    {changes.length > 0 && <details className="category-changes"><summary>지난달과 달라진 지출</summary>
      {changes.map((entry) => <button key={entry.major_id ?? "unclassified"} onClick={() => onCompare(entry)}>
        <span>{taxonomy.major[entry.major_id] ?? (entry.major_id || "미분류")}</span>
        <span>{money(Math.abs(entry.delta_minor), currency)} {entry.delta_minor > 0 ? "증가" : "감소"}</span><ChevronRight size={14} aria-hidden="true" />
      </button>)}
    </details>}
  </section>
}

function MemberTotals({ members, viewerId, active, onMember, onClear }) {
  const visibleMembers = active ? members.filter((member) => String(member.id) === active) : members
  const canClear = active && visibleMembers.some((member) => member.totals.length > 0)
  return <section className="paper insight-card monthly-members" aria-labelledby="monthly-members-heading">
    <div className="insight-heading"><h2 id="monthly-members-heading">멤버별 월간 순결제액</h2>{canClear && <button className="text-btn" onClick={onClear}>모든 멤버 보기</button>}</div>
    <ul className="member-sums">{visibleMembers.map((member) =>
      <li key={member.id}><button onClick={() => onMember(member.id)}>
        <ProfileAvatar name={member.name} src={member.avatar_url} /><strong>{memberName(member, viewerId)}</strong>
        {member.totals.length ? <MoneyLine totals={member.totals} /> : <span className="row-caption">공유 거래 없음</span>}<ChevronRight size={16} />
      </button></li>)}</ul>
  </section>
}

function DayBreakdown({ data, day, onMember, onClear, viewerId }) {
  const memberTotals = data?.daily.find((entry) => entry.date === day)?.members ?? []
  return <section className="paper insight-card day-paper" aria-labelledby="day-total-heading">
    <div className="insight-heading"><div><h2 id="day-total-heading" tabIndex={-1} data-day-result>{dateLabel(day, { weekday: "short" })} 결제 내역</h2>
      {data?.total > 0 && <MoneyLine totals={data.totals} />}</div>
      <button type="button" className="btn btn-secondary" onClick={onClear}>날짜 해제</button></div>
    {memberTotals.length ? <ul className="member-sums">{memberTotals.map(({ member_id: id, totals }) => {
      const member = data.members.find((item) => item.id === id)
      return <li key={id}><button onClick={() => onMember(id)} aria-label={`${memberName(member, viewerId)}의 이 날짜 거래 보기`}>
        <ProfileAvatar name={member.name} src={member.avatar_url} /><strong>{memberName(member, viewerId)}</strong><MoneyLine totals={totals} /><ChevronRight size={16} />
      </button></li>
    })}</ul> : null}
  </section>
}

function Recent({ rows, taxonomy, group, onOpen }) {
  return <section className="paper insight-card recent-paper" aria-labelledby="recent-heading"><div className="insight-heading"><h2 id="recent-heading">최근 거래</h2></div>
    <ul className="recent-list">{rows.slice(0, 4).map((row) => <li key={row.id}><button data-ledger-row={row.id} onClick={() => onOpen(row)}>
      {group ? <ProfileAvatar name={row.owner_name} src={row.avatar_url} /> : <span className="transaction-icon"><CreditCard size={15} aria-hidden="true" /></span>}
      <span className="recent-name"><strong>{row.merchant}</strong><small>{dateLabel(row.occurred_on)} · {group ? row.owner_display_name || row.owner_name : categoryDisplay(row, taxonomy)}</small></span>
      <span className="recent-money"><strong>{money(row.net_minor, row.currency)}</strong>{row.status !== "approved" && <small>{typeLabels[row.status]}</small>}</span>
    </button></li>)}</ul>
  </section>
}

function Calendar({ data, currency, onCurrency, onDay, selected, onToday }) {
  const now = data.today
  const [cursor, setCursor] = useState("")
  const refs = useRef(new Map())
  const active = [cursor, selected, now].find((value) => value?.startsWith(data.month)) || data.daily[0]?.date
  const padding = data.daily.length ? new Date(`${data.daily[0].date}T12:00:00Z`).getUTCDay() : 0
  function navigateDate(event, index) {
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    const step = steps[event.key]
    if (step === undefined && event.key !== "Home" && event.key !== "End") return
    event.preventDefault()
    const weekday = (index + padding) % 7
    const next = event.key === "Home" ? index - weekday : event.key === "End" ? index + 6 - weekday : index + step
    refs.current.get(data.daily[Math.max(0, Math.min(data.daily.length - 1, next))]?.date)?.focus()
  }
  return <section className="paper ledger-calendar" aria-labelledby="calendar-heading">
    <div className="calendar-caption">
      <div><h2 id="calendar-heading">날짜별 지출</h2><strong className="calendar-total"><span className="ledger-sr-only">월간 순결제액 </span>{data.period.from ? money(sumFor(data.totals, currency), currency) : "—"}</strong></div>
      <div className="calendar-actions"><OtherCurrencies totals={data.totals} currency={currency} onSelect={onCurrency} />
        <button className="btn btn-secondary" onClick={() => { setCursor(now); onToday(now); refs.current.get(now)?.focus() }}>오늘</button>
      </div>
    </div>
    <div className="calendar-weekdays" aria-hidden="true">{["일", "월", "화", "수", "목", "금", "토"].map((day) => <span key={day}>{day}</span>)}</div>
    <div className="calendar-grid">
      {Array.from({ length: padding }, (_, index) => <span className="calendar-spacer" key={index} />)}
      {data.daily.map((day, index) => {
        const future = day.date > now
        const count = day.totals.reduce((sum, total) => sum + total.count, 0)
        const adjustments = data.calendar_adjustments?.[day.date] ?? 0
        const primary = day.totals.find((entry) => entry.currency === currency)
        const description = future ? "예정 날짜" : count ? `${count}건 · ${day.totals.map((entry) => money(entry.net_minor, entry.currency)).join(", ")}${adjustments ? ` · 취소·환급 ${adjustments}건` : ""}` : "거래 없음"
        return <button type="button" key={day.date} className="calendar-day" data-calendar-date={day.date} tabIndex={day.date === active ? 0 : -1}
          ref={(node) => { if (node) refs.current.set(day.date, node); else refs.current.delete(day.date) }}
          aria-current={day.date === now ? "date" : undefined} aria-pressed={day.date === selected} aria-disabled={future || undefined}
          onClick={() => { if (!future) onDay(day.date) }} onFocus={() => setCursor(day.date)} onKeyDown={(event) => navigateDate(event, index)}
          aria-label={`${dateLabel(day.date)} · ${description}`}>
        <span>{Number(day.date.slice(-2))}</span>
        {primary && <small className={`calendar-compact${primary.net_minor < 0 ? " day-negative" : ""}`} aria-hidden="true">{compactAmount.format(majorAmount(primary.net_minor, currency))}{day.totals.length > 1 && <i />}</small>}
        {!primary && count > 0 && <small className="calendar-compact calendar-other" aria-hidden="true">다른 통화</small>}
        {day.totals.map(({ currency, net_minor }) => <small key={currency} className={`calendar-amount${net_minor < 0 ? " day-negative" : ""}`}>{money(net_minor, currency)}</small>)}
        {(future || adjustments > 0) && <small className="calendar-adjustment"><span>{future ? "예정" : "취소·환급"}</span>{!future && <span aria-hidden="true">취소</span>}</small>}
      </button>})}
    </div>
    {data.total > 0 && <p className="calendar-key">날짜별 금액은 {currency === "KRW" ? "원화" : currency} 기준{data.totals.length > 1 && " · 다른 통화는 날짜를 선택해 확인"}</p>}
  </section>
}

function TransactionList({ data, taxonomy, group, onOpen, offset, onOffset, emptyState, exportHref }) {
  if (!data.total) return <Empty icon={List}
    {...(emptyState ?? { title: "해당 조건의 거래가 없어요", description: "조회 기간이나 필터를 변경해 보세요." })} />
  if (offset >= data.total) return <Empty icon={List} title="이 페이지의 거래가 바뀌었어요"
    description="현재 조건에 맞는 거래가 있는 페이지로 돌아갈 수 있어요."
    action="이전 거래 보기" onAction={() => onOffset(Math.floor((data.total - 1) / data.limit) * data.limit)} />
  const dates = []
  for (const row of data.transactions) {
    if (dates.at(-1)?.date === row.occurred_on) dates.at(-1).rows.push(row)
    else dates.push({ date: row.occurred_on, rows: [row] })
  }
  return <section className="paper transaction-paper" aria-label="거래 목록">
    <div className="transaction-title"><strong>{formatNumber(data.total)}건의 거래</strong>
      <div className="transaction-summary-actions"><MoneyLine totals={data.totals} />
        {exportHref && <a className="btn btn-secondary transaction-export" download href={exportHref} aria-label="현재 필터로 CSV 내보내기" title="현재 필터로 CSV 내보내기"><Download size={15} aria-hidden="true" />CSV</a>}
      </div>
    </div>
    <div className="transaction-columns" aria-hidden="true"><span>가맹점</span><span>{group ? "결제한 사람 · 카드" : "카드"}</span><span>카테고리</span><span>순결제액</span></div>
    {dates.map(({ date, rows }) => <div className="transaction-day" key={rows[0].id}>
      <h3>{dateLabel(date, { weekday: "short" })}</h3>
      <ul>{rows.map((row) => <li key={row.id}><button className="ledger-txn" data-ledger-row={row.id} onClick={() => onOpen(row)}>
        <span className="txn-primary"><span className="transaction-icon"><CreditCard size={16} /></span><span><strong>{row.merchant}</strong><small>{typeLabels[row.kind] ?? "카드 결제"}{row.status !== "approved" ? ` · ${typeLabels[row.status]}` : ""}</small></span></span>
        <span className="txn-owner">{group && <ProfileAvatar name={row.owner_name} src={row.avatar_url} />}<span>{group && <strong>{row.owner_display_name || row.owner_name}</strong>}<small>{shortCardLabel(row)}</small></span></span>
        <span className="txn-category"><span>{categoryDisplay(row, taxonomy)}</span><ReviewMarker category={row.category} /></span>
        <span className="txn-money"><strong>{money(row.net_minor, row.currency)}</strong>{row.net_estimated && <small>잠정</small>}</span>
      </button></li>)}</ul>
    </div>)}
    {data.total > data.limit && <div className="paging"><button className="btn btn-secondary" disabled={!offset} onClick={() => onOffset(Math.max(0, offset - data.limit))}><ChevronLeft size={15}/> 이전</button><span>{offset + 1}–{Math.min(data.total, offset + data.limit)}건</span><button className="btn btn-secondary" disabled={offset + data.limit >= data.total} onClick={() => onOffset(offset + data.limit)}>다음 <ChevronRight size={15}/></button></div>}
  </section>
}

function LedgerFilterForm({ data, filters, group, options, currencies, viewerId, taxonomy, onApply }) {
  const { view, scope, amountMin, amountMax, sort, type, personOrCard, cardIds, currency } = filters
  const transactionFilters = view === "transactions"
  const [issue, setIssue] = useState("")
  const [selectedScope, setSelectedScope] = useState(cardIds ? "multiple" : personOrCard)
  const [selectedCategory, setSelectedCategory] = useState(scope.minor_id ? `${scope.major_id}:${scope.minor_id}` : scope.major_id)
  const missingScope = selectedScope && selectedScope !== "multiple" && !options.some((option) => String(option.id) === selectedScope)
  const [categoryMajor, categoryMinor] = selectedCategory.split(":")
  const missingCategory = categoryMajor && categoryMajor !== "unclassified" && (!taxonomy.major[categoryMajor]
    || (categoryMinor && categoryMinor !== "unspecified" && !taxonomy.minor[categoryMinor]))
  function apply(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const selected = values.get("scope")
    const common = { personOrCard: selected === "multiple" ? "" : selected, cardIds: selected === "multiple" ? cardIds : "",
      currency: values.get("currency") ?? currency, offset: 0 }
    if (!transactionFilters) {
      onApply(common)
      return
    }
    const from = values.get("from"), to = values.get("to")
    const minimum = values.get("amountMin"), maximum = values.get("amountMax")
    if (Boolean(from) !== Boolean(to) || (from && from > to)) {
      setIssue("조회 시작일과 종료일을 올바른 순서로 선택해 주세요.")
      return
    }
    const validAmount = (value) => !value || /^-?[0-9]{1,14}(?:\.[0-9]{1,4})?$/.test(value)
    if (!validAmount(minimum) || !validAmount(maximum)) {
      setIssue("금액은 소수점 아래 네 자리까지 입력할 수 있어요.")
      return
    }
    if (minimum && maximum && Number(minimum) > Number(maximum)) {
      setIssue("최소 금액은 최대 금액 이하여야 해요.")
      return
    }
    const [major_id, minor_id = ""] = values.get("category").split(":")
    const period = scope.day && from === scope.day && to === scope.day ? { day: scope.day } : from ? { from, to } : {}
    const review = values.get("review")
    onApply({ ...common, amountMin: minimum, amountMax: maximum, sort: values.get("sort"), type: values.get("type"),
      searchMonths: from ? 1 : filters.searchMonths,
      scope: { ...withoutDates(scope), ...period, major_id, minor_id, ...(!group && {
        review_only: review === "all-review", needs_review: review === "needs-review", category_state: categoryStatus[review] ? review : "",
      }) } })
  }
  return <form className="ledger-filter-form" onSubmit={apply}>
    <div className="ledger-filter-fields">
      <label className="field-label">{group ? "결제한 멤버" : "카드"}<select className="field-input" name="scope" value={selectedScope} onChange={(event) => setSelectedScope(event.target.value)}>
        <option value="">{group ? "모든 멤버" : "모든 카드"}</option>{cardIds && <option value="multiple">선택한 카드 {cardIds.split(",").length}장</option>}
        {missingScope && <option value={selectedScope}>{group ? "선택한 멤버" : "선택한 카드"}</option>}
        {options.map((option) => <option key={option.id} value={option.id}>{group ? memberName(option, viewerId) : `${shortCardLabel(option)}${option.registered ? "" : " (등록 해제)"}`}</option>)}
      </select></label>
      {(currencies.length > 1 || currency) && <label className="field-label">통화<select name="currency" className="field-input" defaultValue={currency}>
        <option value="">전체 통화</option>{currencies.map((code) => <option key={code}>{code}</option>)}
      </select></label>}
    </div>
    {transactionFilters && <details className="ledger-filter-extra" open={Boolean(scope.day || scope.from || scope.major_id || scope.review_only || scope.needs_review || scope.category_state || amountMin || amountMax || sort || type)}>
      <summary>기간·카테고리·금액·정렬</summary>
      <div className="ledger-filter-fields">
        <label className="field-label">시작일<input type="date" name="from" className="field-input" defaultValue={scope.day || scope.from} max={data?.today} /></label>
        <label className="field-label">종료일<input type="date" name="to" className="field-input" defaultValue={scope.day || scope.to} max={data?.today} /></label>
        <label className="field-label">카테고리<select name="category" className="field-input" value={selectedCategory} onChange={(event) => setSelectedCategory(event.target.value)}>
          <option value="">모든 카테고리</option><option value="unclassified">미분류</option>
          {missingCategory && <option value={selectedCategory}>선택한 카테고리</option>}
          {taxonomy.list.map((major) => <optgroup label={major.name} key={major.id}>
            <option value={major.id}>{major.name} 전체</option><option value={`${major.id}:unspecified`}>소분류 미지정</option>
            {major.children.map((minor) => <option key={minor.id} value={`${major.id}:${minor.id}`}>{minor.name}</option>)}
          </optgroup>)}
        </select></label>
        <label className="field-label">거래 유형<select name="type" className="field-input" defaultValue={type}>
          <option value="">모든 거래 유형</option>{Object.entries(typeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
        <label className="field-label">최소 순결제액<input className="field-input" name="amountMin" type="number" inputMode="decimal" step="any" max="99999999999999" min="-99999999999999" defaultValue={amountMin} /></label>
        <label className="field-label">최대 순결제액<input className="field-input" name="amountMax" type="number" inputMode="decimal" step="any" max="99999999999999" min="-99999999999999" defaultValue={amountMax} /></label>
        <label className="field-label">거래 정렬<select className="field-input" name="sort" defaultValue={sort}><option value="">최신순</option><option value="oldest">오래된 순</option><option value="amount_high">통화별 금액 높은 순</option><option value="amount_low">통화별 금액 낮은 순</option></select></label>
        {!group && <label className="field-label">분류 상태<select className="field-input" name="review" defaultValue={scope.review_only ? "all-review" : scope.needs_review ? "needs-review" : scope.category_state}>
          <option value="">모든 분류 상태</option><option value="all-review">분류 검토 전체</option><option value="needs-review">검토 필요</option>
          {Object.entries(categoryStatus).map(([state, label]) => <option key={state} value={state}>{label}</option>)}
        </select></label>}
      </div>
    </details>}
    {issue && <p className="error-line" role="alert">{issue}</p>}
    <div className="modal-actions">
      <button type="submit" className="btn btn-primary">필터 적용</button>
    </div>
  </form>
}

export default function Dashboard({ groupId, revision = 0, notify, user, navigate, back, routeSearch = "", transactionId }) {
  const group = Boolean(groupId)
  const endpoint = group ? `/dashboard/groups/${groupId}` : "/dashboard/personal"
  const ledgerPath = group ? `/groups/${groupId}` : "/ledger"
  const filters = ledgerFilters(routeSearch, group)
  const { view, month, personOrCard, cardIds, type, query, searchMonths, currency: selectedCurrency, scope, offset, amountMin, amountMax, sort } = filters
  const { day, from, to } = scope
  const category = withoutDates(scope)
  const [searchDraft, setSearchDraft] = useState(query)
  const [cardStatus, setCardStatus] = useState(null)
  const [cardStatusError, setCardStatusError] = useState("")
  const [cardRequest, setCardRequest] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [syncIssue, setSyncIssue] = useState("")
  const [categoryList, setCategoryList] = useState([])
  const [modelAvailable, setModelAvailable] = useState(false)
  const [epoch, setEpoch] = useState(0)
  const [detailEpoch, setDetailEpoch] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [batch, setBatch] = useState(null)
  const [batchBusy, setBatchBusy] = useState(false)
  const [comparison, setComparison] = useState(null)
  const [focusDay, setFocusDay] = useState("")
  const [restoreCalendarFocus, setRestoreCalendarFocus] = useState("")
  const [focusToday, setFocusToday] = useState("")
  const [announcement, setAnnouncement] = useState("")
  const [reviewSession, setReviewSession] = useState(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [focusResult, setFocusResult] = useState("")
  const workspace = useRef(null)
  const searchInput = useRef(null)
  const filtersButton = useRef(null)
  const openingRow = useRef(null)
  const ledgerRevision = `${revision}.${epoch}`
  useEffect(() => { setSearchDraft(query) }, [query])

  function change(next, { replace = false, scroll = false } = {}) {
    const params = ledgerQuery(routeSearch, group, { ...filters, ...next })
    navigate(routeTarget(ledgerPath, params), { replace, scroll })
  }

  function showTransactions(condition, { clearPeriod = false, targetMonth = month } = {}) {
    const { member_id, currency, ...criteria } = condition
    const historyScope = clearPeriod || criteria.day || criteria.from ? { ...category } : { ...scope }
    if (criteria.major_id) historyScope.minor_id = ""
    setFocusResult("transactions")
    change({ view: "transactions", month: targetMonth, offset: 0, scope: { ...historyScope, ...criteria },
      ...(clearPeriod || criteria.day || criteria.from ? { searchMonths: 1 } : {}),
      ...(member_id === undefined ? {} : { personOrCard: member_id ? String(member_id) : "" }), ...(currency ? { currency } : {}) }, { scroll: true })
  }

  function closeTransaction() {
    back(routeTarget(ledgerPath, routeSearch))
  }

  function openTransaction(row) {
    const rows = [...workspace.current.querySelectorAll("[data-ledger-row]")]
    openingRow.current = { id: row.id, index: rows.findIndex((item) => item.dataset.ledgerRow === String(row.id)) }
    navigate(routeTarget(`${ledgerPath}/transactions/${row.id}`, routeSearch), { scroll: false })
  }

  const common = {
    month, limit: 75,
    ...(personOrCard ? { [group ? "member_id" : "card_id"]: personOrCard } : {}),
    ...(cardIds ? { card_ids: cardIds } : {}),
    ...(query ? { q: query } : {}),
    ...(type ? { type } : {}),
    ...(amountMin ? { amount_min: amountMin } : {}),
    ...(amountMax ? { amount_max: amountMax } : {}),
    ...(view === "transactions" && sort ? { sort } : {}),
  }
  const categoryFilter = Object.fromEntries(Object.entries(category).filter(([, value]) => value))
  const periodFilter = day ? { day } : from ? { from, to } : {}
  const expandedSearch = Boolean(view === "transactions" && query && searchMonths === 3 && !day && !from)
  const monthOptions = { ...common, ...categoryFilter }
  const base = useLedger(endpoint, monthOptions, ledgerRevision)
  const transactionPeriod = view === "transactions" && Boolean(day || from || expandedSearch)
  const calendarDay = view === "calendar" && Boolean(day)
  const pageFiltered = (transactionPeriod || calendarDay) && Boolean(selectedCurrency || offset)
  const periodOptions = { ...monthOptions, ...periodFilter, ...(expandedSearch ? { search_months: 3 } : {}) }
  const transactionOptions = { ...periodOptions, offset, ...(selectedCurrency ? { currency: selectedCurrency } : {}) }
  const period = useLedger(endpoint, periodOptions, ledgerRevision, transactionPeriod || (calendarDay && !pageFiltered))
  const page = useLedger(endpoint, transactionOptions, ledgerRevision, pageFiltered || (view === "transactions" && Boolean(offset)))
  const narrowerMonth = useLedger(endpoint, { ...monthOptions, currency: selectedCurrency }, ledgerRevision,
    Boolean(selectedCurrency && (view !== "transactions" || (!transactionPeriod && !offset))))
  const detail = useLedger(`${endpoint}/transactions/${transactionId}`, {}, `${ledgerRevision}.${detailEpoch}`, Boolean(transactionId))
  const retryDetail = () => setDetailEpoch((value) => value + 1)
  const monthState = selectedCurrency ? narrowerMonth : base
  const periodState = pageFiltered || offset ? page : period
  const currentState = view === "transactions" && (transactionPeriod || offset) ? periodState : monthState
  const currentData = currentState.data
  const calendarDetail = calendarDay ? periodState.data : null
  const reviewing = !group && view === "transactions" && Boolean(scope.needs_review || scope.review_only)
  const queueQuery = new URLSearchParams({ ...transactionOptions, offset: 0 }).toString()

  useEffect(() => {
    if (!focusResult || !currentData || transactionId || !workspace.current) return
    if (focusResult === "transactions" && view !== "transactions") return
    const target = focusResult === "transactions" ? workspace.current.querySelector("[data-transaction-result]")
      : workspace.current.querySelector("#balance-heading") ?? filtersButton.current
    target?.focus({ preventScroll: true })
    setFocusResult("")
  }, [focusResult, view, currentData, transactionId])

  useEffect(() => {
    if (!reviewing || !transactionId) {
      if (!transactionId) setReviewSession(null)
      return
    }
    if (reviewSession?.query === queueQuery) return
    let live = true
    request(`${endpoint}/review?${queueQuery}`).then(({ ids }) => {
      if (live) setReviewSession({ query: queueQuery, ids })
    }).catch((error) => { if (live) notify(error.message) })
    return () => { live = false }
  }, [reviewing, Boolean(transactionId), queueQuery])

  useEffect(() => {
    if (transactionId || !openingRow.current || !currentData) return
    const opening = openingRow.current
    const activeResponse = calendarDay ? periodState : currentState
    if (opening.afterRevision && activeResponse.revision !== ledgerRevision) return
    const frame = requestAnimationFrame(() => {
      if (!workspace.current) return
      const rows = [...workspace.current.querySelectorAll("[data-ledger-row]")]
      const target = rows.find((row) => row.dataset.ledgerRow === String(opening.id))
        ?? rows[Math.max(0, Math.min(opening.index, rows.length - 1))]
        ?? workspace.current.querySelector("[data-result-heading]")
        ?? workspace.current
      target.focus()
      openingRow.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [transactionId, currentData, periodState.revision, ledgerRevision])

  useEffect(() => {
    if (!focusDay || focusDay !== day || !calendarDetail) return
    const heading = workspace.current?.querySelector("[data-day-result]")
    heading?.focus()
    setFocusDay("")
  }, [focusDay, day, calendarDetail])

  useEffect(() => {
    if (!restoreCalendarFocus || view !== "calendar" || day) return
    workspace.current?.querySelector(`[data-calendar-date="${restoreCalendarFocus}"]`)?.focus()
    setRestoreCalendarFocus("")
  }, [restoreCalendarFocus, view, day])

  useEffect(() => {
    if (!focusToday || view !== "calendar" || currentData?.month !== focusToday.slice(0, 7)) return
    workspace.current?.querySelector(".calendar-day[aria-current=date]")?.focus()
    setFocusToday("")
  }, [focusToday, view, currentData])

  useEffect(() => {
    if (view !== "transactions" || !query) {
      setAnnouncement("")
    } else if (currentData) {
      setAnnouncement(`검색 결과 ${formatNumber(currentData.total)}건 · ${periodLabel(currentData.period)} · ${query}`)
    }
  }, [view, query, currentData])

  useEffect(() => {
    if (group && currentData?.invalid_member && personOrCard) {
      notify("그룹에 없는 멤버의 필터를 해제했어요.")
      change({ personOrCard: "", offset: 0 }, { replace: true })
    }
  }, [group, currentData?.invalid_member, personOrCard])

  const currencyScope = transactionPeriod ? period.data : base.data
  const currentCurrencies = (currencyScope?.totals ?? []).map((row) => row.currency)
  const currencyList = [...new Set([
    ...currentCurrencies,
    ...(view === "stats" ? currencyScope?.previous_totals ?? [] : []).map((row) => row.currency),
    ...(selectedCurrency ? [selectedCurrency] : []),
  ])]
  const defaultCurrencies = currentCurrencies.length ? currentCurrencies : currencyList
  const currency = selectedCurrency || (defaultCurrencies.includes("KRW") ? "KRW" : defaultCurrencies[0]) || "KRW"
  const taxonomy = useMemo(() => ({
    list: categoryList,
    major: Object.fromEntries(categoryList.map((major) => [major.id, major.name])),
    minor: Object.fromEntries(categoryList.flatMap((major) => major.children.map((minor) => [minor.id, minor.name]))),
  }), [categoryList])

  useEffect(() => {
    if (group) return
    const controller = new AbortController()
    request("/cards", { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setCardStatus(result)
    }).catch((error) => {
      if (!controller.signal.aborted) setCardStatusError(error.message)
    })
    return () => controller.abort()
  }, [group, cardRequest])

  function reloadCardStatus() {
    setCardStatusError("")
    setCardRequest((value) => value + 1)
  }

  useEffect(() => {
    let live = true
    request("/categories").then((result) => {
      if (!live) return
      setCategoryList(result.categories)
      setModelAvailable(result.model_available)
    }).catch(() => {})
    return () => { live = false }
  }, [group])

  const queued = currentData?.classification
  const hasPending = Boolean(queued?.processing || (queued?.pending && modelAvailable))
  useEffect(() => {
    if (!hasPending && !group && !transactionId) return
    const timer = setInterval(() => {
      if (!document.hidden) setEpoch((value) => value + 1)
    }, 15_000)
    return () => clearInterval(timer)
  }, [hasPending, group, Boolean(transactionId)])

  async function refresh() {
    setSyncing(true)
    setSyncIssue("")
    try {
      const result = await request("/cards/refresh", { method: "POST" })
      setCardStatus(result)
      setCardStatusError("")
      setEpoch((value) => value + 1)
      const failedIssuers = result.refresh_issues?.map((issue) => issue.issuer_name || issue.issuer) ?? []
      if (failedIssuers.length) {
        setSyncIssue(`일부 카드사의 거래를 갱신했어요. ${failedIssuers.join(", ")} 갱신에 실패했어요. 카드 관리에서 확인해 주세요.`)
      } else {
        notify("카드 거래를 갱신했어요.")
      }
    } catch (issue) { setSyncIssue(issue.message) }
    finally { setSyncing(false) }
  }

  async function retryClassification(all = false) {
    setRetrying(true)
    try {
      const path = all ? "/categories/retry" : `${endpoint}/categories/retry?${new URLSearchParams(transactionOptions)}`
      const { queued } = await request(path, { method: "POST" })
      notify(queued ? `${queued}건을 다시 분류합니다.` : "다시 처리할 거래가 없어요.")
      setEpoch((value) => value + 1)
    } catch (issue) { notify(issue.message) }
    finally { setRetrying(false) }
  }

  async function confirmBatch() {
    setBatchBusy(true)
    try {
      const { confirmed } = await request(`${endpoint}/review`, { method: "POST", body: { proposals: batch } })
      const skipped = batch.length - confirmed
      notify(`${confirmed}건을 확인했어요.${skipped ? ` 변경된 제안 ${skipped}건은 검토 목록에 남겼어요.` : ""}`)
      setBatch(null)
      setEpoch((value) => value + 1)
    } catch (issue) { notify(issue.message) }
    finally { setBatchBusy(false) }
  }

  const lastScope = base.data || base.scope
  const filterOptions = group ? (lastScope?.members ?? []) : (lastScope?.cards ?? [])
  const currentMember = group && filterOptions.find((option) => String(option.id) === personOrCard)
  const currentCard = !group && filterOptions.find((option) => String(option.id) === personOrCard)
  const cardsRegistered = (cardStatus?.cards ?? lastScope?.cards ?? []).some((card) => card.registered)
  const noCards = !group && !!lastScope && filterOptions.length === 0
  const savedConnections = cardStatus?.connections?.filter((connection) => !connection.disconnect_pending) ?? []
  const savedConnection = savedConnections.find((connection) => connection.sync_status !== "reauth" && (
    !connection.last_discovered_at || cardStatus.cards.some((card) => card.issuer === connection.issuer && card.available && !card.registered)
  )) ?? savedConnections.find((connection) => connection.sync_status === "reauth") ?? savedConnections[0]
  const resumeAuth = savedConnection?.sync_status === "reauth"
  const classification = currentData?.classification ?? {}
  const reviewable = reviewing ? (currentData?.transactions ?? []).filter((row) => row.category.state === "classified" && row.category.needs_review)
    .map((row) => ({ id: row.id, major_id: row.category.major_id, minor_id: row.category.minor_id })) : []
  const reviewIds = reviewSession?.query === queueQuery ? reviewSession.ids : []
  const currentReviewIndex = reviewIds.findIndex((id) => id === transactionId)
  const previousReview = reviewIds[currentReviewIndex - 1]
  const nextReview = currentReviewIndex < 0 ? undefined : reviewIds[currentReviewIndex + 1]
  const moveReview = (id) => id
    ? navigate(routeTarget(`${ledgerPath}/transactions/${id}`, routeSearch), { replace: true, scroll: false })
    : closeTransaction()

  function finishCategory(message) {
    if (openingRow.current && !nextReview) openingRow.current.afterRevision = true
    setEpoch((value) => value + 1)
    notify(message)
    moveReview(nextReview)
  }

  const clearDay = () => {
    if (view === "calendar" && day) setRestoreCalendarFocus(day)
    change({ offset: 0, scope: category })
  }
  const selectDay = (next) => {
    setFocusDay(next)
    change({ scope: { ...category, day: next }, offset: 0, searchMonths: 1 })
  }
  const clearCategory = () => change({ offset: 0, scope: { ...scope, major_id: "", minor_id: "" } })
  const clearMember = () => change({ personOrCard: "", offset: 0 })
  function focusMember(id) {
    if (String(id) === personOrCard) return
    setFocusResult("member")
    change({ personOrCard: String(id), offset: 0 }, { scroll: true })
  }
  const chosenCategory = scope.minor_id === "unspecified" ? `${taxonomy.major[scope.major_id] || scope.major_id} · 소분류 미지정`
    : taxonomy.minor[scope.minor_id] || taxonomy.major[scope.major_id] || (scope.major_id === "unclassified" ? "미분류" : "")
  const chosenReview = scope.review_only ? "분류 검토" : scope.needs_review ? "검토 필요" : categoryStatus[scope.category_state]
  const changeOffset = (next) => change({ offset: next })
  const hasChips = (query && view !== "transactions") || type || selectedCurrency || cardIds || ((day || from) && view === "transactions") || chosenCategory || chosenReview || currentMember || currentCard || amountMin || amountMax
  function clearSearch() {
    setSearchDraft("")
    if (query) change({ query: "", searchMonths: 1, offset: 0 })
    searchInput.current?.focus()
  }
  const groupEmpty = (data) => {
    const sharingMember = currentMember && (currentMember.id === user?.id ? "내가" : `${currentMember.display_name || currentMember.name} 님이`)
    if (day && view !== "stats") return {
      title: sharingMember ? `${dateLabel(day)}에 ${sharingMember} 공유한 거래가 없어요` : `${dateLabel(day)}에 공유된 거래가 없어요`,
      ...(view === "transactions" ? { action: "날짜 해제", onAction: clearDay } : {}),
    }
    if (sharingMember) return { title: `이 기간에 ${sharingMember} 공유한 거래가 없어요`, action: "모든 멤버 보기", onAction: clearMember }
    if (data.all_members_total === 0 && !hasChips && !query && !personOrCard) return {
      title: "이 기간에 그룹에 공유된 거래가 없어요",
      action: "공유 범위 설정", onAction: () => navigate(routeTarget(ledgerPath, new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(routeSearch)), share: "scope" }))),
    }
    return { title: "해당 조건의 공유 거래가 없어요", description: "조회 기간이나 필터를 변경해 보세요." }
  }
  const changeCurrency = (currency) => change({ currency, offset: 0 })
  const showControls = group || (!noCards && (lastScope || cardsRegistered || transactionId))
  const monthlyResult = currentData?.period
  const customRange = Boolean(from || day)
  const syncLabel = cardStatus?.last_sync_at ? `마지막 갱신 ${dateLabel(cardStatus.last_sync_at, { hour: "numeric", minute: "2-digit" })}` : "최근 갱신 기록 없음"

  return <section ref={workspace} className="ledger-workspace" tabIndex={-1} aria-label={group ? "그룹 장부" : "개인 장부"}>
    {!group && <div className="ledger-heading">
      <h1 className="screen-heading" tabIndex={-1} data-result-heading>내 가계부</h1>
      {showControls && <div className="ledger-sync">
        <span title={syncLabel} id="ledger-last-sync">{syncLabel}</span>
        <button className="text-btn ledger-refresh" aria-describedby="ledger-last-sync" onClick={refresh} disabled={syncing || !cardsRegistered}><RefreshCw size={15} aria-hidden="true" className={syncing ? "spinning" : ""}/>{syncing ? "갱신 중…" : "거래 갱신"}</button>
      </div>}
    </div>}
    <div className="ledger-sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
    {syncIssue && <p className="error-line" role="alert">{syncIssue}</p>}
    {!group && !noCards && cardStatusError && <Fail message={cardStatusError} retry={reloadCardStatus} />}
    {showControls && <>
      <div className="ledger-control">
        <div className="ledger-tabs" role="group" aria-label="가계부 보기">{views.map(({ id, name }) => <button className={id === view ? "is-selected" : ""} aria-pressed={id === view} onClick={() => {
          if (id === view) return
          const nextScope = id === "transactions" ? scope : { ...category, ...(id === "calendar" && day ? { day } : {}) }
          change({ view: id, offset: 0, scope: nextScope, searchMonths: id === "transactions" ? searchMonths : 1 })
        }} key={id}>{name}</button>)}</div>
        <div className="ledger-scope"><MonthControls month={month} onChange={(next) => change({ month: next, offset: 0, scope: category })} />
          <button className="btn btn-secondary ledger-filters-button" ref={filtersButton} type="button" aria-haspopup="dialog" onClick={() => setFiltersOpen(true)}>
            <SlidersHorizontal size={15} aria-hidden="true" />필터
          </button>
        </div>
      </div>
      {view === "transactions" && <>
        <div className="transaction-controls">
          <form className="transaction-search" onSubmit={(event) => { event.preventDefault(); change({ query: searchDraft.trim(), offset: 0 }) }}>
            <Search size={17} aria-hidden="true" />
            <div className="transaction-search-field">
              <input ref={searchInput} className="field-input" aria-label="가맹점·카드·카테고리·금액 검색" placeholder="가맹점, 카테고리, 금액 검색" value={searchDraft} maxLength={150} onChange={(event) => setSearchDraft(event.target.value)} />
              {(searchDraft || query) && <button type="button" className="icon-btn" aria-label="검색어 지우기" onClick={clearSearch}><X size={15} aria-hidden="true" /></button>}
            </div>
            <button className="btn btn-secondary">검색</button>
          </form>
        </div>
        {(query || customRange) && <div className="transaction-period">
          <div role="group" aria-label="조회 기간 선택">
            <button className="btn btn-secondary" aria-pressed={!expandedSearch && !customRange} onClick={() => change({ searchMonths: 1, scope: category, offset: 0 })}>{month === base.data?.today.slice(0, 7) ? "이번 달" : "선택한 달"}</button>
            {query && <button className="btn btn-secondary" aria-pressed={expandedSearch} onClick={() => change({ searchMonths: 3, scope: category, offset: 0 })}>최근 3개월</button>}
          </div>
          {currentData && <span>{periodLabel(monthlyResult)}</span>}
        </div>}
      </>}
      {hasChips && <div className="active-filters" aria-label="적용된 조회 조건">
        {query && view !== "transactions" && <FilterChip label={`검색 ${query}`} onClear={clearSearch} />}
        {type && <FilterChip label={typeLabels[type]} onClear={() => change({ type: "", offset: 0 })} />}
        {selectedCurrency && <FilterChip label={selectedCurrency} onClear={() => changeCurrency("")} />}
        {cardIds && <FilterChip label={`선택 카드 ${cardIds.split(",").length}장`} onClear={() => change({ cardIds: "", offset: 0 })} />}
        {currentMember && <FilterChip label={memberName(currentMember, user?.id)} onClear={clearMember} />}
        {currentCard && <FilterChip label={shortCardLabel(currentCard)} onClear={clearMember} />}
        {view === "transactions" && (day || from) && !(day && group && !currentData?.total) && <FilterChip label={day ? dateLabel(day) : periodLabel({ from, to })} onClear={clearDay} />}
        {chosenCategory && <FilterChip label={chosenCategory} onClear={clearCategory} />}
        {chosenReview && <FilterChip label={chosenReview} onClear={() => change({ scope: { ...scope, needs_review: false, review_only: false, category_state: "" }, offset: 0 })} />}
        {(amountMin || amountMax) && <FilterChip label={`순결제액 ${amountMin || "제한 없음"} ~ ${amountMax || "제한 없음"}`} onClear={() => change({ amountMin: "", amountMax: "", offset: 0 })} />}
      </div>}
    </>}
    {noCards ? cardStatus ? <Empty icon={CreditCard}
      title={resumeAuth ? "카드사 인증을 갱신해 주세요" : savedConnection ? "연결한 카드사에서 카드를 등록하세요" : "연결할 카드를 등록하세요"}
      description={resumeAuth ? "카드사를 다시 인증하면 등록할 카드를 고를 수 있어요."
        : savedConnection ? "카드사 연결을 마쳤어요. 내역을 가져올 카드를 고르면 첫 거래를 확인할 수 있어요." : "카드사 연결 → 카드 선택 → 첫 거래 확인"}
      action={resumeAuth ? "카드사 다시 인증" : savedConnection ? "카드 등록 계속하기" : "카드사 연결"}
      onAction={() => navigate(savedConnection ? `/cards/connect?issuer=${savedConnection.issuer}${resumeAuth ? "&reconnect=1" : ""}` : "/cards/connect")} />
      : cardStatusError ? <Fail message={cardStatusError} retry={reloadCardStatus} /> : <ScreenSkeleton />
      : currentState.error ? <Fail message={currentState.error} retry={() => setEpoch((value) => value + 1)} />
      : !currentData ? <ScreenSkeleton />
      : <>
        {view === "stats" && <>
          {group && !currentData.total && !currentData.previous_totals.length && currentData.period.from
            ? <Empty icon={List} {...groupEmpty(currentData)} />
            : <Overview data={currentData} currency={currency} group={group} onDrill={showTransactions} onCurrency={changeCurrency} />}
          {currentData.total > 0 && <div className="insight-grid">
            <CategoryBreakdown key={`${month}/${currency}/${personOrCard}`} data={currentData} taxonomy={taxonomy} currency={currency} onDrill={showTransactions} onCompare={setComparison} viewerId={user?.id} />
            <div className="insight-aside">
              {group && <MemberTotals members={currentData.members} viewerId={user?.id} active={personOrCard} onClear={clearMember}
                onMember={focusMember} />}
              <Recent rows={currentData.transactions} taxonomy={taxonomy} group={group} onOpen={openTransaction} />
              {!group && currentData.review_count > 0 && <button className="paper ledger-review-shortcut" onClick={() => showTransactions({ review_only: true }, { clearPeriod: true })}>
                <Tags size={16} aria-hidden="true" /><span>분류 검토</span><strong>{formatNumber(currentData.review_count)}건</strong><ChevronRight size={15} aria-hidden="true" />
              </button>}
            </div>
          </div>}
        </>}
        {view === "calendar" && <div className={day && group ? "group-calendar-layout" : "personal-calendar-layout"}>
          <Calendar data={currentData} currency={currency} onCurrency={changeCurrency} onDay={selectDay} selected={day} onToday={(today) => {
            setFocusToday(today)
            change({ month: today.slice(0, 7), scope: category, offset: 0 })
          }} />
          {day && <div className="day-details">
            <DayBreakdown data={calendarDetail} day={day} onMember={(id) => showTransactions({ day, member_id: id })}
              onClear={clearDay} viewerId={user?.id} />
            {periodState.error ? <Fail message={periodState.error} retry={() => setEpoch((value) => value + 1)} />
              : calendarDetail ? <TransactionList data={calendarDetail} taxonomy={taxonomy} group={group} onOpen={openTransaction} offset={offset} onOffset={changeOffset}
                emptyState={group ? groupEmpty(calendarDetail) : { title: `${dateLabel(day)}에 거래가 없어요` }} />
                : <ScreenSkeleton title="이 날짜의 결제를 불러오는 중" />}
          </div>}
        </div>}
        {view === "transactions" && <section className="ledger-transaction-results" tabIndex={-1} data-transaction-result aria-label="거래 내역 결과">
          {!group && (reviewing || scope.category_state === "failed") && <div className="review-banner paper"><span><Tags size={17} />분류 검토</span>
              <div className="review-options">
                {reviewable.length > 0 && <button className="text-btn" onClick={() => setBatch(reviewable)}>이 페이지 제안 {reviewable.length}건 확인</button>}
                <button className="text-btn" disabled={retrying || !classification.failed} onClick={() => retryClassification()}>이 화면의 오류 {classification.failed ?? 0}건 재시도</button>
                <button className="text-btn" disabled={retrying} onClick={() => retryClassification(true)}>전체 분류 재시도</button>
              </div>
          </div>}
          <TransactionList data={currentData} taxonomy={taxonomy} group={group} onOpen={openTransaction} offset={offset} onOffset={changeOffset}
            emptyState={group ? groupEmpty(currentData) : undefined}
            exportHref={group ? undefined : `./api${endpoint}/export?${new URLSearchParams(transactionOptions)}`} />
        </section>}
      </>}
    {filtersOpen && <Modal open onOpenChange={setFiltersOpen} title="조회 필터" onCloseAutoFocus={(event) => {
      event.preventDefault()
      filtersButton.current?.focus()
    }}>
      <LedgerFilterForm data={base.data} filters={filters} group={group} options={filterOptions} currencies={currencyList} viewerId={user?.id}
        taxonomy={taxonomy} onApply={(next) => { change(next); setFiltersOpen(false) }} />
    </Modal>}
    {comparison && currentData && <Modal open onOpenChange={(open) => { if (!open) setComparison(null) }} title={`${taxonomy.major[comparison.major_id] || "미분류"} 지출 비교`}>
      <div className="comparison-periods">
        {[["이번 기간", currentData.period, comparison.current_minor], ["지난 기간", currentData.comparison_period, comparison.previous_minor]].map(([name, period, net]) => <div key={name}>
          <strong>{name} · {periodLabel(period)}</strong><span>{money(net, comparison.currency)}</span>
          {period.from && <button type="button" className="btn btn-secondary" aria-label={`${name} ${periodLabel(period)} 거래 보기`} onClick={() => {
            showTransactions({ from: period.from, to: period.to, major_id: comparison.major_id ?? "unclassified", currency: comparison.currency },
              { clearPeriod: true, targetMonth: period.from.slice(0, 7) })
            setComparison(null)
          }}>거래 보기 <ChevronRight size={14} /></button>}
        </div>)}
      </div>
    </Modal>}
    {batch && <Modal open onOpenChange={(open) => { if (!open && !batchBusy) setBatch(null) }} title={`제안 분류 ${batch.length}건 확인`} description="현재 페이지의 제안을 그대로 확정해요. 그 사이 바뀐 제안은 검토 목록에 남아요.">
      <button className="btn btn-primary" onClick={confirmBatch} disabled={batchBusy}>분류 확인</button>
    </Modal>}
    {transactionId ? (detail.data ? <TransactionModal key={transactionId} row={detail.data.transaction} taxonomy={taxonomy}
      editable={detail.data.transaction.owner_id === user?.id} onClose={closeTransaction} nextEnabled={Boolean(nextReview)}
      reviewPosition={currentReviewIndex < 0 ? null : { current: currentReviewIndex + 1, total: reviewIds.length }}
      onPrevious={previousReview ? () => moveReview(previousReview) : undefined} onSkip={currentReviewIndex < 0 ? undefined : () => moveReview(nextReview)}
      onSaved={() => finishCategory("카테고리를 저장했어요.")} onReviewed={() => finishCategory("거래 분류를 확인했어요.")}
      onPrivateSaved={() => setEpoch((value) => value + 1)} onRefresh={retryDetail}
    /> : <Modal open onOpenChange={(open) => { if (!open) closeTransaction() }} title="거래 상세">{detail.error
      ? <Fail message={detail.error} retry={!detail.status || detail.status >= 500 ? retryDetail : undefined} />
      : <ScreenSkeleton title="거래 상세를 불러오는 중" />}</Modal>) : null}
  </section>
}
