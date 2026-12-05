import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource-variable/noto-sans-kr"
import "./styles/theme.css"
import Application from "./App.jsx"

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Application />
  </StrictMode>,
)
