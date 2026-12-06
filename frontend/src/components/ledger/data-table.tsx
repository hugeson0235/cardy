import { useState } from "react"
import {
  columnVisibilityFeature, createColumnHelper, FlexRender, rowPaginationFeature, tableFeatures, useTable,
  type ColumnVisibilityState, type PaginationState, type OnChangeFn,
} from "@tanstack/react-table"
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronsLeft, IconChevronsRight, IconLayoutColumns } from "@tabler/icons-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ApiError, updateTransactionCategory, type Category, type DashboardResponse, type Transaction, type UpdateCategoryResponse } from "@/lib/api"
import { formatDate, formatMoney, formatTime } from "@/lib/format"
import { isGroup, number } from "./ledger-data"
import { CategoryEditing, CategorySelect, StatusBadges, TableCellViewer } from "./transaction-details"
import { TableFilters, type FilterControls } from "./table-filters"

const features = tableFeatures({ columnVisibilityFeature, rowPaginationFeature })
const helper = createColumnHelper<typeof features, Transaction>()
const columns = helper.columns([
  helper.accessor("occurred_on", { header: "날짜", cell: ({ row }) => <div className="tabular-nums">{formatDate(row.original.occurred_on)}
    {row.original.occurred_at && <div className="text-xs text-muted-foreground">{formatTime(row.original.occurred_at)}</div>}</div> }),
  helper.accessor("merchant", { header: "가맹점", enableHiding: false, cell: ({ row }) => <TableCellViewer item={row.original} /> }),
  helper.accessor("card_name", { header: "카드" }),
  helper.accessor("owner_name", { header: "구성원" }),
  helper.accessor("major_id", { header: "대분류", cell: ({ row }) => <CategorySelect item={row.original} level="major" /> }),
  helper.accessor("minor_id", { header: "소분류", cell: ({ row }) => <CategorySelect item={row.original} level="minor" /> }),
  helper.accessor("status", { header: "상태", cell: ({ row }) => <StatusBadges item={row.original} /> }),
  helper.accessor("net_minor", { header: "금액", cell: ({ row }) => <span className="font-medium tabular-nums">{formatMoney(row.original.net_minor, row.original.currency)}</span> }),
])
const personalColumns = columns.filter(column => !("accessorKey" in column) || column.accessorKey !== "owner_name")

export function DataTable({ overview, result, categories, pagination, onPagination, onCategorySaved, controls, busy }: {
  overview: DashboardResponse; result: DashboardResponse; categories: Category[]
  pagination: PaginationState; onPagination: OnChangeFn<PaginationState>; onCategorySaved: (saved: UpdateCategoryResponse) => void
  controls: FilterControls; busy: boolean
}) {
  const [visibility, setVisibility] = useState<ColumnVisibilityState>({})
  const [saving, setSaving] = useState<Set<number>>(new Set())
  const table = useTable({
    features, columns: isGroup(overview) ? columns : personalColumns, data: result.transactions,
    state: { columnVisibility: visibility, pagination }, onColumnVisibilityChange: setVisibility,
    getRowId: row => String(row.id), manualPagination: true, rowCount: result.total, onPaginationChange: onPagination,
  })
  const tab = controls.filters.major === "unclassified" ? "unclassified" : "all"
  const pages = Math.max(1, table.getPageCount())
  const filtered = Object.values(controls.filters).some(Boolean)
  function selectTab(value: string) {
    controls.change({ major: value === "unclassified" ? "unclassified" : "" })
  }
  async function save(id: number, major: string | null, minor: string | null) {
    setSaving(old => new Set(old).add(id))
    try {
      const saved = await updateTransactionCategory(id, major, minor)
      onCategorySaved(saved)
      toast.success("분류를 바꿨어요")
    } catch (error) {
      toast.error(error instanceof ApiError ? error.detail : "분류를 바꾸지 못했어요.")
    } finally {
      setSaving(old => { const next = new Set(old); next.delete(id); return next })
    }
  }

  return <CategoryEditing.Provider value={{ categories, saving, save }}>
    <Tabs value={tab} onValueChange={selectTab} className="w-full min-w-0 flex-col justify-start gap-4">
      <div className="flex items-center justify-between gap-2 px-4 lg:px-6">
        <Select value={tab} onValueChange={selectTab}>
          <SelectTrigger size="sm" aria-label="거래 목록" className="w-fit @4xl/main:hidden"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">전체</SelectItem><SelectItem value="unclassified">미분류</SelectItem></SelectContent>
        </Select>
        <TabsList aria-label="거래 목록" className="hidden @4xl/main:flex">
          <TabsTrigger value="all">전체</TabsTrigger><TabsTrigger value="unclassified">미분류</TabsTrigger>
        </TabsList>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><IconLayoutColumns />열 표시<IconChevronDown /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">{table.getAllColumns().filter(column => column.getCanHide()).map(column =>
            <DropdownMenuCheckboxItem key={column.id} checked={column.getIsVisible()} onCheckedChange={value => column.toggleVisibility(!!value)}>
              {String(column.columnDef.header)}
            </DropdownMenuCheckboxItem>)}</DropdownMenuContent>
        </DropdownMenu>
      </div>
      <TabsContent value={tab} className="relative flex min-w-0 flex-col gap-4 px-4 lg:px-6" aria-busy={busy}>
        <TableFilters {...controls} result={result} overview={overview} categories={categories} />
        <div className="min-w-0 overflow-hidden rounded-lg border">
          <Table aria-label="거래 내역">
            <TableHeader className="sticky top-0 z-10 bg-muted">{table.getHeaderGroups().map(group =>
              <TableRow key={group.id}>{group.headers.map(header => <TableHead key={header.id} className={header.column.id === "net_minor" ? "text-right" : undefined}>
                <FlexRender header={header} /></TableHead>)}</TableRow>)}</TableHeader>
            <TableBody>{table.getRowModel().rows.length ? table.getRowModel().rows.map(row =>
              <TableRow key={row.id} className={row.original.status === "canceled" ? "text-muted-foreground" : undefined}>{row.getVisibleCells().map(cell =>
                <TableCell key={cell.id} className={cell.column.id === "net_minor" ? "text-right" : undefined}><FlexRender cell={cell} /></TableCell>)}</TableRow>)
              : <TableRow><TableCell colSpan={table.getVisibleLeafColumns().length} className="h-24 text-center">
                <div className="flex flex-col items-center gap-1"><span>{filtered ? "조건에 맞는 거래가 없어요" : "거래가 없어요"}</span>
                  {filtered && <Button size="sm" variant="link" onClick={controls.clear}>필터 지우기</Button>}</div>
              </TableCell></TableRow>}</TableBody>
          </Table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 text-sm tabular-nums @4xl/main:px-4">
          <span className="text-muted-foreground">총 {number(result.total)}건</span>
          <div className="flex items-center gap-2"><label htmlFor="rows-per-page">페이지당 행 수</label>
            <Select value={String(pagination.pageSize)} onValueChange={value => onPagination({ pageIndex: 0, pageSize: Number(value) })}>
              <SelectTrigger id="rows-per-page" size="sm"><SelectValue /></SelectTrigger>
              <SelectContent side="top">{[10,20,30,40,50].map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-medium">{pagination.pageIndex + 1} / {pages} 페이지</span>
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" aria-label="첫 페이지" onClick={() => table.setPageIndex(0)} disabled={!table.getCanPreviousPage()}><IconChevronsLeft /></Button>
              <Button variant="outline" size="icon-sm" aria-label="이전 페이지" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()}><IconChevronLeft /></Button>
              <Button variant="outline" size="icon-sm" aria-label="다음 페이지" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}><IconChevronRight /></Button>
              <Button variant="outline" size="icon-sm" aria-label="마지막 페이지" onClick={() => table.setPageIndex(pages - 1)} disabled={!table.getCanNextPage()}><IconChevronsRight /></Button>
            </div>
          </div>
        </div>
      </TabsContent>
    </Tabs>
  </CategoryEditing.Provider>
}

