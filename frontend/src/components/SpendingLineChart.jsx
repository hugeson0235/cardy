import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { compactMoney, money, spendingTrend } from "../format.js"

const chartConfig = {
  current: { label: "선택한 달", color: "var(--chart-1)" },
  previous: { label: "지난달", color: "var(--muted-foreground)" },
}

export default function SpendingLineChart({ dashboard, currency }) {
  const series = spendingTrend(dashboard, currency)
  const hasSpending = series.some(({ current, previous }) => current || previous)

  return (
    <Card className="min-w-0 gap-4 py-5" aria-labelledby="trend-title">
      <CardHeader className="flex items-center justify-between gap-3 px-4 sm:px-6">
        <CardTitle><h2 id="trend-title">누적 지출</h2></CardTitle>
        <Badge variant="outline">{currency === "KRW" ? "원화" : currency}</Badge>
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        {hasSpending ? (
          <ChartContainer config={chartConfig} className="aspect-auto h-52 w-full sm:h-60">
            <AreaChart data={series} margin={{ top: 8, right: 10, bottom: 0, left: 0 }} accessibilityLayer>
              <defs>
                <linearGradient id="cardy-spending-gradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
              <XAxis dataKey="day" tickFormatter={(day) => `${day}일`} axisLine={false} tickLine={false}
                tickMargin={8} minTickGap={12} />
              <YAxis tickFormatter={(value) => compactMoney(value, currency)} tickCount={5}
                axisLine={false} tickLine={false} width={64} />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, payload) => `${payload[0].payload.day}일`}
                    formatter={(value, name) => (
                      <>
                        <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: chartConfig[name]?.color }} />
                        <span className="text-muted-foreground">{chartConfig[name]?.label ?? name}</span>
                        <span className="ml-auto pl-3 font-medium tabular-nums">{money(value, currency)}</span>
                      </>
                    )}
                  />
                }
              />
              <Area type="linear" dataKey="previous" stroke="var(--muted-foreground)" strokeWidth={2}
                fill="none" strokeDasharray="5 4"
                dot={series.filter((point) => point.previous !== null).length === 1} isAnimationActive={false} />
              <Area type="linear" dataKey="current" stroke="var(--chart-1)" strokeWidth={2.5}
                fill="url(#cardy-spending-gradient)"
                dot={series.filter((point) => point.current !== null).length === 1} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
        ) : <p className="grid h-52 place-items-center text-sm text-muted-foreground sm:h-60">표시할 누적 지출이 없어요.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className="w-4 border-t-2 border-chart-1" aria-hidden="true" /> 선택한 달
          </span>
          <span className="flex items-center gap-2">
            <span className="w-4 border-t-2 border-dashed border-muted-foreground" aria-hidden="true" /> 지난달
          </span>
        </div>
      </CardContent>
    </Card>
  )
}
