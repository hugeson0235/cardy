import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import * as api from "@/lib/api"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

interface AuthContextValue {
  user: api.User | null
  loading: boolean
  login: (input: api.LoginRequest) => Promise<void>
  register: (input: api.RegisterRequest) => Promise<void>
  logout: () => Promise<void>
  refresh: () => Promise<void>
}
const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<api.User | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const version = useRef(0)

  const refresh = useCallback(async () => {
    const current = ++version.current
    setLoading(true)
    setError("")
    try {
      const result = await api.getMe()
      if (current === version.current) setUser(result.user)
    } catch (err) {
      if (current === version.current) {
        setError(err instanceof api.ApiError ? err.detail : "로그인 정보를 불러오지 못했어요.")
      }
    } finally {
      if (current === version.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const expire = () => {
      version.current++
      setUser(null)
      setLoading(false)
    }
    window.addEventListener(api.sessionExpiredEvent, expire)
    void refresh()
    return () => {
      version.current++
      window.removeEventListener(api.sessionExpiredEvent, expire)
    }
  }, [refresh])

  async function login(input: api.LoginRequest) {
    const result = await api.login(input)
    version.current++
    setUser(result.user)
  }

  async function register(input: api.RegisterRequest) {
    const result = await api.register(input)
    version.current++
    setUser(result.user)
  }

  async function logout() {
    await api.logout()
    version.current++
    setUser(null)
  }

  if (error) return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Card className="w-full max-w-sm">
        <CardHeader><CardTitle role="alert">{error}</CardTitle></CardHeader>
        <CardContent><Button onClick={refresh}>다시 시도</Button></CardContent>
      </Card>
    </div>
  )
  return <AuthContext.Provider value={{ user, loading, refresh, login, register, logout }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error("AuthProvider is required")
  return value
}
