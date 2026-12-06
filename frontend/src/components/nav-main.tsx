import { IconCreditCard, IconDashboard, IconUsers } from "@tabler/icons-react"
import { CardyLogo } from "@/components/cardy-logo"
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
          <SidebarMenuItem className="flex items-center gap-2">
            <SidebarMenuButton asChild tooltip="Cardy Agent"
              className="min-w-8 bg-primary text-primary-foreground duration-200 ease-linear hover:bg-primary/90 hover:text-primary-foreground active:bg-primary/90 active:text-primary-foreground">
              <Link to="/chat" onClick={close} aria-current={path === "/chat" ? "page" : undefined}>
                <CardyLogo /><span>Cardy Agent</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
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
