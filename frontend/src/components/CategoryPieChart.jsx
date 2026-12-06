import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts"
import { money, netTotal } from "../format.js"

const colors = ["#2563eb", "#6366f1", "#059669", "#d97706", "#8b5cf6", "#e11d48", "#64748b"]

export default function CategoryPieChart({ totals, categories, currency }) {
  const byMajor = new Map()
  for (const entry of totals) {
    const key = entry.major_id
    byMajor.set(key, (byMajor.get(key) ?? 0) + netTotal(entry.totals, currency))
  }
  const entries = Array.from(byMajor, ([key, value]) => ({
    key,
    name: categories.find(({ id }) => id === key)?.name ?? (key ? "기타" : "미분류"),
    value,
  })).sort((a, b) => b.value - a.value)
  const positive = entries.filter(({ value }) => value > 0)
  const refunds = entries.filter(({ value }) => value < 0)
  const total = positive.reduce((sum, { value }) => sum + value, 0)

  return (
    <section className="panel" aria-labelledby="categories-title">
      <h2 className="section-title" id="categories-title">대분류별 지출</h2>
      <p className="section-note">순지출이 있는 대분류의 비중이에요.</p>
      {positive.length ? (
        <>
          <div className="relative mx-auto mt-1 h-44 w-full max-w-[240px]">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 240, height: 176 }}>
              <PieChart accessibilityLayer>
                <Pie data={positive} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="91%"
                  paddingAngle={positive.length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
                  {positive.map(({ key }, index) => <Cell key={key ?? "unclassified"} fill={colors[index % colors.length]} />)}
                </Pie>
                <Tooltip formatter={(value) => money(value, currency)}
                  contentStyle={{ borderRadius: 10, borderColor: "#e5e7eb", fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
              <p className="text-[11px] font-medium text-muted">양수 순지출 합계</p>
              <p className="mt-1 text-sm font-extrabold">{money(total, currency)}</p>
            </div>
          </div>
          <ul className="mt-2 max-h-36 space-y-2 overflow-y-auto pr-1 text-xs" aria-label="대분류별 지출 범례">
            {positive.map(({ key, name, value }, index) => (
              <li className="flex min-w-0 items-center gap-2" key={key ?? "unclassified"}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[index % colors.length] }} />
                <span className="min-w-0 flex-1 break-words text-muted">{name}</span>
                <span className="font-bold">{money(value, currency)}</span>
                <span className="w-9 text-right text-muted">
                  {value / total < 0.01 ? "<1%" : `${Math.round(value / total * 100)}%`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : <p className="grid min-h-[185px] place-items-center text-center text-sm text-muted">표시할 대분류 순지출이 없어요.</p>}
      {refunds.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="text-xs font-semibold">지출보다 환불이 많은 대분류</h3>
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
