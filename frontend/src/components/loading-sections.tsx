import { Skeleton } from "@/components/ui/skeleton"

export function LoadingSections({ count = 4 }: { count?: number }) {
  return <div role="status" className="space-y-6 px-4 lg:px-6">
    <span className="sr-only">불러오는 중</span>
    <div className={"grid gap-4 @xl/main:grid-cols-2 " + (count === 3 ? "@5xl/main:grid-cols-3" : "@5xl/main:grid-cols-4")}>
      {Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-44 rounded-xl" />)}
    </div>
    <Skeleton className="h-10 w-40" /><Skeleton className="h-44 w-full" />
  </div>
}
