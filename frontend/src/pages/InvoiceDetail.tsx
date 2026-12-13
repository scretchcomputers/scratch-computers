import { useState, useEffect, FormEvent } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Download, CheckCircle2, AlertCircle,
  Trash2, Printer, CreditCard, Eye, EyeOff, FilePlus2,
  Receipt, FileJson, ArrowRightLeft, QrCode, Send, Image as ImageIcon
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Modal } from '../components/ui/Modal'
import { PaymentCollectionModal } from '../components/PaymentCollectionModal'
import { useAuth } from '../contexts/AuthContext'
import api from '../lib/api'
import { formatCurrency } from '../lib/utils'

interface InvoiceItem {
  id: number
  item_name: string
  hsn_sac?: string
  serial_number?: string
  warranty_months?: number
  warranty_unit?: 'months' | 'years' | string
  quantity: number
  unit: string
  purchase_price: number
  selling_price: number
  purchase_gst_inclusive?: boolean
  selling_gst_inclusive?: boolean
  gst_rate: number
  supply_nature?: string
  amount: number
  cgst_rate?: number
  cgst_amount: number
  sgst_rate?: number
  sgst_amount: number
  igst_rate?: number
  igst_amount: number
  total_tax: number
  total_amount: number
  item_purchase_cost: number
  item_profit: number
}

interface CreditDebitNoteItem {
  id: number
  note_number: string
  note_type: 'C' | 'D'
  note_date: string
  taxable_value: number
  gst_rate: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  total_amount: number
  reason?: string
  status: string
}

interface InvoiceData {
  id: number
  doc_type?: string
  invoice_number: string
  invoice_date: string
  due_date?: string
  status: string
  reverse_charge?: boolean
  customer_name: string
  customer_mobile?: string
  customer_email?: string
  customer_gstin?: string
  customer_address?: string
  customer_city?: string
  customer_state: string
  customer_pincode?: string
  is_interstate: boolean
  subtotal_selling: number
  subtotal_purchase: number
  total_cgst: number
  total_sgst: number
  total_igst: number
  total_tax: number
  discount_amount: number
  labour_charges: number
  courier_charges: number
  extra_expenses: number
  round_off: number
  grand_total: number
  total_purchase_cost: number
  gross_profit: number
  net_profit: number
  profit_margin_pct: number
  paid_amount: number
  outstanding_amount: number
  notes?: string
  terms_and_conditions?: string
}

function formatDateValue(value?: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-IN')
}

function formatWarranty(months?: number, unit?: string) {
  const m = Number(months || 0)
  if (m <= 0) return ''
  if ((unit || 'months').toLowerCase() === 'years') {
    const yrs = m / 12
    const formatted = Number.isInteger(yrs) ? String(yrs) : yrs.toFixed(1).replace(/\.0$/, '')
    return `${formatted} ${yrs === 1 ? 'Year' : 'Years'}`
  }
  return `${m} ${m === 1 ? 'Month' : 'Months'}`
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'Paid':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400'
    case 'Finalized':
      return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400'
    case 'Partially Paid':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400'
    case 'Converted':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300'
    case 'Overdue':
    case 'Cancelled':
      return 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400'
    default:
      return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
  }
}

export function InvoiceDetail() {
  const { id } = useParams<{ id: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const { isAdmin } = useAuth()
  const [invoice, setInvoice] = useState<InvoiceData | null>(null)
  const [items, setItems] = useState<InvoiceItem[]>([])
  const [notesList, setNotesList] = useState<CreditDebitNoteItem[]>([])
  const [businessName, setBusinessName] = useState('Scratch Computers')
  const [businessLogoUrl, setBusinessLogoUrl] = useState('')
  const [pdfColorMode, setPdfColorMode] = useState<'color' | 'bw'>('color')
  const [pdfShowLogo, setPdfShowLogo] = useState<boolean>(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionLoading, setActionLoading] = useState(false)
  const [showInternal, setShowInternal] = useState(false)

  const [showCollectModal, setShowCollectModal] = useState(false)
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMode, setPaymentMode] = useState('Bank Transfer')
  const [paymentRef, setPaymentRef] = useState('')

  const [showNoteModal, setShowNoteModal] = useState(false)
  const [noteType, setNoteType] = useState<'C' | 'D'>('C')
  const [noteDate, setNoteDate] = useState(new Date().toISOString().split('T')[0])
  const [noteTaxable, setNoteTaxable] = useState('')
  const [noteGstRate, setNoteGstRate] = useState('18')
  const [noteReason, setNoteReason] = useState('')

  useEffect(() => {
    if (id) {
      fetchInvoice()
    }
    api.get('/settings')
      .then((res) => {
        if (res.data?.business_name) {
          setBusinessName(res.data.business_name)
        }
        if (res.data?.logo_data_uri || res.data?.logo_url) {
          setBusinessLogoUrl(res.data.logo_data_uri || res.data.logo_url)
        }
        if (res.data?.pdf_color_mode) {
          setPdfColorMode(res.data.pdf_color_mode === 'bw' ? 'bw' : 'color')
        }
        if (typeof res.data?.pdf_show_logo === 'boolean') {
          setPdfShowLogo(res.data.pdf_show_logo)
        }
      })
      .catch(() => {})
  }, [id])

  useEffect(() => {
    if (searchParams.get('collect') === '1' && invoice && (invoice.doc_type || 'INVOICE').toUpperCase() !== 'QUOTATION') {
      setShowCollectModal(true)
      setSearchParams({}, { replace: true })
    }
  }, [searchParams, invoice])

  const fetchInvoice = async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await api.get(`/invoices/${id}`)
      setInvoice(res.data.invoice)
      setItems(res.data.items || [])
      setNotesList(res.data.credit_debit_notes || [])
      if ((res.data.invoice?.outstanding_amount ?? 0) > 0) {
        setPaymentAmount(String(res.data.invoice.outstanding_amount))
      }
      if (res.data.items?.length > 0) {
        setNoteGstRate(String(res.data.items[0].gst_rate ?? 18))
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to load document')
    } finally {
      setLoading(false)
    }
  }

  const downloadReport = async (apiPath: string, filename: string) => {
    try {
      const res = await api.get(apiPath, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.click()
      window.URL.revokeObjectURL(url)
    } catch (err: any) {
      alert(err.response?.data?.detail || `Failed to download ${filename}`)
    }
  }

  const handleFinalize = async () => {
    if (!invoice) return
    try {
      setActionLoading(true)
      await api.put(`/invoices/${invoice.id}`, { status: 'Finalized' })
      await fetchInvoice()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message)
    } finally {
      setActionLoading(false)
    }
  }

  const handleConvertToInvoice = async () => {
    if (!invoice || !confirm('Convert this Quotation into a Finalized Tax Invoice and deduct catalog stock?')) return
    try {
      setActionLoading(true)
      const res = await api.post(`/invoices/${invoice.id}/convert`)
      const newId = res.data?.invoice?.id
      if (newId) {
        navigate(`/invoices/${newId}?collect=1`)
      } else {
        await fetchInvoice()
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to convert quotation')
    } finally {
      setActionLoading(false)
    }
  }

  const handleRecordPayment = async (e: FormEvent) => {
    e.preventDefault()
    if (!invoice) return
    try {
      setActionLoading(true)
      await api.post(`/invoices/${invoice.id}/payments`, {
        amount: parseFloat(paymentAmount) || 0,
        payment_mode: paymentMode,
        reference_number: paymentRef,
      })
      setShowPaymentModal(false)
      setPaymentRef('')
      await fetchInvoice()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to record payment')
    } finally {
      setActionLoading(false)
    }
  }

  const handleIssueNote = async (e: FormEvent) => {
    e.preventDefault()
    if (!invoice) return
    try {
      setActionLoading(true)
      await api.post(`/invoices/${invoice.id}/notes`, {
        note_type: noteType,
        note_date: noteDate,
        taxable_value: parseFloat(noteTaxable) || 0,
        gst_rate: parseFloat(noteGstRate) || 0,
        reason: noteReason,
      })
      setShowNoteModal(false)
      setNoteTaxable('')
      setNoteReason('')
      await fetchInvoice()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to issue note')
    } finally {
      setActionLoading(false)
    }
  }

  const handleCancel = async () => {
    if (!invoice || !confirm('Are you sure you want to cancel this document?')) return
    try {
      setActionLoading(true)
      await api.delete(`/invoices/${invoice.id}`)
      navigate('/invoices')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message)
      setActionLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  if (error || !invoice) {
    return (
      <div className="space-y-4">
        <Button variant="outline" onClick={() => navigate('/invoices')}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Invoices
        </Button>
        <Card className="p-8 text-center bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
          <h3 className="text-lg font-medium text-red-900 dark:text-red-200">Document not found</h3>
          <p className="text-sm text-red-600 dark:text-red-400 mt-1">{error || 'The requested document does not exist.'}</p>
        </Card>
      </div>
    )
  }

  const isQuotation = (invoice.doc_type || 'INVOICE').toUpperCase() === 'QUOTATION'
  const previewTaxable = parseFloat(noteTaxable) || 0
  const previewRate = parseFloat(noteGstRate) || 0
  const previewTax = previewTaxable * (previewRate / 100)
  const previewTotal = previewTaxable + previewTax
  const requiresEway = !isQuotation && (invoice.grand_total ?? 0) >= 50000
  const internalVisible = isAdmin && showInternal
  const filePrefix = isQuotation ? 'Quotation' : 'Invoice'
  const isPaid = invoice.status === 'Paid'
  const pdfQuery = `?color_mode=${pdfColorMode}&show_logo=${pdfShowLogo}`
  const pdfSuffix = pdfColorMode === 'bw' ? '_BW' : ''

  return (
    <div className="space-y-5 max-w-6xl mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 print:hidden">
        <Button variant="outline" onClick={() => navigate('/invoices')}>
          <ArrowLeft className="w-4 h-4 mr-2" /> Back to Invoices
        </Button>
        <div className="flex items-center gap-2 flex-wrap">
          {!isQuotation && invoice.status !== 'Cancelled' && (
            <Button
              onClick={() => setShowCollectModal(true)}
              className={isPaid ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}
            >
              {isPaid ? <Send className="w-4 h-4 mr-2" /> : <QrCode className="w-4 h-4 mr-2" />}
              {isPaid ? 'Send Paid Invoice (WhatsApp / Email)' : 'Collect Payment (QR)'}
            </Button>
          )}
          {isAdmin && (
            <Button variant="outline" onClick={() => setShowInternal(!showInternal)}>
              {showInternal ? <EyeOff className="w-4 h-4 mr-2" /> : <Eye className="w-4 h-4 mr-2" />}
              {showInternal ? 'Hide Internal View' : 'Internal View'}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() =>
              downloadReport(
                `/reports/invoice/${invoice.id}/pdf${pdfQuery}`,
                `${filePrefix}_${invoice.invoice_number}${pdfSuffix}.pdf`
              )
            }
          >
            <Download className="w-4 h-4 mr-2" />
            {isQuotation ? 'Quote PDF' : 'Customer PDF'} ({pdfColorMode === 'bw' ? 'B&W' : 'Color'})
          </Button>
          {!isQuotation && (
            <Button
              variant="outline"
              onClick={() => downloadReport(`/reports/invoice/${invoice.id}/thermal-pdf`, `Receipt_80mm_${invoice.invoice_number}.pdf`)}
            >
              <Receipt className="w-4 h-4 mr-2" /> 80mm Receipt
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => downloadReport(`/reports/invoice/${invoice.id}/docx`, `${filePrefix}_${invoice.invoice_number}.docx`)}
          >
            <Download className="w-4 h-4 mr-2" /> DOCX
          </Button>
          {!isQuotation && (
            <Button
              variant={requiresEway ? 'primary' : 'outline'}
              onClick={() => downloadReport(`/invoices/${invoice.id}/eway-json`, `EWayBill_${invoice.invoice_number}.json`)}
              title={requiresEway ? 'Invoice >= ₹50,000: E-Way Bill required for goods movement' : 'Download NIC E-Way Bill JSON'}
            >
              <FileJson className="w-4 h-4 mr-2" /> E-Way Bill JSON
            </Button>
          )}
          <Button variant="outline" onClick={() => window.print()}>
            <Printer className="w-4 h-4 mr-2" /> Print
          </Button>
          {isQuotation && invoice.status !== 'Converted' && invoice.status !== 'Cancelled' && (
            <Button onClick={handleConvertToInvoice} disabled={actionLoading}>
              <ArrowRightLeft className="w-4 h-4 mr-2" /> Convert to Tax Invoice
            </Button>
          )}
          {!isQuotation && invoice.status === 'Draft' && (
            <Button onClick={handleFinalize} disabled={actionLoading}>
              <CheckCircle2 className="w-4 h-4 mr-2" /> Finalize
            </Button>
          )}
          {!isQuotation && invoice.status !== 'Draft' && invoice.status !== 'Cancelled' && (
            <Button variant="outline" onClick={() => setShowNoteModal(true)} disabled={actionLoading}>
              <FilePlus2 className="w-4 h-4 mr-2" /> Issue CN / DN
            </Button>
          )}
          {!isQuotation && invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && invoice.status !== 'Draft' && (
            <Button variant="outline" onClick={() => setShowPaymentModal(true)} disabled={actionLoading}>
              <CreditCard className="w-4 h-4 mr-2" /> Record Cash / Bank
            </Button>
          )}
          {invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && invoice.status !== 'Converted' && (
            <Button variant="danger" onClick={handleCancel} disabled={actionLoading}>
              <Trash2 className="w-4 h-4 mr-2" /> Cancel
            </Button>
          )}
        </div>
      </div>

      {/* PDF & Print Options Bar (Color vs B&W + Show/Hide Logo) */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-gray-50 dark:bg-gray-800/70 border dark:border-gray-700 text-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-semibold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
            <Printer className="w-3.5 h-3.5 text-primary-600" />
            PDF / Print Output:
          </span>
          <div className="inline-flex rounded-lg border dark:border-gray-600 overflow-hidden bg-white dark:bg-gray-900">
            <button
              type="button"
              onClick={() => setPdfColorMode('color')}
              className={`px-3 py-1 font-medium transition-colors ${
                pdfColorMode === 'color'
                  ? 'bg-primary-600 text-white'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
              }`}
            >
              Colorful PDF
            </button>
            <button
              type="button"
              onClick={() => setPdfColorMode('bw')}
              className={`px-3 py-1 font-medium transition-colors ${
                pdfColorMode === 'bw'
                  ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
              }`}
            >
              Black &amp; White (B&amp;W Logo)
            </button>
          </div>
          <label className="inline-flex items-center gap-2 font-medium text-gray-700 dark:text-gray-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={pdfShowLogo}
              onChange={(e) => setPdfShowLogo(e.target.checked)}
              className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
            />
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Show Business Logo</span>
          </label>
        </div>
        <span className="text-gray-500 dark:text-gray-400">
          Defaults are configurable in Settings → Invoicing
        </span>
      </div>

      <Card
        className={`p-8 sm:p-12 space-y-8 bg-white dark:bg-gray-800 border shadow-sm ${
          pdfColorMode === 'bw' ? 'grayscale' : ''
        }`}
      >
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 border-b pb-8 dark:border-gray-700">
          <div className="space-y-2">
            {pdfShowLogo && businessLogoUrl && (
              <img
                src={businessLogoUrl}
                alt={businessName}
                className={`h-11 w-auto object-contain mb-2 ${pdfColorMode === 'bw' ? 'grayscale contrast-125' : ''}`}
              />
            )}
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white">{invoice.invoice_number}</h2>
              {isQuotation && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-300">
                  QUOTATION / ESTIMATE
                </span>
              )}
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusBadge(invoice.status)}`}>
                {invoice.status}
              </span>
              {invoice.reverse_charge && !isQuotation && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300">
                  Reverse Charge (RCM)
                </span>
              )}
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400">Date: {formatDateValue(invoice.invoice_date)}</p>
          </div>
          <div className="text-right">
            <h3 className="text-lg font-bold text-primary-600 dark:text-primary-400">{businessName}</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {invoice.is_interstate ? 'Interstate Supply (IGST)' : 'Intrastate Supply (CGST + SGST)'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-3">
              {isQuotation ? 'Estimate For' : 'Billed To'}
            </h4>
            <div className="space-y-1">
              <p className="font-semibold text-gray-900 dark:text-white text-base">{invoice.customer_name}</p>
              {invoice.customer_mobile && <p className="text-sm text-gray-600 dark:text-gray-300">{invoice.customer_mobile}</p>}
              {invoice.customer_email && <p className="text-sm text-gray-600 dark:text-gray-300">{invoice.customer_email}</p>}
              {invoice.customer_gstin && <p className="text-sm text-gray-500 dark:text-gray-400">GSTIN: {invoice.customer_gstin}</p>}
              {(invoice.customer_address || invoice.customer_city || invoice.customer_state) && (
                <p className="text-sm text-gray-500 dark:text-gray-400 whitespace-pre-line">
                  {[invoice.customer_address, invoice.customer_city, invoice.customer_state, invoice.customer_pincode]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2 sm:text-right">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">Date: </span>
              <span className="text-sm font-medium text-gray-900 dark:text-white">{formatDateValue(invoice.invoice_date)}</span>
            </div>
            {invoice.due_date && (
              <div>
                <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">
                  {isQuotation ? 'Valid Until: ' : 'Due Date: '}
                </span>
                <span className="text-sm font-medium text-gray-900 dark:text-white">{formatDateValue(invoice.due_date)}</span>
              </div>
            )}
            {!isQuotation && (
              <>
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">Paid: </span>
                  <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400">{formatCurrency(invoice.paid_amount ?? 0)}</span>
                </div>
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">Balance Due: </span>
                  <span className="text-sm font-bold text-red-600 dark:text-red-400">{formatCurrency(invoice.outstanding_amount ?? 0)}</span>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Separated Columns: Rate | Taxable Amt | GST % | GST Amt | Total Amt */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b dark:border-gray-700 text-xs font-semibold uppercase text-gray-400">
                <th className="py-3 px-3">Item / Serial &amp; Warranty</th>
                <th className="py-3 px-3 text-center">HSN/SAC</th>
                <th className="py-3 px-3 text-center">Qty</th>
                <th className="py-3 px-3 text-right">Rate</th>
                <th className="py-3 px-3 text-right">Taxable Amt</th>
                <th className="py-3 px-3 text-center">GST %</th>
                <th className="py-3 px-3 text-right">GST Amt</th>
                <th className="py-3 px-3 text-right">Total Amt</th>
                {internalVisible && <th className="py-3 px-3 text-right text-purple-500 print:hidden">Profit (Internal)</th>}
              </tr>
            </thead>
            <tbody className="divide-y dark:divide-gray-700 text-sm">
              {items.map((item) => {
                const warrantyText = formatWarranty(item.warranty_months, item.warranty_unit)
                return (
                  <tr key={item.id}>
                    <td className="py-3.5 px-3 text-gray-900 dark:text-white font-medium">
                      <div>
                        {item.item_name}
                        {item.supply_nature && item.supply_nature !== 'Taxable' && (
                          <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                            {item.supply_nature.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                      {(item.serial_number || warrantyText) && (
                        <p className="text-xs font-normal text-gray-500 dark:text-gray-400 mt-0.5">
                          {[
                            item.serial_number ? `S/N: ${item.serial_number}` : '',
                            warrantyText ? `Warranty: ${warrantyText}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-center text-gray-500 dark:text-gray-400">{item.hsn_sac || '—'}</td>
                    <td className="py-3.5 px-3 text-center text-gray-600 dark:text-gray-300">{item.quantity} {item.unit}</td>
                    <td className="py-3.5 px-3 text-right text-gray-600 dark:text-gray-300">
                      <div>{formatCurrency(item.selling_price ?? 0)}</div>
                      {item.selling_gst_inclusive && (
                        <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">Incl. GST</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right text-gray-700 dark:text-gray-200 font-medium">
                      {formatCurrency(item.amount ?? 0)}
                    </td>
                    <td className="py-3.5 px-3 text-center text-gray-600 dark:text-gray-300">
                      {item.gst_rate ?? 0}%
                    </td>
                    <td className="py-3.5 px-3 text-right text-gray-600 dark:text-gray-300">
                      <div>{formatCurrency(item.total_tax ?? 0)}</div>
                      {!invoice.is_interstate && (item.total_tax ?? 0) > 0 && (
                        <div className="text-[10px] text-gray-400">
                          C: {formatCurrency(item.cgst_amount ?? 0)} · S: {formatCurrency(item.sgst_amount ?? 0)}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right text-gray-900 dark:text-white font-semibold">
                      {formatCurrency(item.total_amount ?? 0)}
                    </td>
                    {internalVisible && (
                      <td className="py-3.5 px-3 text-right text-purple-600 dark:text-purple-400 font-semibold print:hidden">
                        {formatCurrency(item.item_profit ?? 0)}
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end pt-4 border-t dark:border-gray-700">
          <div className="w-full sm:w-80 space-y-2 text-sm">
            <div className="flex justify-between text-gray-600 dark:text-gray-400">
              <span>Taxable Subtotal</span>
              <span>{formatCurrency(invoice.subtotal_selling ?? 0)}</span>
            </div>
            {!invoice.is_interstate ? (
              <>
                <div className="flex justify-between text-gray-600 dark:text-gray-400">
                  <span>CGST</span>
                  <span>{formatCurrency(invoice.total_cgst ?? 0)}</span>
                </div>
                <div className="flex justify-between text-gray-600 dark:text-gray-400">
                  <span>SGST</span>
                  <span>{formatCurrency(invoice.total_sgst ?? 0)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between text-gray-600 dark:text-gray-400">
                <span>IGST</span>
                <span>{formatCurrency(invoice.total_igst ?? 0)}</span>
              </div>
            )}
            {(invoice.discount_amount ?? 0) > 0 && (
              <div className="flex justify-between text-red-600 dark:text-red-400">
                <span>Discount</span>
                <span>- {formatCurrency(invoice.discount_amount ?? 0)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-bold text-gray-900 dark:text-white pt-2 border-t dark:border-gray-700">
              <span>{isQuotation ? 'Estimated Total' : 'Grand Total'}</span>
              <span className="text-primary-600 dark:text-primary-400">{formatCurrency(invoice.grand_total ?? 0)}</span>
            </div>
          </div>
        </div>

        {notesList.length > 0 && (
          <div className="pt-6 border-t dark:border-gray-700 space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400">Credit &amp; Debit Notes</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400">
                    <th className="py-2 px-3">Note No</th>
                    <th className="py-2 px-3">Type</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3 text-right">Taxable</th>
                    <th className="py-2 px-3 text-right">GST</th>
                    <th className="py-2 px-3 text-right">Total</th>
                    <th className="py-2 px-3">Reason</th>
                    <th className="py-2 px-3 text-center print:hidden">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-gray-700">
                  {notesList.map((n) => (
                    <tr key={n.id}>
                      <td className="py-2 px-3 font-medium text-gray-900 dark:text-white">{n.note_number}</td>
                      <td className="py-2 px-3">
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                          n.note_type === 'C'
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
                            : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                        }`}>
                          {n.note_type === 'C' ? 'Credit Note' : 'Debit Note'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-gray-600 dark:text-gray-300">{formatDateValue(n.note_date)}</td>
                      <td className="py-2 px-3 text-right text-gray-600 dark:text-gray-300">{formatCurrency(n.taxable_value)}</td>
                      <td className="py-2 px-3 text-right text-gray-600 dark:text-gray-300">
                        {formatCurrency(n.cgst_amount + n.sgst_amount + n.igst_amount)} ({n.gst_rate}%)
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-gray-900 dark:text-white">{formatCurrency(n.total_amount)}</td>
                      <td className="py-2 px-3 text-gray-500 dark:text-gray-400">{n.reason || '—'}</td>
                      <td className="py-2 px-3 text-center print:hidden">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => downloadReport(`/reports/note/${n.id}/pdf${pdfQuery}`, `Note_${n.note_number}${pdfSuffix}.pdf`)}
                        >
                          <Download className="w-3.5 h-3.5 mr-1" />
                          PDF
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {internalVisible && (
          <div className="p-4 rounded-lg bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 space-y-2 text-sm print:hidden">
            <h4 className="font-semibold text-purple-800 dark:text-purple-300">Internal Cost &amp; Profit Summary (Hidden from Customer PDF/DOCX)</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-gray-500">Net Purchase Cost</p>
                <p className="font-semibold">{formatCurrency(invoice.total_purchase_cost ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Gross Profit</p>
                <p className="font-semibold text-emerald-600">{formatCurrency(invoice.gross_profit ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Net Profit</p>
                <p className="font-semibold text-purple-600">{formatCurrency(invoice.net_profit ?? 0)}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Margin %</p>
                <p className="font-semibold">{(invoice.profit_margin_pct ?? 0).toFixed(2)}%</p>
              </div>
            </div>
          </div>
        )}

        {invoice.notes && (
          <div className="pt-6 border-t dark:border-gray-700">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Notes</h4>
            <p className="text-sm text-gray-600 dark:text-gray-300 bg-gray-50 dark:bg-gray-900/50 p-4 rounded-lg">{invoice.notes}</p>
          </div>
        )}
      </Card>

      {/* Separate Payment QR & Post-Payment Delivery Modal */}
      {!isQuotation && (
        <PaymentCollectionModal
          isOpen={showCollectModal}
          onClose={() => setShowCollectModal(false)}
          invoice={invoice}
          businessName={businessName}
          defaultPdfColorMode={pdfColorMode}
          defaultPdfShowLogo={pdfShowLogo}
          onUpdated={fetchInvoice}
        />
      )}

      <Modal isOpen={showPaymentModal} onClose={() => setShowPaymentModal(false)} title="Record Payment">
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <Input
            label="Payment Amount *"
            type="number"
            step="0.01"
            min="0.01"
            max={invoice.outstanding_amount}
            required
            value={paymentAmount}
            onChange={(e) => setPaymentAmount(e.target.value)}
          />
          <Select
            label="Payment Mode"
            value={paymentMode}
            onChange={(e) => setPaymentMode(e.target.value)}
            options={[
              { value: 'Bank Transfer', label: 'Bank Transfer' },
              { value: 'UPI', label: 'UPI' },
              { value: 'Cash', label: 'Cash' },
              { value: 'Cheque', label: 'Cheque' },
              { value: 'Card', label: 'Card' },
            ]}
          />
          <Input
            label="Reference / Transaction ID"
            value={paymentRef}
            onChange={(e) => setPaymentRef(e.target.value)}
            placeholder="Optional reference number"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" type="button" onClick={() => setShowPaymentModal(false)}>Cancel</Button>
            <Button type="submit" disabled={actionLoading}>{actionLoading ? 'Saving...' : 'Save Payment'}</Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showNoteModal} onClose={() => setShowNoteModal(false)} title="Issue Credit / Debit Note">
        <form onSubmit={handleIssueNote} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Select
              label="Note Type *"
              value={noteType}
              onChange={(e) => setNoteType(e.target.value as 'C' | 'D')}
              options={[
                { value: 'C', label: 'Credit Note (Sales Return / Discount)' },
                { value: 'D', label: 'Debit Note (Additional Charge)' },
              ]}
            />
            <Input
              label="Note Date *"
              type="date"
              required
              value={noteDate}
              onChange={(e) => setNoteDate(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <Input
              label="Taxable Value *"
              type="number"
              step="0.01"
              min="0.01"
              required
              value={noteTaxable}
              onChange={(e) => setNoteTaxable(e.target.value)}
              placeholder="0.00"
            />
            <Select
              label="GST Rate *"
              value={noteGstRate}
              onChange={(e) => setNoteGstRate(e.target.value)}
              options={[
                { value: '0', label: '0%' },
                { value: '5', label: '5%' },
                { value: '12', label: '12%' },
                { value: '18', label: '18%' },
                { value: '28', label: '28%' },
              ]}
            />
          </div>
          <Input
            label="Reason"
            value={noteReason}
            onChange={(e) => setNoteReason(e.target.value)}
            placeholder="e.g., Goods returned, rate difference"
          />
          <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700 text-sm space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-500">Taxable:</span>
              <span>{formatCurrency(previewTaxable)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">{invoice.is_interstate ? 'IGST' : 'CGST + SGST'}:</span>
              <span>{formatCurrency(previewTax)}</span>
            </div>
            <div className="flex justify-between font-bold">
              <span>Note Total:</span>
              <span>{formatCurrency(previewTotal)}</span>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" type="button" onClick={() => setShowNoteModal(false)}>Cancel</Button>
            <Button type="submit" disabled={actionLoading}>{actionLoading ? 'Issuing...' : 'Issue Note'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}