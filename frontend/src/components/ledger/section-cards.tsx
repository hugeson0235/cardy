import type { ReactNode } from "react"
import { IconTrendingDown, IconTrendingUp } from "@tabler/icons-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import type { DashboardResponse } from "@/lib/api"
import { primaryTotal } from "@/lib/format"
import { isGroup, number, percent, rangeText, won } from "./ledger-data"

function Metric({ label, value, badge, footer, detail }: {
  label: string; value: string; badge?: ReactNode; footer: string; detail: string
}) {
  return (
    <Card className="@container/card min-w-0 justify-between">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="col-span-full truncate text-2xl font-semibold tabular-nums @[280px]/card:text-3xl" title={value}>{value}</CardTitle>
        {badge && <CardAction className="row-span-1"><Badge variant="outline" className="tabular-nums">{badge}</Badge></CardAction>}
      </CardHeader>
      <CardFooter className="flex-col items-start gap-1.5 text-sm">
        <div className="font-medium break-keep">{footer}</div>
        <div className="text-muted-foreground">{detail}</div>
      </CardFooter>
    </Card>
  )
}

export function SectionCards({ overview }: { overview: DashboardResponse }) {
  const total = primaryTotal(overview.totals)
  const previous = primaryTotal(overview.previous_totals)
  const currentMonth = overview.month === overview.today.slice(0, 7)
  const difference = total.net_minor - previous.net_minor
  const TrendIcon = difference < 0 ? IconTrendingDown : IconTrendingUp
  const comparison = currentMonth ? "지난달 같은 기간" : "지난달"
  const days = overview.period.from && overview.period.to
    ? (Date.parse(overview.period.to) - Date.parse(overview.period.from)) / 86_400_000 + 1 : 0
  const members = isGroup(overview) ? overview.members : null
  const top = members?.reduce<(typeof members)[number] | undefined>((best, member) =>
    !best || primaryTotal(member.totals).net_minor > primaryTotal(best.totals).net_minor ? member : best, undefined)
  const memberTotal = primaryTotal(top?.totals ?? []).net_minor
  return (
    <div className="grid grid-cols-1 gap-4 px-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs lg:px-6 @xl/main:grid-cols-2 @5xl/main:grid-cols-4 dark:*:data-[slot=card]:bg-card">
      <Metric label={currentMonth ? "이번 달 지출" : Number(overview.month.slice(5)) + "월 지출"} value={won(total.net_minor)}
        badge={previous.net_minor !== 0 && <><TrendIcon />{difference > 0 && "+"}{percent(100 * difference / Math.abs(previous.net_minor))}</>}
        footer={difference === 0 ? comparison + "과 지출이 같아요" : comparison + "보다 " + won(Math.abs(difference)) + (difference > 0 ? " 더 썼어요" : " 덜 썼어요")}
        detail={"비교 기간 " + rangeText(overview.comparison_period)} />
      <Metric label={currentMonth ? "지난달 같은 기간" : "지난달 전체"} value={won(previous.net_minor)}
        footer={rangeText(overview.comparison_period)} detail={"거래 " + number(previous.count) + "건"} />
      <Metric label="거래 건수" value={number(total.count) + "건"} footer={rangeText(overview.period)}
        detail={"금액을 추정한 거래 " + number(total.estimated_count) + "건"} />
      {members
        ? <Metric label="가장 많이 쓴 구성원" value={top?.name || "—"}
            badge={total.net_minor > 0 && percent(100 * memberTotal / total.net_minor)}
            footer={won(memberTotal)} detail={`구성원 ${number(members.length)}명`} />
        : <Metric label="하루 평균" value={won(days ? Math.round(total.net_minor / days) : 0)}
            footer={days + "일 기준"} detail={rangeText(overview.period)} />}
    </div>
  )
}

