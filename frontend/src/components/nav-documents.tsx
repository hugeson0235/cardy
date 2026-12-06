import { IconFolder, IconUsersPlus } from "@tabler/icons-react"
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"
import { useGroups } from "@/hooks/use-groups"
import { Link, useRoute } from "@/lib/router"

export function NavDocuments() {
  const { path } = useRoute()
  const { groups, loading } = useGroups()
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>그룹 가계부</SidebarGroupLabel>
      <SidebarMenu aria-busy={loading}>
        {groups.map((group) => {
          const url = `/groups/${group.id}/ledger`
          return (
            <SidebarMenuItem key={group.id}>
              <SidebarMenuButton asChild isActive={path === url}>
                <Link to={url} onClick={() => setOpenMobile(false)} aria-current={path === url ? "page" : undefined}>
                  <IconFolder /><span>{group.name}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )
        })}
        {!loading && !groups.length && (
          <SidebarMenuItem>
            <SidebarMenuButton className="text-sidebar-foreground/70" asChild>
              <Link to="/groups" onClick={() => setOpenMobile(false)}>
                <IconUsersPlus /><span>그룹 만들기 또는 참여</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}
