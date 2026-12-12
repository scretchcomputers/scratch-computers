import { useState, useEffect, FormEvent } from 'react'
import { Lock, Eye, EyeOff, KeyRound, HelpCircle, ArrowLeft, ShieldCheck, AlertCircle } from 'lucide-react'
import api from '../lib/api'
import { useAuth } from '../contexts/AuthContext'
import { Button } from './ui/Button'

export function LockScreen() {
  const { status, login, recover, refreshStatus } = useAuth()
  const [businessName, setBusinessName] = useState('Scratch Computers')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Forgot Password / Recovery state
  const [mode, setMode] = useState<'login' | 'recover'>('login')
  const [recoverMethod, setRecoverMethod] = useState<'recovery_key' | 'security_question'>('recovery_key')
  const [secretInput, setSecretInput] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [recoverSuccess, setRecoverSuccess] = useState<string | null>(null)

  useEffect(() => {
    api.get('/settings')
      .then((res) => {
        if (res.data?.business_name) {
          setBusinessName(res.data.business_name)
        }
      })
      .catch(() => {})
  }, [])

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    if (!password) {
      setError('Please enter your password or PIN.')
      return
    }
    try {
      setSubmitting(true)
      setError(null)
      await login(password)
      setPassword('')
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Incorrect password or PIN')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRecover = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    if (!secretInput.trim()) {
      setError(recoverMethod === 'recovery_key' ? 'Enter your Recovery Key.' : 'Enter your security answer.')
      return
    }
    if (newPassword.length < 4) {
      setError('New password must be at least 4 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    try {
      setSubmitting(true)
      await recover(recoverMethod, secretInput.trim(), newPassword)
      setRecoverSuccess('Password updated and unlocked!')
      await refreshStatus()
    } catch (err: any) {
      setError(err.response?.data?.detail || 'Verification failed. Check your details and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl bg-slate-900/90 backdrop-blur-md border border-indigo-500/25 shadow-2xl overflow-hidden">
        <div className="px-6 pt-8 pb-6 text-center border-b border-white/10 bg-slate-950/60">
          <div className="flex justify-center mb-4">
            <img
              src="/logo.png"
              alt={businessName}
              className="h-12 w-auto object-contain"
              onError={(e) => {
                e.currentTarget.style.display = 'none'
              }}
            />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium mb-2">
            <Lock className="w-3.5 h-3.5" />
            {mode === 'login' ? 'Application Locked' : 'Offline Password Recovery'}
          </div>
          <h1 className="text-xl font-bold text-white">{businessName}</h1>
          <p className="text-xs text-slate-400 mt-1">
            {mode === 'login'
              ? status.staff_enabled
                ? `Enter ${status.admin_name} Password or ${status.staff_name} PIN`
                : `Enter ${status.admin_name} Password to continue`
              : 'Verify your Recovery Key or Security Question'}
          </p>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-red-500/15 border border-red-500/30 text-red-200 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          {recoverSuccess && (
            <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-xs">
              <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{recoverSuccess}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  {status.staff_enabled ? 'Password / Staff PIN' : 'Admin Password'}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password..."
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white px-4 py-2.5 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <Button type="submit" className="w-full py-2.5" disabled={submitting}>
                {submitting ? 'Verifying...' : 'Unlock Workspace'}
              </Button>

              <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
                <span>
                  {status.staff_enabled ? 'Staff PIN restricts Profit & Settings' : 'Protected locally on this PC'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setError(null)
                    setMode('recover')
                    setRecoverMethod(status.has_recovery_key ? 'recovery_key' : 'security_question')
                  }}
                  className="text-indigo-300 hover:text-indigo-200 font-medium"
                >
                  Forgot Password?
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleRecover} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!status.has_recovery_key}
                  onClick={() => { setRecoverMethod('recovery_key'); setSecretInput(''); setError(null) }}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    recoverMethod === 'recovery_key'
                      ? 'bg-indigo-500/25 border-indigo-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white disabled:opacity-40'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Recovery Key
                </button>
                <button
                  type="button"
                  disabled={!status.has_security_question}
                  onClick={() => { setRecoverMethod('security_question'); setSecretInput(''); setError(null) }}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium border transition-colors ${
                    recoverMethod === 'security_question'
                      ? 'bg-indigo-500/25 border-indigo-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white disabled:opacity-40'
                  }`}
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  Security Question
                </button>
              </div>

              {recoverMethod === 'recovery_key' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Recovery Key (from Scratch_Recovery_Key.txt)
                  </label>
                  <input
                    type="text"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value.toUpperCase())}
                    placeholder="SC-XXXX-XXXX-XXXX"
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white font-mono px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-indigo-300 mb-1">
                    {status.security_question || 'Security Question'}
                  </label>
                  <input
                    type="text"
                    value={secretInput}
                    onChange={(e) => setSecretInput(e.target.value)}
                    placeholder="Your answer..."
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">New Password</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min 4 chars"
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Confirm Password</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter"
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 text-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full py-2.5" disabled={submitting}>
                {submitting ? 'Resetting...' : 'Reset Admin Password & Unlock'}
              </Button>

              <button
                type="button"
                onClick={() => { setMode('login'); setError(null) }}
                className="w-full inline-flex items-center justify-center gap-1.5 text-xs text-slate-400 hover:text-white pt-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}