import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { ApiError, dataChangedEvent, listGroups, type GroupSummary } from "@/lib/api"

interface GroupsContextValue {
  groups: GroupSummary[]
  loading: boolean
  refresh: () => Promise<void>
}

const GroupsContext = createContext<GroupsContextValue | null>(null)

export function GroupsProvider({ children }: { children: ReactNode }) {
  const [groups, setGroups] = useState<GroupSummary[]>([])
  const [loading, setLoading] = useState(true)
  const version = useRef(0)

  const refresh = useCallback(async () => {
    const current = ++version.current
    setLoading(true)
    try {
      const result = await listGroups()
      if (current === version.current) setGroups(result.groups)
    } finally {
      if (current === version.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const reload = () => refresh().catch((err) => {
      if (err instanceof ApiError && err.status === 401) return
      toast.error(err instanceof ApiError ? err.detail : "그룹 목록을 불러오지 못했어요.")
    })
    void reload()
    window.addEventListener(dataChangedEvent, reload)
    return () => {
      version.current++
      window.removeEventListener(dataChangedEvent, reload)
    }
  }, [refresh])

  return <GroupsContext.Provider value={{ groups, loading, refresh }}>{children}</GroupsContext.Provider>
}

export function useGroups() {
  const value = useContext(GroupsContext)
  if (!value) throw new Error("GroupsProvider is required")
  return value
}
