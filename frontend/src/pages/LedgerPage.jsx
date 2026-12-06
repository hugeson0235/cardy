import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CreditCard, RefreshCw, Users } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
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
    <div className="inline-flex items-center gap-0.5" role="group" aria-label="조회 월">
      <Button type="button" variant="outline" size="icon" className="size-8" onClick={() => onChange(shiftMonth(month, -1))}
        aria-label="이전 달" disabled={month === "0001-01"}><ChevronLeft /></Button>
      <span className="min-w-26 px-1 text-center text-sm font-medium tabular-nums" aria-live="polite">
        {monthLabel(month)}
      </span>
      <Button type="button" variant="outline" size="icon" className="size-8" onClick={() => onChange(shiftMonth(month, 1))}
        aria-label="다음 달" disabled={month >= currentMonth}><ChevronRight /></Button>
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
  const rate = previous > 0 ? percent(diff / previous) : ""
  const otherTotals = data.totals.filter((row) => row.currency !== currency)
  const estimatedCount = data.totals.reduce((sum, { estimated_count }) => sum + estimated_count, 0)
  const { from, to } = data.period
  const elapsedDays = from && to && current > 0
    ? (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1
    : 0
  const dailyAverage = elapsedDays > 0 ? money(Math.round(current / elapsedDays), currency) : "—"
  const barMax = Math.max(current, previous, 0)

  return (
    <Card className="gap-4 py-5 sm:py-6" aria-labelledby="summary-title">
      <CardContent className="@container px-4 sm:px-6">
        <div className="grid items-center gap-4 @min-[38rem]:grid-cols-[minmax(0,1fr)_minmax(15rem,auto)] @min-[38rem]:gap-x-8">
          <div className="min-w-0">
            <h2 id="summary-title" className="text-sm font-medium text-muted-foreground">이번 달 총지출</h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <strong className="min-w-0 text-3xl leading-tight font-semibold tracking-tight break-words tabular-nums sm:text-4xl">
                {money(current, currency)}
              </strong>
              {comparable && (
                <Badge variant="secondary" className="h-auto max-w-full whitespace-normal tabular-nums">
                  {diff === 0 ? "전월 동일" : (
                    <>
                      <span aria-hidden="true">{diff > 0 ? "▲" : "▼"}</span>
                      <span>전월 대비 {rate ? `${rate} · ${delta}` : delta}</span>
                    </>
                  )}
                </Badge>
              )}
            </div>
            {otherTotals.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {otherTotals.map((row) => (
                  <li key={row.currency}><Badge variant="outline">{money(row.net_minor, row.currency)}</Badge></li>
                ))}
              </ul>
            )}
          </div>
          <dl className="grid grid-cols-2 divide-x divide-border rounded-lg border bg-muted/40">
            <div className="min-w-0 px-3 py-2.5 sm:px-4">
              <dt className="text-xs text-muted-foreground">거래 건수</dt>
              <dd className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-semibold tabular-nums">
                <span>{number(data.total)}건</span>
                {estimatedCount > 0 && <Badge variant="outline">잠정 {number(estimatedCount)}건</Badge>}
              </dd>
            </div>
            <div className="min-w-0 px-3 py-2.5 sm:px-4">
              <dt className="text-xs text-muted-foreground">일평균 지출</dt>
              <dd className="mt-1 text-sm font-semibold break-words tabular-nums">{dailyAverage}</dd>
            </div>
          </dl>
        </div>
        {comparable && barMax > 0 && (
          <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t pt-4 text-xs tabular-nums sm:gap-x-4">
            <span className="font-medium">이번 달</span>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(current, 0) / barMax * 100}%` }} />
            </div>
            <span className="text-right font-semibold">{money(current, currency)}</span>
            <div className="flex flex-col items-start gap-0.5 text-muted-foreground @min-[30rem]:flex-row @min-[30rem]:items-center @min-[30rem]:gap-2">
              <span className="font-medium">지난달</span>
              <span className="text-[10px] whitespace-nowrap">
                {dayLabel(comparisonFrom)}{comparisonFrom !== comparisonTo && `–${dayNumber(comparisonTo)}일`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div className="h-full rounded-full bg-muted-foreground/30" style={{ width: `${Math.max(previous, 0) / barMax * 100}%` }} />
            </div>
            <span className="text-right font-medium text-muted-foreground">{money(previous, currency)}</span>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function MemberTotals({ members }) {
  return (
    <Card className="gap-4 py-5" aria-labelledby="member-totals-title">
      <CardHeader className="px-4 sm:px-6">
        <CardTitle><h2 id="member-totals-title">구성원별 지출</h2></CardTitle>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {members.map((member) => (
            <li key={member.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border bg-muted/35 px-3 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="min-w-0 text-sm font-medium break-words">{member.name}</span>
                <Badge variant="secondary">{number(member.transaction_count)}건</Badge>
              </div>
              <span className="min-w-0 text-sm font-semibold break-words tabular-nums">
                {member.totals.length ? member.totals.map((row) => money(row.net_minor, row.currency)).join(" · ") : "거래 없음"}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}

function LoadingCard({ children }) {
  return (
    <Card className="px-4 py-5 sm:px-6">
      <p className="text-sm text-muted-foreground" role="status">{children}</p>
    </Card>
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

  const data = overview?.groupId === groupId && overview?.data.month === month ? overview.data : null
  const error = loadError?.month === month && loadError.groupId === groupId ? loadError.message : ""

  useEffect(() => {
    const controller = new AbortController()
    getCategories(controller.signal)
      .then(({ categories }) => {
        if (controller.signal.aborted) return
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
    getCards(controller.signal).then((cards) => {
      if (!controller.signal.aborted) setCardOverview(cards)
    }).catch(() => {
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
      if (controller.signal.aborted) return
      setOverview({ groupId, data })
      setLoadError(null)
    }).catch((error) => {
      if (!controller.signal.aborted) {
        if (groupId) {
          setOverview(null)
          onAccessLost?.()
        }
        setLoadError({ groupId, month, message: error.message })
      }
    })
    return () => controller.abort()
  }, [groupId, month, revision])

  useEffect(() => {
    if (!groupId) return

    function revalidateGroup() {
      if (document.visibilityState !== "hidden") setRevision((value) => value + 1)
    }

    window.addEventListener("focus", revalidateGroup)
    document.addEventListener("visibilitychange", revalidateGroup)
    return () => {
      window.removeEventListener("focus", revalidateGroup)
      document.removeEventListener("visibilitychange", revalidateGroup)
    }
  }, [groupId])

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
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: "start" })
  }

  function selectCalendarDate(nextDate) {
    setDate(nextDate)
    if (nextDate) jumpTo(transactionsRef)
  }

  const title = groupId ? data?.group?.name ?? groupName ?? "그룹 가계부" : "내 가계부"
  const currency = data ? primaryCurrency(data.totals, data.previous_totals) : "KRW"
  const today = data?.today ?? todayInSeoul()
  const needsCards = !groupId && data?.total === 0 && cardOverview && !cardOverview.cards.some(({ registered }) => registered)

  return (
    <div className="h-[calc(100dvh-3.5rem)] snap-y snap-mandatory overflow-y-auto overscroll-y-contain scroll-smooth motion-reduce:scroll-auto">
      <section ref={dashboardRef} className="min-h-full snap-start snap-always outline-none" aria-label="대시보드" tabIndex={-1}>
        <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] w-full max-w-6xl flex-col px-4 py-6 sm:px-6 sm:py-8">
          <header className="mb-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            <h1 className="min-w-0 text-2xl font-semibold tracking-tight break-words sm:text-3xl">{title}</h1>
            <div className="flex flex-wrap items-center gap-2.5">
              <MonthStepper month={month} currentMonth={today.slice(0, 7)} onChange={(next) => {
                setMonth(next)
                setDate("")
              }} />
              {groupId ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={`#groups/${groupId}`}><Users /> 멤버·초대 관리</a>
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
                  <RefreshCw className={refreshing ? "animate-spin motion-reduce:animate-none" : ""} />
                  {refreshing ? "갱신 중…" : "거래 갱신"}
                </Button>
              )}
            </div>
          </header>

          <div className="flex-1 space-y-4">
            {catalogError && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  <p>대분류를 불러오지 못했어요. {catalogError}</p>
                  <Button variant="outline" size="sm" type="button" onClick={() => setCatalogAttempt((value) => value + 1)}>다시 불러오기</Button>
                </AlertDescription>
              </Alert>
            )}
            {refreshError && <Alert variant="destructive"><AlertDescription className="whitespace-pre-line">{refreshError}</AlertDescription></Alert>}
            {refreshNotice && <Alert role="status"><AlertDescription>{refreshNotice}</AlertDescription></Alert>}

            {error && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                  <p>{error}</p>
                  <Button type="button" variant="outline" size="sm" onClick={() => {
                    setLoadError(null)
                    reload()
                  }}>
                    다시 불러오기
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {!data && !error && <LoadingCard>가계부를 불러오고 있어요.</LoadingCard>}
            {data && (
              <>
                <Metrics data={data} currency={currency} />
                {needsCards && (
                  <Card className="flex-row flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
                    <h2 className="text-sm font-semibold">등록된 카드가 없어요</h2>
                    <Button size="sm" asChild>
                      <a href="#cards"><CreditCard /> 카드 연결하러 가기</a>
                    </Button>
                  </Card>
                )}
                {data.members && <MemberTotals members={data.members} />}
                <Suspense fallback={<LoadingCard>차트를 불러오고 있어요.</LoadingCard>}>
                  <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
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
            <div className="mt-6 flex justify-center">
              <Button type="button" variant="outline" size="sm" className="rounded-full px-4"
                onClick={() => jumpTo(transactionsRef)}>
                거래내역 <ArrowDown />
              </Button>
            </div>
          )}
        </div>
      </section>

      {!error && (
        <section ref={transactionsRef} className="min-h-full snap-start snap-always border-t bg-muted/35 outline-none"
          aria-label="거래내역" tabIndex={-1}>
          <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
            <div className="mb-4 flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-muted-foreground">{monthLabel(month)}</span>
              <Button type="button" variant="outline" size="sm" className="rounded-full px-4"
                onClick={() => jumpTo(dashboardRef)}>
                대시보드 <ArrowUp />
              </Button>
            </div>
            <TransactionsList
              key={JSON.stringify([groupId, month])}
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
    </div>
  )
}
