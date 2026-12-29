const TOKEN_KEY = 'qb_token'
const USER_KEY = 'qb_user'
const LOCALE_KEY = 'qb_locale'

export interface AuthUser {
  id: number
  email: string
  name?: string
  username?: string
  phone?: string
  role?: 'admin' | 'user'
  status?: number
  language?: string
}

export interface RegisterPayload {
  email: string
  password: string
  username?: string
  name?: string
  phone?: string
  language?: string
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AuthUser
  } catch {
    return null
  }
}

export function setAuth(token: string, user: AuthUser) {
  localStorage.setItem(TOKEN_KEY, token)
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function patchStoredUser(user: AuthUser) {
  localStorage.setItem(USER_KEY, JSON.stringify(user))
}

export function clearAuth() {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(USER_KEY)
  // 同时清掉服务端下发的令牌 Cookie
  document.cookie = `${TOKEN_KEY}=; path=/; max-age=0; samesite=lax`
}

export function getStoredLocale(): string | null {
  return localStorage.getItem(LOCALE_KEY)
}

export function setStoredLocale(locale: string) {
  localStorage.setItem(LOCALE_KEY, locale)
}
