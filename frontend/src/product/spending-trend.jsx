import { memo, useEffect, useId, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { dateLabel, majorAmount, money } from "./client"
import { buildSpendingTrend } from "./spending-trend.js"
import "./spending-trend.css"

const compactNumber = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 })
const decimalNumber = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 4 })
const periods = [
  { key: "current", label: "이번 기간", color: "#285ad9" },
  { key: "previous", label: "지난 기간", color: "#7185a1" },
]

function axisTicks(minimum, maximum) {
  const spread = maximum - minimum
  if (!spread) return [0]
  const spacing = spread * .19
  const ticks = [0, ...[minimum, maximum].filter((value) => Math.abs(value) >= spacing)]
  const target = spread / 4
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(target)))
  const step = Math.ceil([unit, 2 * unit, 2.5 * unit, 5 * unit, 10 * unit].find((value) => value >= target))
  for (let next = Math.ceil(minimum / step) * step; next < maximum && ticks.length < 4; next += step) {
    if (ticks.every((tick) => Math.abs(tick - next) >= spacing)) ticks.push(next)
  }
  return ticks.sort((first, last) => first - last)
}

function drawChart(canvas, size, points, active, currency) {
  const { width, height } = size
  const ctx = canvas.getContext("2d")
  if (!ctx || !width || !height) return null

  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.font = "11px system-ui, sans-serif"
  ctx.lineJoin = "round"

  const values = points.flatMap(({ current, previous }) => [current?.cumulative, previous?.cumulative]).filter(Number.isFinite)
  const minimum = Math.min(0, ...values)
  const maximum = Math.max(0, ...values)
  const ticks = axisTicks(minimum, maximum).map((value) => {
    const amount = majorAmount(value, currency)
    return { value, label: (Math.abs(amount) < 10_000 ? decimalNumber : compactNumber).format(amount) }
  })
  const left = Math.ceil(Math.max(...ticks.map(({ label }) => ctx.measureText(label).width))) + 13
  const right = width - 7
  const top = 7
  const bottom = height - 24
  const spread = maximum - minimum
  const padding = spread ? spread * .14 : 1
  const plotWidth = Math.max(1, right - left)
  const x = (index) => left + plotWidth * (points.length === 1 ? .5 : index / (points.length - 1))
  const y = (value) => top + (bottom - top) * (maximum + padding - value) / (spread + padding * 2)

  ctx.textAlign = "right"
  ctx.textBaseline = "middle"
  for (const { value, label } of ticks) {
    ctx.beginPath()
    ctx.strokeStyle = value === 0 ? "#c3cfdf" : "#e7edf5"
    ctx.moveTo(left, y(value))
    ctx.lineTo(right, y(value))
    ctx.stroke()
    ctx.fillStyle = "#5c6d86"
    ctx.fillText(label, left - 7, y(value))
  }

  const lastCurrent = points.findLastIndex(({ current }) => current)
  const lastLabeled = lastCurrent === -1 ? points.length - 1 : lastCurrent
  const divisions = width < 345 ? 2 : 3
  const dayTicks = new Set(Array.from({ length: divisions + 1 }, (_, index) => Math.round(lastLabeled * index / divisions)))
  for (const day of dayTicks) {
    ctx.textAlign = dayTicks.size === 1 ? "center" : day === 0 ? "left" : day === lastLabeled ? "right" : "center"
    const date = (points[day].current ?? points[day].previous).date
    ctx.fillText(`${Number(date.slice(-2))}일`, x(day), height - 10)
  }

  if (active !== null) {
    ctx.beginPath()
    ctx.strokeStyle = "#a4b6d6"
    ctx.setLineDash([3, 4])
    ctx.moveTo(x(active), top)
    ctx.lineTo(x(active), bottom)
    ctx.stroke()
  }

  for (const { key, color } of periods.toReversed()) {
    ctx.beginPath()
    ctx.setLineDash(key === "previous" ? [5, 4] : [])
    ctx.lineWidth = key === "current" ? 2.5 : 2
    ctx.strokeStyle = color
    for (const [index, row] of points.entries()) {
      const point = row[key]
      if (!point) break
      if (index === 0) ctx.moveTo(x(index), y(point.cumulative))
      else ctx.lineTo(x(index), y(point.cumulative))
    }
    ctx.stroke()

    const index = active ?? (points[1]?.[key] ? null : 0)
    const point = points[index]?.[key]
    if (!point) continue
    ctx.beginPath()
    ctx.setLineDash([])
    ctx.lineWidth = 1.5
    ctx.arc(x(index), y(point.cumulative), key === "current" ? 4 : 3, 0, Math.PI * 2)
    ctx.fillStyle = "#fff"
    ctx.fill()
    ctx.stroke()
  }
  return { left, plotWidth }
}

const TrendValuesTable = memo(function TrendValuesTable({ points, hasPrevious, currency }) {
  return <details className="trend-values">
    <summary>전체 날짜 표</summary>
    <table>
      <caption className="ledger-sr-only">기준 통화 {currency}로 본 일별 누적 순결제액</caption>
      <thead><tr><th scope="col">이번 기간</th>{hasPrevious && <th scope="col">지난 기간</th>}</tr></thead>
      <tbody>{points.map(({ current, previous }) => <tr key={current?.date || previous.date}>
        {(hasPrevious ? [current, previous] : [current]).map((point, column) => <td key={column}>{point
          ? <><span>{dateLabel(point.date)}</span><strong>{money(point.cumulative, currency)}</strong></> : "—"}</td>)}
      </tr>)}</tbody>
    </table>
  </details>
})

export function SpendingTrend({ data, currency, onDrill }) {
  const headingId = useId()
  const detailsId = useId()
  const canvas = useRef(null)
  const plot = useRef(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [cursor, setCursor] = useState(null)
  const [expandedScope, setExpandedScope] = useState(null)
  const points = useMemo(() => buildSpendingTrend(data, currency), [data, currency])
  const available = points.length > 0
  const hasPrevious = Boolean(points[0]?.previous)
  const scope = `${data.period.from}/${data.period.to}/${currency}`
  const expanded = expandedScope === scope
  const latest = Math.max(0, points.findLastIndex((point) => point.current))
  const active = cursor?.scope === scope ? Math.min(cursor.day, points.length - 1) : latest
  const selection = points[active]

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [available])

  useEffect(() => {
    if (canvas.current && selection) plot.current = drawChart(canvas.current, size, points, expanded ? active : null, currency)
  }, [size, points, active, selection, currency, expanded])

  function select(day) {
    if (day !== active) setCursor({ scope, day })
  }

  function selectOnChart(event) {
    const bounds = event.currentTarget.getBoundingClientRect()
    const offset = event.clientX - bounds.left
    const position = (offset - (plot.current?.left ?? 0)) / (plot.current?.plotWidth ?? bounds.width)
    select(Math.max(0, Math.min(points.length - 1, Math.round(position * (points.length - 1)))))
    setExpandedScope(scope)
  }

  const selectedPoints = selection ? periods.filter(({ key }) => selection[key]) : []
  const sliderValue = selectedPoints.map(({ key, label }) => `${label} ${dateLabel(selection[key].date)} 누적 ${money(selection[key].cumulative, currency)}`).join(", ")
  const displayPeriods = periods.filter(({ key }) => points[0]?.[key])

  return <section className="trend" aria-labelledby={headingId}>
    <div className="trend-head">
      <h3 id={headingId}>지출 추이</h3>
      {available && <div className="trend-legend" role="group" aria-label={`${currency} 누적 순결제액 비교 기간`}>
        {displayPeriods.map(({ key, label, color }) => <span key={key} data-series={key}><i style={{ color }} aria-hidden="true" /><span className="ledger-sr-only">{label} </span>{Number(points[0][key].date.slice(5, 7))}월</span>)}
        {currency !== "KRW" && <span>{currency}</span>}
      </div>}
    </div>
    {available ? <>
      <canvas ref={canvas} className="trend-chart" aria-hidden="true" onClick={selectOnChart}
        onPointerMove={(event) => { if (expanded && event.pointerType === "mouse" && event.buttons === 1) selectOnChart(event) }} />
      <button type="button" className="trend-toggle" aria-expanded={expanded} aria-controls={detailsId}
        onClick={() => setExpandedScope(expanded ? null : scope)}>
        날짜별 금액 <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id={detailsId} hidden={!expanded} className="trend-detail">{expanded && <>
        {points.length > 1 && <input className="trend-slider" type="range" min="1" max={points.length} value={active + 1}
          aria-label="누적 순결제액 조회 날짜" aria-valuetext={sliderValue} onChange={(event) => select(Number(event.target.value) - 1)} />}
        <div className="trend-selection">{selectedPoints.map(({ key, label }) => {
          const point = selection[key]
          const labelDate = dateLabel(point.date)
          const cumulative = money(point.cumulative, currency)
          const daily = point.count ? `당일 ${money(point.net, currency)}` : "당일 거래 없음"
          return <button key={key} type="button" data-series={key} aria-label={`${label} ${labelDate} 누적 ${cumulative}, ${daily}, 거래 보기`}
            onClick={() => onDrill({ day: point.date, currency }, { targetMonth: point.date.slice(0, 7) })}>
            <span>{labelDate}까지 누적</span><strong>{cumulative}</strong>
            <small>{daily}</small><ChevronRight size={15} aria-hidden="true" />
          </button>
        })}</div>
        <TrendValuesTable points={points} hasPrevious={hasPrevious} currency={currency} />
      </>}</div>
    </> : <p className="trend-empty">선택한 월에 표시할 기간이 없어요.</p>}
  </section>
}
