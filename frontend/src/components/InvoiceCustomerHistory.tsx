import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download, MessageCircle, FileText } from 'lucide-react'
import api from '../lib/api'
import { buildWhatsAppReminderUrl, formatCurrency, formatDate, getStatusBadgeClass } from '../lib/utils'
import { Modal } from './ui/Modal'
import { Button } from './ui/Button'

interface InvoiceCustomerHistoryProps {
  customerId?: number
  customerName?: string
  customerEmail?: string
  customerMobile?: string
  onClose: () => void
}

interface InvoiceRecord {
  id: number
  invoice_number: string
  invoice_date: string
  grand_total: number
  paid_amount: number
  outstanding_amount: number
  status: string
  customer_id?: number
  customer_name: string
  customer_email?: string
  customer_mobile?: string
}

export function InvoiceCustomerHistory({
  customerId,
  customerName,
  customerEmail,
  customerMobile,
  onClose,
}: InvoiceCustomerHistoryProps) {
  const navigate = useNavigate()
  const [resolvedId, setResolvedId] = useState<number | undefined>(customerId)
  const [resolvedName, setResolvedName] = useState(customerName || customerEmail || 'Customer')
  const [resolvedMobile, setResolvedMobile] = useState(customerMobile || '')
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const loadHistory = async () => {
      setLoading(true)
      try {
        let targetId = customerId
        if (!targetId && customerEmail) {
          const custRes = await api.get(`/customers?email=${encodeURIComponent(customerEmail)}`).catch(() => ({ data: [] }))
          const match = (custRes.data || []).find(
            (c: any) => (c.email || '').toLowerCase() === customerEmail.toLowerCase()
          )
          if (match) {
            targetId = match.id
            setResolvedId(match.id)
            setResolvedName(match.name)
            setResolvedMobile(match.mobile || '')
          }
        }

        const url = targetId
          ? `/invoices?doc_type=INVOICE&customer_id=${targetId}`
          : `/invoices?doc_type=INVOICE`
        const invRes = await api.get(url)
        let list: InvoiceRecord[] = invRes.data?.invoices || []
        if (!targetId) {
          list = list.filter(
            (inv) =>
              (customerName && inv.customer_name === customerName) ||
              (customerEmail && (inv.customer_email || '').toLowerCase() === customerEmail.toLowerCase())
          )
        }
        setInvoices(list)
        if (list.length > 0 && !customerName) {
          setResolvedName(list[0].customer_name)
          setResolvedMobile(list[0].customer_mobile || '')
        }
      } catch (err) {
        console.error('Failed to load customer history:', err)
      } finally {
        setLoading(false)
      }
    }
    loadHistory()
  }, [customerId, customerEmail, customerName])

  const totalBilled = invoices.reduce((s, i) => s + (i.grand_total || 0), 0)
  const totalPaid = invoices.reduce((s, i) => s + (i.paid_amount || 0), 0)
  const totalOutstanding = invoices.reduce((s, i) => s + (i.outstanding_amount || 0), 0)

  const handleDownloadStatement = async () => {
    if (!resolvedId) return
    try {
      const res = await api.get(`/customers/${resolvedId}/statement/pdf`, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `Statement_${resolvedName.replace(/\s+/g, '_')}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      alert('Failed to download customer statement PDF')
    }
  }

  const waUrl =
    totalOutstanding > 0
      ? buildWhatsAppReminderUrl({
          mobile: resolvedMobile,
          customerName: resolvedName,
          amountDue: totalOutstanding,
        })
      : null

  return (
    <Modal isOpen={true} onClose={onClose} title={`Customer Ledger: ${resolvedName}`} size="lg">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
            <p className="text-xs text-gray-500">Total Billed</p>
            <p className="text-base font-bold text-gray-900 dark:text-white">{formatCurrency(totalBilled)}</p>
          </div>
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800">
            <p className="text-xs text-emerald-700 dark:text-emerald-300">Total Paid</p>
            <p className="text-base font-bold text-emerald-700 dark:text-emerald-300">{formatCurrency(totalPaid)}</p>
          </div>
          <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
            <p className="text-xs text-red-700 dark:text-red-300">Balance Due</p>
            <p className="text-base font-bold text-red-700 dark:text-red-300">{formatCurrency(totalOutstanding)}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 justify-end">
          {waUrl && (
            <a
              href={waUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp Reminder
            </a>
          )}
          {resolvedId && (
            <Button variant="outline" size="sm" onClick={handleDownloadStatement}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              Download Statement PDF
            </Button>
          )}
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-gray-500">Loading ledger...</div>
        ) : invoices.length === 0 ? (
          <div className="py-10 text-center text-sm text-gray-500">
            <FileText className="w-8 h-8 mx-auto mb-2 opacity-40" />
            No invoices found for this customer.
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y dark:divide-gray-700 border rounded-lg dark:border-gray-700">
            {invoices.map((inv) => (
              <button
                key={inv.id}
                type="button"
                onClick={() => {
                  onClose()
                  navigate(`/invoices/${inv.id}`)
                }}
                className="w-full text-left p-3 hover:bg-gray-50 dark:hover:bg-gray-700/50 flex items-center justify-between text-sm"
              >
                <div>
                  <p className="font-medium text-gray-900 dark:text-white">{inv.invoice_number}</p>
                  <p className="text-xs text-gray-500">{formatDate(inv.invoice_date)}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-gray-900 dark:text-white">{formatCurrency(inv.grand_total)}</p>
                  <div className="flex items-center justify-end gap-2 mt-0.5">
                    {inv.outstanding_amount > 0 && (
                      <span className="text-xs text-red-600 dark:text-red-400">
                        Due {formatCurrency(inv.outstanding_amount)}
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${getStatusBadgeClass(inv.status)}`}>
                      {inv.status}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}