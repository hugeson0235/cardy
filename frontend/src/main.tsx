import { createRoot } from "react-dom/client"
import { App } from "./App"
import { Toaster } from "./components/ui/sonner"
import { AuthProvider } from "./hooks/use-auth"
import { initializeTheme, ThemeProvider } from "./hooks/use-theme"
import "./index.css"

initializeTheme()
createRoot(document.getElementById("root")!).render(
  <ThemeProvider>
    <AuthProvider><App /></AuthProvider>
    <Toaster />
  </ThemeProvider>,
)
