import { useState } from "react"
import { Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"

export default function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"))
  const label = dark ? "라이트 모드로 전환" : "다크 모드로 전환"

  function toggle() {
    const next = document.documentElement.classList.toggle("dark")
    setDark(next)
    try {
      localStorage.setItem("cardy-theme", next ? "dark" : "light")
    } catch {
      // The toggle still works when storage is unavailable.
    }
  }

  return (
    <Button type="button" variant="ghost" size="icon" aria-label={label} title={label} onClick={toggle}>
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Button>
  )
}
