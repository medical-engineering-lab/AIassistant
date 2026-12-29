import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import enUS from 'antd/locale/en_US'
import ruRU from 'antd/locale/ru_RU'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import 'dayjs/locale/en'
import 'dayjs/locale/ru'
import { LOCALES, MESSAGES, type Locale } from './messages'

const STORAGE_KEY = 'qb_locale'

const ANTD_LOCALE = { 'zh-CN': zhCN, 'en-US': enUS, 'ru-RU': ruRU }
const DAYJS_LOCALE = { 'zh-CN': 'zh-cn', 'en-US': 'en', 'ru-RU': 'ru' }

function isLocale(v: string | null | undefined): v is Locale {
  return !!v && v in MESSAGES
}

function detect(): Locale {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (isLocale(saved)) return saved
  const nav = navigator.language || 'zh-CN'
  if (nav.startsWith('ru')) return 'ru-RU'
  if (nav.startsWith('en')) return 'en-US'
  return 'zh-CN'
}

interface I18nCtx {
  locale: Locale
  setLocale: (l: Locale) => void
  /** 翻译：以中文原文为 key，支持 {name} 插值；缺译文时回退原文 */
  t: (text: string, vars?: Record<string, string | number>) => string
}

const Ctx = createContext<I18nCtx>(null as any)

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detect)

  useEffect(() => {
    dayjs.locale(DAYJS_LOCALE[locale])
    document.documentElement.lang = locale
  }, [locale])

  const setLocale = useCallback((l: Locale) => {
    localStorage.setItem(STORAGE_KEY, l)
    setLocaleState(l)
  }, [])

  const t = useCallback(
    (text: string, vars?: Record<string, string | number>) => {
      const raw = MESSAGES[locale][text] ?? text
      if (!vars) return raw
      return raw.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
    },
    [locale],
  )

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t])

  return (
    <Ctx.Provider value={value}>
      <ConfigProvider locale={ANTD_LOCALE[locale]}>{children}</ConfigProvider>
    </Ctx.Provider>
  )
}

export function useI18n() {
  return useContext(Ctx)
}

export { LOCALES }
export type { Locale }
