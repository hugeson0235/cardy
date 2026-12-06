import { useState, type FormEvent } from "react"
import { ExternalLink, Info } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { connectCards, registerCards, type Card, type CardsOverview } from "@/lib/api"
import { errorText, FormError, Viewer } from "./management-layout"

export function ConnectDrawer({ data, initialIssuer, reload, onClose }: {
  data: CardsOverview; initialIssuer?: string; reload: () => Promise<void>; onClose: () => void
}) {
  const [issuer, setIssuer] = useState(initialIssuer ?? "")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [cards, setCards] = useState<Card[] | null>(null)
  const [selected, setSelected] = useState<number[]>([])
  const [pending, setPending] = useState<"connect" | "register" | null>(null)
  const busy = pending !== null
  const [error, setError] = useState("")
  const company = data.issuers.find((item) => item.code === issuer)
  async function connect(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setPending("connect")
    setError("")
    setPassword("")
    try {
      const result = await connectCards({ issuer, username: username.trim(), password })
      setCards(result.cards)
      setSelected(result.cards.filter((card) => card.available && !card.registered).map((card) => card.id))
      toast.success(company?.name + " 계정을 연결했어요")
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      await reload()
      setPending(null)
    }
  }

  async function register(event: FormEvent) {
    event.preventDefault()
    if (busy || !selected.length) return
    setPending("register")
    setError("")
    try {
      const { synced_count } = await registerCards(selected)
      toast.success("카드 " + selected.length + "장을 등록하고 거래 " + synced_count.toLocaleString("ko-KR") + "건을 가져왔어요")
      await reload()
      onClose()
    } catch (failure) {
      setError(errorText(failure))
      await reload()
    } finally {
      setPending(null)
    }
  }
  return <Viewer title={cards ? "등록할 카드 선택" : "카드사 연결"} description={cards ? company?.name + "에서 가져올 카드를 선택해 주세요." : "카드사 홈페이지 아이디로 연결해요"} busy={busy} onClose={onClose}>
    {cards === null ? <form autoComplete="off" onSubmit={connect}><FieldGroup>
      {(data.mode === "mock" || data.mode === "sandbox") && <Alert><Info /><AlertDescription>{data.mode === "mock"
        ? "모의 모드예요. 아이디와 비밀번호에 각각 demo를 입력하면 예시 카드가 나와요."
        : "CODEF 테스트 환경이에요. 테스트용 카드사 계정으로 연결해 주세요."}</AlertDescription></Alert>}
      <Field>
        <FieldLabel htmlFor="card-site-issuer">카드사</FieldLabel>
        <Select value={issuer} onValueChange={setIssuer} required disabled={busy}>
          <SelectTrigger id="card-site-issuer" className="w-full"><SelectValue placeholder="카드사 선택" /></SelectTrigger>
          <SelectContent>{data.issuers.map((item) => {
            const connection = data.connections.find((link) => link.issuer === item.code)
            return <SelectItem key={item.code} value={item.code} disabled={connection?.disconnect_pending}>
              {item.name}{connection?.disconnect_pending ? " · 연결 해제 진행 중" : connection ? " · 연결됨" : ""}
            </SelectItem>
          })}</SelectContent>
        </Select>
        {company && <FieldDescription>{company.help_note}{" "}
          {company.help_url && <a href={company.help_url} target="_blank" rel="noopener noreferrer">카드사 홈페이지 <ExternalLink className="inline size-3" /></a>}
        </FieldDescription>}
      </Field>
      <Field><FieldLabel htmlFor="card-site-id">아이디</FieldLabel>
        <Input id="card-site-id" name="card-site-id" autoComplete="off" required maxLength={512} value={username} onChange={(e) => setUsername(e.target.value)} disabled={busy} />
      </Field>
      <Field><FieldLabel htmlFor="card-site-secret">비밀번호</FieldLabel>
        <Input id="card-site-secret" name="card-site-secret" type="password" autoComplete="new-password" required maxLength={1024} value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
      </Field>
      <FormError message={error} />
      <Field><Button type="submit" disabled={busy || !issuer || !username.trim() || !password}>{busy && <Spinner />}연결하기</Button></Field>
    </FieldGroup></form> : <form onSubmit={register}><FieldGroup>
      <div className="flex flex-col gap-2">
        {cards.map((card) => <FieldLabel key={card.id} htmlFor={"select-card-" + card.id}>
          <Field orientation="horizontal" className="items-start">
            <Checkbox id={"select-card-" + card.id} disabled={busy || !card.available || card.registered} checked={card.registered || selected.includes(card.id)}
              onCheckedChange={(value) => setSelected((ids) => value ? [...ids, card.id] : ids.filter((id) => id !== card.id))} />
            <FieldContent><span className="font-medium">{card.label}</span>
              <FieldDescription>{card.masked_number}{!card.available ? " · 카드사에서 조회할 수 없어요" : card.registered ? " · 이미 등록된 카드예요" : ""}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>)}
        {!cards.length && <FieldDescription>이 계정에서 조회할 수 있는 카드가 없어요.</FieldDescription>}
      </div>
      <FormError message={error} />
      <Field><Button disabled={busy || !selected.length}>{pending === "register" && <Spinner />}선택한 카드 등록</Button>
        {pending === "register" && <FieldDescription role="status">카드 내역을 가져오는 중이에요. 실제 카드사는 몇 분 걸릴 수 있어요.</FieldDescription>}
      </Field>
    </FieldGroup></form>}
  </Viewer>
}
