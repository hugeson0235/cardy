import { lazy, Suspense, useEffect, useRef, useState } from "react"
import {
  ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, ChevronLeft, ChevronRight, CreditCard, RefreshCw, Users,
} from "lucide-react"
import { getCards, getCategories, getGroupDashboard, getPersonalDashboard, refreshCards } from "../api.js"
import {
  dayLabel, dayNumber, money, monthLabel, netTotal, number, percent, primaryCurrency, shiftMonth, todayInSeoul,
} from "../format.js"
import SpendingCalendar from "../components/SpendingCalendar.jsx"
import TransactionsList from "../components/TransactionsList.jsx"

const CategoryPieChart = lazy(() => import("../components/CategoryPieChart.jsx"))
const SpendingLineChart = lazy(() => import("../components/SpendingLineChart.jsx"))

function MonthStepper({ month, currentMonth, onChange }) {
  return (
    <div className="inline-flex items-center rounded-lg border border-line bg-white p-0.5" aria-label="조회 월">
      <button type="button" className="icon-button size-8" onClick={() => onChange(shiftMonth(month, -1))}
        aria-label="이전 달" disabled={month === "0001-01"}><ChevronLeft size={17} /></button>
      <span className="min-w-[108px] px-1 text-center text-sm font-bold" aria-live="polite">{monthLabel(month)}</span>
      <button type="button" className="icon-button size-8" onClick={() => onChange(shiftMonth(month, 1))}
        aria-label="다음 달" disabled={month >= currentMonth}><ChevronRight size={17} /></button>
    </div>
  )
}

function Metrics({ data, currency }) {
  const current = netTotal(data.totals, currency)
  const previous = netTotal(data.previous_totals, currency)
  const { from: comparisonFrom, to: comparisonTo } = data.comparison_period
  const comparable = Boolean(comparisonFrom && comparisonTo)
  const diff = current - previous
  const delta = diff > 0 ? `+${money(diff, currency)}` : money(diff, currency)
  const rate = previous > 0 ? percent(diff / previous).replace(/^-/, "") : ""
  const Direction = diff > 0 ? ArrowUpRight : ArrowDownRight
  const trendColor = diff > 0 ? "bg-rose-50 text-rose-700"
    : diff < 0 ? "bg-emerald-50 text-emerald-700" : "bg-surface text-muted"
  const otherTotals = data.totals.filter((row) => row.currency !== currency)
  const estimatedCount = data.totals.reduce((sum, { estimated_count }) => sum + estimated_count, 0)
  const { from, to } = data.period
  const elapsedDays = from && to && current > 0
    ? (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1
    : 0
  const dailyAverage = elapsedDays > 0 ? money(Math.round(current / elapsedDays), currency) : "—"
  const barMax = Math.max(current, previous, 0)

  return (
    <section className="panel @container rounded-2xl border-slate-200/90 bg-linear-to-br from-blue-50/65 via-white via-55% to-white shadow-xs"
      aria-label="월별 요약">
      <div className="grid items-center gap-4 @min-[40rem]:grid-cols-[minmax(0,1fr)_minmax(15rem,auto)] @min-[40rem]:gap-x-8">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-muted">이번 달 총지출</h2>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <strong className="min-w-0 text-[clamp(1.9rem,3.4vw,2.6rem)] leading-none font-extrabold tracking-tight break-words tabular-nums">
              {money(current, currency)}
            </strong>
            {comparable && (
              <span className={`inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-xs leading-4 font-semibold tabular-nums ${trendColor}`}>
                {diff === 0 ? "전월 동일" : (
                  <>
                    <Direction size={14} className="shrink-0" aria-hidden="true" />
                    <span>
                      <span className="sr-only">전월 대비 </span>
                      {rate ? `${rate} · ${delta}` : delta}
                    </span>
                  </>
                )}
              </span>
            )}
          </div>
          {otherTotals.length > 0 && (
            <ul className="mt-2.5 flex flex-wrap gap-1.5">
              {otherTotals.map((row) => (
                <li key={row.currency} className="tag bg-white px-2 ring-1 ring-line ring-inset">
                  {money(row.net_minor, row.currency)}
                </li>
              ))}
            </ul>
          )}
        </div>
        <dl className="grid grid-cols-2 divide-x divide-line/80 rounded-xl border border-slate-200/80 bg-slate-50/70">
          <div className="min-w-0 px-3 py-2.5 sm:px-4">
            <dt className="text-xs font-semibold text-muted">거래 건수</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold sm:text-base">
              <span>{number(data.total)}건</span>
              {estimatedCount > 0 && <span className="tag bg-white leading-4 ring-1 ring-line ring-inset">잠정 {number(estimatedCount)}건</span>}
            </dd>
          </div>
          <div className="min-w-0 px-3 py-2.5 sm:px-4">
            <dt className="text-xs font-semibold text-muted">일평균 지출</dt>
            <dd className="mt-1 text-sm font-bold break-words sm:text-base">{dailyAverage}</dd>
          </div>
        </dl>
      </div>
      {comparable && barMax > 0 && (
        <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-line/80 pt-4 text-xs tabular-nums sm:gap-x-4">
          <span className="font-semibold">이번 달</span>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(current, 0) / barMax * 100}%` }} />
          </div>
          <span className="text-right font-bold">{money(current, currency)}</span>
          <div className="flex flex-col items-start gap-0.5 @min-[30rem]:flex-row @min-[30rem]:items-center @min-[30rem]:gap-2">
            <span className="font-semibold text-muted">지난달</span>
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] leading-4 font-medium whitespace-nowrap text-muted">
              {dayLabel(comparisonFrom)}{comparisonFrom !== comparisonTo && `–${dayNumber(comparisonTo)}일`}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-full rounded-full bg-[#cbd5e1]" style={{ width: `${Math.max(previous, 0) / barMax * 100}%` }} />
          </div>
          <span className="text-right font-semibold text-muted">{money(previous, currency)}</span>
        </div>
      )}
    </section>
  )
}

function MemberTotals({ members }) {
  return (
    <section className="panel">
      <h2 className="section-title flex items-center gap-2"><Users size={17} className="text-accent" /> 구성원별 지출</h2>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {members.map((member) => (
          <li key={member.id} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5">
            <span className="avatar size-8" aria-hidden="true">{Array.from(member.name)[0]}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-bold">{member.name}</p>
              <p className="text-xs text-muted">{number(member.transaction_count)}건</p>
            </div>
            <p className="min-w-0 text-right text-sm font-bold break-words">
              {member.totals.length ? member.totals.map((row) => money(row.net_minor, row.currency)).join(" · ") : "거래 없음"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function LedgerPage({ groupId, groupName, onAccessLost }) {
  const [month, setMonth] = useState(() => todayInSeoul().slice(0, 7))
  const [date, setDate] = useState("")
  const [categories, setCategories] = useState([])
  const [catalogError, setCatalogError] = useState("")
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [cardOverview, setCardOverview] = useState(null)
  const [overview, setOverview] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshNotice, setRefreshNotice] = useState("")
  const [refreshError, setRefreshError] = useState("")
  const dashboardRef = useRef(null)
  const transactionsRef = useRef(null)

  const data = overview?.month === month ? overview : null
  const error = loadError?.month === month ? loadError.message : ""

  useEffect(() => {
    const controller = new AbortController()
    getCategories(controller.signal)
      .then(({ categories }) => {
        setCategories(categories)
        setCatalogError("")
      })
      .catch((error) => {
        if (!controller.signal.aborted) setCatalogError(error.message)
      })
    return () => controller.abort()
  }, [catalogAttempt])

  useEffect(() => {
    if (groupId) return
    const controller = new AbortController()
    getCards(controller.signal).then(setCardOverview).catch(() => {
      // Card availability is only used for the optional link to card setup.
    })
    return () => controller.abort()
  }, [groupId])

  useEffect(() => {
    const controller = new AbortController()
    const request = groupId
      ? getGroupDashboard(groupId, { month, limit: 1 }, controller.signal)
      : getPersonalDashboard({ month, limit: 1 }, controller.signal)
    request.then((data) => {
      setOverview(data)
      setLoadError(null)
    }).catch((error) => {
      if (!controller.signal.aborted) {
        if (groupId) {
          setOverview(null)
          onAccessLost?.()
        }
        setLoadError({ month, message: error.message })
      }
    })
    return () => controller.abort()
  }, [groupId, month, revision])

  function reload() {
    setRevision((value) => value + 1)
  }

  async function refresh() {
    setRefreshing(true)
    setRefreshNotice("")
    setRefreshError("")
    try {
      const { synced_count, results } = await refreshCards()
      setRefreshNotice(`거래 ${number(synced_count)}건을 갱신했어요.`)
      setRefreshError(results.filter(({ ok }) => !ok).map(({ issuer, message }) => {
        const name = cardOverview?.issuers.find(({ code }) => code === issuer)?.name
        return [name, message ?? "갱신에 실패했어요."].filter(Boolean).join(": ")
      }).join("\n"))
      reload()
    } catch (error) {
      setRefreshError(error.message)
    } finally {
      setRefreshing(false)
    }
  }

  function jumpTo(ref) {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  function selectCalendarDate(nextDate) {
    setDate(nextDate)
    if (nextDate) jumpTo(transactionsRef)
  }

  const title = groupId ? overview?.group?.name ?? groupName ?? "그룹 가계부" : "내 가계부"
  const currency = data ? primaryCurrency(data.totals, data.previous_totals) : "KRW"
  const today = data?.today ?? todayInSeoul()
  const needsCards = data?.total === 0 && cardOverview && !cardOverview.cards.some(({ registered }) => registered)

  return (
    <>
      <section ref={dashboardRef} className="snap-section snap-section-dashboard" aria-label="대시보드">
        <div className="page flex w-full flex-1 flex-col">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
            <h1 className="page-title">{title}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <MonthStepper month={month} currentMonth={today.slice(0, 7)} onChange={(next) => {
                setMonth(next)
                setDate("")
              }} />
              {groupId ? (
                <a className="button" href={`#groups/${groupId}`}><Users size={15} /> 멤버·초대 관리</a>
              ) : (
                <button type="button" className="button" onClick={refresh} disabled={refreshing}>
                  <RefreshCw size={15} className={refreshing ? "animate-spin motion-reduce:animate-none" : ""} />
                  {refreshing ? "갱신 중…" : "거래 갱신"}
                </button>
              )}
            </div>
          </div>

          {catalogError && (
            <div className="notice-error mb-4 flex flex-wrap items-center justify-between gap-2" role="alert">
              <span>대분류를 불러오지 못했어요. {catalogError}</span>
              <button className="button" type="button" onClick={() => setCatalogAttempt((value) => value + 1)}>다시 불러오기</button>
            </div>
          )}
          {refreshError && <p className="notice-error mb-4 whitespace-pre-line" role="alert">{refreshError}</p>}
          {refreshNotice && <p className="notice-success mb-4" role="status">{refreshNotice}</p>}

          <div className="flex-1 space-y-4">
            {error && (
              <div className="panel">
                <p className="notice-error" role="alert">{error}</p>
                <button type="button" className="button mt-3" onClick={() => { setLoadError(null); reload() }}>
                  다시 불러오기
                </button>
              </div>
            )}
            {!data && !error && <p className="panel text-sm text-muted" role="status">가계부를 불러오고 있어요.</p>}
            {data && (
              <>
                {needsCards && (
                  <section className="panel flex flex-wrap items-center justify-between gap-3 border-blue-100 bg-accent-soft">
                    <h2 className="section-title">등록된 카드가 없어요</h2>
                    <a href="#cards" className="button button-primary"><CreditCard size={16} /> 카드 연결하러 가기</a>
                  </section>
                )}
                <Metrics data={data} currency={currency} />
                {data.members && <MemberTotals members={data.members} />}
                <Suspense fallback={<p className="panel text-sm text-muted" role="status">차트를 불러오고 있어요.</p>}>
                  <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
                    <SpendingLineChart dashboard={data} currency={currency} />
                    <CategoryPieChart totals={data.categories} categories={categories} currency={currency} />
                  </div>
                </Suspense>
                <SpendingCalendar month={month} days={data.daily} today={today} currency={currency}
                  selected={date} onSelect={selectCalendarDate} />
              </>
            )}
          </div>

          {!error && (
            <div className="mt-6 flex justify-center pt-2">
              <button type="button" className="button rounded-full px-4 text-xs text-muted hover:text-ink"
                onClick={() => jumpTo(transactionsRef)}>
                거래내역 <ArrowDown size={14} />
              </button>
            </div>
          )}
        </div>
      </section>

      {!error && (
        <section ref={transactionsRef} className="snap-section border-t border-line bg-surface/60" aria-label="거래내역">
          <div className="page w-full flex-1">
            <div className="mb-4 flex items-center justify-between gap-3">
              <span className="text-xs font-bold tracking-wide text-muted">{monthLabel(month)}</span>
              <button type="button" className="button rounded-full px-4 text-xs text-muted hover:text-ink"
                onClick={() => jumpTo(dashboardRef)}>
                대시보드 <ArrowUp size={14} />
              </button>
            </div>
            <TransactionsList
              key={month}
              month={month}
              groupId={groupId}
              categories={categories}
              cards={data?.cards ?? []}
              date={date}
              onClearDate={() => setDate("")}
              onEdit={reload}
              revision={revision}
            />
          </div>
        </section>
      )}
    </>
  )
}
