import { useLayoutEffect, useRef, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { Pie, PieChart } from "recharts"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { money, netTotal } from "../format.js"

const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]

export default function CategoryPieChart({ totals, categories, currency }) {
  const [selectedMajorId, setSelectedMajorId] = useState(undefined)
  const backButton = useRef(null)
  const legendButtons = useRef(new Map())
  const focusAfterNavigation = useRef(null)
  const showingMinors = selectedMajorId !== undefined && totals.some((entry) =>
    entry.major_id === selectedMajorId && entry.totals.some((total) => total.currency === currency),
  )
  if (selectedMajorId !== undefined && !showingMinors) setSelectedMajorId(undefined)

  useLayoutEffect(() => {
    const target = focusAfterNavigation.current
    focusAfterNavigation.current = null
    if (target === "back") backButton.current?.focus()
    else if (target) legendButtons.current.get(target.majorId)?.focus()
  })

  const major = showingMinors ? categories.find(({ id }) => id === selectedMajorId) : undefined
  const catalog = showingMinors ? (major?.minors ?? []) : categories
  const unclassifiedName = showingMinors ? "소분류 없음" : "미분류"
  const title = showingMinors ? (major?.name ?? (selectedMajorId ? "기타" : "미분류")) : "대분류별 지출"
  const level = showingMinors ? "소분류" : "대분류"
  const grouped = new Map()
  for (const entry of totals) {
    if (showingMinors && entry.major_id !== selectedMajorId) continue
    const key = showingMinors ? entry.minor_id : entry.major_id
    grouped.set(key, (grouped.get(key) ?? 0) + netTotal(entry.totals, currency))
  }
  const entries = Array.from(grouped, ([key, value]) => ({
    key,
    name: catalog.find(({ id }) => id === key)?.name ?? (key ? "기타" : unclassifiedName),
    value,
  })).sort((a, b) => b.value - a.value)
  const positive = entries.filter(({ value }) => value > 0).map((entry, index) => ({
    ...entry,
    fill: colors[index % colors.length],
  }))
  const refunds = entries.filter(({ value }) => value < 0)
  const total = positive.reduce((sum, { value }) => sum + value, 0)
  const chartConfig = Object.fromEntries(positive.map(({ name, fill }, index) => [
    `category-${index}`, { label: name, color: fill },
  ]))

  function renderRow({ key, name, value, fill }) {
    const content = (
      <>
        {fill && <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: fill }} />}
        <span className="min-w-0 flex-1 break-words text-muted-foreground">{name}</span>
        <span className={value < 0 ? "font-medium text-emerald-800 dark:text-emerald-300" : "font-medium"}>{money(value, currency)}</span>
        {fill && (
          <span className="w-9 shrink-0 text-right text-muted-foreground">
            {value / total < 0.01 ? "<1%" : `${Math.round(value / total * 100)}%`}
          </span>
        )}
      </>
    )
    return (
      <li key={key ?? "uncategorized"}>
        {showingMinors ? (
          <div className="flex min-w-0 items-center gap-2 px-2 py-1.5">{content}</div>
        ) : (
          <Button variant="ghost" size="sm"
            className="h-auto w-full min-w-0 justify-start gap-2 px-2 py-1.5 text-left text-xs whitespace-normal"
            ref={(button) => {
              if (button) legendButtons.current.set(key, button)
              else legendButtons.current.delete(key)
            }}
            onClick={(event) => {
              // Keyboard and assistive technology clicks have no click count.
              if (event.detail === 0) focusAfterNavigation.current = "back"
              setSelectedMajorId(key)
            }}>
            {content}
          </Button>
        )}
      </li>
    )
  }

  return (
    <Card className="min-w-0 gap-4 py-5" aria-labelledby="categories-title">
      <CardHeader className="flex min-h-[22px] items-center justify-between gap-3 px-4 sm:px-6">
        <CardTitle><h2 id="categories-title" className="break-words">{title}</h2></CardTitle>
        {showingMinors && (
          <Button ref={backButton} type="button" variant="ghost" size="sm" onClick={() => {
            focusAfterNavigation.current = { majorId: selectedMajorId }
            setSelectedMajorId(undefined)
          }}>
            <ArrowLeft aria-hidden="true" /> 전체
          </Button>
        )}
      </CardHeader>
      <CardContent className="px-4 sm:px-6">
        {positive.length ? (
          <>
            <div className="relative mx-auto h-40 max-w-64">
              <ChartContainer config={chartConfig} className="aspect-auto h-full w-full">
                <PieChart accessibilityLayer key={level}>
                  <Pie data={positive} dataKey="value" nameKey="name" innerRadius="65%" outerRadius="96%"
                    paddingAngle={positive.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}
                    onClick={showingMinors ? undefined : ({ payload }) => setSelectedMajorId(payload.key)}
                    className={showingMinors ? undefined : "cursor-pointer"} />
                  <ChartTooltip cursor={false} content={
                    <ChartTooltipContent
                      hideLabel
                      formatter={(value, name, item) => (
                        <>
                          <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: item.payload.fill }} />
                          <span className="text-muted-foreground">{name}</span>
                          <span className="ml-auto pl-3 font-medium tabular-nums">{money(value, currency)}</span>
                        </>
                      )}
                    />
                  } />
                </PieChart>
              </ChartContainer>
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <p className="text-[11px] text-muted-foreground">합계</p>
                <p className="mt-1 text-sm font-semibold tabular-nums">{money(total, currency)}</p>
              </div>
            </div>
            <ul className="mt-2 max-h-28 space-y-0.5 overflow-y-auto p-1 text-xs tabular-nums"
              aria-label={`${level}별 지출 범례`}>
              {positive.map(renderRow)}
            </ul>
          </>
        ) : <p className="grid min-h-40 place-items-center text-center text-sm text-muted-foreground">표시할 {level} 순지출이 없어요.</p>}
        {refunds.length > 0 && (
          <div className="mt-3 border-t pt-3">
            <h3 className="text-xs font-semibold">환불 순액</h3>
            <ul className="mt-1 space-y-0.5 text-xs tabular-nums">
              {refunds.map(renderRow)}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
