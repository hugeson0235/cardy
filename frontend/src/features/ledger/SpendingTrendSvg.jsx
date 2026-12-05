import { memo, useEffect, useId, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { dateLabel, majorAmount, money } from "../../core/client.js"
import { buildSpendingTrend } from "../../core/spending-trend.js"
import { cn } from "../../ui/cn.js"

const compactNumber = new Intl.NumberFormat("ko-KR", { notation: "compact", maximumFractionDigits: 1 })
const decimalNumber = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 4 })
const PERIODS = [
  { key: "current", label: "이번 기간", color: "#0F3D5E" },
  { key: "previous", label: "지난 기간", color: "#94A3B8" },
]

function axisTicks(minimum, maximum) {
  const spread = maximum - minimum
  if (!spread) return [0]
  const spacing = spread * 0.19
  const ticks = [0, ...[minimum, maximum].filter((value) => Math.abs(value) >= spacing)]
  const target = spread / 4
  const unit = Math.max(1, 10 ** Math.floor(Math.log10(target)))
  const rawStep = [unit, 2 * unit, 2.5 * unit, 5 * unit, 10 * unit].find((value) => value >= target) ?? 10 * unit
  const step = Math.max(1, Math.ceil(rawStep))
  for (let next = Math.ceil(minimum / step) * step; next < maximum && ticks.length < 4; next += step) {
    if (ticks.every((tick) => Math.abs(tick - next) >= spacing)) ticks.push(next)
  }
  return ticks.sort((first, last) => first - last)
}

function buildLinePath(points, key, xAt, yAt) {
  const coords = []
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]?.[key]
    if (!point) break
    coords.push({ x: xAt(index), y: yAt(point.cumulative) })
  }
  if (!coords.length) return { linePath: "", areaPath: "", count: 0 }
  const linePath = coords
    .map((coord, index) => `${index === 0 ? "M" : "L"}${coord.x.toFixed(1)},${coord.y.toFixed(1)}`)
    .join(" ")
  const zeroY = yAt(0).toFixed(1)
  const areaPath =
    coords.length >= 2
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${zeroY} L${coords[0].x.toFixed(1)},${zeroY} Z`
      : ""
  return { linePath, areaPath, count: coords.length }
}

const TrendValuesTable = memo(function TrendValuesTable({ points, hasPrevious, currency }) {
  return (
    <details className="group border-t border-border pt-2">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 py-1 text-[13px] font-medium text-ink-secondary hover:text-ink">
        <span>전체 날짜 표</span>
        <ChevronDown
          size={14}
          strokeWidth={1.85}
          aria-hidden="true"
          className="transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180"
        />
      </summary>
      <div className="mt-2 max-h-64 overflow-x-auto overflow-y-auto rounded-[var(--radius-control)] border border-border">
        <table className="w-full table-fixed border-collapse text-[13px]">
          <caption className="sr-only">기준 통화 {currency}로 본 일별 누적 순결제액</caption>
          <thead className="bg-subtle text-ink-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-semibold">이번 기간</th>
              {hasPrevious && <th scope="col" className="px-3 py-2 text-left font-semibold">지난 기간</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-surface">
            {points.map(({ current, previous }) => (
              <tr key={current?.date || previous.date}>
                {(hasPrevious ? [current, previous] : [current]).map((point, column) => (
                  <td key={column} className="px-3 py-2 align-top break-words">
                    {point ? (
                      <>
                        <span className="block text-[13px] text-ink-tertiary">{dateLabel(point.date)}</span>
                        <strong className="tabular-nums font-semibold text-ink">
                          {money(point.cumulative, currency)}
                        </strong>
                      </>
                    ) : (
                      <span className="text-ink-tertiary">—</span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
})

/**
 * Vector SVG daily cumulative spending chart with pointer scrubbing, range slider, and data table.
 */
export function SpendingTrendSvg({ data, currency, onDrill }) {
  const headingId = useId()
  const detailsId = useId()
  const containerRef = useRef(null)
  const activePointerRef = useRef(null)
  const [containerWidth, setContainerWidth] = useState(520)
  const [cursor, setCursor] = useState(null)
  const [expandedScope, setExpandedScope] = useState(null)

  const points = useMemo(() => buildSpendingTrend(data, currency), [data, currency])
  const available = points.length > 0
  const hasPrevious = Boolean(points[0]?.previous)
  const scope = `${data?.period?.from || ""}/${data?.period?.to || ""}/${currency}`
  const expanded = expandedScope === scope
  const latest = Math.max(0, points.findLastIndex((point) => point.current))
  const active = cursor?.scope === scope ? Math.min(cursor.day, points.length - 1) : latest
  const selection = points[active]

  useEffect(() => {
    const element = containerRef.current
    if (!element || typeof ResizeObserver === "undefined") return undefined
    const observer = new ResizeObserver(([entry]) => {
      const nextWidth = Math.round(entry.contentRect.width)
      if (nextWidth > 0) {
        setContainerWidth((prev) => (prev === nextWidth ? prev : nextWidth))
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [available])

  const width = Math.max(240, containerWidth)
  const height = width < 380 ? 142 : 162

  const chart = useMemo(() => {
    if (!available) return null
    const values = points
      .flatMap(({ current, previous }) => [current?.cumulative, previous?.cumulative])
      .filter(Number.isFinite)
    const minimum = Math.min(0, ...values)
    const maximum = Math.max(0, ...values)
    const ticks = axisTicks(minimum, maximum).map((value) => {
      const amount = majorAmount(value, currency)
      return {
        value,
        label: (Math.abs(amount) < 10_000 ? decimalNumber : compactNumber).format(amount),
      }
    })
    const maxLabelLength = Math.max(1, ...ticks.map((tick) => tick.label.length))
    const left = Math.max(40, Math.min(92, Math.round(maxLabelLength * 8.5 + 14)))
    const right = width - 10
    const top = 12
    const bottom = height - 28
    const spread = maximum - minimum
    const padding = spread ? spread * 0.14 : 1
    const plotWidth = Math.max(1, right - left)
    const xAt = (index) => left + plotWidth * (points.length <= 1 ? 0.5 : index / (points.length - 1))
    const yAt = (value) => top + ((bottom - top) * (maximum + padding - value)) / (spread + padding * 2)

    const lastCurrent = points.findLastIndex(({ current }) => current)
    const lastLabeled = lastCurrent === -1 ? points.length - 1 : lastCurrent
    const divisions = width < 345 ? 2 : 3
    const baseTicks = Array.from(
      new Set(Array.from({ length: divisions + 1 }, (_, index) => Math.round((lastLabeled * index) / divisions))),
    )
    const activeX = xAt(active)
    const dayLabels = new Map()
    for (const dayIndex of baseTicks) {
      if (expanded && dayIndex !== active && Math.abs(xAt(dayIndex) - activeX) < 34) {
        continue
      }
      dayLabels.set(dayIndex, { index: dayIndex, active: expanded && dayIndex === active })
    }
    if (expanded && selection) {
      dayLabels.set(active, { index: active, active: true })
    }

    const xTicks = [...dayLabels.values()]
      .sort((a, b) => a.index - b.index)
      .map((item) => {
        const date = (points[item.index]?.current ?? points[item.index]?.previous)?.date
        return {
          ...item,
          x: xAt(item.index),
          label: date ? `${Number(date.slice(-2))}일` : "",
          anchor:
            points.length <= 1
              ? "middle"
              : item.index === 0
                ? "start"
                : item.index === points.length - 1 || item.index === lastLabeled
                  ? "end"
                  : "middle",
        }
      })

    return {
      left,
      right,
      top,
      bottom,
      plotWidth,
      ticks: ticks.map((tick) => ({ ...tick, y: yAt(tick.value) })),
      xTicks,
      xAt,
      yAt,
      previousSeries: buildLinePath(points, "previous", xAt, yAt),
      currentSeries: buildLinePath(points, "current", xAt, yAt),
    }
  }, [available, points, currency, width, height, active, expanded, selection])

  function select(day) {
    if (day !== active) setCursor({ scope, day })
  }

  function selectFromClientX(element, clientX) {
    if (!chart) return
    const bounds = element.getBoundingClientRect()
    const scaledX = ((clientX - bounds.left) / Math.max(1, bounds.width)) * width
    const position = (scaledX - chart.left) / chart.plotWidth
    select(Math.max(0, Math.min(points.length - 1, Math.round(position * (points.length - 1)))))
    setExpandedScope(scope)
  }

  const selectedPoints = selection ? PERIODS.filter(({ key }) => selection[key]) : []
  const sliderValue = selectedPoints
    .map(({ key, label }) => `${label} ${dateLabel(selection[key].date)} 누적 ${money(selection[key].cumulative, currency)}`)
    .join(", ")
  const displayPeriods = PERIODS.filter(({ key }) => points[0]?.[key])

  return (
    <section className="grid min-w-0 content-start gap-2" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-sm font-semibold text-ink">
          지출 추이
        </h3>
        {available && (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-secondary whitespace-nowrap"
            role="group"
            aria-label={`${currency} 누적 순결제액 비교 기간`}
          >
            {displayPeriods.map(({ key, label, color }) => (
              <span key={key} data-series={key} className="inline-flex items-center gap-1.5">
                <i
                  aria-hidden="true"
                  className="inline-block w-3.5 border-t-2"
                  style={{ borderColor: color, borderTopStyle: key === "previous" ? "dashed" : "solid" }}
                />
                <span className="sr-only">{label} </span>
                <span>{Number(points[0][key].date.slice(5, 7))}월</span>
              </span>
            ))}
            {currency !== "KRW" && <span className="text-ink-tertiary">{currency}</span>}
          </div>
        )}
      </div>

      {available && chart ? (
        <>
          <div ref={containerRef} className="w-full min-w-0">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              width="100%"
              height={height}
              aria-hidden="true"
              className="block w-full cursor-crosshair select-none touch-pan-y overflow-visible"
              onClick={(event) => selectFromClientX(event.currentTarget, event.clientX)}
              onPointerDown={(event) => {
                if (event.pointerType === "mouse" && event.button !== 0) return
                activePointerRef.current = event.pointerId
                event.currentTarget.setPointerCapture?.(event.pointerId)
                selectFromClientX(event.currentTarget, event.clientX)
              }}
              onPointerMove={(event) => {
                if (activePointerRef.current !== event.pointerId) return
                selectFromClientX(event.currentTarget, event.clientX)
              }}
              onPointerUp={(event) => {
                if (activePointerRef.current !== event.pointerId) return
                activePointerRef.current = null
                if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId)
                }
              }}
              onPointerCancel={(event) => {
                if (activePointerRef.current === event.pointerId) {
                  activePointerRef.current = null
                }
              }}
            >
              {chart.ticks.map((tick) => (
                <g key={tick.value}>
                  <line
                    x1={chart.left}
                    y1={tick.y}
                    x2={chart.right}
                    y2={tick.y}
                    stroke={tick.value === 0 ? "#CBD3DF" : "#EAEEF4"}
                    strokeWidth={1}
                  />
                  <text
                    x={chart.left - 8}
                    y={tick.y}
                    textAnchor="end"
                    dominantBaseline="central"
                    fill="#526074"
                    fontSize={13}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {tick.label}
                  </text>
                </g>
              ))}

              {chart.xTicks.map((tick) => (
                <text
                  key={tick.index}
                  x={tick.x}
                  y={height - 8}
                  textAnchor={tick.anchor}
                  fill={tick.active ? "#0F3D5E" : "#526074"}
                  fontSize={13}
                  fontWeight={tick.active ? 600 : 400}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {tick.label}
                </text>
              ))}

              {expanded && (
                <line
                  x1={chart.xAt(active)}
                  y1={chart.top}
                  x2={chart.xAt(active)}
                  y2={chart.bottom}
                  stroke="#CBD3DF"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
              )}

              {chart.currentSeries.areaPath && (
                <path d={chart.currentSeries.areaPath} fill="rgba(15, 61, 94, 0.055)" />
              )}

              {chart.previousSeries.linePath && (
                <path
                  d={chart.previousSeries.linePath}
                  fill="none"
                  stroke="#94A3B8"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {chart.currentSeries.linePath && (
                <path
                  d={chart.currentSeries.linePath}
                  fill="none"
                  stroke="#0F3D5E"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {PERIODS.toReversed().map(({ key, color }) => {
                const index = expanded ? active : points[1]?.[key] ? null : 0
                const point = index === null ? null : points[index]?.[key]
                if (!point) return null
                return (
                  <circle
                    key={key}
                    cx={chart.xAt(index)}
                    cy={chart.yAt(point.cumulative)}
                    r={key === "current" ? 4.2 : 3.2}
                    fill="#FFFFFF"
                    stroke={color}
                    strokeWidth={2}
                  />
                )
              })}
            </svg>
          </div>

          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpandedScope(expanded ? null : scope)}
            className="inline-flex min-h-[34px] w-fit items-center gap-1 rounded-[var(--radius-pill)] px-1 text-[13px] font-semibold text-accent transition-[background-color,color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-hover"
          >
            <span>날짜별 금액</span>
            <ChevronDown
              size={14}
              strokeWidth={1.85}
              aria-hidden="true"
              className={cn(
                "transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
                expanded && "rotate-180",
              )}
            />
          </button>

          <div id={detailsId} hidden={!expanded} className="grid gap-3 pt-1">
            {expanded && (
              <>
                {points.length > 1 && (
                  <input
                    type="range"
                    min={1}
                    max={points.length}
                    value={active + 1}
                    aria-label="누적 순결제액 조회 날짜"
                    aria-valuetext={sliderValue}
                    onChange={(event) => select(Number(event.target.value) - 1)}
                    className="h-7 w-full min-w-0 cursor-pointer accent-accent"
                  />
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                  {selectedPoints.map(({ key, label }) => {
                    const point = selection[key]
                    const labelDate = dateLabel(point.date)
                    const cumulative = money(point.cumulative, currency)
                    const daily = point.count ? `당일 ${money(point.net, currency)}` : "당일 거래 없음"
                    return (
                      <button
                        key={key}
                        type="button"
                        data-series={key}
                        aria-label={`${label} ${labelDate} 누적 ${cumulative}, ${daily}, 거래 보기`}
                        onClick={() => onDrill({ day: point.date, currency }, { targetMonth: point.date.slice(0, 7) })}
                        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5 rounded-[var(--radius-control)] border border-border bg-subtle/60 px-3 py-2.5 text-left transition-[background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-border-strong hover:bg-hover"
                      >
                        <span className="col-span-full text-[13px] text-ink-secondary">{labelDate}까지 누적</span>
                        <strong className="tabular-nums text-[15px] font-semibold text-ink break-words">
                          {cumulative}
                        </strong>
                        <ChevronRight size={15} strokeWidth={1.85} className="text-ink-tertiary" aria-hidden="true" />
                        <span className="col-span-full tabular-nums text-[13px] text-ink-tertiary">{daily}</span>
                      </button>
                    )
                  })}
                </div>
                <TrendValuesTable points={points} hasPrevious={hasPrevious} currency={currency} />
              </>
            )}
          </div>
        </>
      ) : (
        <p className="text-[13px] text-ink-tertiary">선택한 월에 표시할 기간이 없어요.</p>
      )}
    </section>
  )
}
