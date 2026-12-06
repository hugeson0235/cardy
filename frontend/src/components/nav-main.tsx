import { IconCreditCard, IconDashboard, IconUsers } from "@tabler/icons-react"
import { SidebarGroup, SidebarGroupContent, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"
import { Link, useRoute } from "@/lib/router"

const items = [
  { title: "내 가계부", url: "/", icon: IconDashboard },
  { title: "카드 관리", url: "/cards", icon: IconCreditCard },
  { title: "그룹 관리", url: "/groups", icon: IconUsers },
]

export function NavMain() {
  const { path, params } = useRoute()
  const { setOpenMobile } = useSidebar()
  function close() { setOpenMobile(false) }

  return (
    <SidebarGroup>
      <SidebarGroupContent className="flex flex-col gap-2">
        <SidebarMenu>
          {items.map((item) => {
            const active = path === item.url || (item.url === "/groups" && path === `/groups/${params.id}`)
            return (
              <SidebarMenuItem key={item.url}>
                <SidebarMenuButton asChild isActive={active} tooltip={item.title}>
                  <Link to={item.url} onClick={close} aria-current={active ? "page" : undefined}>
                    <item.icon /><span>{item.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
