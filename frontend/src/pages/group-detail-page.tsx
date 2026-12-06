import { useCallback, useState } from "react"
import { BookOpen, CalendarDays, Crown, KeyRound, LogOut, Users } from "lucide-react"
import { toast } from "sonner"
import { LoadingSections } from "@/components/loading-sections"
import { SiteHeader } from "@/components/site-header"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Confirm, DetailList, EmptyList, errorText, LoadError, PageBody, RowMenu, SectionCards, useResource, Viewer } from "@/components/cards/management-layout"
import { ManagementTable, type TableColumn } from "@/components/cards/management-table"
import { InviteDrawer, LeaveDialog, RoleBadge } from "@/components/groups/group-forms"
import { useAuth } from "@/hooks/use-auth"
import { useGroups } from "@/hooks/use-groups"
import { ApiError, getGroup, getGroupDashboard, removeGroupMember, type GroupMember, type Totals } from "@/lib/api"
import { formatMoney, formatMonth } from "@/lib/format"
import { Link } from "@/lib/router"

function amounts(totals: Totals | undefined) {
  if (!totals) return "—"
  if (!totals.length) return formatMoney(0, "KRW")
  return totals.map((total) => formatMoney(total.net_minor, total.currency)).join(" · ")
}

export function GroupDetailPage({ groupId }: { groupId: number }) {
  return <GroupDetail key={groupId} groupId={groupId} />
}
function GroupDetail({ groupId }: { groupId: number }) {
  const load = useCallback(async () => {
    const detail = await getGroup(groupId)
    const dashboard = await getGroupDashboard(groupId, { limit: 1 })
    return { ...detail, dashboard }
  }, [groupId])
  const { data, error, reload } = useResource(load)
  const { user } = useAuth()
  const { groups, refresh } = useGroups()
  const [viewer, setViewer] = useState<GroupMember | null>(null)
  const [remove, setRemove] = useState<GroupMember | null>(null)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<"invite" | "leave" | null>(null)
  const gone = error instanceof ApiError && [403, 404].includes(error.status)
  const title = gone ? "그룹 상세" : data?.group.name ?? groups.find((g) => g.id === groupId)?.name ?? "그룹 상세"
  if (!data || gone) return <>
    <SiteHeader title={title} /><PageBody>{gone ? <div className="px-4 lg:px-6"><EmptyList title="그룹을 찾을 수 없어요">
      <Button asChild variant="outline"><Link to="/groups">그룹 관리</Link></Button>
    </EmptyList></div> : error ? <LoadError error={error} retry={reload} /> : <LoadingSections />}</PageBody>
  </>
  const { group, members, dashboard } = data
  const isOwner = group.role === "owner"
  const ledger = "/groups/" + groupId + "/ledger"
  const owner = members.find((member) => member.role === "owner")
  const memberTotals = new Map(dashboard.members.map((member) => [member.id, member]))
  async function removeMember(member: GroupMember) {
    if (busy) return
    setBusy(true)
    try {
      await removeGroupMember(groupId, member.id)
      toast.success(member.name + " 님을 그룹에서 내보냈어요")
      setRemove(null)
      await Promise.all([reload(), refresh().catch((failure) => toast.error(errorText(failure)))])
    } catch (failure) {
      toast.error(errorText(failure))
    } finally {
      setBusy(false)
    }
  }
  const columns: TableColumn<GroupMember>[] = [
    { label: "이름", fixed: true, render: (member) => <Button variant="link" className="h-auto max-w-80 justify-start px-0 text-foreground" onClick={() => setViewer(member)}>
      <Avatar className="size-8"><AvatarFallback>{Array.from(member.name)[0]}</AvatarFallback></Avatar>
      <span className="truncate">{member.name}</span>{member.id === user?.id && <Badge variant="secondary">나</Badge>}
    </Button> },
    { label: "이메일", render: (member) => member.email || "—" },
    { label: "역할", render: (member) => <RoleBadge role={member.role} /> },
    { label: "이번 달 지출", render: (member) => <span className="tabular-nums">{amounts(memberTotals.get(member.id)?.totals)}</span> },
    { label: "거래 건수", render: (member) => { const total = memberTotals.get(member.id); return total ? total.transaction_count + "건" : "—" } },
  ]
  if (isOwner && members.some((member) => member.id !== user?.id)) columns.push({
    label: "작업", action: true, render: (member) => member.id !== user?.id && <RowMenu label={member.name}>
      <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => setRemove(member)}>내보내기</DropdownMenuItem>
    </RowMenu>,
  })
  const viewerTotal = viewer ? memberTotals.get(viewer.id) : undefined
  return <>
    <SiteHeader title={title}><Button size="sm" variant="outline" asChild><Link to={ledger}><BookOpen />가계부 보기</Link></Button></SiteHeader>
    <PageBody>
      {error && <LoadError error={error} retry={reload} />}
      <SectionCards cards={[
        { label: "구성원", value: members.length + "명", badge: <Users />, caption: "소유자 " + (owner?.name ?? "—"), detail: "함께 가계부를 보는 사람이에요." },
        { label: "내 역할", value: isOwner ? "소유자" : "구성원", badge: isOwner ? <Crown /> : <Users />, caption: isOwner ? "그룹 관리 권한" : "거래 공유 중", detail: isOwner ? "구성원과 초대 코드를 관리할 수 있어요." : "구성원의 카드 거래를 함께 볼 수 있어요." },
        { label: "이번 달 그룹 지출", value: amounts(dashboard.totals), badge: <CalendarDays />, caption: formatMonth(dashboard.month), detail: <Link className="underline underline-offset-4" to={ledger}>그룹 가계부에서 거래 보기</Link> },
        { label: "초대 코드", value: isOwner ? (group.invite_code ? "사용 중" : "없음") : "소유자가 관리해요", badge: <KeyRound />, caption: isOwner ? "새 구성원 초대" : "초대 코드 요청", detail: isOwner ? "초대 코드 메뉴에서 발급하고 복사해요." : "초대가 필요하면 그룹 소유자에게 요청해 주세요." },
      ]} />
      <ManagementTable columns={columns} data={members} getId={(member) => String(member.id)}
        tab="members" tabs={[{ value: "members", label: "구성원", count: members.length }]} onTab={() => undefined}
        actions={<><Button variant="outline" size="sm" className="text-destructive" onClick={() => setPanel("leave")}><LogOut />그룹 나가기</Button>
          {isOwner && <Button size="sm" onClick={() => setPanel("invite")}><KeyRound />초대 코드</Button>}</>}
        empty={<EmptyList title="그룹 구성원이 없어요" />} />
    </PageBody>
    {viewer && <Viewer title={viewer.name} description={group.name + " 구성원의 이번 달 가계부예요."} onClose={() => setViewer(null)}>
      <DetailList items={[
        ["역할", <RoleBadge role={viewer.role} />], ...(viewer.email ? [["이메일", viewer.email] as [string, string]] : []),
        ["이번 달 지출", amounts(viewerTotal?.totals)], ["거래 건수", viewerTotal ? viewerTotal.transaction_count + "건" : "—"],
      ]} />
    </Viewer>}
    {panel === "invite" && isOwner && <InviteDrawer groupId={groupId} code={group.invite_code} reload={reload} onClose={() => setPanel(null)} />}
    {panel === "leave" && <LeaveDialog group={group} onClose={() => setPanel(null)} />}
    {remove && <Confirm title={remove.name + " 님을 내보낼까요?"} description="이 구성원의 카드 거래는 더 이상 그룹에 공유되지 않아요. 현재 초대 코드도 폐기돼요."
      action="내보내기" busy={busy} onCancel={() => setRemove(null)} onConfirm={() => void removeMember(remove)} />}
  </>
}
