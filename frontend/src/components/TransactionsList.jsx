import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, ReceiptText, Search, X } from "lucide-react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getGroupDashboard, getPersonalDashboard, setCategory } from "../api.js"
import { dayLabel, money, number } from "../format.js"

const sourceLabels = { model: "AI 분류", manual: "수동 수정", rule: "규칙 분류", merchant: "가맹점 분류" }
const stateLabels = { pending: "분류 대기", failed: "분류 오류", unidentifiable: "미분류" }
const statusLabels = { canceled: "취소", partially_canceled: "부분 취소" }
const emptySelect = "__empty__"
const rowCell = "min-w-0 p-0 whitespace-normal @min-[46rem]:p-2"

function Categories({ transaction, categories, editable, busy, onChange }) {
  const { id, merchant, major_id, minor_id, category_source, category_state } = transaction
  const major = categories.find((category) => category.id === major_id)
  const minors = major?.minors ?? []
  const minor = minors.find((category) => category.id === minor_id)
  const source = sourceLabels[category_source] ?? stateLabels[category_state]
  const merchantLabel = merchant || "가맹점 정보 없음"

  return (
    <div className="min-w-0">
      {editable && categories.length ? (
        <div className="grid grid-cols-2 gap-1.5">
          <Select value={major?.id ?? emptySelect} disabled={busy}
            onValueChange={(value) => onChange(id, value === emptySelect ? null : value, null)}>
            <SelectTrigger size="sm" className="w-full min-w-0 px-2 text-xs" aria-label={`${merchantLabel} 대분류`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={emptySelect}>미분류</SelectItem>
              {categories.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={minor?.id ?? emptySelect} disabled={busy || !minors.length}
            onValueChange={(value) => onChange(id, major_id, value === emptySelect ? null : value)}>
            <SelectTrigger size="sm" className="w-full min-w-0 px-2 text-xs" aria-label={`${merchantLabel} 소분류`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={emptySelect}>소분류 없음</SelectItem>
              {minors.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="text-xs break-words text-muted-foreground">
          {major ? `${major.name} · ${minor?.name ?? minor_id ?? "소분류 없음"}` : "미분류"}
        </p>
      )}
      {source && <Badge variant="secondary" className="mt-1">{source}</Badge>}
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
  const issuerCards = result?.month === month && result.groupId === groupId ? result.data.cards ?? cards : cards
  const cardOptions = issuerCards.map(({ id, name, issuer_name, owner_name }) => {
    const label = [name, issuer_name !== name && issuer_name, groupId && owner_name].filter(Boolean).join(" · ")
    cardLabelCounts.set(label, (cardLabelCounts.get(label) ?? 0) + 1)
    return { id, label }
  })
  const duplicateCardIds = new Set(cardOptions.filter(({ label }) => cardLabelCounts.get(label) > 1).map(({ id }) => id))

  function setOffset(nextOffset) {
    setPage({ date, offset: nextOffset })
  }

  function resetFilters() {
    setQueryInput("")
    setQuery("")
    setMajor("")
    setMinor("")
    setCardId("")
    setOffset(0)
    if (date) onClearDate()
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
        setResult({ key: queryKey, groupId, month, data })
        setError(null)
      }
    }).catch((error) => {
      if (controller.signal.aborted) return
      if (groupId) setResult(null)
      setError({ key: queryKey, message: error.message })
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
    <Card className="gap-4 py-5 sm:py-6" aria-labelledby="transactions-title">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6">
        <CardTitle><h2 id="transactions-title">{date ? `${dayLabel(date)} 거래내역` : "거래내역"}</h2></CardTitle>
        {date && (
          <Button type="button" variant="outline" size="sm" onClick={onClearDate}>
            날짜 해제 <X />
          </Button>
        )}
      </CardHeader>

      <CardContent className="@container px-4 sm:px-6">
        <form className="flex flex-col gap-2 @min-[46rem]:flex-row" role="search" aria-label="거래 내역 검색"
          onSubmit={(event) => {
            event.preventDefault()
            setQuery(queryInput.trim())
            setOffset(0)
          }}>
          <div className="flex min-w-0 flex-1 gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input className="pl-9" type="search" aria-label="가맹점 검색" placeholder="가맹점 검색"
                maxLength={150} value={queryInput} onChange={(event) => {
                  setQueryInput(event.target.value)
                  if (!event.target.value) {
                    setQuery("")
                    setOffset(0)
                  }
                }} />
            </div>
            <Button type="submit" variant="outline">검색</Button>
          </div>
          <div className="grid min-w-0 grid-cols-2 gap-2 @min-[32rem]:grid-cols-[repeat(3,minmax(0,1fr))_auto] @min-[46rem]:max-w-[63%]">
            <Select value={major || emptySelect} onValueChange={(value) => {
              setMajor(value === emptySelect ? "" : value)
              setMinor("")
              setOffset(0)
            }}>
              <SelectTrigger className="w-full min-w-0" aria-label="대분류 필터"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={emptySelect}>모든 대분류</SelectItem>
                <SelectItem value="unclassified">미분류</SelectItem>
                {categories.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={minor || emptySelect} disabled={!canFilterMinor} onValueChange={(value) => {
              setMinor(value === emptySelect ? "" : value)
              setOffset(0)
            }}>
              <SelectTrigger className="w-full min-w-0" aria-label="소분류 필터"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={emptySelect}>모든 소분류</SelectItem>
                {canFilterMinor && <SelectItem value="unspecified">소분류 없음</SelectItem>}
                {selectedMajor
                  ? selectedMajor.minors.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)
                  : canFilterMinor && categories.filter(({ minors }) => minors.length).map(({ id, name, minors }) => (
                    <SelectGroup key={id}>
                      <SelectLabel>{name}</SelectLabel>
                      {minors.map(({ id, name }) => <SelectItem value={id} key={id}>{name}</SelectItem>)}
                    </SelectGroup>
                  ))}
              </SelectContent>
            </Select>
            <Select value={cardId || emptySelect} disabled={!cardOptions.length} onValueChange={(value) => {
              setCardId(value === emptySelect ? "" : value)
              setOffset(0)
            }}>
              <SelectTrigger className="w-full min-w-0" aria-label="카드 필터"><SelectValue placeholder="모든 카드" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={emptySelect}>모든 카드</SelectItem>
                {cardOptions.map(({ id, label }) => (
                  <SelectItem value={String(id)} key={id}>
                    {duplicateCardIds.has(id) ? `${label} · #${id}` : label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" variant="outline" disabled={!hasFilters && !queryInput} onClick={resetFilters}>
              초기화 <X />
            </Button>
          </div>
        </form>

        {editError && <Alert variant="destructive" className="mt-4"><AlertDescription>{editError}</AlertDescription></Alert>}
        {loadError && (
          <Alert variant="destructive" className="mt-4">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <p>{loadError}</p>
              <Button variant="outline" size="sm" type="button" onClick={() => setAttempt((value) => value + 1)}>다시 불러오기</Button>
            </AlertDescription>
          </Alert>
        )}
        {!data && !loadError && <p className="mt-4 text-sm text-muted-foreground" role="status">거래를 불러오고 있어요.</p>}
        {data?.total === 0 && (
          <div className="mt-4 grid justify-items-center gap-2 rounded-lg bg-muted/60 px-4 py-8 text-center text-sm text-muted-foreground">
            <ReceiptText className="size-5" aria-hidden="true" />
            <p>{hasFilters ? "검색 조건에 맞는 거래가 없어요." : "이 기간에 표시할 거래가 없어요."}</p>
          </div>
        )}
        {data?.transactions.length > 0 && (
          <>
            <p className="mt-4 mb-2 text-xs text-muted-foreground">{number(data.total)}건</p>
            <Table className="block w-full @min-[46rem]:table @min-[46rem]:table-fixed" role="table" aria-labelledby="transactions-title">
              <TableHeader className="sr-only @min-[46rem]:not-sr-only" role="rowgroup">
                <TableRow className="bg-muted/60" role="row">
                  <TableHead className="w-20" scope="col" role="columnheader">날짜</TableHead>
                  <TableHead className="w-[22%]" scope="col" role="columnheader">가맹점</TableHead>
                  <TableHead className="w-[18%]" scope="col" role="columnheader">카드명 · 카드사</TableHead>
                  <TableHead className="w-[17%] text-right" scope="col" role="columnheader">금액</TableHead>
                  <TableHead scope="col" role="columnheader">대분류 · 소분류</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="block @min-[46rem]:table-row-group" role="rowgroup">
                {data.transactions.map((row) => (
                  <TableRow key={row.id} role="row"
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 px-1 py-3 @min-[46rem]:table-row">
                    <TableCell className={`${rowCell} col-start-2 row-start-2 text-right text-xs text-muted-foreground @min-[46rem]:text-left`} role="cell">
                      <time dateTime={row.occurred_on}>{dayLabel(row.occurred_on)}</time>
                    </TableCell>
                    <TableCell className={`${rowCell} col-start-1 row-start-1`} role="cell">
                      <p className="text-sm font-semibold break-words">{row.merchant || "가맹점 정보 없음"}</p>
                      {groupId && row.owner_name && <Badge variant="outline" className="mt-1 max-w-full truncate">{row.owner_name}</Badge>}
                    </TableCell>
                    <TableCell className={`${rowCell} col-start-1 row-start-2 text-xs break-words text-muted-foreground`} role="cell">
                      <p className="font-medium text-foreground">
                        {row.card_name || row.issuer_name}{duplicateCardIds.has(row.card_id) && ` · #${row.card_id}`}
                      </p>
                      {row.card_name && row.issuer_name !== row.card_name && <p className="mt-0.5">{row.issuer_name}</p>}
                    </TableCell>
                    <TableCell className={`${rowCell} col-start-2 row-start-1 text-right`} role="cell">
                      <p className={`text-sm font-semibold break-words tabular-nums ${row.net_minor < 0 ? "text-emerald-800 dark:text-emerald-300" : ""}`}>
                        {money(row.net_minor, row.currency)}
                      </p>
                      {(row.net_estimated || statusLabels[row.status]) && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {[statusLabels[row.status], row.net_estimated && "잠정"].filter(Boolean).join(" · ")}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className={`${rowCell} col-span-2`} role="cell">
                      <Categories transaction={row} categories={categories} editable={!groupId} busy={editing} onChange={edit} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {data.total > data.limit && (
              <div className="mt-3 flex items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                <span>{number(data.offset + 1)}–{number(data.offset + data.transactions.length)} / {number(data.total)}</span>
                <div className="flex gap-1">
                  <Button type="button" variant="outline" size="icon-sm" aria-label="이전 거래 페이지" disabled={!offset}
                    onClick={() => setOffset(offset - data.limit)}><ArrowLeft /></Button>
                  <Button type="button" variant="outline" size="icon-sm" aria-label="다음 거래 페이지"
                    disabled={offset + data.limit >= data.total} onClick={() => setOffset(offset + data.limit)}><ArrowRight /></Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
