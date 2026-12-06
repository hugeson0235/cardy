import { useCallback, useRef, useState, type FormEvent } from "react"
import { Copy, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Spinner } from "@/components/ui/spinner"
import { Confirm, errorText, FormError, useResource, Viewer } from "@/components/cards/management-layout"
import { createGroup, getGroup, issueInviteCode, joinGroup, leaveGroup, type Group, type Role } from "@/lib/api"
import { navigate } from "@/lib/router"
import { useGroups } from "@/hooks/use-groups"

const sharingNotice = "그룹에 참여하면 지금까지 가져온 거래와 앞으로의 거래를 포함해 내 카드 거래가 모든 구성원에게 공유돼요."

export function RoleBadge({ role }: { role: Role }) {
  return <Badge variant={role === "owner" ? "outline" : "secondary"}>{role === "owner" ? "소유자" : "구성원"}</Badge>
}

export function GroupForm({ kind, onClose }: { kind: "create" | "join"; onClose: () => void }) {
  const { refresh } = useGroups()
  const [value, setValue] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState(false)
  const joining = kind === "join"
  async function save() {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      const result = joining ? await joinGroup(value) : await createGroup(value.trim())
      const { group } = result
      if ("already_member" in result && result.already_member) toast.info("이미 참여 중인 그룹이에요")
      else toast.success(group.name + (joining ? " 그룹에 참여했어요" : " 그룹을 만들었어요"))
      await refresh().catch((failure) => toast.error(errorText(failure)))
      onClose()
      navigate("/groups/" + group.id + (joining ? "/ledger" : ""))
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (joining) setConfirm(true)
    else void save()
  }
  return <Viewer title={joining ? "초대 코드로 참여" : "그룹 만들기"} description={joining ? "소유자에게 받은 초대 코드를 입력해 주세요." : "함께 가계부를 볼 그룹의 이름을 정해 주세요."} busy={busy} onClose={onClose}>
    <form onSubmit={submit}><FieldGroup>
      <Field>
        <FieldLabel htmlFor="group-form-value">{joining ? "초대 코드" : "그룹 이름"}</FieldLabel>
        <Input id="group-form-value" autoComplete="off" autoCapitalize={joining ? "characters" : "none"} spellCheck={false}
          placeholder={joining ? "ABCD-2345" : "우리 집"} className={joining ? "font-mono tracking-wide" : undefined}
          required maxLength={joining ? undefined : 100} value={value} disabled={busy}
          onChange={(event) => setValue(joining ? event.target.value.toUpperCase() : event.target.value)} />
        <FieldDescription>{joining ? "대소문자, 공백, 하이픈은 구분하지 않아요." : "1자 이상 100자 이하로 입력해 주세요."}</FieldDescription>
      </Field>
      {joining && <Alert><TriangleAlert /><AlertDescription>{sharingNotice}</AlertDescription></Alert>}
      <FormError message={error} />
      <Field><Button type="submit" disabled={busy || !value.trim()}>{busy && <Spinner />}{joining ? "참여하기" : "그룹 만들기"}</Button></Field>
    </FieldGroup></form>
    {confirm && <Confirm title="그룹에 참여할까요?" description={sharingNotice} action="참여하기" destructive={false} busy={busy} onCancel={() => setConfirm(false)} onConfirm={() => void save()} />}
  </Viewer>
}

export function LeaveDialog({ group, onClose, onLeft }: { group: Group; onClose: () => void; onLeft?: () => Promise<void> }) {
  const { refresh } = useGroups()
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => getGroup(group.id), [group.id])
  const { data, error, reload } = useResource(load)
  const description = error ? errorText(error) : !data ? "현재 구성원을 확인하고 있어요."
    : data.members.length === 1 ? "마지막 구성원이 나가면 그룹이 삭제돼요. 내 가계부의 거래는 그대로 남아요."
    : data.group.role === "owner" ? "가장 먼저 참여한 구성원이 소유자가 되고 현재 초대 코드는 폐기돼요. 내 거래는 더 이상 이 그룹에 공유되지 않아요."
    : "내 카드 거래는 더 이상 이 그룹의 구성원에게 공유되지 않아요."
  async function leave() {
    if (busy) return
    setBusy(true)
    try {
      await leaveGroup(group.id)
      toast.success(group.name + " 그룹에서 나왔어요")
      await refresh().catch((failure) => toast.error(errorText(failure)))
      await onLeft?.()
      onClose()
      navigate("/groups")
    } catch (failure) {
      toast.error(errorText(failure))
    } finally {
      setBusy(false)
    }
  }
  return <Confirm title={group.name + " 그룹에서 나갈까요?"} description={description} action={error ? "다시 시도" : "그룹 나가기"}
    busy={busy} loading={!data && !error} destructive={!error} onCancel={onClose} onConfirm={error ? reload : leave} />
}

export function InviteDrawer({ groupId, code, reload, onClose }: { groupId: number; code: string | null; reload: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [confirm, setConfirm] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    if (!code) return
    try {
      await navigator.clipboard.writeText(code)
      toast.success("초대 코드를 복사했어요")
    } catch {
      input.current?.focus()
      input.current?.select()
      toast.info("초대 코드를 선택했어요. 복사해 주세요.")
    }
  }
  async function issue() {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await issueInviteCode(groupId)
      toast.success("초대 코드를 만들었어요")
      await reload()
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  return <Viewer title="초대 코드" description="함께할 사람에게 이 그룹의 코드를 알려 주세요." busy={busy} onClose={onClose}>
    <form onSubmit={(event) => { event.preventDefault(); if (code) setConfirm(true); else void issue() }}>
      <FieldGroup><Field>
        <FieldLabel htmlFor="group-invite">현재 초대 코드</FieldLabel>
        <InputGroup>
          <InputGroupInput id="group-invite" ref={input} readOnly className="font-mono tracking-widest" value={code ?? ""} placeholder="아직 코드가 없어요" />
          {code && <InputGroupAddon align="inline-end"><InputGroupButton size="icon-sm" aria-label="초대 코드 복사" disabled={busy} onClick={() => void copy()}><Copy /></InputGroupButton></InputGroupAddon>}
        </InputGroup>
        <FieldDescription>이 코드로 참여한 사람의 지난 카드 거래와 앞으로의 거래가 모든 구성원에게 공유돼요.</FieldDescription>
      </Field>
      <FormError message={error} />
      <Field><Button type="submit" disabled={busy}>{busy && <Spinner />}{code ? "새 코드 만들기" : "초대 코드 만들기"}</Button></Field>
      </FieldGroup>
    </form>
    {confirm && <Confirm title="새 초대 코드를 만들까요?" description="현재 초대 코드는 즉시 사용할 수 없게 돼요. 새 코드로 다시 초대해 주세요." action="새 코드 만들기" busy={busy} onCancel={() => setConfirm(false)} onConfirm={() => void issue()} />}
  </Viewer>
}
