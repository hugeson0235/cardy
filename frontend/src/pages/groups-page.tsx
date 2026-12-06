import { useState } from "react"
import { Crown, Folder, KeyRound, Plus, Users } from "lucide-react"
import { LoadingSections } from "@/components/loading-sections"
import { SiteHeader } from "@/components/site-header"
import { Button } from "@/components/ui/button"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { EmptyList, LoadError, PageBody, RowMenu, SectionCards, useResource } from "@/components/cards/management-layout"
import { ManagementTable, type TableColumn } from "@/components/cards/management-table"
import { GroupForm, LeaveDialog, RoleBadge } from "@/components/groups/group-forms"
import { listGroups, type GroupSummary } from "@/lib/api"
import { Link } from "@/lib/router"

export function GroupsPage() {
  const { data, error, reload } = useResource(listGroups)
  const [tab, setTab] = useState("all")
  const [form, setForm] = useState<"create" | "join" | null>(null)
  const [leaving, setLeaving] = useState<GroupSummary | null>(null)
  const groups = data?.groups ?? []
  const owned = groups.filter((group) => group.role === "owner").length
  const joined = groups.length - owned
  const actions = <>
    <Button variant="outline" size="sm" onClick={() => setForm("join")}><KeyRound />초대 코드로 참여</Button>
    <Button size="sm" onClick={() => setForm("create")}><Plus />그룹 만들기</Button>
  </>
  const columns: TableColumn<GroupSummary>[] = [
    { label: "그룹 이름", fixed: true, render: (group) => <Button asChild variant="link" className="max-w-72 justify-start px-0 text-foreground"><Link to={"/groups/" + group.id}><span className="truncate">{group.name}</span></Link></Button> },
    { label: "내 역할", render: (group) => <RoleBadge role={group.role} /> },
    { label: "구성원", render: (group) => group.member_count + "명" },
    { label: "작업", action: true, render: (group) => <RowMenu label={group.name}>
      <DropdownMenuItem asChild><Link to={"/groups/" + group.id + "/ledger"}>가계부 보기</Link></DropdownMenuItem>
      <DropdownMenuItem asChild><Link to={"/groups/" + group.id}>관리</Link></DropdownMenuItem>
      <DropdownMenuSeparator /><DropdownMenuItem variant="destructive" onSelect={() => setLeaving(group)}>그룹 나가기</DropdownMenuItem>
    </RowMenu> },
  ]
  const tabs = [{ value: "all", label: "전체", count: groups.length }, { value: "owner", label: "내가 소유한 그룹", count: owned }, { value: "member", label: "참여한 그룹", count: joined }]
  return <>
    <SiteHeader title="그룹 관리" />
    <PageBody>
      {error && <LoadError error={error} retry={reload} />}
      {!data && !error && <LoadingSections count={3} />}
      {data && <>
        <SectionCards cards={[
          { label: "참여 중인 그룹", value: groups.length + "개", badge: <Folder />, caption: "함께 쓰는 가계부", detail: "그룹을 선택하면 구성원을 확인할 수 있어요." },
          { label: "내가 소유한 그룹", value: owned + "개", badge: <Crown />, caption: "구성원과 초대 코드 관리", detail: "소유한 그룹에서 새 구성원을 초대할 수 있어요." },
          { label: "구성원", value: groups.reduce((sum, group) => sum + group.member_count, 0) + "명", badge: <Users />, caption: "그룹별 인원 합계", detail: "여러 그룹에 참여한 사람은 그룹마다 세어요." },
        ]} />
        <ManagementTable columns={columns} data={tab === "all" ? groups : groups.filter((group) => group.role === tab)}
          getId={(group) => String(group.id)} tab={tab} tabs={tabs} onTab={setTab} actions={actions}
          empty={<EmptyList title={!groups.length ? "아직 참여한 그룹이 없어요" : tab === "owner" ? "아직 소유한 그룹이 없어요" : "구성원으로 참여한 그룹이 없어요"}>{actions}</EmptyList>} />
      </>}
    </PageBody>
    {form && <GroupForm kind={form} onClose={() => setForm(null)} />}
    {leaving && <LeaveDialog group={leaving} onClose={() => setLeaving(null)} onLeft={reload} />}
  </>
}
