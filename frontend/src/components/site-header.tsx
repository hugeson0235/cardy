import { Moon, Palette, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { THEME_PALETTES, useTheme, type ThemePalette } from "@/hooks/use-theme"

export function SiteHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  const { theme, toggle, palette, setPalette } = useTheme()
  const toggleLabel = theme === "light" ? "어두운 테마로 변경" : "밝은 테마로 변경"
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full min-w-0 items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
        <h1 className="truncate text-base font-medium">{title}</h1>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {children}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="테마 색상 변경" title="테마 색상 변경">
                <Palette />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuLabel>테마 색상</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup value={palette} onValueChange={value => setPalette(value as ThemePalette)}>
                {THEME_PALETTES.map(item => (
                  <DropdownMenuRadioItem key={item.id} value={item.id} className="gap-2">
                    <span className="size-2.5 shrink-0 rounded-full border border-black/10 dark:border-white/20"
                      style={{ backgroundColor: item.swatch }} aria-hidden="true" />
                    <span>{item.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="ghost" size="icon-sm" aria-label={toggleLabel} title={toggleLabel} onClick={toggle}>
            {theme === "light" ? <Moon /> : <Sun />}
          </Button>
        </div>
      </div>
    </header>
  )
}
