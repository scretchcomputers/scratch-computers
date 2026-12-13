import axios from 'axios'

const apiBaseUrl = import.meta.env.VITE_API_URL || '/api/v1'
export const SESSION_STORAGE_KEY = 'sc_auth_session_v1'

const api = axios.create({
  baseURL: apiBaseUrl,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
})

// Request interceptor: attach signed session token when present
api.interceptors.request.use(
  (config) => {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed?.token) {
          config.headers['X-Session-Token'] = parsed.token
        }
      }
    } catch {
      // Ignore storage errors
    }
    return config
  },
  (error) => Promise.reject(error)
)

// Response interceptor: if backend rejects session with 401 on non-auth routes, trigger lock screen
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = String(error.config?.url || '')
    if (error.response?.status === 401 && !url.includes('/auth/')) {
      try {
        sessionStorage.removeItem(SESSION_STORAGE_KEY)
      } catch {
        // Ignore
      }
      window.dispatchEvent(new Event('sc-auth-locked'))
    }
    return Promise.reject(error)
  }
)

export default api