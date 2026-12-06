import { Label, Pie, PieChart } from "recharts"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { primaryTotal } from "@/lib/format"
import type { Category, DashboardResponse } from "@/lib/api"
import { EmptyChart, TooltipValue } from "./chart-content"
import { percent, rangeText, won } from "./ledger-data"

function slices(overview: DashboardResponse, categories: Category[]) {
  const amounts = new Map<string, number>()
  for (const category of overview.categories) {
    const id = category.major_id ?? "unclassified"
    amounts.set(id, (amounts.get(id) ?? 0) + primaryTotal(category.totals).net_minor)
  }
  const ranked = [...amounts].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1])
  const data: { id: string | null; amount: number; name: string; fill: string }[] = ranked.slice(0, 4).map(([id, amount], index) => ({
    id, amount, name: categories.find(category => category.id === id)?.name ?? "미분류", fill: `var(--chart-${index + 1})`,
  }))
  if (ranked.length > 4) {
    data.push({ id: null, name: `나머지 ${ranked.length - 4}개 분류`, amount: ranked.slice(4).reduce((sum, [, amount]) => sum + amount, 0), fill: "var(--chart-5)" })
  }
  return data
}

export function ChartPieDonutText({ overview, categories, selected, onSelect }: {
  overview: DashboardResponse; categories: Category[]; selected: string; onSelect: (id: string) => void
}) {
  const data = slices(overview, categories)
  const top = data[0]
  const net = primaryTotal(overview.totals).net_minor
  const total = won(net)
  const center = total.length > 12
    ? new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW", notation: "compact", maximumFractionDigits: 1 }).format(net)
    : total
  const sum = data.reduce((n, s) => n + s.amount, 0)
  const share = (n: number) => percent(100 * n / sum)
  const pieData = data.map(slice => ({ ...slice, opacity: selected && slice.id !== selected ? 0.28 : 1,
    cursor: slice.id === null ? "default" : "pointer" }))
  return (
    <Card className="min-w-0 flex-col">
      <CardHeader className="items-center pb-0 text-center">
        <CardTitle>분류별 지출</CardTitle>
        <CardDescription>{rangeText(overview.period)}</CardDescription>
      </CardHeader>
      <CardContent className="flex-1 pb-0">
        {!top ? <EmptyChart /> : <>
          <ChartContainer config={{ amount: { label: "지출 금액" } }} className="mx-auto aspect-square h-[210px] w-full max-w-[210px]" aria-label="대분류별 지출 비중">
            <PieChart accessibilityLayer>
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel formatter={(value, name) =>
                <TooltipValue label={String(name)} value={won(Number(value))} />} />} />
              <Pie data={pieData} dataKey="amount" nameKey="name" innerRadius="66%" outerRadius="97%" stroke="var(--card)" strokeWidth={3}
                isAnimationActive={false} onClick={(_, index) => { const id = data[index].id; if (id !== null) onSelect(id) }}>
                <Label content={({ viewBox }) => {
                  if (!viewBox || !("cx" in viewBox) || !("cy" in viewBox)) return null
                  return <text aria-label={total + " 총 지출"} x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle" className="pointer-events-none">
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) - 5} className="fill-foreground font-bold tabular-nums" fontSize={Math.min(22, 180 / center.length)}>{center}</tspan>
                    <tspan x={viewBox.cx} y={(viewBox.cy ?? 0) + 17} className="fill-muted-foreground text-xs">총 지출</tspan>
                  </text>
                }} />
              </Pie>
            </PieChart>
          </ChartContainer>
          <ul className="mx-auto mt-3 grid max-w-md gap-0.5 text-sm">
            {data.map(slice => {
              const content = <><span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: slice.fill, opacity: selected && slice.id !== selected ? 0.35 : 1 }} />
                <span className="min-w-0 flex-1 truncate text-left">{slice.name}</span>
                <span className="tabular-nums">{won(slice.amount)}</span><span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{share(slice.amount)}</span></>
              const classes = "flex w-full items-center gap-2 rounded-md px-2 py-1"
              return <li key={slice.id ?? "remainder"}>{slice.id === null ? <div className={classes}>{content}</div> :
                <button type="button" aria-pressed={selected === slice.id} onClick={() => { if (slice.id !== null) onSelect(slice.id) }}
                  className={classes + " hover:bg-muted aria-pressed:bg-muted aria-pressed:font-medium"}>{content}</button>}</li>
            })}
          </ul>
        </>}
      </CardContent>
      {top && <CardFooter className="flex-col gap-2 text-center text-sm">
        <div className="leading-none font-medium">가장 많이 쓴 분류 · {top.name} ({share(top.amount)})</div>
        <div className="leading-relaxed text-muted-foreground">분류를 누르면 해당 거래를 볼 수 있어요.</div>
      </CardFooter>}
    </Card>
  )
}

