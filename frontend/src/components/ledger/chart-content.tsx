import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"

export function EmptyChart() {
  return <Empty className="min-h-[250px]"><EmptyHeader><EmptyTitle className="text-sm text-muted-foreground">이 달에는 거래가 없어요</EmptyTitle></EmptyHeader></Empty>
}

export function TooltipValue({ label, value }: { label: string; value: string }) {
  return <div className="flex w-full items-baseline justify-between gap-4"><span className="text-muted-foreground">{label}</span><strong className="font-medium tabular-nums">{value}</strong></div>
}

