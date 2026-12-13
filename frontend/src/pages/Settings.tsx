import { useState, useEffect, ChangeEvent, FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Building2, Landmark, FileText, Download,
  Upload, Save, AlertCircle, CheckCircle2,
  Database, Trash2, RefreshCw, ShieldAlert, HardDrive,
  Lock, Unlock, KeyRound, Copy, Check, UserCheck, QrCode, Mail,
  Palette, Sun, Moon, Cloud, CloudUpload, CloudDownload,
  Printer, Image as ImageIcon, X
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Modal } from '../components/ui/Modal'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import api from '../lib/api'

interface BusinessSettingsData {
  business_name: string
  tagline: string
  logo_url: string
  logo_data_uri?: string
  address: string
  city: string
  state: string
  pincode: string
  country: string
  phone: string
  alt_phone: string
  email: string
  gstin: string
  pan: string
  bank_name: string
  bank_account_name: string
  bank_account_number: string
  bank_ifsc: string
  bank_account_type: string
  bank_branch: string
  upi_id: string
  smtp_email: string
  smtp_app_password: string
  smtp_sender_name: string
  has_smtp_password?: boolean
  razorpay_key_id: string
  razorpay_key_secret: string
  has_razorpay_secret?: boolean
  default_gst_rate: number
  default_purchase_gst_inclusive: boolean
  default_selling_gst_inclusive: boolean
  default_state: string
  invoice_prefix: string
  next_invoice_number: number
  quotation_prefix: string
  next_quotation_number: number
  invoice_terms: string
  pdf_theme_color: string
  pdf_color_mode: 'color' | 'bw'
  pdf_show_logo: boolean
  currency_symbol: string
  date_format: string
  auto_backup_enabled: boolean
  auto_backup_frequency: string
  custom_backup_location: string
  cloud_mode?: boolean
  db_engine?: string
}

interface BackupLogEntry {
  id: number
  backup_filename: string
  backup_path: string
  file_size_bytes: number
  backup_type: string
  status: string
  error_message?: string
  created_at: string
}

interface DatabaseStats {
  engine: string
  cloud_mode?: boolean
  database_path: string
  file_size_bytes: number
  counts: {
    customers: number
    catalog_items: number
    invoices: number
    invoice_items: number
    invoice_payments: number
    purchases: number
    expenses: number
    backup_logs: number
  }
  recent_backups: BackupLogEntry[]
}

interface CloudSyncStatus {
  cloud_mode?: boolean
  db_engine?: string
  detected: boolean
  cloud_folder: string
  cloud_sync_enabled: boolean
  custom_cloud_dir: string
  snapshots: Array<{
    filename: string
    path: string
    size_bytes: number
    modified_at: string
  }>
}

type ResetMode = 'transactions' | 'all_data' | 'factory'
type SettingsTab = 'business' | 'appearance' | 'invoicing' | 'security' | 'reports' | 'database'

const RESET_OPTIONS: Record<ResetMode, { title: string; summary: string; buttonLabel: string }> = {
  transactions: {
    title: 'Reset Transactions Only',
    summary: 'Deletes all invoices, quotations, invoice items, payments, purchases, and expenses, and resets numbering to 1001. Customers, catalog items, bundles, and business settings are kept.',
    buttonLabel: 'Reset Transactions',
  },
  all_data: {
    title: 'Reset All Business Data',
    summary: 'Deletes all transactions, customers, catalog items, bundles, and backup logs, and resets numbering to 1001. Business profile and bank settings are kept.',
    buttonLabel: 'Reset All Data',
  },
  factory: {
    title: 'Factory Reset Everything',
    summary: 'Wipes every table in the database—including all invoices, customers, catalog items, logs, and business/bank settings—and clears profile fields.',
    buttonLabel: 'Factory Reset',
  },
}

const defaultSettings: BusinessSettingsData = {
  business_name: '',
  tagline: '',
  logo_url: '',
  logo_data_uri: '',
  address: '',
  city: '',
  state: '',
  pincode: '',
  country: 'India',
  phone: '',
  alt_phone: '',
  email: '',
  gstin: '',
  pan: '',
  bank_name: '',
  bank_account_name: '',
  bank_account_number: '',
  bank_ifsc: '',
  bank_account_type: 'Current',
  bank_branch: '',
  upi_id: '',
  smtp_email: '',
  smtp_app_password: '',
  smtp_sender_name: '',
  has_smtp_password: false,
  razorpay_key_id: '',
  razorpay_key_secret: '',
  has_razorpay_secret: false,
  default_gst_rate: 18,
  default_purchase_gst_inclusive: false,
  default_selling_gst_inclusive: false,
  default_state: '',
  invoice_prefix: 'INV-',
  next_invoice_number: 1001,
  quotation_prefix: 'QT-',
  next_quotation_number: 1001,
  invoice_terms: '',
  pdf_theme_color: '#1E40AF',
  pdf_color_mode: 'color',
  pdf_show_logo: true,
  currency_symbol: '₹',
  date_format: 'DD/MM/YYYY',
  auto_backup_enabled: true,
  auto_backup_frequency: 'daily',
  custom_backup_location: '',
  cloud_mode: false,
  db_engine: 'sqlite',
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function normalizeCurrency(symbol?: string): string {
  if (!symbol || symbol.includes('â') || symbol.includes('Ã')) {
    return '₹'
  }
  return symbol
}

export function Settings() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { status: authStatus, refreshStatus, lockApp, setAdminSession } = useAuth()
  const { themeId, currentTheme, setTheme, themes } = useTheme()

  const initialTab = (searchParams.get('tab') as SettingsTab) || 'business'
  const [formData, setFormData] = useState<BusinessSettingsData>(defaultSettings)
  const [activeTab, setActiveTab] = useState<SettingsTab>(
    ['business', 'appearance', 'invoicing', 'security', 'reports', 'database'].includes(initialTab)
      ? initialTab
      : 'business'
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [testEmailTo, setTestEmailTo] = useState('')
  const [testingEmail, setTestingEmail] = useState(false)

  // Security & Login Page state
  const [wantLoginPage, setWantLoginPage] = useState<boolean>(authStatus.lock_enabled)
  const [adminName, setAdminName] = useState('Admin')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [autoLockMinutes, setAutoLockMinutes] = useState('0')
  const [securityQuestion, setSecurityQuestion] = useState('')
  const [securityAnswer, setSecurityAnswer] = useState('')
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)
  const [secBusy, setSecBusy] = useState(false)

  // Staff PIN state
  const [staffEnabled, setStaffEnabled] = useState(false)
  const [staffName, setStaffName] = useState('Counter Staff')
  const [staffPin, setStaffPin] = useState('')
  const [staffAdminPw, setStaffAdminPw] = useState('')

  // Disable Lock modal
  const [showDisableModal, setShowDisableModal] = useState(false)
  const [disablePw, setDisablePw] = useState('')

  // Database & Google Drive Cloud Sync state
  const [dbStats, setDbStats] = useState<DatabaseStats | null>(null)
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus | null>(null)
  const [customCloudInput, setCustomCloudInput] = useState('')
  const [dbLoading, setDbLoading] = useState(false)
  const [dbBusy, setDbBusy] = useState(false)
  const [resetMode, setResetMode] = useState<ResetMode | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [autoBackupBeforeReset, setAutoBackupBeforeReset] = useState(true)

  useEffect(() => {
    const tabParam = searchParams.get('tab') as SettingsTab | null
    if (tabParam && ['business', 'appearance', 'invoicing', 'security', 'reports', 'database'].includes(tabParam)) {
      setActiveTab(tabParam)
    }
  }, [searchParams])

  useEffect(() => {
    fetchSettings()
  }, [])

  useEffect(() => {
    setWantLoginPage(Boolean(authStatus.lock_enabled))
    setAdminName(authStatus.admin_name || 'Admin')
    setAutoLockMinutes(String(authStatus.auto_lock_minutes || 0))
    setSecurityQuestion(authStatus.security_question || '')
    setStaffEnabled(Boolean(authStatus.staff_enabled))
    setStaffName(authStatus.staff_name || 'Counter Staff')
  }, [authStatus])

  useEffect(() => {
    if (activeTab === 'database') {
      fetchDatabaseAndCloud()
    } else if (activeTab === 'security') {
      refreshStatus()
    }
  }, [activeTab])

  const changeTab = (tab: SettingsTab) => {
    setActiveTab(tab)
    setSearchParams({ tab })
  }

  const fetchSettings = async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await api.get('/settings')
      const data = res.data || {}
      setFormData({
        ...defaultSettings,
        ...data,
        bank_account_type: data.bank_account_type || 'Current',
        upi_id: data.upi_id || '',
        smtp_email: data.smtp_email || '',
        smtp_app_password: '',
        smtp_sender_name: data.smtp_sender_name || '',
        razorpay_key_id: data.razorpay_key_id || '',
        razorpay_key_secret: '',
        quotation_prefix: data.quotation_prefix || 'QT-',
        next_quotation_number: Number(data.next_quotation_number || 1001),
        pdf_color_mode: data.pdf_color_mode === 'bw' ? 'bw' : 'color',
        pdf_show_logo: data.pdf_show_logo !== false,
        default_purchase_gst_inclusive: Boolean(data.default_purchase_gst_inclusive),
        default_selling_gst_inclusive: Boolean(data.default_selling_gst_inclusive),
        currency_symbol: normalizeCurrency(data.currency_symbol),
      })
      if (data.smtp_email) {
        setTestEmailTo(data.smtp_email)
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to load settings')
    } finally {
      setLoading(false)
    }
  }

  const fetchDatabaseAndCloud = async () => {
    try {
      setDbLoading(true)
      const [statsRes, cloudRes] = await Promise.all([
        api.get('/settings/database/stats'),
        api.get('/settings/cloud/status').catch(() => ({ data: null })),
      ])
      setDbStats(statsRes.data)
      if (cloudRes.data) {
        setCloudStatus(cloudRes.data)
        setCustomCloudInput(cloudRes.data.custom_cloud_dir || '')
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to load database info')
    } finally {
      setDbLoading(false)
    }
  }

  const handleSaveCloudConfig = async (enabled: boolean, folderOverride?: string) => {
    try {
      setDbBusy(true)
      const res = await api.put('/settings/cloud/config', {
        cloud_sync_enabled: enabled,
        custom_cloud_dir: folderOverride !== undefined ? folderOverride : customCloudInput,
      })
      setCloudStatus(res.data)
      setSaveMessage('Google Drive sync settings updated.')
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to update cloud sync settings')
    } finally {
      setDbBusy(false)
    }
  }

  const handleBackupToGoogleDrive = async () => {
    try {
      setDbBusy(true)
      const res = await api.post('/settings/cloud/backup')
      setSaveMessage(res.data?.message || 'Backup synced to Google Drive.')
      await fetchDatabaseAndCloud()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to backup to Google Drive')
    } finally {
      setDbBusy(false)
    }
  }

  const handleRestoreFromGoogleDrive = async (filename?: string) => {
    const label = filename || 'the latest Google Drive snapshot'
    if (!confirm(`Restore database from ${label}? A safety backup of your current PC data will be saved first.`)) {
      return
    }
    try {
      setDbBusy(true)
      const res = await api.post('/settings/cloud/restore-latest', filename ? { filename } : {})
      setSaveMessage(res.data?.message || 'Database restored from Google Drive.')
      await Promise.all([fetchSettings(), fetchDatabaseAndCloud()])
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to restore from Google Drive')
    } finally {
      setDbBusy(false)
    }
  }

  const downloadFile = async (apiPath: string, filename: string) => {
    try {
      const res = await api.get(apiPath, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      alert(err.response?.data?.detail || `Failed to download ${filename}`)
    }
  }

  const updateField = (field: keyof BusinessSettingsData, value: string | number | boolean) => {
    setFormData(prev => ({ ...prev, [field]: value }))
    setSaveMessage(null)
  }

  const clearBusinessAndBankFields = () => {
    setFormData(prev => ({
      ...prev,
      business_name: '',
      tagline: '',
      address: '',
      city: '',
      state: '',
      pincode: '',
      phone: '',
      alt_phone: '',
      email: '',
      gstin: '',
      pan: '',
      bank_name: '',
      bank_account_name: '',
      bank_account_number: '',
      bank_ifsc: '',
      bank_branch: '',
      upi_id: '',
      default_state: '',
    }))
    setSaveMessage('Cleared profile fields. Click Save Settings to apply.')
  }

  const saveSettings = async () => {
    try {
      setSaving(true)
      setSaveMessage(null)
      const res = await api.put('/settings', formData)
      setFormData(prev => ({
        ...prev,
        ...res.data,
        smtp_app_password: '',
        razorpay_key_secret: '',
        pdf_color_mode: res.data?.pdf_color_mode === 'bw' ? 'bw' : 'color',
        pdf_show_logo: res.data?.pdf_show_logo !== false,
        default_purchase_gst_inclusive: Boolean(res.data?.default_purchase_gst_inclusive),
        default_selling_gst_inclusive: Boolean(res.data?.default_selling_gst_inclusive),
        currency_symbol: normalizeCurrency(res.data?.currency_symbol ?? prev.currency_symbol),
      }))
      setSaveMessage('Settings saved successfully.')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  const handleClearSecret = async (which: 'smtp' | 'razorpay') => {
    try {
      setSaving(true)
      const payload =
        which === 'smtp' ? { clear_smtp_password: true } : { clear_razorpay_secret: true }
      const res = await api.put('/settings', payload)
      setFormData(prev => ({
        ...prev,
        ...res.data,
        smtp_app_password: '',
        razorpay_key_secret: '',
      }))
      setSaveMessage(which === 'smtp' ? 'Stored Gmail App Password cleared.' : 'Stored Razorpay Secret cleared.')
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to clear secret')
    } finally {
      setSaving(false)
    }
  }

  const handleClearLogo = async () => {
    try {
      setSaving(true)
      const res = await api.put('/settings', { clear_logo: true })
      setFormData(prev => ({
        ...prev,
        ...res.data,
        logo_url: '',
        logo_data_uri: '',
      }))
      setSaveMessage('Business logo removed.')
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to remove logo')
    } finally {
      setSaving(false)
    }
  }

  const handleSendTestEmail = async () => {
    try {
      setTestingEmail(true)
      const res = await api.post('/settings/test-email', {
        smtp_email: formData.smtp_email,
        smtp_app_password: formData.smtp_app_password,
        smtp_sender_name: formData.smtp_sender_name || formData.business_name,
        to_email: testEmailTo || formData.smtp_email,
      })
      setSaveMessage(res.data?.message || 'Test email sent successfully.')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Test email failed')
    } finally {
      setTestingEmail(false)
    }
  }

  const handleSelectLoginMode = (enable: boolean) => {
    setSaveMessage(null)
    if (!enable) {
      if (authStatus.lock_enabled) {
        setShowDisableModal(true)
      } else {
        setWantLoginPage(false)
      }
      return
    }
    setWantLoginPage(true)
  }

const handleSaveSecurity = async (e: FormEvent, regenerateKey = false) => {
    e.preventDefault()
    if (newPassword && newPassword !== confirmPassword) {
      alert('New password and confirmation do not match.')
      return
    }
    try {
      setSecBusy(true)
      setSaveMessage(null)
      const res = await api.post('/auth/setup', {
        admin_name: adminName,
        current_password: currentPassword,
        new_password: newPassword,
        auto_lock_minutes: Number(autoLockMinutes) || 0,
        security_question: securityQuestion,
        security_answer: securityAnswer,
        regenerate_recovery_key: regenerateKey,
      })
      if (res.data?.recovery_key) {
        setGeneratedRecoveryKey(res.data.recovery_key)
      }
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setSecurityAnswer('')
      setAdminSession(res.data?.admin_name || adminName, res.data?.session_token)
      await refreshStatus()
      setSaveMessage(
        regenerateKey
          ? 'New Recovery Key generated. Save it in a safe place.'
          : 'Login page & security settings saved.'
      )
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to save security settings')
    } finally {
      setSecBusy(false)
    }
  }
const handleSaveStaff = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSecBusy(true)
      setSaveMessage(null)
      const res = await api.post('/auth/staff', {
        staff_enabled: staffEnabled,
        staff_name: staffName,
        staff_pin: staffPin,
        admin_password: staffAdminPw,
      })
      setStaffPin('')
      setStaffAdminPw('')
      if (res?.data?.session_token) {
        setAdminSession(adminName, res.data.session_token)
      }
      await refreshStatus()
      setSaveMessage('Counter Staff PIN settings updated.')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to update Counter Staff PIN')
    } finally {
      setSecBusy(false)
    }
  }

  const handleDisableLock = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSecBusy(true)
      await api.post('/auth/disable', { current_password: disablePw })
      setShowDisableModal(false)
      setDisablePw('')
      setWantLoginPage(false)
      setGeneratedRecoveryKey(null)
      await refreshStatus()
      setSaveMessage('Login page disabled. App will now open directly with no password.')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to disable Login Page')
    } finally {
      setSecBusy(false)
    }
  }

  const handleCopyRecoveryKey = () => {
    if (!generatedRecoveryKey) return
    navigator.clipboard.writeText(generatedRecoveryKey)
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2000)
  }

  const handleDownloadRecoveryKey = () => {
    if (!generatedRecoveryKey) return
    const text = [
      `${formData.business_name || 'Scratch Computers'} — Offline Recovery Key`,
      `Generated: ${new Date().toLocaleString('en-IN')}`,
      '',
      `Recovery Key: ${generatedRecoveryKey}`,
      '',
      'Keep this file in a safe place (USB drive or private folder).',
      'Use it on the Lock Screen -> "Forgot Password?" to reset your Admin password.',
    ].join('\r\n')
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'Scratch_Recovery_Key.txt'
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.URL.revokeObjectURL(url)
  }

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const payload = new FormData()
    payload.append('file', file)
    try {
      const res = await api.post('/settings/logo-upload', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setFormData(prev => ({
        ...prev,
        logo_url: res.data.logo_url || res.data.logo_data_uri || '',
        logo_data_uri: res.data.logo_data_uri || '',
      }))
      setSaveMessage('Logo uploaded and saved to database successfully.')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to upload logo')
    }
  }

  const handleManualBackup = async () => {
    try {
      setDbBusy(true)
      const res = await api.post('/settings/database/backup')
      setSaveMessage(`Backup created: ${res.data.backup_filename}`)
      await fetchDatabaseAndCloud()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Backup failed')
    } finally {
      setDbBusy(false)
    }
  }

  const handleRestoreUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    if (!confirm(`Restore database from "${file.name}"? A safety backup of your current data will be saved first.`)) {
      return
    }

    const payload = new FormData()
    payload.append('file', file)
    try {
      setDbBusy(true)
      const res = await api.post('/settings/database/restore', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setSaveMessage(res.data.message || 'Database restored successfully.')
      await Promise.all([fetchSettings(), fetchDatabaseAndCloud()])
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to restore database')
    } finally {
      setDbBusy(false)
    }
  }

  const openResetModal = (mode: ResetMode) => {
    setResetMode(mode)
    setConfirmText('')
    setAutoBackupBeforeReset(true)
  }

  const handleConfirmReset = async () => {
    if (!resetMode || confirmText.trim() !== 'RESET') return
    try {
      setDbBusy(true)
      const res = await api.post('/settings/database/reset', {
        mode: resetMode,
        confirm_text: confirmText.trim(),
        auto_backup: autoBackupBeforeReset,
      })
      setResetMode(null)
      setConfirmText('')
      setSaveMessage(
        res.data.safety_backup
          ? `${res.data.message}. Safety backup saved to ${res.data.safety_backup}`
          : res.data.message
      )
      await Promise.all([fetchSettings(), fetchDatabaseAndCloud()])
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Database reset failed')
    } finally {
      setDbBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  if (error) {
    return (
      <Card className="p-8 text-center bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
        <h3 className="text-lg font-medium text-red-900 dark:text-red-200">Error loading settings</h3>
        <p className="text-sm text-red-600 dark:text-red-400 mt-1">{error}</p>
        <Button variant="outline" className="mt-4" onClick={fetchSettings}>Retry</Button>
      </Card>
    )
  }

  const needsPasswordInput = !authStatus.has_admin_password
  const lightThemes = themes.filter((t) => t.mode === 'light')
  const darkThemes = themes.filter((t) => t.mode === 'dark')
  const isCloudMode = Boolean(dbStats?.cloud_mode || formData.cloud_mode)
  const isSqlite = (dbStats?.engine || formData.db_engine || 'sqlite') === 'sqlite'
  const logoPreviewSrc = formData.logo_data_uri || formData.logo_url

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Settings</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Configure your shop details, PDF Color/B&amp;W &amp; Logo defaults, GST-inclusive pricing, UPI/Razorpay payment QR, Gmail, security, and cloud sync
          </p>
        </div>
        {(activeTab === 'business' || activeTab === 'invoicing') && (
          <div className="flex gap-2">
            {activeTab === 'business' && (
              <Button variant="outline" type="button" onClick={clearBusinessAndBankFields}>
                Clear All Fields
              </Button>
            )}
            <Button onClick={saveSettings} disabled={saving}>
              <Save className="w-4 h-4 mr-2" />
              {saving ? 'Saving...' : 'Save Settings'}
            </Button>
          </div>
        )}
      </div>

      {saveMessage && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span className="break-all">{saveMessage}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-b border-gray-200 dark:border-gray-700">
        <button
          type="button"
          onClick={() => changeTab('business')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'business'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <Building2 className="w-4 h-4" />
          Business, Email &amp; QR
        </button>
        <button
          type="button"
          onClick={() => changeTab('appearance')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'appearance'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <Palette className="w-4 h-4" />
          Appearance &amp; Themes
        </button>
        <button
          type="button"
          onClick={() => changeTab('invoicing')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'invoicing'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <FileText className="w-4 h-4" />
          Invoicing, PDF &amp; GST
        </button>
        <button
          type="button"
          onClick={() => changeTab('security')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'security'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <Lock className="w-4 h-4" />
          Security &amp; Lock
        </button>
        <button
          type="button"
          onClick={() => changeTab('reports')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'reports'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <Download className="w-4 h-4" />
          Reports &amp; Exports
        </button>
        <button
          type="button"
          onClick={() => changeTab('database')}
          className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'database'
              ? 'border-primary-600 text-primary-600 dark:text-primary-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
          }`}
        >
          <Database className="w-4 h-4" />
          {isCloudMode ? 'Database & Cloud' : 'Database & Google Drive'}
        </button>
      </div>

      {activeTab === 'appearance' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Sun className="w-5 h-5 text-amber-500" />
                Light Counter Themes (4)
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {lightThemes.map((t) => {
                const active = t.id === themeId
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`text-left rounded-xl border-2 p-3.5 transition-all space-y-3 ${
                      active
                        ? 'border-primary-600 ring-2 ring-primary-500/20'
                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <div
                      className="h-20 rounded-lg border p-2.5 flex flex-col justify-between"
                      style={{ backgroundColor: t.bgSwatch, borderColor: '#e2e8f0' }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="h-2 w-12 rounded-full" style={{ backgroundColor: t.accentSwatch }} />
                        {active && (
                          <span className="w-5 h-5 rounded-full text-white flex items-center justify-center" style={{ backgroundColor: t.accentSwatch }}>
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div className="rounded p-1.5 shadow-sm flex items-center gap-1.5" style={{ backgroundColor: t.surfaceSwatch }}>
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.accentSwatch }} />
                        <span className="h-2 flex-1 rounded bg-slate-200" />
                      </div>
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-gray-900 dark:text-white">{t.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t.description}</p>
                    </div>
                  </button>
                )
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Moon className="w-5 h-5 text-indigo-400" />
                Dark Hardware Themes (4)
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {darkThemes.map((t) => {
                const active = t.id === themeId
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTheme(t.id)}
                    className={`text-left rounded-xl border-2 p-3.5 transition-all space-y-3 ${
                      active
                        ? 'border-primary-500 ring-2 ring-primary-500/20'
                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                    }`}
                  >
                    <div
                      className="h-20 rounded-lg border p-2.5 flex flex-col justify-between"
                      style={{ backgroundColor: t.bgSwatch, borderColor: '#334155' }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="h-2 w-12 rounded-full" style={{ backgroundColor: t.accentSwatch }} />
                        {active && (
                          <span className="w-5 h-5 rounded-full text-white flex items-center justify-center" style={{ backgroundColor: t.accentSwatch }}>
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div className="rounded p-1.5 flex items-center gap-1.5" style={{ backgroundColor: t.surfaceSwatch }}>
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.accentSwatch }} />
                        <span className="h-2 flex-1 rounded bg-slate-700" />
                      </div>
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-gray-900 dark:text-white">{t.name}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t.description}</p>
                    </div>
                  </button>
                )
              })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Active Theme Preview: {currentTheme.name}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button">Primary Button</Button>
                <Button type="button" variant="outline">Secondary Outline</Button>
                <span className="badge-finalized">Finalized Badge</span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Themes save automatically to this device and can also be switched anytime from the top header palette icon.
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'business' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Business Profile</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-4 pb-2">
                {logoPreviewSrc ? (
                  <img
                    src={logoPreviewSrc}
                    alt="Business Logo"
                    className={`w-16 h-16 object-contain rounded-lg border dark:border-gray-700 bg-white p-1 ${
                      formData.pdf_color_mode === 'bw' ? 'grayscale' : ''
                    }`}
                  />
                ) : (
                  <div className="w-16 h-16 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-xs text-gray-400">
                    No Logo
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800">
                      <Upload className="w-4 h-4" />
                      Upload Logo
                      <input type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
                    </label>
                    {logoPreviewSrc && (
                      <Button type="button" variant="outline" size="sm" onClick={handleClearLogo} disabled={saving}>
                        <X className="w-3.5 h-3.5 mr-1 text-red-500" />
                        Remove Logo
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Stored in your database so your logo works automatically on both Windows Desktop and Vercel Cloud.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input label="Business Name" placeholder="Enter your shop / company name" value={formData.business_name} onChange={(e) => updateField('business_name', e.target.value)} />
                <Input label="Tagline" placeholder="Optional slogan or subtitle" value={formData.tagline || ''} onChange={(e) => updateField('tagline', e.target.value)} />
                <Input label="Phone" placeholder="Primary contact number" value={formData.phone} onChange={(e) => updateField('phone', e.target.value)} />
                <Input label="Alternate Phone" placeholder="Optional secondary number" value={formData.alt_phone || ''} onChange={(e) => updateField('alt_phone', e.target.value)} />
                <Input label="Email" type="email" placeholder="billing@yourshop.com" value={formData.email} onChange={(e) => updateField('email', e.target.value)} />
                <Input label="GSTIN" placeholder="15-character GSTIN (if registered)" value={formData.gstin} onChange={(e) => updateField('gstin', e.target.value.toUpperCase())} />
                <Input label="PAN" placeholder="10-character PAN" value={formData.pan} onChange={(e) => updateField('pan', e.target.value.toUpperCase())} />
                <Input label="PIN Code" maxLength={6} placeholder="6-digit PIN" value={formData.pincode} onChange={(e) => updateField('pincode', e.target.value)} />
                <Input label="City" placeholder="City" value={formData.city} onChange={(e) => updateField('city', e.target.value)} />
                <Input label="State" placeholder="State" value={formData.state} onChange={(e) => updateField('state', e.target.value)} />
                <div className="md:col-span-2">
                  <Input label="Address" placeholder="Shop / Office street address" value={formData.address} onChange={(e) => updateField('address', e.target.value)} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Landmark className="w-5 h-5" />
                Bank Account &amp; Payment QR Settings
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input label="Bank Name" placeholder="Bank name" value={formData.bank_name} onChange={(e) => updateField('bank_name', e.target.value)} />
                <Input label="Account Holder Name" placeholder="Account holder name" value={formData.bank_account_name} onChange={(e) => updateField('bank_account_name', e.target.value)} />
                <Input label="Account Number" placeholder="Account number" value={formData.bank_account_number} onChange={(e) => updateField('bank_account_number', e.target.value)} />
                <Input label="IFSC Code" placeholder="IFSC code" value={formData.bank_ifsc} onChange={(e) => updateField('bank_ifsc', e.target.value.toUpperCase())} />
                <Select
                  label="Account Type"
                  value={formData.bank_account_type || 'Current'}
                  onChange={(e) => updateField('bank_account_type', e.target.value)}
                  options={[
                    { value: 'Current', label: 'Current' },
                    { value: 'Savings', label: 'Savings' },
                    { value: 'Overdraft', label: 'Overdraft' },
                  ]}
                />
                <Input label="Branch" placeholder="Branch name" value={formData.bank_branch} onChange={(e) => updateField('bank_branch', e.target.value)} />
              </div>

              <div className="pt-3 border-t dark:border-gray-700 space-y-2">
                <Input
                  label="Shop UPI ID (Free Instant Payment QR Popup)"
                  placeholder="e.g., yourshop@okicici or 9876543210@ybl"
                  value={formData.upi_id || ''}
                  onChange={(e) => updateField('upi_id', e.target.value)}
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                  <QrCode className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  Generates a Payment QR popup for live screen scanning (never printed inside the Invoice PDF). For emailed bills above ₹2,000, add Razorpay keys below to generate Payment Links without NPCI&apos;s ₹2,000 gallery cap.
                </p>
              </div>

              <div className="pt-3 border-t dark:border-gray-700 space-y-3">
                <div>
                  <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                    Optional Auto-Paid Gateway (Razorpay Dynamic QR &amp; Payment Links)
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Enables automatic payment verification AND 1-click Payment Links for emailed/WhatsApp bills above ₹2,000 (bypasses NPCI&apos;s gallery QR cap). Keys are stored strictly in your database.
                  </p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Input
                    label="Razorpay Key ID"
                    placeholder="rzp_live_... or rzp_test_..."
                    value={formData.razorpay_key_id || ''}
                    onChange={(e) => updateField('razorpay_key_id', e.target.value)}
                  />
                  <div className="space-y-1">
                    <Input
                      label="Razorpay Key Secret"
                      type="password"
                      placeholder={formData.has_razorpay_secret ? 'Saved in database (enter new to replace)' : 'Enter Razorpay Key Secret'}
                      value={formData.razorpay_key_secret || ''}
                      onChange={(e) => updateField('razorpay_key_secret', e.target.value)}
                    />
                    {formData.has_razorpay_secret && (
                      <button
                        type="button"
                        onClick={() => handleClearSecret('razorpay')}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Clear stored secret
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="w-5 h-5" />
                Gmail Email Delivery (Google App Password)
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Stored strictly in your database (never in code or .env). Create a 16-character App Password in Google Account → Security → 2-Step Verification → App passwords.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Input
                  label="Sender Gmail Address"
                  type="email"
                  placeholder="yourshop@gmail.com"
                  value={formData.smtp_email || ''}
                  onChange={(e) => updateField('smtp_email', e.target.value)}
                />
                <div className="space-y-1">
                  <Input
                    label="Google App Password (16-char)"
                    type="password"
                    placeholder={formData.has_smtp_password ? 'Saved in database (enter new to replace)' : 'xxxx xxxx xxxx xxxx'}
                    value={formData.smtp_app_password || ''}
                    onChange={(e) => updateField('smtp_app_password', e.target.value)}
                  />
                  {formData.has_smtp_password && (
                    <button
                      type="button"
                      onClick={() => handleClearSecret('smtp')}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Clear stored App Password
                    </button>
                  )}
                </div>
                <Input
                  label="Sender Display Name"
                  placeholder={formData.business_name || 'Your Shop Name'}
                  value={formData.smtp_sender_name || ''}
                  onChange={(e) => updateField('smtp_sender_name', e.target.value)}
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-end gap-3 pt-2 border-t dark:border-gray-700">
                <div className="flex-1 max-w-sm">
                  <Input
                    label="Test Recipient Email"
                    type="email"
                    placeholder="recipient@gmail.com"
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                  />
                </div>
                <Button type="button" variant="outline" onClick={handleSendTestEmail} disabled={testingEmail}>
                  <Mail className="w-4 h-4 mr-2" />
                  {testingEmail ? 'Sending Test...' : 'Send Test Email'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'invoicing' && (
        <div className="space-y-6">
          {/* PDF Print Style & Logo Defaults */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-primary-600" />
                Invoice PDF Output &amp; Logo Defaults
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => updateField('pdf_color_mode', 'color')}
                  className={`text-left p-4 rounded-xl border-2 transition-all ${
                    formData.pdf_color_mode === 'color'
                      ? 'border-primary-600 bg-primary-50/50 dark:bg-primary-950/30'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300'
                  }`}
                >
                  <p className="font-semibold text-sm text-gray-900 dark:text-white">Colorful PDF (Default)</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Uses your chosen PDF accent color and full-color business logo. Best for email/WhatsApp PDFs and color printers.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => updateField('pdf_color_mode', 'bw')}
                  className={`text-left p-4 rounded-xl border-2 transition-all ${
                    formData.pdf_color_mode === 'bw'
                      ? 'border-gray-900 dark:border-gray-200 bg-gray-100/80 dark:bg-gray-800'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300'
                  }`}
                >
                  <p className="font-semibold text-sm text-gray-900 dark:text-white">Black &amp; White PDF (B&amp;W Logo)</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Prints crisp monochrome tables and automatically converts your logo to black &amp; white grayscale for laser/thermal printers.
                  </p>
                </button>
              </div>

              <label className="flex items-center justify-between p-3.5 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                <div className="flex items-start gap-2.5">
                  <ImageIcon className="w-4 h-4 text-primary-600 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">Show Business Logo on Invoice &amp; Quotation PDFs</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Turn off if you print on pre-printed shop letterheads (can also be toggled per-invoice before downloading).
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(formData.pdf_show_logo)}
                  onChange={(e) => updateField('pdf_show_logo', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
              </label>

              <div className="max-w-xs">
                <Input
                  label="PDF Theme Accent Color (Used in Colorful Mode)"
                  type="color"
                  value={formData.pdf_theme_color}
                  onChange={(e) => updateField('pdf_theme_color', e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          {/* GST Inclusive vs Exclusive Defaults */}
          <Card>
            <CardHeader>
              <CardTitle>GST Pricing Mode Defaults (Already Included vs. Add GST)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Choose whether your entered prices already include GST by default. You can still override this individually per product or per invoice line item.
              </p>

              <label className="flex items-center justify-between p-3.5 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Purchase Price Already Includes GST (Default)</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    When checked, net purchase cost is back-calculated (Price ÷ (1 + GST%)) so your profit &amp; margin reports stay exact.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(formData.default_purchase_gst_inclusive)}
                  onChange={(e) => updateField('default_purchase_gst_inclusive', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                <div>
                  <p className="text-sm font-medium text-gray-900 dark:text-white">Selling Price Already Includes GST (Default)</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    When checked, selling ₹1,180 @ 18% GST splits automatically into Taxable ₹1,000.00 + GST ₹180.00 = Total ₹1,180.00.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(formData.default_selling_gst_inclusive)}
                  onChange={(e) => updateField('default_selling_gst_inclusive', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
              </label>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Invoicing, Quotations &amp; Tax Defaults</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input label="Invoice Prefix" placeholder="INV-" value={formData.invoice_prefix} onChange={(e) => updateField('invoice_prefix', e.target.value)} />
                <Input label="Next Invoice Number" type="number" value={formData.next_invoice_number} onChange={(e) => updateField('next_invoice_number', Number(e.target.value) || 1)} />
                <Input label="Quotation / Estimate Prefix" placeholder="QT-" value={formData.quotation_prefix} onChange={(e) => updateField('quotation_prefix', e.target.value)} />
                <Input label="Next Quotation Number" type="number" value={formData.next_quotation_number} onChange={(e) => updateField('next_quotation_number', Number(e.target.value) || 1)} />
                <Input label="Default Supply State" placeholder="e.g., Uttar Pradesh or Maharashtra" value={formData.default_state} onChange={(e) => updateField('default_state', e.target.value)} />
                <Select
                  label="Default GST Rate (%)"
                  value={String(formData.default_gst_rate)}
                  onChange={(e) => updateField('default_gst_rate', Number(e.target.value))}
                  options={[
                    { value: '0', label: '0%' },
                    { value: '5', label: '5%' },
                    { value: '12', label: '12%' },
                    { value: '18', label: '18%' },
                    { value: '28', label: '28%' },
                  ]}
                />
                <Input label="Currency Symbol" value={formData.currency_symbol} onChange={(e) => updateField('currency_symbol', e.target.value)} />
              </div>
              <div>
                <label className="label">Default Terms &amp; Conditions</label>
                <textarea
                  rows={4}
                  className="input resize-none"
                  placeholder="Enter warranty, return, and payment terms to appear on invoices..."
                  value={formData.invoice_terms}
                  onChange={(e) => updateField('invoice_terms', e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          {!isCloudMode && (
            <Card>
              <CardHeader>
                <CardTitle>Automatic Startup Backup Preferences (Windows Desktop)</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <label className="flex items-center justify-between p-3 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">Auto-Backup Database on Startup</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Automatically creates a snapshot when the app launches if the interval below has passed (keeps the latest 15 snapshots).
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(formData.auto_backup_enabled)}
                    onChange={(e) => updateField('auto_backup_enabled', e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                  />
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Select
                    label="Auto Backup Frequency"
                    value={formData.auto_backup_frequency}
                    onChange={(e) => updateField('auto_backup_frequency', e.target.value)}
                    options={[
                      { value: 'daily', label: 'Daily' },
                      { value: 'weekly', label: 'Weekly' },
                      { value: 'monthly', label: 'Monthly' },
                    ]}
                  />
                  <Input
                    label="Custom Backup Folder"
                    value={formData.custom_backup_location || ''}
                    onChange={(e) => updateField('custom_backup_location', e.target.value)}
                    placeholder="Optional backup directory path"
                  />
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {activeTab === 'security' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <CardTitle>Login Page Preference</CardTitle>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  Choose whether the app opens directly or requires a password login screen.
                </p>
              </div>
              {authStatus.lock_enabled && (
                <Button variant="outline" size="sm" onClick={lockApp}>
                  <Lock className="w-4 h-4 mr-1.5" /> Lock Screen Now
                </Button>
              )}
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => handleSelectLoginMode(false)}
                  className={`text-left p-4 rounded-xl border-2 transition-all flex items-start gap-3 ${
                    !wantLoginPage
                      ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${!wantLoginPage ? 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-600 dark:text-indigo-300' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'}`}>
                    <Unlock className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-gray-900 dark:text-white text-sm">None (No Login Page)</p>
                      {!authStatus.lock_enabled && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Open directly to the Dashboard with no password prompt.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectLoginMode(true)}
                  className={`text-left p-4 rounded-xl border-2 transition-all flex items-start gap-3 ${
                    wantLoginPage
                      ? 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/30'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  <div className={`p-2 rounded-lg shrink-0 ${wantLoginPage ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-300' : 'bg-gray-100 dark:bg-gray-800 text-gray-500'}`}>
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-gray-900 dark:text-white text-sm">Enable Login Page (Set Password)</p>
                      {authStatus.lock_enabled && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">
                          Active
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Require a password at startup, protect profits &amp; settings, and optionally add a Staff PIN. (Strongly recommended when deployed on Vercel.)
                    </p>
                  </div>
                </button>
              </div>
            </CardContent>
          </Card>

          {generatedRecoveryKey && (
            <Card className="border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
                  <KeyRound className="w-5 h-5" />
                  Save Your Offline Recovery Key
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-amber-800 dark:text-amber-300">
                  Store this key safely. If you ever forget your Admin password, enter this key on the Login Page to reset it:
                </p>
                <div className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-800">
                  <code className="text-lg font-mono font-bold tracking-wider text-gray-900 dark:text-white flex-1">
                    {generatedRecoveryKey}
                  </code>
                  <Button variant="outline" size="sm" onClick={handleCopyRecoveryKey}>
                    {copiedKey ? <Check className="w-4 h-4 mr-1 text-emerald-600" /> : <Copy className="w-4 h-4 mr-1" />}
                    {copiedKey ? 'Copied' : 'Copy'}
                  </Button>
                  <Button size="sm" onClick={handleDownloadRecoveryKey}>
                    <Download className="w-4 h-4 mr-1" />
                    Download .txt
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {wantLoginPage && (
            <>
              <Card>
                <CardHeader>
                  <CardTitle>Admin Password &amp; Recovery</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={(e) => handleSaveSecurity(e, false)} className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <Input
                        label="Admin Display Name"
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Admin"
                      />
                      <Select
                        label="Auto-Lock After Inactivity"
                        value={autoLockMinutes}
                        onChange={(e) => setAutoLockMinutes(e.target.value)}
                        options={[
                          { value: '0', label: 'Never (Manual or on Restart)' },
                          { value: '5', label: '5 minutes' },
                          { value: '15', label: '15 minutes' },
                          { value: '30', label: '30 minutes' },
                          { value: '60', label: '1 hour' },
                        ]}
                      />
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {authStatus.lock_enabled && (
                        <Input
                          label="Current Admin Password *"
                          type="password"
                          required
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Required to save changes"
                        />
                      )}
                      <Input
                        label={needsPasswordInput ? 'Set Admin Password *' : 'New Password (optional)'}
                        type="password"
                        required={needsPasswordInput}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={needsPasswordInput ? 'Min 4 characters' : 'Leave blank to keep existing'}
                      />
                      <Input
                        label="Confirm Password"
                        type="password"
                        required={needsPasswordInput || Boolean(newPassword)}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Re-enter password"
                      />
                    </div>

                    <div className="pt-2 border-t dark:border-gray-700 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <Input
                        label="Security Question (Optional Backup Recovery)"
                        value={securityQuestion}
                        onChange={(e) => setSecurityQuestion(e.target.value)}
                        placeholder="e.g., Name of my first school or favorite GPU?"
                      />
                      <Input
                        label={authStatus.has_security_question ? 'New Security Answer (leave blank to keep)' : 'Security Answer'}
                        value={securityAnswer}
                        onChange={(e) => setSecurityAnswer(e.target.value)}
                        placeholder="Case-insensitive answer"
                      />
                    </div>

                    <div className="flex flex-wrap gap-3 pt-2">
                      <Button type="submit" disabled={secBusy}>
                        <Save className="w-4 h-4 mr-2" />
                        {secBusy ? 'Saving...' : authStatus.lock_enabled ? 'Update Security Settings' : 'Activate Login Page'}
                      </Button>
                      {authStatus.lock_enabled && (
                        <Button
                          type="button"
                          variant="outline"
                          disabled={secBusy}
                          onClick={(e) => handleSaveSecurity(e, true)}
                        >
                          <KeyRound className="w-4 h-4 mr-2" />
                          Regenerate Recovery Key
                        </Button>
                      )}
                    </div>
                  </form>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <UserCheck className="w-5 h-5" />
                    Counter Staff Access (Hide Profit &amp; Settings)
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleSaveStaff} className="space-y-4">
                    <label className="flex items-center justify-between p-3 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                      <div>
                        <p className="text-sm font-medium text-gray-900 dark:text-white">Enable Counter Staff PIN</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Staff can create Invoices, Quotations, view Products, and add Customers—but Purchase Costs, Profit Margins, GST Reports, and Settings stay hidden.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        disabled={!authStatus.lock_enabled}
                        checked={staffEnabled}
                        onChange={(e) => setStaffEnabled(e.target.checked)}
                        className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                      />
                    </label>

                    {!authStatus.lock_enabled && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        Activate the Admin Login Page above first before turning on a Counter Staff PIN.
                      </p>
                    )}

                    {authStatus.lock_enabled && (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <Input
                          label="Staff Display Name"
                          value={staffName}
                          onChange={(e) => setStaffName(e.target.value)}
                          placeholder="Counter Staff"
                        />
                        <Input
                          label={authStatus.has_staff_pin ? 'New Staff PIN (optional)' : 'Staff PIN *'}
                          type="password"
                          value={staffPin}
                          onChange={(e) => setStaffPin(e.target.value)}
                          placeholder="Min 4 characters"
                        />
                        <Input
                          label="Admin Password (to confirm) *"
                          type="password"
                          required
                          value={staffAdminPw}
                          onChange={(e) => setStaffAdminPw(e.target.value)}
                          placeholder="Enter Admin password"
                        />
                      </div>
                    )}

                    {authStatus.lock_enabled && (
                      <Button type="submit" variant="outline" disabled={secBusy}>
                        Save Staff Access
                      </Button>
                    )}
                  </form>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      )}

      {activeTab === 'reports' && (
        <Card>
          <CardHeader>
            <CardTitle>Sales &amp; Financial Exports</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={() => downloadFile('/reports/export/sales/pdf', 'sales_report.pdf')}>
              <Download className="w-4 h-4 mr-2" />
              Export Sales Report (PDF)
            </Button>
            <Button variant="outline" onClick={() => downloadFile('/reports/export/sales/excel', 'sales_report.xlsx')}>
              <Download className="w-4 h-4 mr-2" />
              Export Sales Report (Excel)
            </Button>
          </CardContent>
        </Card>
      )}

      {activeTab === 'database' && (
        <div className="space-y-6">
          {/* Cloud Mode Banner (Vercel + PostgreSQL) OR Windows Google Drive Sync */}
          {isCloudMode ? (
            <Card className="border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300">
                    <Cloud className="w-5 h-5" />
                    Cloud Deployment Active (Vercel + {(dbStats?.engine || 'PostgreSQL').toUpperCase()})
                  </CardTitle>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1">
                    All connected devices share the same live cloud database in real time. Manual Google Drive snapshot push/pull is only needed on offline Windows installations.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                  Live Cloud Sync
                </span>
              </CardHeader>
            </Card>
          ) : (
            <Card className="border-indigo-200 dark:border-indigo-800/70">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    <Cloud className="w-5 h-5 text-indigo-500" />
                    Google Drive Cloud Sync &amp; Backup (15 GB Free)
                  </CardTitle>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Uses Google Drive for Desktop on Windows to mirror safe SQLite snapshots across your Shop PC and Home Laptop.
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                  cloudStatus?.detected
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                }`}>
                  {cloudStatus?.detected ? 'Google Drive Connected' : 'Drive Folder Not Detected'}
                </span>
              </CardHeader>
              <CardContent className="space-y-4">
                {cloudStatus?.detected ? (
                  <p className="text-xs text-gray-600 dark:text-gray-300 break-all">
                    Cloud Sync Folder: <span className="font-mono font-medium">{cloudStatus.cloud_folder}</span>
                  </p>
                ) : (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                    Install <strong>Google Drive for Desktop</strong> (signs into your free 15 GB Google account as <code>G:\My Drive</code>) or enter a custom Drive sync folder path below.
                  </div>
                )}

                <div className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1">
                    <Input
                      label="Custom Google Drive / Cloud Folder (Optional)"
                      value={customCloudInput}
                      onChange={(e) => setCustomCloudInput(e.target.value)}
                      placeholder="Auto-detected (e.g., G:\My Drive\Scratch Computers Backups)"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={dbBusy}
                      onClick={() => handleSaveCloudConfig(cloudStatus?.cloud_sync_enabled ?? true, customCloudInput)}
                    >
                      Save Folder
                    </Button>
                  </div>
                </div>

                <label className="flex items-center justify-between p-3 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">Mirror Local Backups to Google Drive</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Automatically copies every manual backup into your Google Drive folder (keeps latest 20 snapshots).
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={cloudStatus?.cloud_sync_enabled ?? true}
                    onChange={(e) => handleSaveCloudConfig(e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-primary-600"
                  />
                </label>

                <div className="flex flex-wrap gap-3">
                  <Button onClick={handleBackupToGoogleDrive} disabled={dbBusy || !cloudStatus?.detected}>
                    <CloudUpload className="w-4 h-4 mr-2" />
                    Push Snapshot to Google Drive
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => handleRestoreFromGoogleDrive()}
                    disabled={dbBusy || !cloudStatus?.detected || !(cloudStatus?.snapshots?.length)}
                  >
                    <CloudDownload className="w-4 h-4 mr-2" />
                    Pull Latest from Google Drive
                  </Button>
                </div>

                {cloudStatus && cloudStatus.snapshots.length > 0 && (
                  <div className="overflow-x-auto pt-2">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                          <th className="py-2 px-3">Google Drive Snapshot</th>
                          <th className="py-2 px-3">Size</th>
                          <th className="py-2 px-3">Uploaded</th>
                          <th className="py-2 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y dark:divide-gray-700">
                        {cloudStatus.snapshots.slice(0, 5).map((snap) => (
                          <tr key={snap.filename}>
                            <td className="py-2 px-3 font-mono text-xs text-gray-900 dark:text-white">{snap.filename}</td>
                            <td className="py-2 px-3 text-gray-600 dark:text-gray-300">{formatBytes(snap.size_bytes)}</td>
                            <td className="py-2 px-3 text-gray-500 dark:text-gray-400">
                              {new Date(snap.modified_at).toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={dbBusy}
                                onClick={() => handleRestoreFromGoogleDrive(snap.filename)}
                              >
                                Restore
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="flex items-center gap-2">
                <HardDrive className="w-5 h-5" />
                {isCloudMode ? 'Cloud Database Overview' : 'Local Database Overview'}
              </CardTitle>
              <Button variant="outline" size="sm" onClick={fetchDatabaseAndCloud} disabled={dbLoading || dbBusy}>
                <RefreshCw className={`w-4 h-4 mr-2 ${dbLoading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {dbStats ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Invoices &amp; Quotes</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{dbStats.counts.invoices}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Customers</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{dbStats.counts.customers}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400">Catalog Products</p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">{dbStats.counts.catalog_items}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {isSqlite ? 'Database Size' : 'Purchases & Exp.'}
                      </p>
                      <p className="text-xl font-bold text-gray-900 dark:text-white">
                        {isSqlite ? formatBytes(dbStats.file_size_bytes) : (dbStats.counts.purchases + dbStats.counts.expenses)}
                      </p>
                    </div>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 break-all">
                    Engine: <span className="font-medium">{dbStats.engine.toUpperCase()}</span> • Location: <span className="font-mono">{dbStats.database_path}</span>
                  </p>
                </>
              ) : (
                <p className="text-sm text-gray-500 dark:text-gray-400">Loading database statistics...</p>
              )}
            </CardContent>
          </Card>

          {!isCloudMode && isSqlite && (
            <Card>
              <CardHeader>
                <CardTitle>Local Backup &amp; Restore</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  <Button onClick={handleManualBackup} disabled={dbBusy}>
                    <Save className="w-4 h-4 mr-2" />
                    Create Backup Now
                  </Button>
                  <Button variant="outline" onClick={() => downloadFile('/settings/database/download', 'scratch_computers_backup.db')} disabled={dbBusy}>
                    <Download className="w-4 h-4 mr-2" />
                    Download .db File
                  </Button>
                  <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-sm font-medium cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800">
                    <Upload className="w-4 h-4" />
                    Restore from .db
                    <input type="file" accept=".db,.sqlite,.sqlite3" className="hidden" onChange={handleRestoreUpload} disabled={dbBusy} />
                  </label>
                </div>

                {dbStats && dbStats.recent_backups.length > 0 && (
                  <div className="overflow-x-auto pt-2">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                          <th className="py-2 px-3">Backup File</th>
                          <th className="py-2 px-3">Type</th>
                          <th className="py-2 px-3">Size</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3">Created</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y dark:divide-gray-700">
                        {dbStats.recent_backups.map((b) => (
                          <tr key={b.id}>
                            <td className="py-2 px-3 font-mono text-xs text-gray-900 dark:text-white">{b.backup_filename}</td>
                            <td className="py-2 px-3 capitalize text-gray-600 dark:text-gray-300">{b.backup_type}</td>
                            <td className="py-2 px-3 text-gray-600 dark:text-gray-300">{formatBytes(b.file_size_bytes)}</td>
                            <td className="py-2 px-3">
                              <span className={b.status === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}>
                                {b.status}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-gray-500 dark:text-gray-400">
                              {new Date(b.created_at).toLocaleString('en-IN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          <Card className="border-red-200 dark:border-red-900/60 bg-red-50/40 dark:bg-red-950/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-red-700 dark:text-red-400">
                <ShieldAlert className="w-5 h-5" />
                Reset Database
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {(['transactions', 'all_data', 'factory'] as ResetMode[]).map((mode) => (
                <div
                  key={mode}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-lg border border-red-200 dark:border-red-900/50 bg-white dark:bg-gray-900/40"
                >
                  <div>
                    <h4 className="font-semibold text-gray-900 dark:text-white">{RESET_OPTIONS[mode].title}</h4>
                    <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">{RESET_OPTIONS[mode].summary}</p>
                  </div>
                  <Button variant="danger" onClick={() => openResetModal(mode)} disabled={dbBusy} className="shrink-0">
                    <Trash2 className="w-4 h-4 mr-2" />
                    {RESET_OPTIONS[mode].buttonLabel}
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Disable Login Page Modal */}
      <Modal isOpen={showDisableModal} onClose={() => setShowDisableModal(false)} title="Disable Login Page">
        <form onSubmit={handleDisableLock} className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Enter your Admin password to switch to <strong>None (No Login Page)</strong>. Counter Staff PIN will also be disabled.
          </p>
          <Input
            label="Admin Password *"
            type="password"
            required
            autoFocus
            value={disablePw}
            onChange={(e) => setDisablePw(e.target.value)}
            placeholder="Enter current Admin password"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" type="button" onClick={() => setShowDisableModal(false)}>Cancel</Button>
            <Button variant="danger" type="submit" disabled={secBusy}>Turn Off Login Page</Button>
          </div>
        </form>
      </Modal>

      {/* Reset Database Modal */}
      <Modal
        isOpen={resetMode !== null}
        onClose={() => !dbBusy && setResetMode(null)}
        title={resetMode ? RESET_OPTIONS[resetMode].title : 'Confirm Reset'}
      >
        {resetMode && (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-800 dark:text-red-300">
              {RESET_OPTIONS[resetMode].summary}
            </div>

            {!isCloudMode && isSqlite && (
              <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoBackupBeforeReset}
                  onChange={(e) => setAutoBackupBeforeReset(e.target.checked)}
                  className="rounded border-gray-300"
                />
                Create automatic safety backup before resetting
              </label>
            )}

            <Input
              label='Type "RESET" to confirm'
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="RESET"
              autoFocus
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" type="button" onClick={() => setResetMode(null)} disabled={dbBusy}>
                Cancel
              </Button>
              <Button
                variant="danger"
                type="button"
                onClick={handleConfirmReset}
                disabled={dbBusy || confirmText.trim() !== 'RESET'}
              >
                {dbBusy ? 'Resetting...' : 'Confirm Reset'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}