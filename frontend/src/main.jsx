import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource-variable/noto-sans-kr"
import "./index.css"
import App from "./App.jsx"

let theme
try {
  theme = localStorage.getItem("cardy-theme")
} catch {
  // Fall back to the system preference when storage is unavailable.
}
const dark = theme === "dark"
  || (theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches)
document.documentElement.classList.toggle("dark", dark)

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
