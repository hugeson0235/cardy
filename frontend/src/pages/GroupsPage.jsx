import { useEffect, useState } from "react"
import { ArrowRight, BookOpen, Clipboard, KeyRound, LogOut, Plus, Trash2, Users } from "lucide-react"
import { createGroup, getGroup, issueInvite, joinGroup, leaveGroup, removeMember } from "../api.js"

function GroupDetail({ groupId, userId, onGroupsChange }) {
  const [detail, setDetail] = useState(null)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getGroup(groupId, controller.signal).then(setDetail).catch((error) => {
      if (!controller.signal.aborted) setError(error.message)
    })
    return () => controller.abort()
  }, [groupId, attempt])

  async function run(action, mutate, update) {
    setBusy(action)
    setError("")
    setNotice("")
    try {
      update(await mutate())
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy("")
    }
  }

  if (!detail) {
    return (
      <section className="panel">
        {error ? (
          <>
            <p className="notice-error" role="alert">{error}</p>
            <button type="button" className="button mt-3" onClick={() => {
              setError("")
              setAttempt((value) => value + 1)
            }}>다시 불러오기</button>
          </>
        ) : <p className="text-sm text-muted" role="status">그룹 정보를 불러오고 있어요.</p>}
      </section>
    )
  }

  const { group, members } = detail
  const owner = group.role === "owner"

  function issueCode() {
    if (group.invite_code && !window.confirm("새 코드를 발급하면 기존 코드를 쓸 수 없어요. 재발급할까요?")) return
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
    if (!window.confirm(`${member.name} 님을 내보낼까요? 기존 초대 코드도 함께 만료돼요.`)) return
    run(`remove-${member.id}`, () => removeMember(group.id, member.id), () => {
      setDetail({ group: { ...group, invite_code: null }, members: members.filter(({ id }) => id !== member.id) })
      onGroupsChange()
      setNotice("구성원을 내보냈어요.")
    })
  }

  function leave() {
    if (!window.confirm(`${group.name} 그룹에서 나갈까요? 그룹과의 거래 공유가 종료돼요.`)) return
    run("leave", () => leaveGroup(group.id), () => {
      onGroupsChange()
      if (window.location.hash === `#groups/${group.id}`) window.location.hash = "groups"
    })
  }

  return (
    <section className="panel" aria-labelledby="group-detail-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="section-title break-words" id="group-detail-title">{group.name}</h2>
          <p className="section-note">구성원 {members.length}명</p>
        </div>
        <a className="button button-primary" href={`#group/${group.id}`}><BookOpen size={15} /> 그룹 가계부 보기</a>
      </div>
      {error && <p className="notice-error mt-4" role="alert">{error}</p>}
      {notice && <p className="notice-success mt-4" role="status">{notice}</p>}
      {owner && (
        <div className="mt-5 rounded-lg border border-line bg-surface/65 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold"><KeyRound size={16} /> 초대 코드</h3>
            <button type="button" className="button" disabled={Boolean(busy)} onClick={issueCode}>
              {busy === "invite" ? "발급 중…" : group.invite_code ? "초대 코드 재발급" : "초대 코드 발급"}
            </button>
          </div>
          {group.invite_code && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <code className="rounded-md bg-white px-3 py-2 text-base font-bold tracking-widest">{group.invite_code}</code>
              <button type="button" className="button" disabled={Boolean(busy)} onClick={copyCode}>
                <Clipboard size={14} /> 복사
              </button>
            </div>
          )}
        </div>
      )}

      <h3 className="mt-5 text-sm font-bold">구성원</h3>
      <ul className="mt-1 divide-y divide-line">
        {members.map((member) => (
          <li className="flex items-center gap-2.5 py-3" key={member.id}>
            <span className="avatar" aria-hidden="true">{Array.from(member.name)[0]}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="break-all text-sm font-bold">{member.name}</p>
                {member.role === "owner" && <span className="tag bg-accent-soft text-blue-800">그룹장</span>}
                {member.id === userId && <span className="tag">나</span>}
              </div>
              {member.email && <p className="truncate text-xs text-muted">{member.email}</p>}
            </div>
            {owner && member.id !== userId && (
              <button type="button" className="button button-danger" disabled={Boolean(busy)} onClick={() => remove(member)}
                aria-label={`${member.name} 내보내기`}>
                <Trash2 size={14} /> 내보내기
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-2 border-t border-line pt-3">
        <button className="button button-danger" type="button" disabled={Boolean(busy)} onClick={leave}>
          <LogOut size={15} /> {busy === "leave" ? "나가는 중…" : "그룹 나가기"}
        </button>
      </div>
    </section>
  )
}

export default function GroupsPage({ groupId, groups, userId, onGroupsChange }) {
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  async function submit(event, joining) {
    event.preventDefault()
    const form = event.currentTarget
    const value = String(new FormData(form).get("value")).trim()
    if (!value) {
      setError(joining ? "초대 코드를 입력해 주세요." : "그룹 이름을 입력해 주세요.")
      return
    }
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
      setBusy("")
    }
  }

  return (
    <>
      <div className="mb-5">
        <h1 className="page-title">그룹 관리 및 참여</h1>
        <p className="mt-2 text-sm leading-6 text-muted">그룹을 만들거나 초대 코드로 함께 가계부를 관리하세요.</p>
      </div>

      {error && <p role="alert" className="notice-error mb-4">{error}</p>}
      {notice && <p role="status" className="notice-success mb-4">{notice}</p>}
      <div className="mb-4 grid items-start gap-4 lg:grid-cols-2">
        <section className="panel">
          <h2 className="section-title">그룹 만들기</h2>
          <p className="section-note">그룹을 만들면 내 모든 카드 거래가 그룹에 공유돼요.</p>
          <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => submit(event, false)}>
            <input name="value" className="input flex-1" aria-label="그룹 이름" placeholder="그룹 이름" maxLength={100} required />
            <button className="button button-primary" type="submit" disabled={Boolean(busy)}>
              <Plus size={15} /> {busy === "create" ? "만드는 중…" : "그룹 만들기"}
            </button>
          </form>
        </section>
        <section className="panel">
          <h2 className="section-title">초대 코드로 참여</h2>
          <p className="section-note" id="join-note">참여 시 모든 카드 거래가 그룹에 공유됩니다.</p>
          <form className="mt-4 flex flex-wrap gap-2" onSubmit={(event) => submit(event, true)}>
            <input name="value" className="input flex-1 uppercase" aria-label="초대 코드" aria-describedby="join-note"
              placeholder="초대 코드" maxLength={32} autoCapitalize="characters" spellCheck={false} required />
            <button className="button button-primary" type="submit" disabled={Boolean(busy)}>
              <ArrowRight size={15} /> {busy === "join" ? "참여 중…" : "그룹 참여"}
            </button>
          </form>
        </section>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,1.3fr)]">
        <section className="panel">
          <h2 className="section-title flex items-center gap-2"><Users size={17} className="text-accent" /> 내 그룹</h2>
          {groups.length ? (
            <ul className="mt-3 space-y-1">
              {groups.map((group) => (
                <li key={group.id}>
                  <a className="nav-link justify-between px-2" href={`#groups/${group.id}`}
                    aria-current={String(group.id) === groupId ? "page" : undefined}>
                    <span className="truncate">{group.name}</span>
                    <span className="shrink-0 text-xs font-normal">{group.member_count}명</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-muted">참여한 그룹이 없어요.</p>}
        </section>
        {groupId && <GroupDetail key={groupId} groupId={groupId} userId={userId} onGroupsChange={onGroupsChange} />}
      </div>
    </>
  )
}
