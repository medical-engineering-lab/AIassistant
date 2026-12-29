import { createContext, useContext, useState } from 'react'
import { api } from '../lib/api'
import { getStoredUser, setAuth, clearAuth, AuthUser, RegisterPayload } from '../lib/auth'

interface AuthCtx {
  user: AuthUser | null
  isAdmin: boolean
  login: (email: string, password: string) => Promise<void>
  register: (payload: RegisterPayload) => Promise<void>
  logout: () => void
  refresh: () => Promise<void>
  updateUser: (patch: Partial<AuthUser>) => void
}

const Ctx = createContext<AuthCtx>(null as any)
export const useAuth = () => useContext(Ctx)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(getStoredUser())

  const login = async (email: string, password: string) => {
    const { data } = await api.post('/auth/login', { email, password })
    setAuth(data.token, data.user)
    setUser(data.user)
  }

  const register = async (payload: RegisterPayload) => {
    const { data } = await api.post('/auth/register', payload)
    setAuth(data.token, data.user)
    setUser(data.user)
  }

  const logout = () => {
    clearAuth()
    setUser(null)
  }

  /** 重新拉取当前用户信息（例如语言切换后同步服务端） */
  const refresh = async () => {
    const { data } = await api.get('/auth/me')
    const u = data.user as AuthUser
    const cur = getStoredUser()
    if (cur) {
      // token 不在响应里，保留本地 token
      setAuth(localStorage.getItem('qb_token') || '', u)
    }
    setUser(u)
  }

  const updateUser = (patch: Partial<AuthUser>) => {
    setUser((prev) => {
      if (!prev) return prev
      const next = { ...prev, ...patch }
      const token = localStorage.getItem('qb_token')
      if (token) setAuth(token, next)
      return next
    })
  }

  return (
    <Ctx.Provider
      value={{ user, isAdmin: user?.role === 'admin', login, register, logout, refresh, updateUser }}
    >
      {children}
    </Ctx.Provider>
  )
}
