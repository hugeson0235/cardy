import { useLayoutEffect, useRef, useState } from "react"
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"
import { money, netTotal } from "../format.js"

const colors = ["#2563eb", "#6366f1", "#059669", "#d97706", "#8b5cf6", "#e11d48", "#64748b"]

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
  const positive = entries.filter(({ value }) => value > 0)
  const refunds = entries.filter(({ value }) => value < 0)
  const total = positive.reduce((sum, { value }) => sum + value, 0)

  return (
    <section className="panel" aria-labelledby="categories-title">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 className="section-title min-w-0 break-words" id="categories-title">{title}</h2>
        {showingMinors && (
          <button ref={backButton} type="button" className="button min-h-8 px-2.5 py-1 text-xs" onClick={() => {
            focusAfterNavigation.current = { majorId: selectedMajorId }
            setSelectedMajorId(undefined)
          }}>
            ← 전체
          </button>
        )}
      </div>
      {positive.length ? (
        <>
          <div className="relative mx-auto mt-1 h-44 w-full max-w-[240px]">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 240, height: 176 }}>
              <PieChart accessibilityLayer key={level}>
                <Pie data={positive} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="91%"
                  paddingAngle={positive.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}
                  className={showingMinors ? undefined : "cursor-pointer"}
                  onClick={showingMinors ? undefined : ({ payload }) => setSelectedMajorId(payload.key)}>
                  {positive.map(({ key }, index) => <Cell key={key ?? "unclassified"} fill={colors[index % colors.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => money(value, currency)}
                  contentStyle={{ borderRadius: 10, borderColor: "#e5e7eb", fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
              <p className="text-[11px] font-medium text-muted">합계</p>
              <p className="mt-1 text-sm font-extrabold">{money(total, currency)}</p>
            </div>
          </div>
          <ul className="mt-2 max-h-36 space-y-0.5 overflow-y-auto pr-1 text-xs" aria-label={`${level}별 지출 범례`}>
            {positive.map(({ key, name, value }, index) => {
              const Row = showingMinors ? "div" : "button"
              return (
                <li key={key ?? "unclassified"}>
                  <Row className={`flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-left ${showingMinors ? "" : "cursor-pointer transition-colors hover:bg-surface focus-visible:-outline-offset-2"}`}
                    type={showingMinors ? undefined : "button"}
                    ref={showingMinors ? undefined : (button) => {
                      if (button) legendButtons.current.set(key, button)
                      else legendButtons.current.delete(key)
                    }}
                    onClick={showingMinors ? undefined : (event) => {
                      // Keyboard and assistive technology clicks have no click count.
                      if (event.detail === 0) focusAfterNavigation.current = "back"
                      setSelectedMajorId(key)
                    }}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
                    <span className="min-w-0 flex-1 break-words text-muted">{name}</span>
                    <span className="font-bold">{money(value, currency)}</span>
                    <span className="w-9 text-right text-muted">
                      {value / total < 0.01 ? "<1%" : `${Math.round(value / total * 100)}%`}
                    </span>
                  </Row>
                </li>
              )
            })}
          </ul>
        </>
      ) : <p className="grid min-h-[185px] place-items-center text-center text-sm text-muted">표시할 {level} 순지출이 없어요.</p>}
      {refunds.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="text-xs font-semibold">환불 순액</h3>
          <ul className="mt-2 space-y-1.5 text-xs">
            {refunds.map(({ key, name, value }) => (
              <li className="flex justify-between gap-2" key={key ?? "unclassified"}>
                <span className="text-muted">{name}</span><span className="font-semibold">{money(value, currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
