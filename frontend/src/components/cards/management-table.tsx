import { useMemo, useState, type ReactNode } from "react"
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Columns3 } from "lucide-react"
import { columnVisibilityFeature, createColumnHelper, createPaginatedRowModel, FlexRender, functionalUpdate, rowPaginationFeature, tableFeatures, useTable, type ColumnVisibilityState } from "@tanstack/react-table"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"

const features = tableFeatures({ columnVisibilityFeature, rowPaginationFeature, paginatedRowModel: createPaginatedRowModel() })

export interface TableColumn<T> {
  label: string
  render: (row: T) => ReactNode
  fixed?: boolean
  action?: boolean
}

interface Tab { value: string; label: string; count: number }
export function ManagementTable<T extends object>({ data, columns, getId, tab, tabs, onTab, actions, empty }: {
  data: T[]; columns: TableColumn<T>[]; getId: (row: T) => string
  tab: string; tabs: Tab[]; onTab: (value: string) => void; actions: ReactNode; empty: ReactNode
}) {
  const columnSet = columns.map((column) => column.label).join("|")
  const [visibility, setVisibility] = useState<Record<string, ColumnVisibilityState>>({})
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 10 })
  // Render into stable table cells so a parent update preserves keyboard focus.
  const renderCell = new Map(columns.map(column => [column.label, column.render]))
  const definitions = useMemo(() => {
    const helper = createColumnHelper<typeof features, T>()
    return columns.map(({ label, fixed, action }) => helper.display({
      id: label,
      header: action ? () => <span className="sr-only">{label}</span> : label,
      enableHiding: !fixed && !action,
    }))
  }, [columns])
  const pageCount = Math.max(1, Math.ceil(data.length / pagination.pageSize))
  const table = useTable({
    features, data, columns: definitions, getRowId: getId, autoResetPageIndex: false,
    state: { columnVisibility: visibility[columnSet] ?? {}, pagination: { ...pagination, pageIndex: Math.min(pagination.pageIndex, pageCount - 1) } },
    onColumnVisibilityChange: (update) => setVisibility((previous) => ({
      ...previous, [columnSet]: functionalUpdate(update, previous[columnSet] ?? {}),
    })),
    onPaginationChange: setPagination,
  })
  function changeTab(value: string) {
    setPagination({ ...pagination, pageIndex: 0 })
    onTab(value)
  }
  return <Tabs value={tab} onValueChange={changeTab} className="w-full min-w-0 flex-col justify-start gap-6">
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 lg:px-6">
      <Select value={tab} onValueChange={changeTab}>
        <SelectTrigger aria-label="목록 선택" className="w-fit @4xl/main:hidden" size="sm"><SelectValue /></SelectTrigger>
        <SelectContent>{tabs.map((item) => <SelectItem key={item.value} value={item.value}>{item.label} <span className="tabular-nums text-muted-foreground">{item.count}</span></SelectItem>)}</SelectContent>
      </Select>
      <TabsList aria-label="목록 선택" className="hidden **:data-[slot=badge]:min-w-5 **:data-[slot=badge]:rounded-full **:data-[slot=badge]:bg-muted-foreground/20 **:data-[slot=badge]:px-1 @4xl/main:flex">
        {tabs.map((item) => <TabsTrigger key={item.value} value={item.value}>{item.label}<Badge variant="secondary">{item.count}</Badge></TabsTrigger>)}
      </TabsList>
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu><DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm"><Columns3 />열 표시<ChevronDown className="hidden sm:inline" /></Button>
        </DropdownMenuTrigger><DropdownMenuContent align="end" className="w-44">
          {table.getAllColumns().filter((col) => col.getCanHide()).map((col) =>
            <DropdownMenuCheckboxItem key={col.id} checked={col.getIsVisible()} onCheckedChange={(value) => col.toggleVisibility(!!value)}>{col.id}</DropdownMenuCheckboxItem>)}
        </DropdownMenuContent></DropdownMenu>
        {actions}
      </div>
    </div>
    <TabsContent value={tab} className="relative flex min-w-0 flex-col gap-4 px-4 lg:px-6">
      <div className="overflow-hidden rounded-lg border">
        {data.length ? <Table>
          <TableHeader className="bg-muted">{table.getHeaderGroups().map((group) =>
            <TableRow key={group.id}>{group.headers.map((header) => <TableHead key={header.id} colSpan={header.colSpan}>
              {header.isPlaceholder ? null : <FlexRender header={header} />}
            </TableHead>)}</TableRow>)}</TableHeader>
          <TableBody>{table.getRowModel().rows.map((row) => <TableRow key={row.id}>
            {row.getVisibleCells().map((cell) => <TableCell key={cell.id}>{renderCell.get(cell.column.id)?.(row.original)}</TableCell>)}
          </TableRow>)}</TableBody>
        </Table> : empty}
      </div>
      <div className="flex items-center justify-between gap-2 px-2 text-sm sm:px-4">
        <span className="text-muted-foreground tabular-nums">총 {data.length}개</span>
        <div className="flex items-center gap-3 lg:gap-8">
          <div className="hidden items-center gap-2 lg:flex"><span>페이지당 행 수</span>
            <Select value={String(table.state.pagination.pageSize)} onValueChange={(size) => table.setPageSize(Number(size))}>
              <SelectTrigger size="sm" aria-label="페이지당 행 수" className="w-18"><SelectValue /></SelectTrigger>
              <SelectContent side="top">{[10, 20, 30, 40, 50].map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <span className="font-medium tabular-nums">{table.state.pagination.pageIndex + 1} / {pageCount} 페이지</span>
          <div className="flex gap-2">
            <Button aria-label="첫 페이지" variant="outline" size="icon" className="hidden size-8 lg:flex" disabled={!table.getCanPreviousPage()} onClick={() => table.setPageIndex(0)}><ChevronsLeft /></Button>
            <Button aria-label="이전 페이지" variant="outline" size="icon" className="size-8" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft /></Button>
            <Button aria-label="다음 페이지" variant="outline" size="icon" className="size-8" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight /></Button>
            <Button aria-label="마지막 페이지" variant="outline" size="icon" className="hidden size-8 lg:flex" disabled={!table.getCanNextPage()} onClick={() => table.setPageIndex(pageCount - 1)}><ChevronsRight /></Button>
          </div>
        </div>
      </div>
    </TabsContent>
  </Tabs>
}
