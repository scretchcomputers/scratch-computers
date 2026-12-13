import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Dashboard } from './pages/Dashboard'
import { Invoices } from './pages/Invoices'
import { InvoiceDetail } from './pages/InvoiceDetail'
import { InvoiceCreate } from './pages/InvoiceCreate'
import { Products } from './pages/Products'
import { Customers } from './pages/Customers'
import { Purchases } from './pages/Purchases'
import { GstReports } from './pages/GstReports'
import { Settings } from './pages/Settings'
import { Updates } from './pages/Updates'
import { Layout } from './components/Layout'
import { LockScreen } from './components/LockScreen'
import { ErrorBoundary } from './components/ErrorBoundary'
import { useAuth } from './contexts/AuthContext'

function App() {
  const { loading, isLocked, status, lockApp } = useAuth()

  // Auto-lock timer when enabled in Settings -> Security & Lock
  useEffect(() => {
    const mins = Number(status.auto_lock_minutes || 0)
    if (!status.lock_enabled || isLocked || mins <= 0) return

    let timer = window.setTimeout(() => lockApp(), mins * 60 * 1000)
    const resetTimer = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => lockApp(), mins * 60 * 1000)
    }

    const events = ['mousedown', 'keydown', 'touchstart', 'scroll']
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }))
    return () => {
      window.clearTimeout(timer)
      events.forEach((ev) => window.removeEventListener(ev, resetTimer))
    }
  }, [status.lock_enabled, status.auto_lock_minutes, isLocked])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
        <div className="animate-spin rounded-full h-9 w-9 border-b-2 border-indigo-400"></div>
      </div>
    )
  }

  if (status.lock_enabled && isLocked) {
    return <LockScreen />
  }

  return (
    <ErrorBoundary>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/invoices/create" element={<InvoiceCreate />} />
          <Route path="/invoices/edit/:id" element={<InvoiceCreate />} />
          <Route path="/invoices/:id/edit" element={<InvoiceCreate />} />
          <Route path="/invoices/:id" element={<InvoiceDetail />} />
          <Route path="/products" element={<Products />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/purchases" element={<Purchases />} />
          <Route path="/gst-reports" element={<GstReports />} />
          <Route path="/updates" element={<Updates />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </ErrorBoundary>
  )
}

export default App