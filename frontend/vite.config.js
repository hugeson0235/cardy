import { fileURLToPath, URL } from "node:url"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: { assetsDir: "static/ui" },
  server: {
    proxy: {
      "/api": {
        target: process.env.CARDY_API_URL || process.env.CARDNOTE_API_URL || "http://127.0.0.1:8000",
        changeOrigin: false,
      },
    },
  },
})
