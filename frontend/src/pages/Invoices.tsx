import { useState, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Plus, Search, Eye, Edit, Trash2, FileText,
  Clock, CheckCircle, XCircle, AlertTriangle,
  ArrowRightLeft, MessageCircle, FileSpreadsheet
} from 'lucide-react'
import api from '../lib/api'
import { buildWhatsAppReminderUrl, formatCurrency, formatDate, getStatusBadgeClass } from '../lib/utils'
import { Card, CardBody } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { InvoiceCustomerHistory } from '../components/InvoiceCustomerHistory'

interface InvoiceLineItem {
  id?: number
  item_name?: string
  serial_number?: string
  warranty_months?: number
}

interface Invoice {
  id: number
  doc_type?: string
  invoice_number: string
  invoice_date: string
  due_date?: string
  status: string
  customer_id?: number
  customer_name: string
  customer_mobile?: string
  customer_email?: string
  customer_gstin?: string
  grand_total: number
  paid_amount: number
  outstanding_amount: number
  items?: InvoiceLineItem[]
}

interface Customer {
  id: number
  name: string
  mobile: string
  email?: string
  gstin?: string
  address?: string
  state: string
  city?: string
  pincode?: string
}

const statusOptions = [
  { value: 'All', label: 'All Status' },
  { value: 'Draft', label: 'Draft' },
  { value: 'Finalized', label: 'Finalized' },
  { value: 'Paid', label: 'Paid' },
  { value: 'Partially Paid', label: 'Partially Paid' },
  { value: 'Overdue', label: 'Overdue' },
  { value: 'Converted', label: 'Converted' },
  { value: 'Cancelled', label: 'Cancelled' },
]

export function Invoices() {
  const navigate = useNavigate()
  const [invoices, setInvoices] = useState<Invoice[]>([])
  const [filteredInvoices, setFilteredInvoices] = useState<Invoice[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [docTab, setDocTab] = useState<'ALL' | 'INVOICE' | 'QUOTATION'>('ALL')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('All')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [convertingId, setConvertingId] = useState<number | null>(null)
  const [showCustomerHistory, setShowCustomerHistory] = useState<Customer | null>(null)

  const [stats, setStats] = useState({
    total: 0,
    paid: 0,
    unpaid: 0,
    outstanding: 0,
    quotations: 0,
  })

  const fetchData = async () => {
    setLoading(true)
    try {
      const [invoicesRes, customersRes] = await Promise.all([
        api.get('/invoices?doc_type=ALL').catch(() => ({ data: { invoices: [] } })),
        api.get('/customers').catch(() => ({ data: [] })),
      ])

      const invoiceData: Invoice[] = invoicesRes.data.invoices || invoicesRes.data || []
      setInvoices(invoiceData)
      setFilteredInvoices(invoiceData)
      setCustomers(customersRes.data || [])

      const taxInvoices = invoiceData.filter((i) => (i.doc_type || 'INVOICE').toUpperCase() !== 'QUOTATION')
      const quotes = invoiceData.filter((i) => (i.doc_type || 'INVOICE').toUpperCase() === 'QUOTATION')
      const total = taxInvoices.length
      const paid = taxInvoices.filter((i) => i.status === 'Paid').length
      const unpaid = total - paid
      const outstanding = taxInvoices.reduce((sum, i) => sum + (i.outstanding_amount || 0), 0)

      setStats({ total, paid, unpaid, outstanding, quotations: quotes.length })
    } catch (error) {
      console.error('Failed to fetch invoices:', error)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
  }, [])

  const applyFilters = () => {
    let result = [...invoices]

    if (docTab !== 'ALL') {
      result = result.filter((inv) => {
        const dt = (inv.doc_type || 'INVOICE').toUpperCase()
        return dt === docTab
      })
    }

    if (search) {
      const searchLower = search.toLowerCase()
      result = result.filter((inv) =>
        inv.invoice_number.toLowerCase().includes(searchLower) ||
        inv.customer_name.toLowerCase().includes(searchLower) ||
        (inv.customer_mobile || '').toLowerCase().includes(searchLower) ||
        (inv.items || []).some((it) => (it.serial_number || '').toLowerCase().includes(searchLower))
      )
    }

    if (statusFilter && statusFilter !== 'All') {
      result = result.filter((inv) => inv.status === statusFilter)
    }

    if (startDate) {
      result = result.filter((inv) => inv.invoice_date >= startDate)
    }

    if (endDate) {
      result = result.filter((inv) => inv.invoice_date <= endDate)
    }

    setFilteredInvoices(result)
  }

  useEffect(() => {
    applyFilters()
  }, [docTab, search, statusFilter, startDate, endDate, invoices])

  const handleStatusClick = (invoice: Invoice, e: React.MouseEvent) => {
    e.stopPropagation()
    const customer = customers.find((c) => c.id === invoice.customer_id || c.name === invoice.customer_name)
    if (customer) {
      setShowCustomerHistory(customer)
    }
  }

  const handleConvertQuotation = async (quotationId: number, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm('Convert this Quotation into a Finalized Tax Invoice and deduct catalog stock?')) return
    try {
      setConvertingId(quotationId)
      const res = await api.post(`/invoices/${quotationId}/convert`)
      const newId = res.data?.invoice?.id
      if (newId) {
        navigate(`/invoices/${newId}`)
      } else {
        fetchData()
      }
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to convert quotation')
    } finally {
      setConvertingId(null)
    }
  }

  const handleDeleteInvoice = async (invoiceId: number, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm('Cancel / delete this document?')) return
    try {
      await api.delete(`/invoices/${invoiceId}`)
      fetchData()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to delete document')
    }
  }

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'Paid': return <CheckCircle className="w-4 h-4 text-green-500" />
      case 'Partially Paid': return <Clock className="w-4 h-4 text-yellow-500" />
      case 'Overdue': return <AlertTriangle className="w-4 h-4 text-red-500" />
      case 'Cancelled': return <XCircle className="w-4 h-4 text-gray-500" />
      case 'Converted': return <ArrowRightLeft className="w-4 h-4 text-indigo-500" />
      case 'Finalized': return <FileText className="w-4 h-4 text-blue-500" />
      default: return <Clock className="w-4 h-4 text-gray-500" />
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-500 border-t-transparent" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Invoices &amp; Quotations</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Manage Tax Invoices, PC Build Estimates, and Serial Number warranty lookups</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/invoices/create?type=quotation">
            <Button variant="outline">
              <FileSpreadsheet className="w-4 h-4 mr-2" />
              New Quotation
            </Button>
          </Link>
          <Link to="/invoices/create">
            <Button>
              <Plus className="w-4 h-4 mr-2" />
              Create Invoice
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card className="bg-gradient-to-br from-blue-50 to-blue-100 dark:from-blue-900/30 dark:to-blue-900/10 border-blue-200 dark:border-blue-800">
          <CardBody className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-blue-700 dark:text-blue-300">Tax Invoices</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.total}</p>
              </div>
              <div className="p-3 bg-blue-100 dark:bg-blue-900/30 rounded-xl">
                <FileText className="w-6 h-6 text-blue-600 dark:text-blue-400" />
              </div>
            </div>
          </CardBody>
        </Card>

        <Card className="bg-gradient-to-br from-green-50 to-green-100 dark:from-green-900/30 dark:to-green-900/10 border-green-200 dark:border-green-800">
          <CardBody className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-green-700 dark:text-green-300">Paid</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{stats.paid}</p>
              </div>
              <div className="p-3 bg-green-100 dark:bg-green-900/30 rounded-xl">
                <CheckCircle className="w-6 h-6 text-green-600 dark:text-green-400" />
              </div>
            </div>
          </CardBody>
        </Card>

        <Card className="bg-gradient-to-br from-yellow-50 to-yellow-100 dark:from-yellow-900/30 dark:to-yellow-900/10 border-yellow-200 dark:border-yellow-800">
          <CardBody className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-yellow-700 dark:text-yellow-300">Unpaid / Quotes</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {stats.unpaid} <span className="text-sm font-normal text-gray-500">({stats.quotations} qt)</span>
                </p>
              </div>
              <div className="p-3 bg-yellow-100 dark:bg-yellow-900/30 rounded-xl">
                <Clock className="w-6 h-6 text-yellow-600 dark:text-yellow-400" />
              </div>
            </div>
          </CardBody>
        </Card>

        <Card className="bg-gradient-to-br from-red-50 to-red-100 dark:from-red-900/30 dark:to-red-900/10 border-red-200 dark:border-red-800">
          <CardBody className="p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-red-700 dark:text-red-300">Outstanding</p>
                <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(stats.outstanding)}</p>
              </div>
              <div className="p-3 bg-red-100 dark:bg-red-900/30 rounded-xl">
                <AlertTriangle className="w-6 h-6 text-red-600 dark:text-red-400" />
              </div>
            </div>
          </CardBody>
        </Card>
      </div>

      {/* Document Type Tabs */}
      <div className="flex gap-2 border-b border-gray-200 dark:border-gray-700">
        {([
          { key: 'ALL', label: `All (${invoices.length})` },
          { key: 'INVOICE', label: `Tax Invoices (${stats.total})` },
          { key: 'QUOTATION', label: `Quotations / Estimates (${stats.quotations})` },
        ] as const).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setDocTab(tab.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              docTab === tab.key
                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <Card>
        <CardBody className="p-4">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
              <Input
                placeholder="Search invoice/quote #, customer, mobile, or Serial No..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>

            <div className="flex gap-2 sm:hidden">
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={statusOptions}
              />
            </div>

            <div className="flex gap-2">
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={statusOptions}
                className="w-40 hidden sm:block"
              />

              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-40"
                placeholder="From"
              />
              <Input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-40"
                placeholder="To"
              />
            </div>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardBody className="p-0">
          {filteredInvoices.length === 0 ? (
            <div className="text-center py-12">
              <FileText className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-600 mb-4" />
              <p className="text-gray-500 dark:text-gray-400">No invoices or quotations found</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50 dark:bg-gray-800/50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Document</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Customer</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Amount</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Paid</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Outstanding</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {filteredInvoices.map((invoice) => {
                    const isQuote = (invoice.doc_type || 'INVOICE').toUpperCase() === 'QUOTATION'
                    const serials = (invoice.items || []).map((it) => it.serial_number).filter(Boolean)
                    const waUrl =
                      !isQuote && invoice.outstanding_amount > 0
                        ? buildWhatsAppReminderUrl({
                            mobile: invoice.customer_mobile,
                            customerName: invoice.customer_name,
                            invoiceNumber: invoice.invoice_number,
                            amountDue: invoice.outstanding_amount,
                          })
                        : null

                    return (
                      <tr
                        key={invoice.id}
                        className="hover:bg-gray-50 dark:hover:bg-gray-700/50 cursor-pointer transition-colors"
                        onClick={() => navigate(`/invoices/${invoice.id}`)}
                      >
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-2">
                            <p className="font-medium text-gray-900 dark:text-white">{invoice.invoice_number}</p>
                            {isQuote && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-300">
                                QUOTE
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {invoice.items?.length || 0} items{serials.length > 0 ? ` • S/N: ${serials.slice(0, 2).join(', ')}` : ''}
                          </p>
                        </td>
                        <td className="px-6 py-4 text-gray-900 dark:text-white">
                          {formatDate(invoice.invoice_date)}
                        </td>
                        <td className="px-6 py-4">
                          <div>
                            <p className="font-medium text-gray-900 dark:text-white">{invoice.customer_name}</p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">{invoice.customer_mobile}</p>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-gray-900 dark:text-white">
                          {formatCurrency(invoice.grand_total)}
                        </td>
                        <td className="px-6 py-4 text-right text-gray-500 dark:text-gray-400">
                          {isQuote ? '—' : formatCurrency(invoice.paid_amount)}
                        </td>
                        <td className="px-6 py-4 text-right">
                          {!isQuote && invoice.outstanding_amount > 0 ? (
                            <span className="font-medium text-red-600 dark:text-red-400">{formatCurrency(invoice.outstanding_amount)}</span>
                          ) : (
                            <span className="text-gray-500 dark:text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4">
                          <span
                            className={`badge ${getStatusBadgeClass(invoice.status)}`}
                            onClick={(e) => handleStatusClick(invoice, e)}
                          >
                            {getStatusIcon(invoice.status)}
                            {invoice.status}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {isQuote && invoice.status !== 'Converted' && invoice.status !== 'Cancelled' && (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={convertingId === invoice.id}
                                onClick={(e) => handleConvertQuotation(invoice.id, e)}
                                title="Convert to Tax Invoice"
                              >
                                <ArrowRightLeft className="w-3.5 h-3.5 mr-1 text-indigo-600" />
                                {convertingId === invoice.id ? '...' : 'Convert'}
                              </Button>
                            )}
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center justify-center p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white"
                                title="Send WhatsApp Reminder"
                              >
                                <MessageCircle className="w-4 h-4" />
                              </a>
                            )}
                            <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); navigate(`/invoices/${invoice.id}`) }} aria-label="View">
                              <Eye className="w-4 h-4" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); navigate(`/invoices/${invoice.id}/edit`) }} aria-label="Edit">
                              <Edit className="w-4 h-4" />
                            </Button>
                            <Button variant="danger" size="sm" onClick={(e) => handleDeleteInvoice(invoice.id, e)} aria-label="Delete">
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardBody>
      </Card>

      {showCustomerHistory && (
        <InvoiceCustomerHistory
          customerId={showCustomerHistory.id}
          customerName={showCustomerHistory.name}
          customerEmail={showCustomerHistory.email}
          customerMobile={showCustomerHistory.mobile}
          onClose={() => setShowCustomerHistory(null)}
        />
      )}
    </div>
  )
}