import { createContext, ReactNode, useEffect, useState } from 'react'
import api, { SESSION_STORAGE_KEY } from '../lib/api'

export type AuthRole = 'admin' | 'staff'

export interface AuthStatus {
  lock_enabled: boolean
  authenticated: boolean
  session_role: AuthRole | null
  admin_name: string
  has_admin_password: boolean
  staff_enabled: boolean
  staff_name: string
  has_staff_pin: boolean
  has_recovery_key: boolean
  security_question: string
  has_security_question: boolean
  has_email_otp: boolean
  masked_recovery_email: string
  auto_lock_minutes: number
}

interface AuthSession {
  role: AuthRole
  displayName: string
  token: string
}

interface AuthSnapshot {
  loading: boolean
  isLocked: boolean
  role: AuthRole
  displayName: string
  status: AuthStatus
}

const DEFAULT_STATUS: AuthStatus = {
  lock_enabled: false,
  authenticated: true,
  session_role: 'admin',
  admin_name: 'Admin',
  has_admin_password: false,
  staff_enabled: false,
  staff_name: 'Counter Staff',
  has_staff_pin: false,
  has_recovery_key: false,
  security_question: '',
  has_security_question: false,
  has_email_otp: false,
  masked_recovery_email: '',
  auto_lock_minutes: 0,
}

function readStoredSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && (parsed.role === 'admin' || parsed.role === 'staff') && parsed.token) {
      return {
        role: parsed.role,
        displayName: String(parsed.displayName || (parsed.role === 'admin' ? 'Admin' : 'Counter Staff')),
        token: String(parsed.token),
      }
    }
  } catch {
    // ignore storage errors
  }
  return null
}

function writeStoredSession(session: AuthSession | null) {
  try {
    if (session && session.token) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY)
    }
  } catch {
    // ignore storage errors
  }
}

let snapshot: AuthSnapshot = {
  loading: true,
  isLocked: false,
  role: 'admin',
  displayName: 'Admin',
  status: DEFAULT_STATUS,
}

let initialized = false
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((fn) => fn())
}

function setSnapshot(partial: Partial<AuthSnapshot>) {
  snapshot = { ...snapshot, ...partial }
  emit()
}

if (typeof window !== 'undefined') {
  window.addEventListener('sc-auth-locked', () => {
    if (snapshot.status.lock_enabled) {
      writeStoredSession(null)
      setSnapshot({ isLocked: true })
    }
  })
}

export async function refreshAuthStatus(): Promise<AuthStatus> {
  try {
    const res = await api.get('/auth/status')
    const st: AuthStatus = { ...DEFAULT_STATUS, ...(res.data || {}) }
    if (!st.lock_enabled) {
      writeStoredSession(null)
      setSnapshot({
        loading: false,
        status: st,
        isLocked: false,
        role: 'admin',
        displayName: st.admin_name || 'Admin',
      })
    } else {
      const saved = readStoredSession()
      if (saved && st.authenticated && st.session_role) {
        const verifiedRole: AuthRole = st.session_role === 'staff' ? 'staff' : 'admin'
        setSnapshot({
          loading: false,
          status: st,
          isLocked: false,
          role: verifiedRole,
          displayName: verifiedRole === 'staff' ? (st.staff_name || saved.displayName) : (st.admin_name || saved.displayName),
        })
      } else {
        writeStoredSession(null)
        setSnapshot({
          loading: false,
          status: st,
          isLocked: true,
          role: 'admin',
          displayName: st.admin_name || 'Admin',
        })
      }
    }
    return st
  } catch {
    setSnapshot({ loading: false })
    return snapshot.status
  }
}

export async function loginWithPassword(password: string): Promise<AuthSession> {
  const res = await api.post('/auth/login', { password })
  if (!res.data?.ok) {
    throw new Error('Incorrect password or PIN')
  }
  const token = String(res.data?.session_token || '')
  if (snapshot.status.lock_enabled && !token) {
    throw new Error('Authentication token missing from server response')
  }
  const session: AuthSession = {
    role: res.data?.role === 'staff' ? 'staff' : 'admin',
    displayName: res.data?.display_name || 'Admin',
    token,
  }
  if (snapshot.status.lock_enabled) {
    writeStoredSession(session)
  }
  setSnapshot({
    isLocked: false,
    role: session.role,
    displayName: session.displayName,
  })
  return session
}

export async function sendRecoveryOtp(): Promise<{ challenge: string; masked_email: string; message: string }> {
  const res = await api.post('/auth/send-otp')
  return {
    challenge: String(res.data?.challenge || ''),
    masked_email: String(res.data?.masked_email || ''),
    message: String(res.data?.message || 'OTP sent to your registered Gmail.'),
  }
}

export async function recoverWithSecret(
  method: 'email_otp' | 'recovery_key' | 'security_question',
  secret: string,
  newPassword: string,
  challenge = ''
): Promise<AuthSession> {
  const res = await api.post('/auth/recover', {
    method,
    secret,
    challenge,
    new_password: newPassword,
  })
  const token = String(res.data?.session_token || '')
  const session: AuthSession = {
    role: 'admin',
    displayName: res.data?.display_name || snapshot.status.admin_name || 'Admin',
    token,
  }
  writeStoredSession(session)
  setSnapshot({
    isLocked: false,
    role: 'admin',
    displayName: session.displayName,
  })
  return session
}

export function lockApp() {
  if (!snapshot.status.lock_enabled) return
  writeStoredSession(null)
  setSnapshot({ isLocked: true })
}

export function setAdminSession(displayName?: string, token?: string) {
  const name = displayName || snapshot.status.admin_name || 'Admin'
  const existingToken = token || readStoredSession()?.token || ''
  const session: AuthSession = { role: 'admin', displayName: name, token: existingToken }
  writeStoredSession(snapshot.status.lock_enabled ? session : null)
  setSnapshot({
    isLocked: false,
    role: 'admin',
    displayName: name,
  })
}

const AuthContext = createContext<AuthSnapshot>(snapshot)

export function AuthProvider({ children }: { children: ReactNode }) {
  const state = useAuth()
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const [state, setState] = useState<AuthSnapshot>(snapshot)

  useEffect(() => {
    const onUpdate = () => setState(snapshot)
    listeners.add(onUpdate)
    if (!initialized) {
      initialized = true
      refreshAuthStatus()
    }
    return () => {
      listeners.delete(onUpdate)
    }
  }, [])

  return {
    ...state,
    isAdmin: !state.status.lock_enabled || state.role === 'admin',
    isStaff: state.status.lock_enabled && state.role === 'staff',
    refreshStatus: refreshAuthStatus,
    login: loginWithPassword,
    sendOtp: sendRecoveryOtp,
    recover: recoverWithSecret,
    lockApp,
    setAdminSession,
  }
}