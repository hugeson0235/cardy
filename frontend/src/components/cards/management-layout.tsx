import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { AlertCircle, MoreVertical } from "lucide-react"
import { ApiError, dataChangedEvent } from "@/lib/api"
import { useIsMobile } from "@/hooks/use-mobile"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { PageError } from "@/components/page-error"
import { Spinner } from "@/components/ui/spinner"

export function errorText(error: unknown) {
  return error instanceof ApiError ? error.detail : "요청을 처리하지 못했어요. 다시 시도해 주세요."
}

export function useResource<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<Error | null>(null)
  const version = useRef(0)
  const reload = useCallback(async () => {
    const current = ++version.current
    try {
      const result = await load()
      if (version.current === current) {
        setData(result)
        setError(null)
      }
    } catch (failure) {
      if (version.current === current) setError(failure instanceof Error ? failure : new Error(errorText(failure)))
    }
  }, [load])
  useEffect(() => {
    void reload()
    window.addEventListener(dataChangedEvent, reload)
    return () => {
      version.current++
      window.removeEventListener(dataChangedEvent, reload)
    }
  }, [reload])
  return { data, error, reload }
}

export function PageBody({ children }: { children: ReactNode }) {
  return <div className="flex min-w-0 flex-1 flex-col">
    <div className="@container/main flex min-w-0 flex-1 flex-col">
      <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">{children}</div>
    </div>
  </div>
}

export interface Summary {
  label: string
  value: ReactNode
  badge: ReactNode
  caption: ReactNode
  detail: ReactNode
}

export function SectionCards({ cards }: { cards: Summary[] }) {
  const columns = cards.length === 3 ? "@5xl/main:grid-cols-3" : "@5xl/main:grid-cols-4"
  return <div className={"grid grid-cols-1 gap-4 px-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs lg:px-6 @xl/main:grid-cols-2 dark:*:data-[slot=card]:bg-card " + columns}>
    {cards.map(({ label, value, badge, caption, detail }) => <Card key={label} className="@container/card min-w-0">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="col-span-2 min-w-0 break-words text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">{value}</CardTitle>
        <CardAction className="row-span-1"><Badge variant="outline">{badge}</Badge></CardAction>
      </CardHeader>
      <CardFooter className="mt-auto flex-col items-start gap-1.5 text-sm">
        <div className="max-w-full break-words font-medium">{caption}</div>
        <div className="max-w-full break-words text-muted-foreground">{detail}</div>
      </CardFooter>
    </Card>)}
  </div>
}

export function FormError({ message }: { message: string }) {
  return message ? <Alert variant="destructive"><AlertCircle /><AlertDescription>{message}</AlertDescription></Alert> : null
}

export function LoadError({ error, retry }: { error: Error; retry: () => void }) {
  return <PageError message={errorText(error)} retry={retry} />
}

export function EmptyList({ title, children }: { title: string; children?: ReactNode }) {
  return <Empty><EmptyHeader><EmptyTitle>{title}</EmptyTitle></EmptyHeader>
    {children && <div className="flex flex-wrap justify-center gap-2">{children}</div>}
  </Empty>
}

// These controlled overlays can open from a toolbar or a transient row menu.
function useReturnFocus() {
  const [opener] = useState(() => {
    const active = document.activeElement
    const triggerId = active?.closest('[role="menu"]')?.getAttribute("aria-labelledby")
    return triggerId ? document.getElementById(triggerId) : active
  })
  return (event: Event) => {
    if (opener instanceof HTMLElement && opener.isConnected) {
      event.preventDefault()
      opener.focus({ preventScroll: true })
    }
  }
}

export function Viewer({ title, description, children, busy = false, onClose }: {
  title: string; description: string; children: ReactNode; busy?: boolean; onClose: () => void
}) {
  const mobile = useIsMobile()
  const restoreFocus = useReturnFocus()
  return <Drawer open direction={mobile ? "bottom" : "right"} dismissible={!busy} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
    <DrawerContent onCloseAutoFocus={restoreFocus}>
      <DrawerHeader className="gap-1"><DrawerTitle className="break-words">{title}</DrawerTitle><DrawerDescription className="break-words">{description}</DrawerDescription></DrawerHeader>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-1 text-sm">{children}</div>
      <DrawerFooter><DrawerClose asChild><Button variant="outline" disabled={busy}>닫기</Button></DrawerClose></DrawerFooter>
    </DrawerContent>
  </Drawer>
}

export function DetailList({ items }: { items: [string, ReactNode][] }) {
  return <dl className="divide-y border-y">{items.map(([label, value]) =>
    <div className="flex items-baseline justify-between gap-4 py-3" key={label}>
      <dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 break-all text-right font-medium tabular-nums">{value}</dd>
    </div>)}</dl>
}

export function RowMenu({ label, busy, children }: { label: string; busy?: boolean; children: ReactNode }) {
  return <DropdownMenu><DropdownMenuTrigger asChild>
    <Button aria-label={label + " 작업"} variant="ghost" size="icon" className="size-8 text-muted-foreground" disabled={busy}>{busy ? <Spinner /> : <MoreVertical />}</Button>
  </DropdownMenuTrigger><DropdownMenuContent align="end">{children}</DropdownMenuContent></DropdownMenu>
}

export function Confirm({ title, description, action, busy, loading = false, destructive = true, onCancel, onConfirm }: {
  title: string; description: string; action: string; busy: boolean; loading?: boolean; destructive?: boolean; onCancel: () => void; onConfirm: () => void
}) {
  const restoreFocus = useReturnFocus()
  return <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onCancel() }}>
    <AlertDialogContent onCloseAutoFocus={restoreFocus}>
      <AlertDialogHeader><AlertDialogTitle className="break-words">{title}</AlertDialogTitle><AlertDialogDescription className="break-words">{description}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel disabled={busy}>취소</AlertDialogCancel>
        <AlertDialogAction variant={destructive ? "destructive" : "default"} disabled={busy || loading} onClick={(event) => { event.preventDefault(); onConfirm() }}>
          {(busy || loading) && <Spinner />}{action}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

