import { useState, useEffect, FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  TrendingUp, DollarSign, Receipt, CreditCard, AlertCircle, Users,
  BarChart3, Calendar, Download, AlertTriangle, ChevronRight,
  Plus, Wallet, Sparkles, Clock, Trash2, ArrowUpRight, Layers,
  MessageCircle, FileSpreadsheet, Wrench
} from 'lucide-react'
import {
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell
} from 'recharts'
import api from '../lib/api'
import { buildWhatsAppReminderUrl, formatCurrency, formatDate } from '../lib/utils'
import { useAuth } from '../contexts/AuthContext'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Modal } from '../components/ui/Modal'

type DatePreset = 'today' | 'week' | 'month' | 'fy' | 'all' | 'custom'

interface DashboardResponse {
  setup_status?: {
    incomplete: boolean
    business_name: string
  }
  kpis: {
    revenue_excl_gst: number
    billed_total_incl_gst: number
    cogs_total: number
    gross_profit: number
    gross_margin_pct: number
    total_expenses: number
    net_profit: number
    net_margin_pct: number
    avg_invoice_value: number
    paid_in_period: number
    outstanding_payments: number
    unpaid_invoice_count: number
    collection_rate_pct: number
    low_stock_count: number
    active_products_count: number
    total_customers: number
    invoice_count: number
    open_quotations_count?: number
  }
  gst: {
    output_gst: number
    input_itc: number
    net_gst_payable: number
  }
  b2b_b2c: {
    b2b_revenue: number
    b2b_count: number
    b2c_revenue: number
    b2c_count: number
  }
  payment_modes: Array<{ mode: string; amount: number; count: number }>
  expense_breakdown: Array<{ category: string; amount: number }>
  status_counts: Record<string, number>
  chart_data: Array<{ month: string; sales: number; expenses: number; profit: number }>
  top_products: Array<{ name: string; qty: number; revenue: number; profit: number; margin_pct: number }>
  top_customers: Array<{ customer_id?: number; name: string; invoices_count: number; revenue: number; profit: number }>
  low_stock_items: Array<{
    id: number
    name: string
    sku?: string
    unit: string
    stock_qty: number
    low_stock_threshold: number
    selling_price: number
  }>
  recent_invoices: Array<{
    id: number
    doc_type?: string
    invoice_number: string
    customer_name: string
    invoice_date: string
    grand_total: number
    gross_profit: number
    outstanding_amount: number
    status: string
  }>
  recent_expenses: Array<{
    id: number
    expense_number: string
    expense_date: string
    category: string
    amount: number
    payment_mode: string
    vendor_payee?: string
    notes?: string
  }>
  pending_receivables: Array<{
    id: number
    invoice_number: string
    customer_name: string
    customer_mobile?: string
    invoice_date: string
    due_date?: string | null
    is_overdue?: boolean
    grand_total?: number
    outstanding_amount: number
    status: string
  }>
}

const EXPENSE_CATEGORIES = [
  { value: 'Rent', label: 'Shop Rent' },
  { value: 'Utilities', label: 'Electricity / Internet' },
  { value: 'Salary', label: 'Staff Salary' },
  { value: 'Courier', label: 'Courier & Packaging' },
  { value: 'Marketing', label: 'Marketing / Ads' },
  { value: 'Maintenance', label: 'Repairs & Maintenance' },
  { value: 'Office Supplies', label: 'Office Supplies' },
  { value: 'Other', label: 'Other' },
]

const PAYMENT_MODES = [
  { value: 'UPI', label: 'UPI' },
  { value: 'Bank Transfer', label: 'Bank Transfer' },
  { value: 'Cash', label: 'Cash' },
  { value: 'Card', label: 'Card' },
]

const DONUT_COLORS = ['#6366f1', '#06b6d4']

function getPresetDates(preset: DatePreset): { start?: string; end?: string } {
  const now = new Date()
  const toIso = (d: Date) => d.toISOString().slice(0, 10)
  const today = toIso(now)

  if (preset === 'today') return { start: today, end: today }
  if (preset === 'week') {
    const start = new Date(now)
    start.setDate(now.getDate() - 6)
    return { start: toIso(start), end: today }
  }
  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    return { start: toIso(start), end: today }
  }
  if (preset === 'fy') {
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
    return { start: `${fyStartYear}-04-01`, end: today }
  }
  return {}
}

function getGstDeadlines() {
  const now = new Date()
  const nextDue = (day: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), day)
    if (now.getDate() > day) {
      d.setMonth(d.getMonth() + 1)
    }
    const diff = Math.ceil((d.getTime() - now.getTime()) / 86400000)
    return {
      dateLabel: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      daysLeft: Math.max(0, diff),
    }
  }
  return { gstr1: nextDue(11), gstr3b: nextDue(20) }
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'Paid':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400'
    case 'Finalized':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400'
    case 'Partially Paid':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
    case 'Overdue':
    case 'Cancelled':
      return 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
    default:
      return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
  }
}

export function Dashboard() {
  const navigate = useNavigate()
  const { isAdmin } = useAuth()
  const [data, setData] = useState<DashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [dateRange, setDateRange] = useState<DatePreset>('month')
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [chartType, setChartType] = useState<'area' | 'bar'>('area')

  // Quick Expense Modal
  const [showExpenseModal, setShowExpenseModal] = useState(false)
  const [expCategory, setExpCategory] = useState('Rent')
  const [expAmount, setExpAmount] = useState('')
  const [expMode, setExpMode] = useState('UPI')
  const [expDate, setExpDate] = useState(new Date().toISOString().slice(0, 10))
  const [expPayee, setExpPayee] = useState('')
  const [expNotes, setExpNotes] = useState('')
  const [savingExp, setSavingExp] = useState(false)

  const resolveDates = () => {
    if (dateRange === 'custom') {
      return { start: customStart || undefined, end: customEnd || undefined }
    }
    return getPresetDates(dateRange)
  }

  const fetchDashboardData = async () => {
    if (dateRange === 'custom' && !customStart && !customEnd) return
    setLoading(true)
    try {
      const { start, end } = resolveDates()
      const params = new URLSearchParams()
      if (start) params.append('start_date', start)
      if (end) params.append('end_date', end)
      const qs = params.toString() ? `?${params.toString()}` : ''
      const res = await api.get(`/reports/dashboard${qs}`)
      setData(res.data)
    } catch (error) {
      console.error('Failed to fetch dashboard data:', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchDashboardData()
  }, [dateRange, customStart, customEnd])

  const handleSaveExpense = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSavingExp(true)
      await api.post('/reports/quick-expense', {
        category: expCategory,
        amount: parseFloat(expAmount) || 0,
        payment_mode: expMode,
        expense_date: expDate,
        vendor_payee: expPayee,
        notes: expNotes,
      })
      setShowExpenseModal(false)
      setExpAmount('')
      setExpPayee('')
      setExpNotes('')
      await fetchDashboardData()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to log expense')
    } finally {
      setSavingExp(false)
    }
  }

  const handleDeleteExpense = async (id: number) => {
    if (!window.confirm('Delete this logged expense?')) return
    try {
      await api.delete(`/reports/quick-expense/${id}`)
      await fetchDashboardData()
    } catch {
      alert('Failed to delete expense')
    }
  }

  const handleExportSalesExcel = async () => {
    try {
      const { start, end } = resolveDates()
      const params = new URLSearchParams()
      if (start) params.append('start_date', start)
      if (end) params.append('end_date', end)
      const qs = params.toString() ? `?${params.toString()}` : ''
      const res = await api.get(`/reports/export/sales/excel${qs}`, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `sales_report_${dateRange}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      alert('Failed to export sales report')
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-500 border-t-transparent" />
      </div>
    )
  }

  const kpis = data?.kpis
  const gst = data?.gst
  const b2bB2c = data?.b2b_b2c
  const deadlines = getGstDeadlines()
  const shopName = data?.setup_status?.business_name || 'Scratch Computers'

  const donutData = [
    { name: 'B2B (GSTIN)', value: b2bB2c?.b2b_revenue || 0, count: b2bB2c?.b2b_count || 0 },
    { name: 'B2C (Retail)', value: b2bB2c?.b2c_revenue || 0, count: b2bB2c?.b2c_count || 0 },
  ]
  const totalMixRevenue = donutData[0].value + donutData[1].value

  const revBase = Math.max(kpis?.revenue_excl_gst || 0, 1)
  const cogsPct = Math.min(100, Math.round(((kpis?.cogs_total || 0) / revBase) * 100))
  const expPct = Math.min(100 - cogsPct, Math.round(((kpis?.total_expenses || 0) / revBase) * 100))
  const profitPct = Math.max(0, 100 - cogsPct - expPct)

  const topProducts = data?.top_products || []
  const maxProductRev = topProducts.length > 0 ? Math.max(...topProducts.map((p) => p.revenue), 1) : 1

  return (
    <div className="space-y-6 pb-10">
      {/* First-Run Setup Checklist Banner */}
      {isAdmin && data?.setup_status?.incomplete && (
        <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                Finish Your Shop Profile Before Sending Invoices
              </h3>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                Enter your Business Name, Address, Phone, GSTIN, Bank Details, and UPI ID so PDFs and 80mm receipts print with your shop details and UPI QR.
              </p>
            </div>
          </div>
          <Button size="sm" onClick={() => navigate('/settings?tab=business')} className="shrink-0">
            Complete Setup →
          </Button>
        </div>
      )}

      {/* Hero Command Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 shadow-lg border border-indigo-500/20">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              {shopName} • {isAdmin ? 'Business Command Center' : 'Counter Billing Desk'}
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              {isAdmin ? (
                <>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                    Net Profit: {formatCurrency(kpis?.net_profit || 0)}
                  </h1>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                    (kpis?.net_profit || 0) >= 0
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                      : 'bg-red-500/20 text-red-300 border border-red-400/30'
                  }`}>
                    {kpis?.net_margin_pct ?? 0}% Net Margin
                  </span>
                </>
              ) : (
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
                  Total Billed: {formatCurrency(kpis?.billed_total_incl_gst || 0)}
                </h1>
              )}
            </div>
            <p className="text-sm text-slate-300">
              {kpis?.invoice_count || 0} bills • Avg Bill {formatCurrency(kpis?.avg_invoice_value || 0)} •{' '}
              {(kpis?.open_quotations_count || 0) > 0 && (
                <span className="text-cyan-300">{kpis?.open_quotations_count} open quotes • </span>
              )}
              {isAdmin && (
                <span className="text-indigo-300">
                  GSTR-1 due {deadlines.gstr1.dateLabel} ({deadlines.gstr1.daysLeft}d) · GSTR-3B due {deadlines.gstr3b.dateLabel} ({deadlines.gstr3b.daysLeft}d)
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as DatePreset)}
              className="rounded-lg bg-slate-800/90 border border-slate-700 text-white text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">This Month</option>
              <option value="fy">This Financial Year</option>
              <option value="all">All Time</option>
              <option value="custom">Custom Range</option>
            </select>
            {dateRange === 'custom' && (
              <div className="flex gap-2">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="rounded-lg bg-slate-800 border border-slate-700 text-white text-sm px-2.5 py-1.5"
                />
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="rounded-lg bg-slate-800 border border-slate-700 text-white text-sm px-2.5 py-1.5"
                />
              </div>
            )}
            <button
              type="button"
              onClick={() => navigate('/invoices/create')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-medium transition-colors shadow-sm"
            >
              <Plus className="w-4 h-4" />
              New Invoice
            </button>
            <button
              type="button"
              onClick={() => navigate('/invoices/create?type=quotation')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-600/80 hover:bg-cyan-600 text-white text-sm font-medium transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" />
              New Quote
            </button>
            {isAdmin && (
              <>
                <button
                  type="button"
                  onClick={() => setShowExpenseModal(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-medium transition-colors"
                >
                  <Wallet className="w-4 h-4 text-rose-400" />
                  Log Expense
                </button>
                <button
                  type="button"
                  onClick={handleExportSalesExcel}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-medium transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Excel
                </button>
              </>
            )}
          </div>
        </div>

        {/* Profit Waterfall Strip (Admin Only) */}
        {isAdmin && (
          <div className="mt-5 pt-4 border-t border-white/10 space-y-2">
            <div className="flex flex-wrap justify-between text-xs text-slate-300 gap-2">
              <span>Revenue Split (Excl. GST: {formatCurrency(kpis?.revenue_excl_gst || 0)})</span>
              <div className="flex flex-wrap gap-4">
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-400" />Part Cost (COGS) {cogsPct}%</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-400" />Expenses {expPct}%</span>
                <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />Net Profit {profitPct}%</span>
              </div>
            </div>
            <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden flex">
              <div className="bg-amber-400 h-full transition-all" style={{ width: `${cogsPct}%` }} />
              <div className="bg-rose-400 h-full transition-all" style={{ width: `${expPct}%` }} />
              <div className="bg-emerald-400 h-full transition-all" style={{ width: `${profitPct}%` }} />
            </div>
          </div>
        )}
      </div>

      {/* Bento KPI Cards */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isAdmin ? 'lg:grid-cols-3 xl:grid-cols-6' : 'lg:grid-cols-4'} gap-4`}>
        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm border-l-4 border-l-blue-500">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Revenue (Excl. GST)</p>
              <p className="text-xl font-bold text-gray-900 dark:text-white mt-1">{formatCurrency(kpis?.revenue_excl_gst || 0)}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Billed: {formatCurrency(kpis?.billed_total_incl_gst || 0)}</p>
            </div>
            <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30">
              <DollarSign className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            </div>
          </div>
        </div>

        {isAdmin && (
          <>
            <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm border-l-4 border-l-emerald-500">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Gross Profit</p>
                  <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{formatCurrency(kpis?.gross_profit || 0)}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{kpis?.gross_margin_pct ?? 0}% margin • Cost {formatCurrency(kpis?.cogs_total || 0)}</p>
                </div>
                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-900/30">
                  <TrendingUp className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowExpenseModal(true)}
              className="text-left rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm hover:shadow-md transition-shadow border-l-4 border-l-rose-500"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Shop Expenses</p>
                  <p className="text-xl font-bold text-rose-600 dark:text-rose-400 mt-1">{formatCurrency(kpis?.total_expenses || 0)}</p>
                  <p className="text-xs text-rose-500 mt-1 flex items-center gap-0.5">+ Tap to log expense</p>
                </div>
                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-900/30">
                  <CreditCard className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                </div>
              </div>
            </button>

            <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm border-l-4 border-l-purple-500">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">True Net Profit</p>
                  <p className={`text-xl font-bold mt-1 ${(kpis?.net_profit || 0) >= 0 ? 'text-purple-600 dark:text-purple-400' : 'text-red-600'}`}>
                    {formatCurrency(kpis?.net_profit || 0)}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Gross − Expenses ({kpis?.net_margin_pct ?? 0}%)</p>
                </div>
                <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-900/30">
                  <BarChart3 className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                </div>
              </div>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={() => navigate('/invoices')}
          className="text-left rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm hover:shadow-md transition-shadow border-l-4 border-l-orange-500"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Pending Dues</p>
              <p className="text-xl font-bold text-orange-600 dark:text-orange-400 mt-1">{formatCurrency(kpis?.outstanding_payments || 0)}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {kpis?.unpaid_invoice_count || 0} open · {kpis?.collection_rate_pct ?? 0}% collected
              </p>
            </div>
            <div className="p-2 rounded-lg bg-orange-50 dark:bg-orange-900/30">
              <AlertCircle className="w-5 h-5 text-orange-600 dark:text-orange-400" />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/products')}
          className="text-left rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm hover:shadow-md transition-shadow border-l-4 border-l-amber-500"
        >
          <div className="flex items-start justify-between">
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Low Stock Radar</p>
              <p className={`text-xl font-bold mt-1 ${(kpis?.low_stock_count || 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600'}`}>
                {kpis?.low_stock_count || 0}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">Of {kpis?.active_products_count || 0} active parts</p>
            </div>
            <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-900/30">
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            </div>
          </div>
        </button>

        {!isAdmin && (
          <button
            type="button"
            onClick={() => navigate('/customers')}
            className="text-left rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-4 shadow-sm hover:shadow-md transition-shadow border-l-4 border-l-emerald-500"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">Invoices &amp; Customers</p>
                <p className="text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{kpis?.invoice_count || 0} Bills</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{kpis?.total_customers || 0} registered buyers</p>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-900/30">
                <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </div>
            </div>
          </button>
        )}
      </div>

      {/* Main Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-sm">
          <div className="p-5 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                {isAdmin ? 'Revenue vs. Net Profit Trend' : 'Monthly Revenue Trend'}
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {isAdmin ? 'Calculated using Selling − Part Cost (COGS) − Expenses' : 'Finalized sales revenue (excluding GST)'}
              </p>
            </div>
            <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-900 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setChartType('area')}
                className={`px-3 py-1 rounded-md transition-colors ${
                  chartType === 'area' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500'
                }`}
              >
                Area
              </button>
              <button
                type="button"
                onClick={() => setChartType('bar')}
                className={`px-3 py-1 rounded-md transition-colors ${
                  chartType === 'bar' ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500'
                }`}
              >
                Bars
              </button>
            </div>
          </div>
          <div className="p-5">
            {(!data?.chart_data || data.chart_data.length === 0) ? (
              <div className="h-72 flex items-center justify-center text-gray-500 dark:text-gray-400 text-sm">
                Finalize invoices in this period to view trends.
              </div>
            ) : (
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  {chartType === 'area' ? (
                    <AreaChart data={data.chart_data}>
                      <defs>
                        <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="colorExpenses" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.25} />
                          <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis dataKey="month" stroke="#9ca3af" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis
                        stroke="#9ca3af"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => formatCurrency(v).replace('₹', '')}
                      />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#111827', border: 'none', borderRadius: '8px', color: '#fff' }}
                        formatter={(value: any) => [formatCurrency(Number(value || 0)), '']}
                      />
                      <Area type="monotone" dataKey="sales" name="Revenue" stroke="#6366f1" strokeWidth={2} fillOpacity={1} fill="url(#colorSales)" />
                      {isAdmin && (
                        <>
                          <Area type="monotone" dataKey="profit" name="Net Profit" stroke="#10b981" strokeWidth={2} fillOpacity={1} fill="url(#colorProfit)" />
                          <Area type="monotone" dataKey="expenses" name="Expenses" stroke="#f43f5e" strokeWidth={2} fillOpacity={1} fill="url(#colorExpenses)" />
                        </>
                      )}
                    </AreaChart>
                  ) : (
                    <BarChart data={data.chart_data}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis dataKey="month" stroke="#9ca3af" fontSize={12} tickLine={false} axisLine={false} />
                      <YAxis
                        stroke="#9ca3af"
                        fontSize={12}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={(v) => formatCurrency(v).replace('₹', '')}
                      />
                      <Tooltip
                        contentStyle={{ backgroundColor: '#111827', border: 'none', borderRadius: '8px', color: '#fff' }}
                        formatter={(value: any) => [formatCurrency(Number(value || 0)), '']}
                      />
                      <Bar dataKey="sales" name="Revenue" fill="#6366f1" radius={[4, 4, 0, 0]} />
                      {isAdmin && (
                        <>
                          <Bar dataKey="profit" name="Net Profit" fill="#10b981" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="expenses" name="Expenses" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                        </>
                      )}
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-6 mt-4 text-xs font-medium text-gray-600 dark:text-gray-400">
              <span className="flex items-center gap-2"><span className="w-3 h-3 bg-indigo-500 rounded" />Revenue (Excl. GST)</span>
              {isAdmin && (
                <>
                  <span className="flex items-center gap-2"><span className="w-3 h-3 bg-emerald-500 rounded" />Net Profit</span>
                  <span className="flex items-center gap-2"><span className="w-3 h-3 bg-rose-500 rounded" />Shop Expenses</span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Stack: B2B/B2C Mix + GST/Payment Snapshot */}
        <div className="lg:col-span-4 space-y-6">
          <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-3">Sales Mix (B2B vs. Retail B2C)</h3>
            {totalMixRevenue === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 py-8 text-center">No finalized sales yet.</p>
            ) : (
              <div className="flex items-center gap-4">
                <div className="w-28 h-28 flex-shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={donutData} dataKey="value" innerRadius={28} outerRadius={48} paddingAngle={3}>
                        {donutData.map((_, idx) => (
                          <Cell key={idx} fill={DONUT_COLORS[idx]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value: any) => formatCurrency(Number(value || 0))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex-1 space-y-2.5 text-xs">
                  {donutData.map((d, idx) => {
                    const pct = Math.round((d.value / totalMixRevenue) * 100)
                    return (
                      <div key={d.name}>
                        <div className="flex justify-between font-medium text-gray-900 dark:text-white">
                          <span className="flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: DONUT_COLORS[idx] }} />
                            {d.name}
                          </span>
                          <span>{pct}%</span>
                        </div>
                        <p className="text-gray-500 dark:text-gray-400 pl-4">
                          {formatCurrency(d.value)} ({d.count} bills)
                        </p>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                {isAdmin ? 'GST & Payment Modes' : 'Collections by Mode'}
              </h3>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/gst-reports')}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
                >
                  GST Hub <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {isAdmin && (
              <div className="space-y-2 text-sm mb-4 pb-3 border-b dark:border-gray-700">
                <div className="flex justify-between">
                  <span className="text-gray-500 dark:text-gray-400">Output GST Collected</span>
                  <span className="font-semibold text-gray-900 dark:text-white">{formatCurrency(gst?.output_gst || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 dark:text-gray-400">Eligible Purchase ITC</span>
                  <span className="font-semibold text-emerald-600">{formatCurrency(gst?.input_itc || 0)}</span>
                </div>
                <div className="flex justify-between pt-2 border-t dark:border-gray-700 font-bold">
                  <span className="text-gray-900 dark:text-white">Est. Net GST Payable</span>
                  <span className="text-orange-600">{formatCurrency(gst?.net_gst_payable || 0)}</span>
                </div>
              </div>
            )}

            {data?.payment_modes && data.payment_modes.length > 0 ? (
              <div>
                {isAdmin && <p className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Collections by Mode</p>}
                <div className="flex flex-wrap gap-2">
                  {data.payment_modes.map((pm) => (
                    <span
                      key={pm.mode}
                      className="px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-700/70 text-xs font-medium text-gray-700 dark:text-gray-200"
                    >
                      {pm.mode}: {formatCurrency(pm.amount)}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-gray-500 dark:text-gray-400">No recorded payments in this period.</p>
            )}
          </div>
        </div>
      </div>

      {/* Leaderboards & Expenses Row */}
      <div className={`grid grid-cols-1 ${isAdmin ? 'lg:grid-cols-3' : 'lg:grid-cols-2'} gap-6`}>
        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">Top Hardware &amp; Services</h3>
            <button type="button" onClick={() => navigate('/products')} className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
              Catalog →
            </button>
          </div>
          <div className="space-y-3.5">
            {topProducts.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-6">No product sales in this period.</p>
            ) : (
              topProducts.map((prod) => {
                const pct = Math.max(8, Math.round((prod.revenue / maxProductRev) * 100))
                return (
                  <div key={prod.name} className="space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-medium text-gray-900 dark:text-white truncate pr-2">{prod.name}</span>
                      <span className="text-xs text-gray-500 whitespace-nowrap">{prod.qty} sold</span>
                    </div>
                    <div className="w-full h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                      <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400">
                      <span>Rev: {formatCurrency(prod.revenue)}</span>
                      {isAdmin && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          Profit: {formatCurrency(prod.profit)} ({prod.margin_pct}%)
                        </span>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">Top Buyers</h3>
            <button type="button" onClick={() => navigate('/customers')} className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
              All ({kpis?.total_customers || 0}) →
            </button>
          </div>
          <div className="space-y-2.5">
            {(!data?.top_customers || data.top_customers.length === 0) ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-6">No customer bills in this period.</p>
            ) : (
              data.top_customers.map((cust, i) => (
                <div
                  key={`${cust.name}-${i}`}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-gray-50 dark:bg-gray-700/40"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 flex items-center justify-center text-xs font-bold flex-shrink-0">
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{cust.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{cust.invoices_count} bill(s)</p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0 ml-2">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">{formatCurrency(cust.revenue)}</p>
                    {isAdmin && (
                      <p className="text-xs text-emerald-600 dark:text-emerald-400">+{formatCurrency(cust.profit)}</p>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {isAdmin && (
          <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">Shop Expenses Log</h3>
              <button
                type="button"
                onClick={() => setShowExpenseModal(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" /> Add Expense
              </button>
            </div>
            {(!data?.recent_expenses || data.recent_expenses.length === 0) ? (
              <div className="text-center py-6 text-sm text-gray-500 dark:text-gray-400">
                <p>No shop expenses logged in this period.</p>
                <p className="text-xs mt-1">Log rent, electricity, or salaries to compute true Net Profit.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {data.recent_expenses.map((exp) => (
                  <div
                    key={exp.id}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-rose-50/60 dark:bg-rose-900/15 border border-rose-100 dark:border-rose-900/30"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                        {exp.category}{exp.vendor_payee ? ` — ${exp.vendor_payee}` : ''}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {formatDate(exp.expense_date)} · {exp.payment_mode}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                      <span className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                        -{formatCurrency(exp.amount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteExpense(exp.id)}
                        className="p-1 text-gray-400 hover:text-red-600"
                        aria-label="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Row: Recent Invoices + Pending Receivables + Low Stock Radar */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">Recent Invoices</h3>
            <button
              type="button"
              onClick={() => navigate('/invoices')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
            >
              View All <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {(!data?.recent_invoices || data.recent_invoices.length === 0) ? (
            <div className="text-center py-8 text-gray-500 dark:text-gray-400 text-sm">
              <Calendar className="w-9 h-9 mx-auto mb-2 opacity-50" />
              <p>No invoices in this period</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.recent_invoices.map((inv) => (
                <button
                  key={inv.id}
                  type="button"
                  onClick={() => navigate(`/invoices/${inv.id}`)}
                  className="w-full text-left flex items-center justify-between p-2.5 bg-gray-50 dark:bg-gray-700/40 hover:bg-gray-100 dark:hover:bg-gray-700/70 rounded-lg transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 bg-indigo-100 dark:bg-indigo-900/30 rounded-lg flex items-center justify-center flex-shrink-0">
                      <Receipt className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                        {inv.invoice_number} — {inv.customer_name}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {formatDate(inv.invoice_date)}
                        {isAdmin ? ` · +${formatCurrency(inv.gross_profit)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0 ml-2">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">{formatCurrency(inv.grand_total)}</p>
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-medium ${getStatusBadgeClass(inv.status)}`}>
                      {inv.status}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pending Customer Payments with 1-Click WhatsApp Reminder */}
        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-orange-500" />
              Pending Customer Payments
            </h3>
            {(kpis?.unpaid_invoice_count || 0) > 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300">
                {kpis?.unpaid_invoice_count} open
              </span>
            )}
          </div>
          {(!data?.pending_receivables || data.pending_receivables.length === 0) ? (
            <div className="text-center py-8 text-sm text-gray-500 dark:text-gray-400">
              All finalized invoices are paid.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.pending_receivables.map((inv) => {
                const waUrl = buildWhatsAppReminderUrl({
                  mobile: inv.customer_mobile,
                  customerName: inv.customer_name,
                  invoiceNumber: inv.invoice_number,
                  amountDue: inv.outstanding_amount,
                  businessName: shopName,
                })
                return (
                  <div
                    key={inv.id}
                    onClick={() => navigate(`/invoices/${inv.id}`)}
                    className="cursor-pointer flex items-center justify-between p-2.5 bg-orange-50/70 dark:bg-orange-900/20 hover:bg-orange-100/70 dark:hover:bg-orange-900/30 border border-orange-200 dark:border-orange-800 rounded-lg transition-colors gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium text-orange-900 dark:text-orange-200 truncate">
                          {inv.invoice_number} — {inv.customer_name}
                        </p>
                        {inv.is_overdue && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-600 text-white">OVERDUE</span>
                        )}
                      </div>
                      <p className="text-xs text-orange-700 dark:text-orange-400">
                        {inv.due_date ? `Due: ${formatDate(inv.due_date)}` : `Date: ${formatDate(inv.invoice_date)}`}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-bold text-orange-700 dark:text-orange-300">{formatCurrency(inv.outstanding_amount)}</p>
                        <span className="text-[11px] text-orange-600 dark:text-orange-400">Tap to pay →</span>
                      </div>
                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                          title="Send WhatsApp Reminder"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Low Stock Radar */}
        <div className="rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-500" />
              Low Stock &amp; Reorder Radar
            </h3>
            <button
              type="button"
              onClick={() => navigate('/products')}
              className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
            >
              Manage Stock <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {(!data?.low_stock_items || data.low_stock_items.length === 0) ? (
            <div className="text-center py-8 text-sm text-gray-500 dark:text-gray-400">
              All catalog products are sufficiently stocked.
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.low_stock_items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-900/20"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{item.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {item.sku ? `SKU: ${item.sku} · ` : ''}Reorder at {item.low_stock_threshold} {item.unit}
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold flex-shrink-0 ml-2 ${
                    item.stock_qty <= 0
                      ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                  }`}>
                    {item.stock_qty <= 0 ? 'Out of Stock' : `${item.stock_qty} ${item.unit}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Shortcuts Bar */}
      <div className={`grid grid-cols-2 ${isAdmin ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-3`}>
        <button
          type="button"
          onClick={() => navigate('/invoices/create')}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-indigo-400 transition-colors"
        >
          <Receipt className="w-5 h-5 text-indigo-600" />
          <span className="text-sm font-medium text-gray-900 dark:text-white">Create Invoice</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/products')}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-amber-400 transition-colors"
        >
          <Layers className="w-5 h-5 text-amber-600" />
          <span className="text-sm font-medium text-gray-900 dark:text-white">Products &amp; Bundles</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/customers')}
          className="flex items-center gap-3 p-3.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-emerald-400 transition-colors"
        >
          <Users className="w-5 h-5 text-emerald-600" />
          <span className="text-sm font-medium text-gray-900 dark:text-white">Customers ({kpis?.total_customers || 0})</span>
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => navigate('/gst-reports')}
            className="flex items-center gap-3 p-3.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:border-purple-400 transition-colors"
          >
            <BarChart3 className="w-5 h-5 text-purple-600" />
            <span className="text-sm font-medium text-gray-900 dark:text-white">GST &amp; CA Bundle</span>
          </button>
        )}
      </div>

      {/* Quick Expense Modal */}
      {isAdmin && (
        <Modal isOpen={showExpenseModal} onClose={() => setShowExpenseModal(false)} title="Log Shop Expense">
          <form onSubmit={handleSaveExpense} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Select
                label="Category *"
                value={expCategory}
                onChange={(e) => setExpCategory(e.target.value)}
                options={EXPENSE_CATEGORIES}
              />
              <Input
                label="Date *"
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Amount (₹) *"
                type="number"
                step="0.01"
                min="1"
                required
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="0.00"
              />
              <Select
                label="Payment Mode"
                value={expMode}
                onChange={(e) => setExpMode(e.target.value)}
                options={PAYMENT_MODES}
              />
            </div>
            <Input
              label="Paid To (Optional)"
              value={expPayee}
              onChange={(e) => setExpPayee(e.target.value)}
              placeholder="e.g., Landlord, BSES, Staff"
            />
            <Input
              label="Notes (Optional)"
              value={expNotes}
              onChange={(e) => setExpNotes(e.target.value)}
              placeholder="December shop rent / electricity bill"
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowExpenseModal(false)}>Cancel</Button>
              <Button type="submit" disabled={savingExp}>{savingExp ? 'Saving...' : 'Save Expense'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}