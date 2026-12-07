import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, CreditCard, RefreshCw, Users } from "lucide-react"
import { toast } from "sonner"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Spinner } from "@/components/ui/spinner"
import { Skeleton } from "@/components/ui/skeleton"
import { SectionCards } from "@/components/ledger/section-cards"
import { ChartAreaInteractive } from "@/components/ledger/chart-area-interactive"
import { ChartPieDonutText } from "@/components/ledger/chart-pie-donut-text"
import { DataTable } from "@/components/ledger/data-table"
import { PageError } from "@/components/page-error"
import { LedgerSkeleton } from "@/components/ledger/ledger-states"
import { dailySeries, emptyFilters, isGroup, loadCategories, type Filters } from "@/components/ledger/ledger-data"
import { useGroups } from "@/hooks/use-groups"
import { ApiError, dataChangedEvent, getCards, getGroupDashboard, getPersonalDashboard, refreshCards, type DashboardQuery, type DashboardResponse, type UpdateCategoryResponse } from "@/lib/api"
import { formatMonth, formatRefreshResult, shiftMonth } from "@/lib/format"
import { Link, setQuery, useRoute } from "@/lib/router"

const DailyCalendar = lazy(() => import("@/components/ledger/daily-calendar").then(m => ({ default: m.DailyCalendar })))

function useRequest<T>(fetchData: () => Promise<T>, version: number) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<Error>()
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    let current = true
    setBusy(true)
    setError(undefined)
    fetchData().then(result => {
      if (current) setData(result)
    }).catch((cause: Error) => {
      if (current) setError(cause)
    }).finally(() => { if (current) setBusy(false) })
    return () => { current = false }
  }, [fetchData, version])
  return { data, setData, error, busy }
}

type LedgerProps = { groupId?: number; onCurrentMonth: (month: string) => void }

export function LedgerPage(props: LedgerProps) {
  return <Ledger key={props.groupId ?? "personal"} {...props} />
}

function Ledger({ groupId, onCurrentMonth }: LedgerProps) {
  const { groups } = useGroups()
  const rawMonth = useRoute().query.get("month")
  const month = rawMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) ? rawMonth : undefined
  const [lastMonth, setLastMonth] = useState(month)
  const [filters, setFilters] = useState(emptyFilters)
  const [search, setSearch] = useState("")
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  const [version, setVersion] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState("")
  if (lastMonth !== month) {
    setLastMonth(month)
    setFilters(old => ({ ...old, date: "" }))
    setPagination(old => ({ ...old, pageIndex: 0 }))
  }
  useEffect(() => { if (rawMonth !== null && !month) setQuery({ month: null }, { replace: true }) }, [rawMonth, month])

  const change = useCallback((patch: Partial<Filters>) => {
    setFilters(old => ({
      ...old,
      minor: patch.major !== undefined ? "" : old.minor,
      card: patch.member !== undefined ? "" : old.card,
      ...patch,
    }))
    if (patch.q !== undefined) setSearch(patch.q)
    setPagination(old => ({ ...old, pageIndex: 0 }))
  }, [])
  useEffect(() => {
    if (search === filters.q) return
    const timer = setTimeout(() => change({ q: search }), 300)
    return () => clearTimeout(timer)
  }, [search, filters.q, change])
  const reload = useCallback(() => setVersion(old => old + 1), [])
  useEffect(() => {
    window.addEventListener(dataChangedEvent, reload)
    return () => window.removeEventListener(dataChangedEvent, reload)
  }, [reload])
  const request = useCallback((query: DashboardQuery): Promise<DashboardResponse> =>
    groupId ? getGroupDashboard(groupId, query) : getPersonalDashboard(query), [groupId])
  const fetchOverview = useCallback(() => request({ month, limit: 1 }), [month, request])
  const fetchTable = useCallback(() => request({
    month, q: filters.q, major_id: filters.major, minor_id: filters.minor,
    member_id: groupId && filters.member ? Number(filters.member) : undefined,
    card_id: (!groupId || filters.member) && filters.card ? Number(filters.card) : undefined,
    date: filters.date, limit: pagination.pageSize, offset: pagination.pageIndex * pagination.pageSize,
  }), [month, groupId, request, filters, pagination])
  const overviewRequest = useRequest(fetchOverview, version)
  const table = useRequest(fetchTable, version)
  function categorySaved({ transaction_id, major_id, minor_id, category_source }: UpdateCategoryResponse) {
    table.setData(current => current && ({
      ...current, transactions: current.transactions.map(tx => tx.id === transaction_id ? { ...tx, major_id, minor_id, category_source } : tx),
    }))
    reload()
  }
  const categoryRequest = useRequest(loadCategories, version)
  const overview = overviewRequest.data
  const categories = categoryRequest.data?.categories
  const days = useMemo(() => overview ? dailySeries(overview) : [], [overview])

  useEffect(() => {
    const result = table.data
    if (!result || table.busy || result.offset !== pagination.pageIndex * pagination.pageSize || result.limit !== pagination.pageSize) return
    const last = Math.max(0, Math.ceil(result.total / result.limit) - 1)
    if (pagination.pageIndex > last) setPagination(old => ({ ...old, pageIndex: last }))
  }, [table.data, table.busy, pagination])
  const displayedMonth = month ?? overview?.month
  const currentMonth = overview?.today.slice(0, 7)
  useEffect(() => {
    if (currentMonth) onCurrentMonth(currentMonth)
  }, [currentMonth, onCurrentMonth])
  const groupName = overview && isGroup(overview) ? overview.group.name : groups.find(group => group.id === groupId)?.name
  const title = !groupId ? "내 가계부" : !groupName ? "그룹 가계부" : /가계부$/.test(groupName.trim()) ? groupName : groupName + " 가계부"
  const error = overviewRequest.error ?? table.error ?? categoryRequest.error
  const missing = groupId && error instanceof ApiError && [403, 404].includes(error.status)
  const goToMonth = (value: string) => setQuery({ month: value })

  async function refresh() {
    setRefreshing(true)
    setRefreshError("")
    try {
      const response = await refreshCards()
      toast.success(formatRefreshResult(response.synced_count))
      const failures = response.results.filter(result => !result.ok)
      const issuers = new Map(overview?.cards.map(card => [card.issuer, card.issuer_name]))
      if (failures.some(result => !issuers.has(result.issuer))) {
        const cards = await getCards().catch(() => null)
        for (const [code, name] of Object.entries(cards?.issuer_names ?? {})) issuers.set(code, name)
      }
      for (const result of failures) toast.warning((issuers.get(result.issuer) ?? result.issuer) + " · " + (result.message || "거래를 가져오지 못했어요."))
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) toast.info(cause.detail)
      else setRefreshError(cause instanceof ApiError ? cause.detail : "거래를 새로고침하지 못했어요.")
    } finally { setRefreshing(false); reload() }
  }

  let content
  if (missing) {
    content = <Empty><EmptyHeader><EmptyMedia variant="icon"><Users /></EmptyMedia><EmptyTitle>그룹을 찾을 수 없어요</EmptyTitle></EmptyHeader>
      <Button asChild><Link to="/groups">그룹 관리</Link></Button></Empty>
  } else if (!overview || !table.data || !categories || (month && (overview.month !== month || table.data.month !== month))) {
    content = error ? null : <LedgerSkeleton />
  } else if (overview.period.from === null) {
    content = <Empty><EmptyHeader><EmptyMedia variant="icon"><CalendarDays /></EmptyMedia><EmptyTitle>아직 오지 않은 달이에요</EmptyTitle></EmptyHeader>
      <Button onClick={() => goToMonth(overview.today.slice(0, 7))}>이번 달로 이동</Button></Empty>
  } else if (!groupId && overview.cards.length === 0) {
    content = <Empty><EmptyHeader><EmptyMedia variant="icon"><CreditCard /></EmptyMedia><EmptyTitle>아직 등록한 카드가 없어요</EmptyTitle></EmptyHeader>
      <Button asChild><Link to="/cards">카드 관리</Link></Button></Empty>
  } else {
    content = <>
      <SectionCards overview={overview} />
      <div className="px-4 lg:px-6"><ChartAreaInteractive key={overview.month} days={days} empty={!overview.total} /></div>
      <div className="grid min-w-0 gap-4 px-4 lg:px-6 @5xl/main:grid-cols-2">
        <Suspense fallback={<Skeleton className="min-h-96 rounded-xl" aria-label="일별 거래를 불러오는 중" />}>
          <DailyCalendar overview={overview} selected={filters.date} onSelect={date => change({ date })} />
        </Suspense>
        <ChartPieDonutText overview={overview} categories={categories} filters={filters} change={change} />
      </div>
      <DataTable overview={overview} result={table.data} categories={categories} pagination={pagination} onPagination={setPagination}
        onCategorySaved={categorySaved} busy={table.busy} controls={{ filters, change, search, onSearch: setSearch, clear: () => change(emptyFilters) }} />
    </>
  }
  return <>
    <SiteHeader title={title}>
      {displayedMonth && <div className="flex items-center gap-0.5">
        <Button size="icon-sm" variant="ghost" aria-label="이전 달" disabled={displayedMonth <= "0001-01"} onClick={() => goToMonth(shiftMonth(displayedMonth, -1))}><ChevronLeft /></Button>
        <span className="text-xs whitespace-nowrap tabular-nums sm:text-sm">{formatMonth(displayedMonth)}</span>
        <Button size="icon-sm" variant="ghost" aria-label="다음 달" disabled={!currentMonth || displayedMonth >= currentMonth} onClick={() => goToMonth(shiftMonth(displayedMonth, 1))}><ChevronRight /></Button>
      </div>}
      {groupId
        ? <Button asChild size="sm" variant="outline" className="max-sm:size-8 max-sm:px-0"><Link aria-label="그룹 관리" title="그룹 관리" to={"/groups/" + groupId}><Users /><span className="hidden sm:inline">그룹 관리</span></Link></Button>
        : <Button size="sm" variant="outline" className="max-sm:size-8 max-sm:px-0" aria-label="거래 새로고침" title="거래 새로고침" disabled={refreshing} onClick={refresh}>
            {refreshing ? <Spinner /> : <RefreshCw />}<span className="hidden sm:inline">거래 새로고침</span></Button>}
    </SiteHeader>
    <div className="flex min-w-0 flex-1 flex-col"><div className="@container/main flex min-w-0 flex-1 flex-col gap-2">
      <div className="flex min-w-0 flex-col gap-4 py-4 md:gap-6 md:py-6">
        {error && !missing && <PageError message={error instanceof ApiError ? error.detail : "가계부를 불러오지 못했어요."} retry={reload} />}
        {refreshError && <PageError message={refreshError} retry={refresh} />}
        {content}
      </div>
    </div></div>
  </>
}

