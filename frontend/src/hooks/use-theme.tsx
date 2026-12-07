import { createContext, useContext, useEffect, useState, type ReactNode } from "react"

export type Theme = "light" | "dark"
export type ThemePalette =
  | "default"
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red"

export const THEME_PALETTES: readonly { id: ThemePalette; label: string; swatch: string }[] = [
  { id: "default", label: "기본", swatch: "#37352f" },
  { id: "gray", label: "그레이", swatch: "#787774" },
  { id: "brown", label: "브라운", swatch: "#9f6b53" },
  { id: "orange", label: "오렌지", swatch: "#d9730d" },
  { id: "yellow", label: "옐로우", swatch: "#cb912f" },
  { id: "green", label: "그린", swatch: "#448361" },
  { id: "blue", label: "블루", swatch: "#2374c9" },
  { id: "purple", label: "퍼플", swatch: "#9065b0" },
  { id: "pink", label: "핑크", swatch: "#c14c8a" },
  { id: "red", label: "레드", swatch: "#d44c47" },
]

const VALID_PALETTES = new Set<string>(THEME_PALETTES.map(p => p.id))
const themeKey = "cardy-theme"
const paletteKey = "cardy-palette"
const systemTheme = "(prefers-color-scheme: dark)"

function readTheme(): Theme {
  const stored = localStorage.getItem(themeKey)
  if (stored === "light" || stored === "dark") return stored
  return matchMedia(systemTheme).matches ? "dark" : "light"
}

function readPalette(): ThemePalette {
  const stored = localStorage.getItem(paletteKey)
  if (stored && VALID_PALETTES.has(stored)) return stored as ThemePalette
  return "default"
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark")
  document.documentElement.style.colorScheme = theme
}

function applyPalette(palette: ThemePalette) {
  if (palette === "default") document.documentElement.removeAttribute("data-palette")
  else document.documentElement.setAttribute("data-palette", palette)
}

export function initializeTheme() {
  applyTheme(readTheme())
  applyPalette(readPalette())
}

const ThemeContext = createContext<{
  theme: Theme
  toggle: () => void
  palette: ThemePalette
  setPalette: (palette: ThemePalette) => void
} | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(readTheme)
  const [palette, setPaletteState] = useState(readPalette)

  useEffect(() => {
    const media = matchMedia(systemTheme)
    const update = () => {
      const nextTheme = readTheme()
      const nextPalette = readPalette()
      applyTheme(nextTheme)
      applyPalette(nextPalette)
      setTheme(nextTheme)
      setPaletteState(nextPalette)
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
    localStorage.setItem(themeKey, value)
    applyTheme(value)
    setTheme(value)
  }

  const setPalette = (next: ThemePalette) => {
    if (!VALID_PALETTES.has(next)) return
    localStorage.setItem(paletteKey, next)
    applyPalette(next)
    setPaletteState(next)
  }

  return (
    <ThemeContext.Provider value={{ theme, toggle, palette, setPalette }}>
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("ThemeProvider is required")
  return value
}
