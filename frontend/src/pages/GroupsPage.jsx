import { useEffect, useRef, useState } from "react"
import { ArrowRight, BookOpen, CircleAlert, CircleCheck, Clipboard, KeyRound, LogOut, Plus, Trash2, Users } from "lucide-react"
import ConfirmDialog from "@/components/ConfirmDialog.jsx"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { createGroup, getGroup, issueInvite, joinGroup, leaveGroup, removeMember } from "../api.js"

function GroupFeedback({ error, notice }) {
  if (!error && !notice) return null

  return (
    <div className="space-y-2">
      {error && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden="true" />
          <AlertDescription className="[overflow-wrap:anywhere]">{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert role="status">
          <CircleCheck aria-hidden="true" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}

function GroupDetail({ groupId, userId, onGroupsChange }) {
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [attempt, setAttempt] = useState(0)
  const requestInFlight = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    getGroup(groupId, controller.signal).then(setDetail).catch((error) => {
      if (!controller.signal.aborted) setError(error.message)
    })
    return () => controller.abort()
  }, [groupId, attempt])

  async function run(action, mutate, update) {
    if (requestInFlight.current) return
    requestInFlight.current = true
    setBusy(action)
    setError("")
    setNotice("")
    try {
      update(await mutate())
    } catch (error) {
      setError(error.message)
    } finally {
      requestInFlight.current = false
      setBusy("")
    }
  }

  if (!detail) {
    return (
      <Card>
        <CardContent className="space-y-3">
          {error ? (
            <>
              <GroupFeedback error={error} />
              <Button type="button" variant="outline" onClick={() => {
                setError("")
                setAttempt((value) => value + 1)
              }}>
                다시 불러오기
              </Button>
            </>
          ) : <p className="text-sm text-muted-foreground" role="status">그룹 정보를 불러오고 있어요.</p>}
        </CardContent>
      </Card>
    )
  }

  const { group, members } = detail
  const owner = group.role === "owner"

  function issueCode() {
    run("invite", () => issueInvite(group.id), ({ invite_code }) => {
      setDetail({ ...detail, group: { ...group, invite_code } })
      setNotice("초대 코드를 발급했어요.")
    })
  }

  function copyCode() {
    run("copy", async () => {
      if (!navigator.clipboard) throw new Error("초대 코드를 직접 선택해서 복사해 주세요.")
      try {
        await navigator.clipboard.writeText(group.invite_code)
      } catch {
        throw new Error("초대 코드를 직접 선택해서 복사해 주세요.")
      }
    }, () => setNotice("초대 코드를 복사했어요."))
  }

  function remove(member) {
    run(`remove-${member.id}`, () => removeMember(group.id, member.id), () => {
      setDetail({ group: { ...group, invite_code: null }, members: members.filter(({ id }) => id !== member.id) })
      onGroupsChange()
      setNotice("구성원을 내보냈어요.")
    })
  }

  function leave() {
    run("leave", () => leaveGroup(group.id), () => {
      onGroupsChange()
      if (window.location.hash === `#groups/${group.id}`) window.location.hash = "groups"
    })
  }

  return (
    <Card className="min-w-0" role="region" aria-labelledby="group-detail-title">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-36 space-y-1.5">
          <CardTitle className="text-lg leading-snug [overflow-wrap:anywhere]">
            <h2 id="group-detail-title">{group.name}</h2>
          </CardTitle>
          <CardDescription>구성원 {members.length}명</CardDescription>
        </div>
        <Button asChild>
          <a href={`#group/${group.id}`}>
            <BookOpen aria-hidden="true" /> 그룹 가계부 보기
          </a>
        </Button>
      </CardHeader>

      <CardContent className="space-y-5">
        <GroupFeedback error={error} notice={notice} />
        {owner && (
          <section className="space-y-3 rounded-lg border bg-muted/40 p-3.5" aria-labelledby="invite-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold" id="invite-heading">
                <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" /> 초대 코드
              </h3>
              {group.invite_code ? (
                <ConfirmDialog
                  trigger={(
                    <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)}>
                      {busy === "invite" ? "발급 중…" : "초대 코드 재발급"}
                    </Button>
                  )}
                  title="초대 코드를 재발급할까요?"
                  description="새 코드를 발급하면 기존 코드를 쓸 수 없어요."
                  confirmLabel="재발급"
                  onConfirm={issueCode}
                />
              ) : (
                <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={issueCode}>
                  {busy === "invite" ? "발급 중…" : "초대 코드 발급"}
                </Button>
              )}
            </div>
            {group.invite_code && (
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 max-w-full rounded-md border bg-background px-3 py-1.5 text-sm font-semibold tracking-widest [overflow-wrap:anywhere]">
                  {group.invite_code}
                </code>
                <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={copyCode}>
                  <Clipboard aria-hidden="true" /> 복사
                </Button>
              </div>
            )}
          </section>
        )}

        <section className="space-y-2" aria-labelledby="group-members-heading">
          <h3 className="text-sm font-semibold" id="group-members-heading">구성원</h3>
          <ul className="divide-y divide-border">
            {members.map((member) => (
              <li className="flex items-center gap-3 py-3 first:pt-1 last:pb-0" key={member.id}>
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
                  aria-hidden="true">
                  {Array.from(member.name)[0]}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="text-sm font-medium [overflow-wrap:anywhere]">{member.name}</p>
                    {member.role === "owner" && <Badge variant="secondary">그룹장</Badge>}
                    {member.id === userId && <Badge variant="outline">나</Badge>}
                  </div>
                  {member.email && <p className="truncate text-xs text-muted-foreground" title={member.email}>{member.email}</p>}
                </div>
                {owner && member.id !== userId && (
                  <ConfirmDialog
                    trigger={(
                      <Button type="button" variant="outline" size="sm" disabled={Boolean(busy)}
                        aria-label={`${member.name} 내보내기`}>
                        <Trash2 aria-hidden="true" />
                        {busy === `remove-${member.id}` ? "내보내는 중…" : "내보내기"}
                      </Button>
                    )}
                    title={`${member.name} 님을 내보낼까요?`}
                    description="기존 초대 코드도 함께 만료돼요."
                    confirmLabel="내보내기"
                    onConfirm={() => remove(member)}
                    destructive
                  />
                )}
              </li>
            ))}
          </ul>
        </section>

        <Separator />
        <ConfirmDialog
          trigger={(
            <Button type="button" variant="outline" disabled={Boolean(busy)} className="text-destructive hover:text-destructive">
              <LogOut aria-hidden="true" /> {busy === "leave" ? "나가는 중…" : "그룹 나가기"}
            </Button>
          )}
          title={`${group.name} 그룹에서 나갈까요?`}
          description="그룹과의 거래 공유가 종료돼요."
          confirmLabel="그룹 나가기"
          onConfirm={leave}
          destructive
        />
      </CardContent>
    </Card>
  )
}

export default function GroupsPage({ groupId, groups, groupsLoading, groupsError, userId, onGroupsChange }) {
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const requestInFlight = useRef(false)

  async function submit(event, joining) {
    event.preventDefault()
    if (requestInFlight.current) return
    const form = event.currentTarget
    const value = String(new FormData(form).get("value")).trim()
    if (!value) {
      setError(joining ? "초대 코드를 입력해 주세요." : "그룹 이름을 입력해 주세요.")
      return
    }
    requestInFlight.current = true
    setBusy(joining ? "join" : "create")
    setError("")
    setNotice("")
    try {
      const { group, already_member } = joining ? await joinGroup(value) : await createGroup(value)
      onGroupsChange()
      window.location.hash = `groups/${group.id}`
      setNotice(already_member ? "이미 참여한 그룹이에요." : joining ? "그룹에 참여했어요." : "그룹을 만들었어요.")
      form.reset()
    } catch (error) {
      setError(error.message)
    } finally {
      requestInFlight.current = false
      setBusy("")
    }
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">그룹 관리 및 참여</h1>
      <GroupFeedback error={error} notice={notice} />

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle><h2>그룹 만들기</h2></CardTitle>
          </CardHeader>
          <CardContent>
            <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={(event) => submit(event, false)}>
              <Input name="value" aria-label="그룹 이름" placeholder="그룹 이름" maxLength={100} required />
              <Button type="submit" disabled={Boolean(busy)}>
                <Plus aria-hidden="true" /> {busy === "create" ? "만드는 중…" : "그룹 만들기"}
              </Button>
            </form>
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle><h2>초대 코드로 참여</h2></CardTitle>
          </CardHeader>
          <CardContent>
            <form className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]" onSubmit={(event) => submit(event, true)}>
              <Input name="value" className="uppercase" aria-label="초대 코드" placeholder="초대 코드"
                maxLength={32} autoCapitalize="characters" spellCheck={false} required />
              <Button type="submit" disabled={Boolean(busy)}>
                <ArrowRight aria-hidden="true" /> {busy === "join" ? "참여 중…" : "그룹 참여"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(12rem,0.7fr)_minmax(0,1.3fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="size-4 text-muted-foreground" aria-hidden="true" />
              <h2>내 그룹</h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {groupsError && (
              <>
                <GroupFeedback error={groupsError} />
                <Button type="button" variant="outline" size="sm" onClick={onGroupsChange}>
                  다시 불러오기
                </Button>
              </>
            )}
            {groups.length > 0 && (
              <ul className="space-y-1">
                {groups.map((group) => (
                  <li key={group.id}>
                    <Button asChild variant="ghost" className="w-full justify-between aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground">
                      <a href={`#groups/${group.id}`} aria-current={String(group.id) === groupId ? "page" : undefined}>
                        <span className="truncate">{group.name}</span>
                        <span className="shrink-0 text-xs font-normal text-muted-foreground">{group.member_count}명</span>
                      </a>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {groups.length === 0 && !groupsError && (
              groupsLoading
                ? <p className="text-sm text-muted-foreground" role="status">그룹 목록 확인 중…</p>
                : <p className="text-sm text-muted-foreground">참여한 그룹이 없어요.</p>
            )}
          </CardContent>
        </Card>
        {groupId && <GroupDetail key={groupId} groupId={groupId} userId={userId} onGroupsChange={onGroupsChange} />}
      </div>
    </div>
  )
}
