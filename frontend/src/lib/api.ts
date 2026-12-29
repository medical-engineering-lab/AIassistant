import axios from 'axios'
import { getToken, clearAuth } from './auth'

export const api = axios.create({ baseURL: '/api' })

api.interceptors.request.use((config) => {
  const t = getToken()
  if (t) {
    config.headers.Authorization = `Bearer ${t}`
    // 部分网关 / CDN 会剥离 Authorization 头，同时给一个自定义头做兜底
    config.headers['X-Access-Token'] = t
  }
  return config
})

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      clearAuth()
      if (location.pathname !== '/login') location.href = '/login'
    }
    return Promise.reject(err)
  },
)
