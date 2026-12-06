import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { compactMoney, money, spendingTrend } from "../format.js"

const currentColor = "#2563eb"
const previousColor = "#94a3b8"

export default function SpendingLineChart({ dashboard, currency }) {
  const series = spendingTrend(dashboard, currency)
  const hasSpending = series.some(({ current, previous }) => current || previous)

  return (
    <section className="panel" aria-labelledby="trend-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="section-title" id="trend-title">누적 지출</h2>
          <p className="section-note">날짜별 순지출 합계의 흐름을 비교해요.</p>
        </div>
        <span className="tag">{currency === "KRW" ? "원화" : currency}</span>
      </div>
      {hasSpending ? (
        <div className="mt-5 h-[218px] min-w-0">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 400, height: 218 }}>
            <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="#e5e7eb" strokeDasharray="3 4" />
              <XAxis dataKey="day" tickFormatter={(day) => `${day}일`} axisLine={false} tickLine={false}
                tick={{ fill: "#606a7a", fontSize: 11 }} tickMargin={9} minTickGap={16} />
              <YAxis tickFormatter={(value) => compactMoney(value, currency)} tickCount={5}
                axisLine={false} tickLine={false} tick={{ fill: "#606a7a", fontSize: 11 }} width={68} />
              <Tooltip labelFormatter={(day) => `${day}일`} formatter={(value) => money(value, currency)}
                contentStyle={{ borderRadius: 10, borderColor: "#e5e7eb", fontSize: 12 }} />
              <Line type="linear" dataKey="previous" name="지난달" stroke={previousColor}
                strokeWidth={2} strokeDasharray="5 4" dot={series.filter((point) => point.previous !== null).length === 1}
                isAnimationActive={false} />
              <Line type="linear" dataKey="current" name="선택한 달" stroke={currentColor}
                strokeWidth={2.75} dot={series.filter((point) => point.current !== null).length === 1}
                isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : <p className="grid min-h-[230px] place-items-center text-sm text-muted">표시할 누적 지출이 없어요.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs font-medium text-muted">
        <span className="flex items-center gap-2"><span className="w-4 border-t-2 border-accent" /> 선택한 달</span>
        <span className="flex items-center gap-2"><span className="w-4 border-t-2 border-dashed border-slate-400" /> 지난달</span>
      </div>
    </section>
  )
}
