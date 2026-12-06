import { useMemo, useSyncExternalStore, type ComponentProps } from "react"

function readRoute() {
  return window.location.hash
}

function subscribe(notify: () => void) {
  window.addEventListener("hashchange", notify)
  return () => window.removeEventListener("hashchange", notify)
}

function parse(hash: string) {
  const [rawPath, rawQuery = ""] = hash.slice(1).split(/\?(.*)/s)
  const path = rawPath || "/"
  const group = /^\/groups\/([1-9]\d*)(?:\/ledger)?$/.exec(path)
  const params: { id?: string } = {}
  if (group && Number.isSafeInteger(Number(group[1]))) params.id = group[1]
  return { path, params, query: new URLSearchParams(rawQuery) }
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, readRoute)
  return useMemo(() => parse(hash), [hash])
}

type NavigationOptions = { replace?: boolean }

export function navigate(to: string, { replace = false }: NavigationOptions = {}) {
  const hash = "#" + to.replace(/^#/, "")
  if (window.location.hash === hash) return
  if (replace) window.location.replace(hash)
  else window.location.hash = hash
}

export function setQuery(changes: Record<string, string | number | null | undefined>, options?: NavigationOptions) {
  const { path, query } = parse(readRoute())
  for (const [key, value] of Object.entries(changes)) {
    if (value == null || value === "") query.delete(key)
    else query.set(key, String(value))
  }
  navigate(path + (query.size ? "?" + query.toString() : ""), options)
}

export function Link({ to, ...props }: Omit<ComponentProps<"a">, "href"> & { to: string }) {
  return <a {...props} href={"#" + to.replace(/^#/, "")} />
}
