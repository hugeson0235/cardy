import { lazy, Suspense, useEffect, useRef, useState } from "react"
import {
  ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, ChartNoAxesCombined, ChevronLeft, ChevronRight,
  CreditCard, ReceiptText, RefreshCw, Users, Wallet,
} from "lucide-react"
import { getCards, getCategories, getGroupDashboard, getPersonalDashboard, refreshCards } from "../api.js"
import { money, monthLabel, netTotal, number, percent, primaryCurrency, shiftMonth, todayInSeoul } from "../format.js"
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
  const comparable = Boolean(data.comparison_period.from)
  const diff = current - previous
  const delta = diff > 0 ? `+${money(diff, currency)}` : money(diff, currency)
  const Direction = diff > 0 ? ArrowUpRight : diff < 0 ? ArrowDownRight : null
  const otherTotals = data.totals.filter((row) => row.currency !== currency)
  const estimatedCount = data.totals.reduce((sum, { estimated_count }) => sum + estimated_count, 0)

  return (
    <section className="panel" aria-label="월별 요약">
      <div className="grid gap-5 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-line">
        <div className="sm:pr-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-muted">이번 달 총지출</h2>
            <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent"><Wallet size={15} /></span>
          </div>
          <strong className="metric">{money(current, currency)}</strong>
          {otherTotals.length > 0 && (
            <p className="mt-1.5 text-xs text-muted">
              {otherTotals.map((row) => money(row.net_minor, row.currency)).join(" · ")}
            </p>
          )}
        </div>
        <div className="sm:px-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-muted">전월 대비</h2>
            <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
              {comparable && Direction ? <Direction size={16} /> : <ChartNoAxesCombined size={15} />}
            </span>
          </div>
          <strong className={`metric ${comparable && diff < 0 ? "text-emerald-700" : ""}`}>{comparable ? delta : "—"}</strong>
          {comparable && previous > 0 && (
            <p className="mt-1.5 text-xs font-semibold text-muted">{percent(diff / previous)}</p>
          )}
        </div>
        <div className="sm:pl-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-muted">거래 건수</h2>
            <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent"><ReceiptText size={15} /></span>
          </div>
          <strong className="metric">{number(data.total)}건</strong>
          {estimatedCount > 0 && (
            <p className="mt-1.5 text-xs text-muted">잠정 {number(estimatedCount)}건</p>
          )}
        </div>
      </div>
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
