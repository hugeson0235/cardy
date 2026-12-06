import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

function LoadingCard({ height }: { height: string }) {
  return <Card><CardHeader><Skeleton className="h-4 w-24" /><Skeleton className="h-5 w-36" /></CardHeader>
    <CardContent><Skeleton className={height + " w-full"} /></CardContent></Card>
}

export function LedgerSkeleton() {
  return <div role="status" className="flex flex-col gap-4 px-4 md:gap-6 lg:px-6">
    <span className="sr-only">가계부를 불러오는 중</span>
    <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-2 @xl/main:@max-5xl/main:*:first:col-span-2 @5xl/main:grid-cols-3">
      {Array.from({ length: 3 }, (_, i) => <LoadingCard key={i} height="h-7" />)}
    </div>
    <LoadingCard height="h-[250px]" />
    <div className="grid gap-4 @5xl/main:grid-cols-2"><LoadingCard height="h-[250px]" /><LoadingCard height="h-[250px]" /></div>
    <div className="grid gap-2"><Skeleton className="h-9 w-44" />{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
  </div>
}

