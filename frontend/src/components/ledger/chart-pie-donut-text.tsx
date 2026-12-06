import { Label, Pie, PieChart } from "recharts"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { primaryTotal } from "@/lib/format"
import type { Category, DashboardResponse } from "@/lib/api"
import { EmptyChart, TooltipValue } from "./chart-content"
import { percent, rangeText, won, type Filters } from "./ledger-data"

const majorChartToken: Record<string, string> = {
  food: "var(--chart-1)",
  shopping: "var(--chart-2)",
  transport: "var(--chart-3)",
  utilities: "var(--chart-4)",
  leisure: "var(--chart-5)",
  health: "var(--chart-6)",
  finance: "var(--chart-7)",
  education: "var(--chart-8)",
  giving: "var(--chart-9)",
  housing: "var(--chart-10)",
  other: "var(--chart-11)",
  unclassified: "var(--chart-12)",
}

function sliceFill(id: string, index: number, major?: Category) {
  if (!major) return majorChartToken[id] ?? `var(--chart-${(index % 10) + 1})`
  return id === "unspecified" ? "var(--chart-12)" : `var(--chart-${(index % 10) + 1})`
}

function breakdown(overview: DashboardResponse, categories: Category[], major?: Category) {
  const amounts = new Map<string, number>()
  for (const category of overview.categories) {
    if (major && category.major_id !== major.id) continue
    const id = major ? category.minor_id ?? "unspecified" : category.major_id ?? "unclassified"
    amounts.set(id, (amounts.get(id) ?? 0) + primaryTotal(category.totals).net_minor)
  }
  const names = major ? major.minors : categories
  const data = [...amounts].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1])
    .map(([id, amount], index) => ({
      id, amount, name: names.find(category => category.id === id)?.name ?? (major ? "소분류 없음" : "미분류"),
      fill: sliceFill(id, index, major),
    }))
  return { data, net: [...amounts.values()].reduce((sum, amount) => sum + amount, 0) }
}

export function ChartPieDonutText({ overview, categories, filters, change }: {
  overview: DashboardResponse; categories: Category[]; filters: Filters; change: (patch: Partial<Filters>) => void
}) {
  const major = categories.find(category => category.id === filters.major)
  const selected = major ? filters.minor : filters.major
  const onSelect = (id: string) => change({ [major ? "minor" : "major"]: selected === id ? "" : id })
  const { data, net } = breakdown(overview, categories, major)
  const title = major ? major.name + " · 소분류별 지출" : "분류별 지출"
  const top = data[0]
  const total = won(net)
  const center = total.length > 12
    ? new Intl.NumberFormat("ko-KR", { style: "currency", currency: "KRW", notation: "compact", maximumFractionDigits: 1 }).format(net)
    : total
  const sum = data.reduce((n, s) => n + s.amount, 0)
  const share = (n: number) => percent(100 * n / sum)
  const pieData = data.map(slice => ({ ...slice, opacity: selected && slice.id !== selected ? 0.28 : 1, cursor: "pointer" }))
  return (
    <Card className="min-w-0 flex-col">
      <CardHeader className="items-center pb-0 text-center">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{rangeText(overview.period)}</CardDescription>
        {major && <CardAction><Button size="sm" variant="outline" onClick={() => change({ major: "" })}>전체 분류</Button></CardAction>}
      </CardHeader>
      <CardContent className="flex-1 pb-0">
        {!top ? <EmptyChart message={major ? "이 대분류에 표시할 지출이 없어요" : undefined} /> : <>
          <ChartContainer config={{ amount: { label: "지출 금액" } }} className="mx-auto aspect-square h-[210px] w-full max-w-[210px]" aria-label={major ? title : "대분류별 지출 비중"}>
            <PieChart accessibilityLayer>
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel formatter={(value, name) =>
                <TooltipValue label={String(name)} value={won(Number(value))} />} />} />
              <Pie data={pieData} dataKey="amount" nameKey="name" innerRadius="66%" outerRadius="97%" startAngle={90} endAngle={-270}
                minAngle={3} stroke="var(--card)" strokeWidth={data.length > 1 ? 2 : 0}
                isAnimationActive={false} onClick={(_, index) => onSelect(data[index].id)}>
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
            {data.map(slice => (
              <li key={slice.id}>
                <button type="button" aria-pressed={selected === slice.id} onClick={() => onSelect(slice.id)}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1 hover:bg-muted aria-pressed:bg-muted aria-pressed:font-medium">
                  <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: slice.fill, opacity: selected && slice.id !== selected ? 0.35 : 1 }} />
                  <span className="min-w-0 flex-1 truncate text-left">{slice.name}</span>
                  <span className="tabular-nums">{won(slice.amount)}</span>
                  <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">{share(slice.amount)}</span>
                </button>
              </li>
            ))}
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

