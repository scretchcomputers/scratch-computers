import { useState, useEffect, useRef, ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard, FileText, Users, Settings, Layers,
  Menu, X, ChevronRight, Sun, Moon, Bell, BarChart3,
  Lock, Shield, AlertCircle, AlertTriangle, Calendar, HardDrive, LogOut,
  Palette, Check, Sparkles
} from 'lucide-react'
import { useTheme } from '../contexts/ThemeContext'
import { useAuth } from '../contexts/AuthContext'
import { LockScreen } from './LockScreen'
import api from '../lib/api'

interface AppNotification {
  id: string
  type: 'payment' | 'stock' | 'gst' | 'backup'
  severity: 'danger' | 'warning' | 'info'
  title: string
  message: string
  link: string
  admin_only?: boolean
}

const ALL_NAV = [
  { name: 'Dashboard', href: '/', icon: LayoutDashboard, adminOnly: false },
  { name: 'Invoices', href: '/invoices', icon: FileText, adminOnly: false },
  { name: 'Products', href: '/products', icon: Layers, adminOnly: false },
  { name: 'Customers', href: '/customers', icon: Users, adminOnly: false },
  { name: 'GST Reports', href: '/gst-reports', icon: BarChart3, adminOnly: true },
  { name: 'Updates', href: '/updates', icon: Sparkles, adminOnly: false },
  { name: 'Settings', href: '/settings', icon: Settings, adminOnly: true },
]

interface LayoutProps {
  children?: ReactNode
}

export function Layout({ children }: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { themeId, currentTheme, isDark, setTheme, toggleDarkLight, themes } = useTheme()
  const { loading, isLocked, isAdmin, isStaff, displayName, status, lockApp } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  const [alerts, setAlerts] = useState<AppNotification[]>([])
  const [showNotifMenu, setShowNotifMenu] = useState(false)
  const [showProfileMenu, setShowProfileMenu] = useState(false)
  const [showThemeMenu, setShowThemeMenu] = useState(false)

  const notifRef = useRef<HTMLDivElement>(null)
  const profileRef = useRef<HTMLDivElement>(null)
  const themeRef = useRef<HTMLDivElement>(null)

  const fetchNotifications = async () => {
    try {
      const res = await api.get('/reports/notifications')
      const list: AppNotification[] = res.data?.alerts || []
      setAlerts(isStaff ? list.filter((a) => !a.admin_only) : list)
    } catch {
      // ignore transient network errors
    }
  }

  useEffect(() => {
    if (isLocked) return
    fetchNotifications()
    const interval = setInterval(fetchNotifications, 30000)
    return () => clearInterval(interval)
  }, [isLocked, isStaff])

  useEffect(() => {
    if (!loading && !isLocked && isStaff) {
      if (location.pathname.startsWith('/settings') || location.pathname.startsWith('/gst-reports')) {
        navigate('/', { replace: true })
      }
    }
  }, [loading, isLocked, isStaff, location.pathname, navigate])

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifMenu(false)
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false)
      }
      if (themeRef.current && !themeRef.current.contains(e.target as Node)) {
        setShowThemeMenu(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  useEffect(() => {
    if (!status.lock_enabled || !status.auto_lock_minutes || status.auto_lock_minutes <= 0 || isLocked) {
      return
    }
    let timer: ReturnType<typeof setTimeout>
    const resetTimer = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        lockApp()
      }, status.auto_lock_minutes * 60 * 1000)
    }
    const events = ['mousemove', 'keydown', 'click', 'scroll']
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }))
    resetTimer()
    return () => {
      clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, resetTimer))
    }
  }, [status.lock_enabled, status.auto_lock_minutes, isLocked, lockApp])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-primary-500 border-t-transparent" />
      </div>
    )
  }

  if (isLocked) {
    return <LockScreen />
  }

  const navigation = ALL_NAV.filter((item) => !item.adminOnly || isAdmin)
  const initials = (displayName || 'SC')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .toUpperCase()
    .slice(0, 2) || 'SC'

  const getAlertIcon = (alert: AppNotification) => {
    if (alert.type === 'stock') return <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
    if (alert.type === 'gst') return <Calendar className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
    if (alert.type === 'backup') return <HardDrive className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
    return <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${alert.severity === 'danger' ? 'text-red-500' : 'text-orange-500'}`} />
  }

  const lightThemes = themes.filter((t) => t.mode === 'light')
  const darkThemes = themes.filter((t) => t.mode === 'dark')

  return (
    <div className="min-h-screen app-shell-bg transition-colors duration-200">
      <div
        className={`fixed inset-0 z-40 bg-black/50 transition-opacity lg:hidden ${sidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={() => setSidebarOpen(false)}
      />

      <aside className={`fixed inset-y-0 left-0 z-50 w-64 app-sidebar-bg border-r transform transition-transform duration-200 lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex flex-col h-full">
          <div className="flex items-center justify-between h-16 px-4 border-b border-gray-200 dark:border-gray-700 bg-gray-950">
            <div className="flex items-center flex-1 min-w-0">
              <img
                src="/logo.png"
                alt="Scratch Computers"
                className="h-10 w-auto max-w-full object-contain"
              />
            </div>
            <button
              className="lg:hidden p-2 rounded-lg text-gray-300 hover:bg-gray-800"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="flex-1 px-4 py-4 space-y-1 overflow-y-auto">
            {navigation.map((item) => (
              <NavLink
                key={item.name}
                to={item.href}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-primary-50 text-primary-700 dark:bg-primary-900/30 dark:text-primary-300'
                      : 'text-gray-600 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800'
                  }`
                }
                onClick={() => setSidebarOpen(false)}
              >
                <item.icon className="w-5 h-5" />
                {item.name}
              </NavLink>
            ))}
          </nav>

          <div className="p-4 border-t border-gray-200 dark:border-gray-700">
            <div className="flex items-center gap-2.5 p-2 rounded-lg bg-gray-50 dark:bg-gray-700/60">
              <img src="/icon.png" alt="Scratch Computers" className="w-8 h-8 rounded-lg object-contain flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-white truncate">Scratch Computers</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">v1.0.0 • {currentTheme.name}</p>
              </div>
            </div>
          </div>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 bg-white/80 dark:bg-gray-800/80 backdrop-blur-sm border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between h-16 px-4 sm:px-6 lg:px-8">
            <div className="flex items-center gap-4">
              <button
                className="lg:hidden p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700"
                onClick={() => setSidebarOpen(true)}
                aria-label="Open sidebar"
              >
                <Menu className="w-6 h-6" />
              </button>
              <h1 className="text-xl font-semibold text-gray-900 dark:text-white hidden sm:block">
                Scratch Computers
              </h1>
            </div>

            <div className="flex items-center gap-2.5">
              {/* 8-Theme Switcher Dropdown */}
              <div className="relative" ref={themeRef}>
                <button
                  type="button"
                  onClick={() => {
                    setShowThemeMenu(!showThemeMenu)
                    setShowNotifMenu(false)
                    setShowProfileMenu(false)
                  }}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 text-xs font-medium text-gray-700 dark:text-gray-200 transition-colors"
                  title="Switch App Theme"
                >
                  <span
                    className="w-3 h-3 rounded-full ring-1 ring-black/10"
                    style={{ backgroundColor: currentTheme.accentSwatch }}
                  />
                  <Palette className="w-4 h-4" />
                  <span className="hidden md:inline">{currentTheme.name}</span>
                </button>

                {showThemeMenu && (
                  <div className="absolute right-0 mt-2 w-72 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl z-50 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        Choose Theme (8)
                      </span>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowThemeMenu(false)
                            navigate('/settings?tab=appearance')
                          }}
                          className="text-xs text-primary-600 dark:text-primary-400 hover:underline"
                        >
                          Customize
                        </button>
                      )}
                    </div>

                    <div className="p-2.5 space-y-3 max-h-96 overflow-y-auto">
                      <div>
                        <p className="px-1.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Light Themes
                        </p>
                        <div className="space-y-1">
                          {lightThemes.map((t) => {
                            const active = t.id === themeId
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  setTheme(t.id)
                                  setShowThemeMenu(false)
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                                  active
                                    ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 font-semibold'
                                    : 'hover:bg-gray-100 dark:hover:bg-gray-700/60 text-gray-700 dark:text-gray-200'
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className="flex items-center -space-x-1">
                                    <span className="w-4 h-4 rounded-full border border-gray-300" style={{ backgroundColor: t.bgSwatch }} />
                                    <span className="w-4 h-4 rounded-full border border-white" style={{ backgroundColor: t.accentSwatch }} />
                                  </div>
                                  <span>{t.name}</span>
                                </div>
                                {active && <Check className="w-3.5 h-3.5 text-primary-600" />}
                              </button>
                            )
                          })}
                        </div>
                      </div>

                      <div>
                        <p className="px-1.5 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                          Dark Themes
                        </p>
                        <div className="space-y-1">
                          {darkThemes.map((t) => {
                            const active = t.id === themeId
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                  setTheme(t.id)
                                  setShowThemeMenu(false)
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                                  active
                                    ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 font-semibold'
                                    : 'hover:bg-gray-100 dark:hover:bg-gray-700/60 text-gray-700 dark:text-gray-200'
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div className="flex items-center -space-x-1">
                                    <span className="w-4 h-4 rounded-full border border-gray-600" style={{ backgroundColor: t.bgSwatch }} />
                                    <span className="w-4 h-4 rounded-full border border-gray-900" style={{ backgroundColor: t.accentSwatch }} />
                                  </div>
                                  <span>{t.name}</span>
                                </div>
                                {active && <Check className="w-3.5 h-3.5 text-primary-400" />}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                onClick={toggleDarkLight}
                className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Quick switch to Light' : 'Quick switch to Dark'}
              >
                {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
              </button>

              {/* Notification Bell Dropdown */}
              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  onClick={() => {
                    const next = !showNotifMenu
                    setShowNotifMenu(next)
                    setShowProfileMenu(false)
                    setShowThemeMenu(false)
                    if (next) fetchNotifications()
                  }}
                  className="relative p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                  aria-label="Notifications"
                >
                  <Bell className="w-5 h-5" />
                  {alerts.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 bg-red-500 text-white text-xs font-medium rounded-full flex items-center justify-center">
                      {alerts.length}
                    </span>
                  )}
                </button>

                {showNotifMenu && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                      <span className="text-sm font-semibold text-gray-900 dark:text-white">
                        Alerts &amp; Reminders ({alerts.length})
                      </span>
                      <button
                        type="button"
                        onClick={fetchNotifications}
                        className="text-xs text-primary-600 dark:text-primary-400 hover:underline"
                      >
                        Refresh
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 dark:divide-gray-700">
                      {alerts.length === 0 ? (
                        <div className="p-6 text-center text-sm text-gray-500 dark:text-gray-400">
                          All clear! No pending dues, low stock, or urgent deadlines.
                        </div>
                      ) : (
                        alerts.map((alert) => (
                          <button
                            key={alert.id}
                            type="button"
                            onClick={() => {
                              setShowNotifMenu(false)
                              navigate(alert.link)
                            }}
                            className="w-full text-left p-3.5 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors flex items-start gap-3"
                          >
                            {getAlertIcon(alert)}
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{alert.title}</p>
                              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{alert.message}</p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Profile Menu Dropdown */}
              <div className="relative" ref={profileRef}>
                <button
                  type="button"
                  onClick={() => {
                    setShowProfileMenu(!showProfileMenu)
                    setShowNotifMenu(false)
                    setShowThemeMenu(false)
                  }}
                  className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                >
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
                    isStaff ? 'bg-amber-100 dark:bg-amber-900/40' : 'bg-primary-100 dark:bg-primary-900'
                  }`}>
                    <span className={`font-medium text-xs ${
                      isStaff ? 'text-amber-700 dark:text-amber-300' : 'text-primary-700 dark:text-primary-300'
                    }`}>
                      {initials}
                    </span>
                  </div>
                  <div className="hidden md:block text-left">
                    <p className="text-sm font-medium text-gray-900 dark:text-white leading-tight">{displayName}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 leading-tight">
                      {isStaff ? 'Staff Access' : 'Administrator'}
                    </p>
                  </div>
                  <ChevronRight className={`w-4 h-4 text-gray-400 transition-transform ${showProfileMenu ? 'rotate-90' : ''}`} />
                </button>

                {showProfileMenu && (
                  <div className="absolute right-0 mt-2 w-60 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-xl z-50 overflow-hidden">
                    <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40">
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">{displayName}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {status.lock_enabled
                          ? (isStaff ? 'Counter Staff (Profit & Settings hidden)' : 'Admin • App Lock Active')
                          : 'App Lock Disabled'}
                      </p>
                    </div>
                    <div className="p-1.5 space-y-1">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileMenu(false)
                            navigate('/settings?tab=security')
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                        >
                          <Shield className="w-4 h-4 text-indigo-500" />
                          {status.lock_enabled ? 'Security & Password' : 'Enable Password Lock'}
                        </button>
                      )}
                      {status.lock_enabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowProfileMenu(false)
                            lockApp()
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                        >
                          {isStaff ? <LogOut className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                          {isStaff ? 'Switch to Admin / Lock' : 'Lock App Now'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        <main className="p-4 sm:p-6 lg:p-8">
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  )
}