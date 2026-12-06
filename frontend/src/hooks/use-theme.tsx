import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

type Theme = "light" | "dark"
const key = "cardy-theme"
const systemTheme = "(prefers-color-scheme: dark)"

function readTheme(): Theme {
  const stored = localStorage.getItem(key)
  if (stored === "light" || stored === "dark") return stored
  return matchMedia(systemTheme).matches ? "dark" : "light"
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark")
  document.documentElement.style.colorScheme = theme
}

export function initializeTheme() {
  applyTheme(readTheme())
}

const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(readTheme)
  useEffect(() => {
    const media = matchMedia(systemTheme)
    const update = () => {
      const next = readTheme()
      applyTheme(next)
      setTheme(next)
    }
    window.addEventListener("storage", update)
    media.addEventListener("change", update)
    return () => {
      window.removeEventListener("storage", update)
      media.removeEventListener("change", update)
    }
  }, [])
  const toggle = () => {
    const value = theme === "light" ? "dark" : "light"
    localStorage.setItem(key, value)
    applyTheme(value)
    setTheme(value)
  }
  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("ThemeProvider is required")
  return value
}
