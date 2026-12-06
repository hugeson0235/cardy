import { useId, useState } from "react"
import { Area, CartesianGrid, ComposedChart, Line, XAxis } from "recharts"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartLegend, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { EmptyChart, TooltipValue } from "./chart-content"
import { shortDate, won, type LedgerDay } from "./ledger-data"

const chartConfig = {
  current: { label: "이번 달", color: "var(--chart-current)" },
  previous: { label: "지난달", color: "var(--chart-previous)" },
} satisfies ChartConfig
const ranges = [{ days: 0, label: "이번 달 전체" }, { days: 14, label: "최근 14일" }, { days: 7, label: "최근 7일" }]

export function ChartAreaInteractive({ days, empty }: { days: LedgerDay[]; empty: boolean }) {
  const [range, setRange] = useState("0")
  const selected = Number(range) > days.length ? "0" : range
  const data = days.slice(-Number(selected))
  const gradient = useId()
  return (
    <Card className="@container/card">
      <CardHeader>
        <CardTitle>누적 지출</CardTitle>
        <CardDescription>지난달 같은 날짜와 비교</CardDescription>
        <CardAction>
          <ToggleGroup type="single" value={selected} onValueChange={value => value && setRange(value)} variant="outline"
            aria-label="누적 지출 조회 기간" className="hidden *:data-[slot=toggle-group-item]:px-4! @[767px]/card:flex">
            {ranges.map(({ days: n, label }) => <ToggleGroupItem key={n} value={String(n)} disabled={n > days.length}>{label}</ToggleGroupItem>)}
          </ToggleGroup>
          <Select value={selected} onValueChange={setRange}>
            <SelectTrigger size="sm" aria-label="누적 지출 조회 기간" className="w-fit @[767px]/card:hidden"><SelectValue /></SelectTrigger>
            <SelectContent className="rounded-xl">{ranges.map(({ days: n, label }) =>
              <SelectItem key={n} className="rounded-lg" value={String(n)} disabled={n > days.length}>{label}</SelectItem>)}</SelectContent>
          </Select>
        </CardAction>
      </CardHeader>
      <CardContent className="px-2 pt-4 sm:px-6 sm:pt-6">
        {empty ? <EmptyChart /> : <ChartContainer config={chartConfig} className="aspect-auto h-[250px] w-full" aria-label="일별 누적 지출" data-days={data.length}>
          <ComposedChart accessibilityLayer data={data} margin={{ left: 12, right: 12, top: 4 }}>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-current)" stopOpacity={1} />
                <stop offset="95%" stopColor="var(--color-current)" stopOpacity={0.1} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={shortDate} />
            <ChartTooltip cursor={false} filterNull={false} content={<ChartTooltipContent labelFormatter={label => shortDate(String(label))}
              formatter={(value, name) => <TooltipValue label={chartConfig[name as keyof typeof chartConfig].label} value={value == null ? "—" : won(Number(value))} />} />} />
            <ChartLegend content={() => <div className="flex justify-center gap-4 pt-3 text-xs">
              <span className="flex items-center gap-1.5"><i className="h-2 w-3 rounded-[2px] bg-chart-current" />이번 달</span>
              <span className="flex items-center gap-1.5"><i className="w-4 border-t-2 border-dashed border-chart-previous" />지난달</span>
            </div>} />
            <Area dataKey="current" type="monotone" fill={`url(#${gradient})`} stroke="var(--color-current)" isAnimationActive={false} />
            <Line dataKey="previous" type="monotone" stroke="var(--color-previous)" strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} />
          </ComposedChart>
        </ChartContainer>}
      </CardContent>
    </Card>
  )
}

