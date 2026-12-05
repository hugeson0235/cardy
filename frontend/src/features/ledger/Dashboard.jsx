import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { ArrowRight, ChevronRight, CreditCard, List, RefreshCw, Search, SlidersHorizontal, Tags, X } from "lucide-react"
import { currentMonth, dateLabel, formatNumber, request } from "../../core/client.js"
import { ledgerFilters, ledgerQuery } from "../../core/ledger-filters.js"
import { routeTarget } from "../../core/navigation.js"
import { useApiQuery } from "../../core/session.js"
import { buildAllCategoryChanges, categoryStatus, shortCardLabel, typeLabels } from "../../core/transaction-utils.js"
import { Button } from "../../ui/Button.jsx"
import { Drawer, Modal } from "../../ui/Dialogs.jsx"
import { EmptyState, ErrorState, ScreenSkeleton } from "../../ui/Feedback.jsx"
import { MonthStepper } from "../../ui/MonthStepper.jsx"
import { SegmentedControl } from "../../ui/SegmentedControl.jsx"
import { cn } from "../../ui/cn.js"
import { BalanceSheet, periodLabel } from "./BalanceSheet.jsx"
import { CalendarSplitView } from "./CalendarSplitView.jsx"
import { CategoryBreakdown } from "./CategoryBreakdown.jsx"
import { ComparisonModal } from "./ComparisonModal.jsx"
import { FilterDialog } from "./FilterDialog.jsx"
import { MemberTotals, memberName } from "./MemberTotals.jsx"
import { RecentTransactions } from "./RecentTransactions.jsx"
import { TransactionInspector } from "./TransactionInspector.jsx"
import { TransactionsTable } from "./TransactionsTable.jsx"
import {
  applySortFocusStep,
  buildAvailableCurrencyTotals,
  buildLedgerQueryPaths,
  createScopedAsyncRunner,
  hasMatchingDetail,
  shouldKeepDetailData,
} from "./ledger-utils.js"

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

const VIEWS = [
  { id: "stats", label: "통계" },
  { id: "calendar", label: "달력" },
  { id: "transactions", label: "거래 내역" },
]

const INITIAL_FALLBACK_MONTH = typeof window === "undefined" ? "2026-01" : currentMonth()
const withoutDates = ({ day: _day, from: _from, to: _to, ...scope }) => scope

function subscribeVisibility(callback) {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", callback)
  return () => document.removeEventListener("visibilitychange", callback)
}

function getVisibilitySnapshot() {
  return typeof document === "undefined" ? true : !document.hidden
}

function getVisibilityServerSnapshot() {
  return true
}

function FilterChip({ label, onClear }) {
  return (
    <button
      type="button"
      aria-label={`${label} 필터 해제`}
      onClick={onClear}
      className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[var(--radius-pill)] border border-border-strong bg-surface px-2.5 py-1 text-[13px] font-medium text-ink transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
    >
      <span>{label}</span>
      <X size={13} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
    </button>
  )
}

/**
 * Personal and group ledger workspace managing view switching, scope/month/filter state, polling, and inspector routing.
 */
export default function Dashboard({
  groupId,
  revision = 0,
  active = true,
  notify,
  user,
  navigate,
  back,
  routeSearch = "",
  transactionId,
}) {
  const group = Boolean(groupId)
  const endpoint = group ? `/dashboard/groups/${groupId}` : "/dashboard/personal"
  const ledgerPath = group ? `/groups/${groupId}` : "/ledger"
  const visible = useSyncExternalStore(subscribeVisibility, getVisibilitySnapshot, getVisibilityServerSnapshot)
  const isLive = Boolean(active && visible)
  const [fallbackMonth, setFallbackMonth] = useState(INITIAL_FALLBACK_MONTH)
  const filters = ledgerFilters(routeSearch, group, fallbackMonth)
  const {
    view,
    month,
    personOrCard,
    cardIds,
    type,
    query,
    searchMonths,
    currency: selectedCurrency,
    scope,
    offset,
    amountMin,
    amountMax,
    sort,
  } = filters
  const { day, from, to } = scope
  const category = withoutDates(scope)

  const [searchDraft, setSearchDraft] = useState(query)
  const [cardRequest, setCardRequest] = useState(0)
  const [refreshedCards, setRefreshedCards] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [syncIssue, setSyncIssue] = useState("")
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
  const [pendingSortFocus, setPendingSortFocus] = useState(null)

  const scopeKey = `${user?.id ?? ""}:${groupId ?? ""}`
  const [actionRunner] = useState(() => createScopedAsyncRunner(scopeKey))
  const workspaceRef = useRef(null)
  const searchInputRef = useRef(null)
  const filtersButtonRef = useRef(null)
  const openingRowRef = useRef(null)
  const prevTransactionIdRef = useRef(null)
  const ledgerRevision = `${revision}.${epoch}`

  useEffect(() => {
    actionRunner.resetMount()
    return () => actionRunner.dispose()
  }, [actionRunner])

  useEffect(() => {
    actionRunner.setScope(scopeKey)
    setSyncing(false)
    setSyncIssue("")
    setRetrying(false)
    setBatch(null)
    setBatchBusy(false)
  }, [actionRunner, scopeKey])

  useEffect(() => {
    if (!active) {
      setFiltersOpen(false)
      setComparison(null)
      setBatch(null)
    }
  }, [active])

  useEffect(() => {
    const actual = currentMonth()
    setFallbackMonth((prev) => (prev === actual ? prev : actual))
  }, [])

  useEffect(() => {
    setSearchDraft(query)
  }, [query])

  function change(next, { replace = false, scroll = false } = {}) {
    const params = ledgerQuery(routeSearch, group, { ...filters, ...next })
    navigate(routeTarget(ledgerPath, params), { replace, scroll })
  }

  function showTransactions(condition, { clearPeriod = false, targetMonth = month } = {}) {
    const { member_id, currency, ...criteria } = condition
    const historyScope = clearPeriod || criteria.day || criteria.from ? { ...category } : { ...scope }
    if (criteria.major_id) historyScope.minor_id = ""
    setFocusResult("transactions")
    change(
      {
        view: "transactions",
        month: targetMonth,
        offset: 0,
        scope: { ...historyScope, ...criteria },
        ...(clearPeriod || criteria.day || criteria.from ? { searchMonths: 1 } : {}),
        ...(member_id === undefined ? {} : { personOrCard: member_id ? String(member_id) : "" }),
        ...(currency ? { currency } : {}),
      },
      { scroll: true },
    )
  }

  function closeTransaction() {
    back(routeTarget(ledgerPath, routeSearch))
  }

  function openTransaction(row) {
    const rows = [...(workspaceRef.current?.querySelectorAll("[data-ledger-row]") ?? [])].filter(
      (item) => item.getClientRects().length > 0,
    )
    openingRowRef.current = {
      id: row.id,
      index: rows.findIndex((item) => item.dataset.ledgerRow === String(row.id)),
    }
    navigate(routeTarget(`${ledgerPath}/transactions/${row.id}`, routeSearch), { scroll: false })
  }

  const {
    calendarDay,
    transactionPeriod,
    pageFiltered,
    expandedSearch,
    transactionOptions,
    basePath,
    periodPath,
    pagePath,
    narrowerMonthPath,
    activeQueryKey,
  } = buildLedgerQueryPaths({ endpoint, group, filters })

  const base = useApiQuery(basePath, ledgerRevision, {
    enabled: isLive,
    keepData: isLive,
  })
  const period = useApiQuery(periodPath, ledgerRevision, {
    enabled: isLive && (transactionPeriod || (calendarDay && !pageFiltered)),
    keepData: isLive,
  })
  const page = useApiQuery(pagePath, ledgerRevision, {
    enabled: isLive && (pageFiltered || (view === "transactions" && Boolean(offset))),
    keepData: isLive,
  })
  const narrowerMonth = useApiQuery(narrowerMonthPath, ledgerRevision, {
    enabled: isLive && Boolean(selectedCurrency && (view !== "transactions" || (!transactionPeriod && !offset))),
    keepData: isLive,
  })
  const detailPath = transactionId ? `${endpoint}/transactions/${transactionId}` : ""
  const detail = useApiQuery(detailPath, `${ledgerRevision}.${detailEpoch}`, {
    enabled: isLive && Boolean(transactionId),
    keepData: shouldKeepDetailData({ active, visible, groupId, transactionId }),
  })
  const cardsQuery = useApiQuery(!group ? "/cards" : "", `${revision}.${cardRequest}`, {
    enabled: isLive && !group,
    keepData: false,
  })
  const categoriesQuery = useApiQuery("/categories", revision, {
    enabled: isLive,
    keepData: Boolean(active && !group),
  })

  const retryDetail = useCallback(() => setDetailEpoch((value) => value + 1), [])
  const monthState = selectedCurrency ? narrowerMonth : base
  const periodState = pageFiltered || offset ? page : period
  const currentState = view === "transactions" && (transactionPeriod || offset) ? periodState : monthState
  const currentData = currentState.data
  const calendarDetail = calendarDay ? periodState.data : null
  const activeQuery = view === "calendar" && calendarDay ? periodState : currentState
  const activeDetail = hasMatchingDetail({ detail, detailPath, transactionId }) ? detail.data.transaction : null
  const reviewing = !group && view === "transactions" && Boolean(scope.needs_review || scope.review_only)
  const queueQuery = new URLSearchParams({ ...transactionOptions, offset: 0 }).toString()

  const cardStatus =
    refreshedCards && refreshedCards.key === `${revision}.${cardRequest}` ? refreshedCards.data : cardsQuery.data
  const cardStatusError = cardStatus ? "" : cardsQuery.error
  const categoryList = categoriesQuery.data?.categories ?? []
  const modelAvailable = Boolean(categoriesQuery.data?.model_available)

  useEffect(() => {
    if (!isLive || !focusResult || !currentData || transactionId || !workspaceRef.current) return
    if (focusResult === "transactions" && view !== "transactions") return
    const target =
      focusResult === "transactions"
        ? workspaceRef.current.querySelector("[data-transaction-result]")
        : workspaceRef.current.querySelector("#balance-heading") ?? filtersButtonRef.current
    target?.focus({ preventScroll: true })
    setFocusResult("")
  }, [isLive, focusResult, view, currentData, transactionId])

  useEffect(() => {
    if (!isLive || !reviewing || !transactionId) {
      if (!transactionId || !active) setReviewSession(null)
      return undefined
    }
    if (reviewSession?.query === queueQuery) return undefined
    const task = actionRunner.start()
    request(`${endpoint}/review?${queueQuery}`, { signal: task.signal })
      .then(({ ids }) => {
        if (!task.isStale()) setReviewSession({ query: queueQuery, ids })
      })
      .catch((error) => {
        if (!task.isStale() && error?.name !== "AbortError") notify(error.message)
      })
      .finally(() => task.finish())
    return () => task.abort()
  }, [actionRunner, isLive, active, reviewing, Boolean(transactionId), queueQuery, endpoint])

  useEffect(() => {
    const prevTx = prevTransactionIdRef.current
    if (transactionId) {
      prevTransactionIdRef.current = transactionId
      return undefined
    }
    if (!isLive || (!prevTx && !openingRowRef.current)) return undefined
    const opening = openingRowRef.current
    if (opening) {
      if (!currentData) return undefined
      const activeResponse = calendarDay ? periodState : currentState
      if (opening.afterRevision && activeResponse.revision !== ledgerRevision) return undefined
    }
    const frame = requestAnimationFrame(() => {
      if (!workspaceRef.current) return
      const rows = [...workspaceRef.current.querySelectorAll("[data-ledger-row]")].filter(
        (item) => item.getClientRects().length > 0,
      )
      const target = opening
        ? rows.find((row) => row.dataset.ledgerRow === String(opening.id)) ??
          rows[Math.max(0, Math.min(opening.index, rows.length - 1))] ??
          workspaceRef.current.querySelector("[data-result-heading]") ??
          workspaceRef.current
        : workspaceRef.current.querySelector("[data-result-heading]") ?? workspaceRef.current
      target.focus()
      openingRowRef.current = null
      prevTransactionIdRef.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [isLive, transactionId, currentData, periodState.revision, currentState.revision, ledgerRevision, calendarDay])

  useEffect(() => {
    if (!isLive || !focusDay || focusDay !== day || view !== "calendar" || !currentData) return
    const heading = workspaceRef.current?.querySelector("[data-day-result]")
    if (!heading) return
    heading.focus()
    setFocusDay("")
  }, [isLive, focusDay, day, view, currentData])

  useEffect(() => {
    if (!isLive || !restoreCalendarFocus || view !== "calendar" || day) return
    workspaceRef.current?.querySelector(`[data-calendar-date="${restoreCalendarFocus}"]`)?.focus()
    setRestoreCalendarFocus("")
  }, [isLive, restoreCalendarFocus, view, day])

  useEffect(() => {
    if (!isLive || !focusToday || view !== "calendar" || currentData?.month !== focusToday.slice(0, 7)) return
    workspaceRef.current?.querySelector("[data-calendar-date][aria-current=date]")?.focus()
    setFocusToday("")
  }, [isLive, focusToday, view, currentData])

  const sortReadyData =
    view === "calendar"
      ? currentData && !activeQuery.loading
        ? calendarDetail
        : null
      : !activeQuery.loading
        ? currentData
        : null
  const sortHasError = Boolean(
    view === "calendar" ? currentState.error || (currentData && periodState.error) : currentState.error,
  )

  useIsomorphicLayoutEffect(() => {
    applySortFocusStep({
      isLive,
      pendingSortFocus,
      setPendingSortFocus,
      view,
      currentQueryKey: activeQueryKey,
      activeQueryKey: activeQuery.key,
      readyData: sortReadyData,
      hasError: sortHasError,
      transactionId,
      workspaceElement: workspaceRef.current,
    })
  }, [
    isLive,
    pendingSortFocus,
    view,
    activeQueryKey,
    activeQuery.key,
    sortReadyData,
    sortHasError,
    transactionId,
  ])

  useEffect(() => {
    if (!isLive || view !== "transactions" || !query) {
      setAnnouncement("")
    } else if (currentData) {
      setAnnouncement(`검색 결과 ${formatNumber(currentData.total)}건 · ${periodLabel(currentData.period)} · ${query}`)
    }
  }, [isLive, view, query, currentData])

  useEffect(() => {
    if (isLive && group && currentData?.invalid_member && personOrCard) {
      notify("그룹에 없는 멤버의 필터를 해제했어요.")
      change({ personOrCard: "", offset: 0 }, { replace: true })
    }
  }, [isLive, group, currentData?.invalid_member, personOrCard])

  const currencyScope = transactionPeriod ? period.data : base.data
  const availableCurrencies = buildAvailableCurrencyTotals(base.data)
  const currentCurrencies = (currencyScope?.totals ?? []).map((row) => row.currency)
  const currencyList = [
    ...new Set([
      ...currentCurrencies,
      ...(view === "stats" ? availableCurrencies.map((row) => row.currency) : []),
      ...(selectedCurrency ? [selectedCurrency] : []),
    ]),
  ]
  const defaultCurrencies = currentCurrencies.length ? currentCurrencies : currencyList
  const currency = selectedCurrency || (defaultCurrencies.includes("KRW") ? "KRW" : defaultCurrencies[0]) || "KRW"

  const taxonomy = useMemo(
    () => ({
      list: categoryList,
      major: Object.fromEntries(categoryList.map((major) => [major.id, major.name])),
      minor: Object.fromEntries(categoryList.flatMap((major) => major.children.map((minor) => [minor.id, minor.name]))),
    }),
    [categoryList],
  )

  function reloadCardStatus() {
    setRefreshedCards(null)
    setCardRequest((value) => value + 1)
  }

  const queued = currentData?.classification
  const hasPending = Boolean(queued?.processing || (queued?.pending && modelAvailable))
  useEffect(() => {
    if (!isLive || (!hasPending && !group && !transactionId)) return undefined
    const timer = setInterval(() => {
      setEpoch((value) => value + 1)
    }, 15_000)
    return () => clearInterval(timer)
  }, [isLive, hasPending, group, Boolean(transactionId)])

  async function refresh() {
    if (syncing) return
    const task = actionRunner.start()
    const cardRevisionKey = `${revision}.${cardRequest}`
    setSyncing(true)
    setSyncIssue("")
    try {
      const result = await request("/cards/refresh", { method: "POST", signal: task.signal })
      if (task.isStale()) return
      setRefreshedCards({ key: cardRevisionKey, data: result })
      setEpoch((value) => value + 1)
      const failedIssuers = result.refresh_issues?.map((issue) => issue.issuer_name || issue.issuer) ?? []
      if (failedIssuers.length) {
        setSyncIssue(
          `일부 카드사의 거래를 갱신했어요. ${failedIssuers.join(", ")} 갱신에 실패했어요. 카드 관리에서 확인해 주세요.`,
        )
      } else {
        notify("카드 거래를 갱신했어요.")
      }
    } catch (issue) {
      if (!task.isStale() && issue?.name !== "AbortError") {
        setSyncIssue(issue.message)
      }
    } finally {
      task.finish()
      if (task.isCurrent()) {
        setSyncing(false)
      }
    }
  }

  async function retryClassification(all = false) {
    if (retrying) return
    const task = actionRunner.start()
    setRetrying(true)
    try {
      const path = all ? "/categories/retry" : `${endpoint}/categories/retry?${new URLSearchParams(transactionOptions)}`
      const { queued: count } = await request(path, { method: "POST", signal: task.signal })
      if (task.isStale()) return
      notify(count ? `${count}건을 다시 분류합니다.` : "다시 처리할 거래가 없어요.")
      setEpoch((value) => value + 1)
    } catch (issue) {
      if (!task.isStale() && issue?.name !== "AbortError") {
        notify(issue.message)
      }
    } finally {
      task.finish()
      if (task.isCurrent()) {
        setRetrying(false)
      }
    }
  }

  async function confirmBatch() {
    if (batchBusy || !batch) return
    const submittedBatch = batch
    const task = actionRunner.start()
    setBatchBusy(true)
    try {
      const { confirmed } = await request(`${endpoint}/review`, {
        method: "POST",
        body: { proposals: submittedBatch },
        signal: task.signal,
      })
      if (task.isStale()) return
      const skipped = submittedBatch.length - confirmed
      notify(`${confirmed}건을 확인했어요.${skipped ? ` 변경된 제안 ${skipped}건은 검토 목록에 남겼어요.` : ""}`)
      setBatch(null)
      setEpoch((value) => value + 1)
    } catch (issue) {
      if (!task.isStale() && issue?.name !== "AbortError") {
        notify(issue.message)
      }
    } finally {
      task.finish()
      if (task.isCurrent()) {
        setBatchBusy(false)
      }
    }
  }

  const lastScope = base.data
  const filterOptions = group ? lastScope?.members ?? [] : lastScope?.cards ?? []
  const currentMember = group && filterOptions.find((option) => String(option.id) === personOrCard)
  const currentCard = !group && filterOptions.find((option) => String(option.id) === personOrCard)
  const cardsRegistered = (cardStatus?.cards ?? lastScope?.cards ?? []).some((card) => card.registered)
  const noCards = !group && Boolean(lastScope) && filterOptions.length === 0
  const savedConnections = cardStatus?.connections?.filter((connection) => !connection.disconnect_pending) ?? []
  const savedConnection =
    savedConnections.find(
      (connection) =>
        connection.sync_status !== "reauth" &&
        (!connection.last_discovered_at ||
          cardStatus?.cards?.some((card) => card.issuer === connection.issuer && card.available && !card.registered)),
    ) ??
    savedConnections.find((connection) => connection.sync_status === "reauth") ??
    savedConnections[0]
  const resumeAuth = savedConnection?.sync_status === "reauth"
  const classification = currentData?.classification ?? {}
  const reviewable = reviewing
    ? (currentData?.transactions ?? [])
        .filter((row) => row.category.state === "classified" && row.category.needs_review)
        .map((row) => ({ id: row.id, major_id: row.category.major_id, minor_id: row.category.minor_id }))
    : []
  const reviewIds = reviewSession?.query === queueQuery ? reviewSession.ids : []
  const currentReviewIndex = reviewIds.findIndex((id) => id === transactionId)
  const previousReview = reviewIds[currentReviewIndex - 1]
  const nextReview = currentReviewIndex < 0 ? undefined : reviewIds[currentReviewIndex + 1]
  const moveReview = (id) =>
    id ? navigate(routeTarget(`${ledgerPath}/transactions/${id}`, routeSearch), { replace: true, scroll: false }) : closeTransaction()

  function finishCategory(message) {
    if (!actionRunner.isCurrentScope(scopeKey)) return
    if (openingRowRef.current && !nextReview) openingRowRef.current.afterRevision = true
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

  const chosenCategory =
    scope.minor_id === "unspecified"
      ? `${taxonomy.major[scope.major_id] || scope.major_id} · 소분류 미지정`
      : taxonomy.minor[scope.minor_id] || taxonomy.major[scope.major_id] || (scope.major_id === "unclassified" ? "미분류" : "")
  const chosenReview = scope.review_only
    ? "분류 검토"
    : scope.needs_review
      ? "검토 필요"
      : categoryStatus[scope.category_state]
  const changeOffset = (next) => change({ offset: next })
  const changeCurrency = (nextCurrency) => change({ currency: nextCurrency, offset: 0 })
  const handleSort = (nextSort, column) => {
    if (column) {
      const { activeQueryKey: expectedQueryKey } = buildLedgerQueryPaths({
        endpoint,
        group,
        filters: { ...filters, sort: nextSort, offset: 0 },
      })
      setPendingSortFocus({
        column,
        fromQueryKey: activeQueryKey,
        expectedQueryKey,
        view,
      })
    }
    change({ sort: nextSort, offset: 0 })
  }

  function clearSearch() {
    setSearchDraft("")
    if (query) change({ query: "", searchMonths: 1, offset: 0 })
    searchInputRef.current?.focus()
  }

  const groupEmpty = (data) => {
    const sharingMember =
      currentMember && (currentMember.id === user?.id ? "내가" : `${currentMember.display_name || currentMember.name} 님이`)
    if (day && view !== "stats") {
      return {
        title: sharingMember
          ? `${dateLabel(day)}에 ${sharingMember} 공유한 거래가 없어요`
          : `${dateLabel(day)}에 공유된 거래가 없어요`,
        ...(view === "transactions" ? { action: "날짜 해제", onAction: clearDay } : {}),
      }
    }
    if (sharingMember) {
      return {
        title: `이 기간에 ${sharingMember} 공유한 거래가 없어요`,
        action: "모든 멤버 보기",
        onAction: clearMember,
      }
    }
    if (data.all_members_total === 0 && !activeChips.length && !query && !personOrCard) {
      return {
        title: "이 기간에 그룹에 공유된 거래가 없어요",
        action: "공유 범위 설정",
        onAction: () =>
          navigate(
            routeTarget(ledgerPath, new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(routeSearch)), share: "scope" })),
          ),
      }
    }
    return { title: "해당 조건의 공유 거래가 없어요", description: "조회 기간이나 필터를 변경해 보세요." }
  }

  const activeChips = [
    query && view !== "transactions" && { key: "q", label: `검색 ${query}`, onClear: clearSearch },
    type && { key: "type", label: typeLabels[type], onClear: () => change({ type: "", offset: 0 }) },
    selectedCurrency && { key: "currency", label: selectedCurrency, onClear: () => changeCurrency("") },
    cardIds && {
      key: "cards",
      label: `선택 카드 ${cardIds.split(",").length}장`,
      onClear: () => change({ cardIds: "", offset: 0 }),
    },
    currentMember && { key: "member", label: memberName(currentMember, user?.id), onClear: clearMember },
    currentCard && { key: "card", label: shortCardLabel(currentCard), onClear: clearMember },
    view === "transactions" &&
      (day || from) &&
      !(day && group && !currentData?.total) && {
        key: "period",
        label: day ? dateLabel(day) : periodLabel({ from, to }),
        onClear: clearDay,
      },
    chosenCategory && { key: "cat", label: chosenCategory, onClear: clearCategory },
    chosenReview && {
      key: "review",
      label: chosenReview,
      onClear: () => change({ scope: { ...scope, needs_review: false, review_only: false, category_state: "" }, offset: 0 }),
    },
    (amountMin || amountMax) && {
      key: "amount",
      label: `순결제액 ${amountMin || "제한 없음"} ~ ${amountMax || "제한 없음"}`,
      onClear: () => change({ amountMin: "", amountMax: "", offset: 0 }),
    },
  ].filter(Boolean)

  const showControls = group || (!noCards && (lastScope || cardsRegistered || transactionId))
  const monthlyResult = currentData?.period
  const customRange = Boolean(from || day)
  const syncLabel = cardStatus?.last_sync_at
    ? `마지막 갱신 ${dateLabel(cardStatus.last_sync_at, { hour: "numeric", minute: "2-digit" })}`
    : "최근 갱신 기록 없음"

  const allCategoryChanges = currentData ? buildAllCategoryChanges(currentData, currency) : []
  const showInsights = Boolean(currentData && (currentData.total > 0 || allCategoryChanges.length > 0))

  const handleInspectorCloseAutoFocus = (event) => {
    event.preventDefault()
  }

  return (
    <section
      ref={workspaceRef}
      tabIndex={-1}
      aria-label={group ? "그룹 장부" : "개인 장부"}
      className="grid min-w-0 gap-4 outline-none"
    >
      {!group ? (
        <header className="flex min-h-[44px] flex-wrap items-center justify-between gap-3">
          <h1
            tabIndex={-1}
            data-result-heading=""
            className="text-[24px] leading-tight font-bold tracking-[-0.03em] text-ink outline-none"
          >
            내 가계부
          </h1>
          {showControls && (
            <div className="flex flex-wrap items-center gap-2.5">
              <span id="ledger-last-sync" title={syncLabel} className="text-[13px] text-ink-tertiary">
                {syncLabel}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-describedby="ledger-last-sync"
                onClick={refresh}
                disabled={syncing || !cardsRegistered}
              >
                <RefreshCw
                  size={15}
                  strokeWidth={1.85}
                  aria-hidden="true"
                  className={syncing ? "animate-spin" : undefined}
                />
                <span>{syncing ? "갱신 중…" : "거래 갱신"}</span>
              </Button>
            </div>
          )}
        </header>
      ) : (
        <h2 tabIndex={-1} data-result-heading="" className="sr-only outline-none">
          공유 장부
        </h2>
      )}

      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {syncIssue && (
        <p className="rounded-[var(--radius-control)] border border-negative/25 bg-negative-soft px-3.5 py-2.5 text-[13px] font-medium text-negative" role="alert">
          {syncIssue}
        </p>
      )}

      {!group && !noCards && cardStatusError && <ErrorState message={cardStatusError} retry={reloadCardStatus} />}

      {showControls && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
            <SegmentedControl
              label="가계부 보기"
              value={view}
              options={VIEWS}
              onChange={(id) => {
                if (id === view) return
                const nextScope =
                  id === "transactions" ? scope : { ...category, ...(id === "calendar" && day ? { day } : {}) }
                change({
                  view: id,
                  offset: 0,
                  scope: nextScope,
                  searchMonths: id === "transactions" ? searchMonths : 1,
                })
              }}
            />

            <div className="flex flex-wrap items-center gap-2">
              <MonthStepper
                month={month}
                onChange={(next) => change({ month: next, offset: 0, scope: category })}
              />
              <Button
                ref={filtersButtonRef}
                type="button"
                variant="secondary"
                aria-haspopup="dialog"
                onClick={() => setFiltersOpen(true)}
              >
                <SlidersHorizontal size={15} strokeWidth={1.85} aria-hidden="true" />
                <span>필터</span>
                {activeChips.length > 0 && (
                  <span className="tabular-nums text-[13px] font-semibold text-accent">{activeChips.length}</span>
                )}
              </Button>
            </div>
          </div>

          {view === "transactions" && (
            <div className="grid gap-2.5">
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  change({ query: searchDraft.trim(), offset: 0 })
                }}
                className="flex w-full max-w-[480px] items-center gap-2"
              >
                <div className="relative flex-1 min-w-0">
                  <Search
                    size={16}
                    strokeWidth={1.85}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-tertiary"
                  />
                  <input
                    ref={searchInputRef}
                    aria-label="가맹점·카드·카테고리·금액 검색"
                    placeholder="가맹점, 카테고리, 금액 검색"
                    value={searchDraft}
                    maxLength={150}
                    onChange={(event) => setSearchDraft(event.target.value)}
                    className={cn(
                      "h-10 w-full rounded-[var(--radius-control)] border border-border-strong bg-surface pr-9 pl-9 text-sm text-ink placeholder:text-ink-tertiary transition-[border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none",
                    )}
                  />
                  {(searchDraft || query) && (
                    <button
                      type="button"
                      data-icon-button=""
                      aria-label="검색어 지우기"
                      onClick={clearSearch}
                      className="absolute top-1/2 right-1 inline-grid h-8 w-8 -translate-y-1/2 place-items-center rounded-[var(--radius-pill)] text-ink-tertiary transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover hover:text-ink"
                    >
                      <X size={15} strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <Button type="submit" variant="secondary">
                  검색
                </Button>
              </form>

              {(query || customRange) && (
                <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-secondary">
                  <div className="flex flex-wrap items-center gap-2" role="group" aria-label="조회 기간 선택">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-pressed={!expandedSearch && !customRange}
                      onClick={() => change({ searchMonths: 1, scope: category, offset: 0 })}
                      className={cn(
                        !expandedSearch && !customRange && "border-accent bg-accent-soft text-accent",
                      )}
                    >
                      {month === base.data?.today?.slice(0, 7) ? "이번 달" : "선택한 달"}
                    </Button>
                    {query && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-pressed={expandedSearch}
                        onClick={() => change({ searchMonths: 3, scope: category, offset: 0 })}
                        className={cn(expandedSearch && "border-accent bg-accent-soft text-accent")}
                      >
                        최근 3개월
                      </Button>
                    )}
                  </div>
                  {currentData && <span className="tabular-nums">{periodLabel(monthlyResult)}</span>}
                </div>
              )}
            </div>
          )}

          {activeChips.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label="적용된 조회 조건">
              {activeChips.map(({ key, label, onClear }) => (
                <FilterChip key={key} label={label} onClear={onClear} />
              ))}
            </div>
          )}
        </>
      )}

      {noCards ? (
        cardStatus ? (
          <EmptyState
            icon={CreditCard}
            title={
              resumeAuth
                ? "카드사 인증을 갱신해 주세요"
                : savedConnection
                  ? "연결한 카드사에서 카드를 등록하세요"
                  : "연결할 카드를 등록하세요"
            }
            description={
              resumeAuth
                ? "카드사를 다시 인증하면 등록할 카드를 고를 수 있어요."
                : savedConnection
                  ? "카드사 연결을 마쳤어요. 내역을 가져올 카드를 고르면 첫 거래를 확인할 수 있어요."
                  : "카드사 연결 → 카드 선택 → 첫 거래 확인"
            }
            action={resumeAuth ? "카드사 다시 인증" : savedConnection ? "카드 등록 계속하기" : "카드사 연결"}
            onAction={() =>
              navigate(
                savedConnection
                  ? `/cards/connect?issuer=${savedConnection.issuer}${resumeAuth ? "&reconnect=1" : ""}`
                  : "/cards/connect",
              )
            }
          />
        ) : cardStatusError ? (
          <ErrorState message={cardStatusError} retry={reloadCardStatus} />
        ) : (
          <ScreenSkeleton />
        )
      ) : currentState.error ? (
        <ErrorState message={currentState.error} retry={() => setEpoch((value) => value + 1)} />
      ) : !currentData ? (
        <ScreenSkeleton />
      ) : (
        <>
          {view === "stats" && (
            <div className="grid gap-4">
              {group && !currentData.total && !currentData.previous_totals.length && currentData.period?.from ? (
                <EmptyState icon={List} {...groupEmpty(currentData)} />
              ) : (
                <BalanceSheet
                  data={currentData}
                  currency={currency}
                  availableCurrencies={availableCurrencies}
                  group={group}
                  onDrill={showTransactions}
                  onCurrency={changeCurrency}
                />
              )}

              {showInsights && (
                <div className="grid items-start gap-4 min-[901px]:grid-cols-[minmax(0,1.18fr)_minmax(0,0.82fr)]">
                  <CategoryBreakdown
                    key={`${month}/${currency}/${personOrCard}`}
                    data={currentData}
                    taxonomy={taxonomy}
                    currency={currency}
                    onDrill={showTransactions}
                    onCompare={setComparison}
                    viewerId={user?.id}
                  />

                  <div className="grid min-w-0 gap-4">
                    {group && (
                      <MemberTotals
                        members={currentData.members}
                        viewerId={user?.id}
                        active={personOrCard}
                        onClear={clearMember}
                        onMember={focusMember}
                      />
                    )}
                    <RecentTransactions
                      rows={currentData.transactions}
                      taxonomy={taxonomy}
                      group={group}
                      onOpen={openTransaction}
                    />
                    {!group && currentData.review_count > 0 && (
                      <button
                        type="button"
                        onClick={() => showTransactions({ review_only: true }, { clearPeriod: true })}
                        className="flex w-full items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border border-l-[3px] border-l-warning bg-surface px-4 py-3.5 text-left transition-[background-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
                      >
                        <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-ink">
                          <Tags size={16} strokeWidth={1.85} className="shrink-0 text-warning" aria-hidden="true" />
                          <span>
                            자동 분류 검토 대기{" "}
                            <strong className="tabular-nums font-semibold">
                              {formatNumber(currentData.review_count)}건
                            </strong>
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-accent">
                          <span>검토 열기</span>
                          <ArrowRight size={14} strokeWidth={1.85} aria-hidden="true" />
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {view === "calendar" && (
            <CalendarSplitView
              data={currentData}
              currency={currency}
              availableCurrencies={base.data?.totals}
              onCurrency={changeCurrency}
              onDay={selectDay}
              selected={day}
              onToday={(today) => {
                setFocusToday(today)
                change({ month: today.slice(0, 7), scope: category, offset: 0 })
              }}
              dayDetail={calendarDetail}
              dayError={periodState.error}
              onRetryDay={() => setEpoch((value) => value + 1)}
              onClearDay={clearDay}
              onMember={showTransactions}
              taxonomy={taxonomy}
              group={group}
              viewerId={user?.id}
              onOpenTransaction={openTransaction}
              offset={offset}
              onOffset={changeOffset}
              sort={sort}
              onSort={handleSort}
              selectedTransactionId={transactionId}
              emptyState={group ? groupEmpty(calendarDetail ?? currentData) : { title: `${dateLabel(day)}에 거래가 없어요` }}
            />
          )}

          {view === "transactions" && (
            <section
              tabIndex={-1}
              data-transaction-result=""
              aria-label="거래 내역 결과"
              className="grid min-w-0 gap-3 outline-none"
            >
              {!group && (reviewing || scope.category_state === "failed") && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-border border-l-[3px] border-l-warning bg-surface px-4 py-3 text-[13px]">
                  <span className="inline-flex items-center gap-2 font-semibold text-ink">
                    <Tags size={16} strokeWidth={1.85} className="text-warning" aria-hidden="true" />
                    <span>분류 검토</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {reviewable.length > 0 && (
                      <Button type="button" variant="link" size="sm" onClick={() => setBatch(reviewable)} className="px-0">
                        이 페이지 제안 {reviewable.length}건 확인
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={retrying || !classification.failed}
                      onClick={() => retryClassification()}
                      className="px-0"
                    >
                      이 화면의 오류 {classification.failed ?? 0}건 재시도
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={retrying}
                      onClick={() => retryClassification(true)}
                      className="px-0"
                    >
                      전체 분류 재시도
                    </Button>
                  </div>
                </div>
              )}

              <TransactionsTable
                data={currentData}
                taxonomy={taxonomy}
                group={group}
                onOpen={openTransaction}
                offset={offset}
                onOffset={changeOffset}
                sort={sort}
                onSort={handleSort}
                selectedTransactionId={transactionId}
                emptyState={group ? groupEmpty(currentData) : undefined}
                exportHref={group ? undefined : `./api${endpoint}/export?${new URLSearchParams(transactionOptions)}`}
              />
            </section>
          )}
        </>
      )}

      <FilterDialog
        open={filtersOpen && active}
        onOpenChange={setFiltersOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (active && filtersButtonRef.current?.isConnected) {
            filtersButtonRef.current.focus()
          }
        }}
        data={base.data}
        filters={filters}
        group={group}
        options={filterOptions}
        currencies={currencyList}
        viewerId={user?.id}
        taxonomy={taxonomy}
        onApply={(next) => {
          change(next)
          setFiltersOpen(false)
        }}
      />

      <ComparisonModal
        open={Boolean(comparison) && active}
        comparison={comparison}
        data={currentData}
        taxonomy={taxonomy}
        onClose={() => setComparison(null)}
        onDrill={(periodItem) => {
          showTransactions(
            {
              from: periodItem.from,
              to: periodItem.to,
              major_id: comparison.major_id ?? "unclassified",
              currency: comparison.currency,
            },
            { clearPeriod: true, targetMonth: periodItem.from.slice(0, 7) },
          )
          setComparison(null)
        }}
      />

      <Modal
        open={Boolean(batch) && active}
        busy={batchBusy}
        onOpenChange={(open) => {
          if (!open && !batchBusy) setBatch(null)
        }}
        title={batch ? `제안 분류 ${batch.length}건 확인` : ""}
        description="현재 페이지의 제안을 그대로 확정해요. 그 사이 바뀐 제안은 검토 목록에 남아요."
      >
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" disabled={batchBusy} onClick={() => setBatch(null)}>
            취소
          </Button>
          <Button type="button" variant="primary" onClick={confirmBatch} disabled={batchBusy}>
            분류 확인
          </Button>
        </div>
      </Modal>

      {transactionId && active ? (
        activeDetail ? (
          <TransactionInspector
            key={`${scopeKey}:${transactionId}`}
            row={activeDetail}
            taxonomy={taxonomy}
            editable={activeDetail.owner_id === user?.id}
            onClose={closeTransaction}
            onCloseAutoFocus={handleInspectorCloseAutoFocus}
            nextEnabled={Boolean(nextReview)}
            reviewPosition={currentReviewIndex < 0 ? null : { current: currentReviewIndex + 1, total: reviewIds.length }}
            onPrevious={previousReview ? () => moveReview(previousReview) : undefined}
            onSkip={currentReviewIndex < 0 ? undefined : () => moveReview(nextReview)}
            onSaved={() => finishCategory("카테고리를 저장했어요.")}
            onReviewed={() => finishCategory("거래 분류를 확인했어요.")}
            onPrivateSaved={() => {
              if (actionRunner.isCurrentScope(scopeKey)) setEpoch((value) => value + 1)
            }}
            onRefresh={retryDetail}
            refreshError={detail.error}
          />
        ) : (
          <Drawer
            open
            onOpenChange={(open) => {
              if (!open) closeTransaction()
            }}
            onCloseAutoFocus={handleInspectorCloseAutoFocus}
            title="거래 상세"
          >
            {detail.error ? (
              <ErrorState
                message={detail.error}
                retry={!detail.status || detail.status >= 500 ? retryDetail : undefined}
              />
            ) : (
              <ScreenSkeleton title="거래 상세를 불러오는 중" variant="list" />
            )}
          </Drawer>
        )
      ) : null}
    </section>
  )
}
