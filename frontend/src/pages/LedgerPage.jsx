import { lazy, Suspense, useEffect, useState } from "react"
import {
  ArrowDownRight, ArrowUpRight, ChartNoAxesCombined, ChevronLeft, ChevronRight,
  CreditCard, ReceiptText, RefreshCw, Users, Wallet,
} from "lucide-react"
import { getCards, getCategories, getGroupDashboard, getPersonalDashboard, refreshCards } from "../api.js"
import { dayLabel, money, monthLabel, netTotal, number, percent, primaryCurrency, shiftMonth, todayInSeoul } from "../format.js"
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
  const range = data.comparison_period
  const otherTotals = data.totals.filter((row) => row.currency !== currency)
  const estimatedCount = data.totals.reduce((sum, { estimated_count }) => sum + estimated_count, 0)

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <section className="panel">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-muted">이번 달 총지출</h2>
          <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent"><Wallet size={15} /></span>
        </div>
        <strong className="metric">{money(current, currency)}</strong>
        <p className="section-note">{otherTotals.length
          ? otherTotals.map((row) => money(row.net_minor, row.currency)).join(" · ")
          : "승인 금액에서 환불을 뺀 순지출"}</p>
      </section>
      <section className="panel">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-muted">전월 대비</h2>
          <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
            {comparable && Direction ? <Direction size={16} /> : <ChartNoAxesCombined size={15} />}
          </span>
        </div>
        <strong className={`metric ${comparable && diff < 0 ? "text-emerald-700" : ""}`}>{comparable ? delta : "—"}</strong>
        <p className="section-note">
          {comparable ? (
            <>
              {previous > 0 && <span className="mr-1 font-bold text-ink">{percent(diff / previous)}</span>}
              {range.from === range.to ? dayLabel(range.from) : `${dayLabel(range.from)}–${dayLabel(range.to)}`} 기준
            </>
          ) : "비교할 지난달 기간이 없어요."}
        </p>
      </section>
      <section className="panel">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-muted">거래 건수</h2>
          <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent"><ReceiptText size={15} /></span>
        </div>
        <strong className="metric">{number(data.total)}건</strong>
        <p className="section-note">{estimatedCount ? `순지출 잠정 거래 ${number(estimatedCount)}건 포함` : "선택한 달의 모든 거래"}</p>
      </section>
    </div>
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
  const [tab, setTab] = useState("dashboard")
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

  const title = groupId ? overview?.group?.name ?? groupName ?? "그룹 가계부" : "내 가계부"
  const currency = data ? primaryCurrency(data.totals, data.previous_totals) : "KRW"
  const today = data?.today ?? todayInSeoul()
  const needsCards = data?.total === 0 && cardOverview && !cardOverview.cards.some(({ registered }) => registered)
  const transactionsProps = { month, groupId, categories, date, onClearDate: () => setDate(""), onEdit: reload, revision }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="page-title">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-muted">
            {groupId ? "그룹 구성원이 공유한 카드 거래를 모아봤어요." : "카드 거래를 모아 월별 지출을 확인하세요."}
          </p>
        </div>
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

      <nav className="tabs" aria-label="가계부 보기">
        <button type="button" className="tab" aria-pressed={tab === "dashboard"} onClick={() => setTab("dashboard")}>
          <ChartNoAxesCombined size={16} /> 대시보드
        </button>
        <button type="button" className="tab" aria-pressed={tab === "transactions"} onClick={() => setTab("transactions")}>
          <ReceiptText size={16} /> 거래내역
        </button>
      </nav>

      {catalogError && (
        <div className="notice-error mb-4 flex flex-wrap items-center justify-between gap-2" role="alert">
          <span>대분류를 불러오지 못했어요. {catalogError}</span>
          <button className="button" type="button" onClick={() => setCatalogAttempt((value) => value + 1)}>다시 불러오기</button>
        </div>
      )}
      {refreshError && <p className="notice-error mb-4 whitespace-pre-line" role="alert">{refreshError}</p>}
      {refreshNotice && <p className="notice-success mb-4" role="status">{refreshNotice}</p>}

      {tab === "transactions" ? (
        <TransactionsList key={month} {...transactionsProps} />
      ) : (
        <div className="space-y-4">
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
                  <div>
                    <h2 className="section-title">첫 카드를 등록해 보세요</h2>
                    <p className="section-note">카드사를 연결하고 카드를 등록하면 거래가 자동으로 들어와요.</p>
                  </div>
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
              <SpendingCalendar month={month} days={data.daily} today={today} currency={currency} selected={date} onSelect={setDate}>
                {date && <TransactionsList key={date} {...transactionsProps} compact />}
              </SpendingCalendar>
            </>
          )}
        </div>
      )}
    </>
  )
}
