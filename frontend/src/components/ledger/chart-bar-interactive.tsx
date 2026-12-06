import { useState } from "react"
import { Bar, BarChart, CartesianGrid, Rectangle, XAxis } from "recharts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { primaryTotal } from "@/lib/format"
import type { DashboardResponse } from "@/lib/api"
import { EmptyChart, TooltipValue } from "./chart-content"
import { number, shortDate, won, type LedgerDay } from "./ledger-data"

const chartConfig = {
  amount: { label: "지출 금액", color: "var(--chart-2)" },
  count: { label: "거래 건수", color: "var(--chart-1)" },
} satisfies ChartConfig

export function ChartBarInteractive({ overview, days, selected, onSelect }: {
  overview: DashboardResponse; days: LedgerDay[]; selected: string; onSelect: (date: string) => void
}) {
  const [active, setActive] = useState<keyof typeof chartConfig>("amount")
  const total = primaryTotal(overview.totals)
  const formatValue = active === "amount" ? won : (n: number) => number(n) + "건"
  return (
    <Card className="@container/card min-w-0 py-0">
      <CardHeader className="flex flex-col items-stretch border-b p-0! @[630px]/card:flex-row">
        <div className="flex flex-1 flex-col justify-center gap-1 px-6 pt-5 pb-4 @[630px]/card:py-0">
          <CardTitle>일별 거래</CardTitle>
          <CardDescription>막대를 누르면 그날의 거래를 볼 수 있어요.</CardDescription>
        </div>
        <div className="flex">
          {(["amount", "count"] as const).map(key => (
            <button type="button" key={key} aria-pressed={active === key} data-active={active === key} onClick={() => setActive(key)}
              className="flex flex-1 flex-col justify-center gap-1 border-t px-6 py-4 text-left even:border-l data-[active=true]:bg-muted/50 @[630px]/card:border-t-0 @[630px]/card:border-l">
              <span className="text-xs text-muted-foreground">{chartConfig[key].label}</span>
              <span className="text-lg leading-none font-bold tabular-nums @[420px]/card:text-2xl">{key === "amount" ? won(total.net_minor) : number(total.count) + "건"}</span>
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-center px-2 pb-4 sm:px-6 sm:pb-6">
        {!overview.total ? <EmptyChart /> : <ChartContainer config={chartConfig} className="aspect-auto h-[250px] w-full" aria-label={"날짜별 " + chartConfig[active].label}>
          <BarChart accessibilityLayer data={days} margin={{ left: 8, right: 8, top: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tick={{ fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={shortDate} />
            <ChartTooltip content={<ChartTooltipContent labelFormatter={label => shortDate(String(label))}
              formatter={value => <TooltipValue label={chartConfig[active].label} value={formatValue(Number(value))} />} />} />
            <Bar dataKey={active} fill={`var(--color-${active})`} isAnimationActive={false}
              shape={({ x, y, width, height, payload, fill }) => {
                const day = payload as LedgerDay
                return <Rectangle x={x} y={y} width={width} height={height} fill={fill} opacity={selected && selected !== day.date ? 0.28 : 1}
                  className="cursor-pointer focus-visible:stroke-foreground focus-visible:stroke-2" role="button" tabIndex={height ? 0 : -1} aria-label={shortDate(day.date) + " " + formatValue(day[active])}
                  aria-pressed={selected === day.date} onClick={() => onSelect(day.date)}
                  onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(day.date) } }} />
              }} />
          </BarChart>
        </ChartContainer>}
      </CardContent>
    </Card>
  )
}

