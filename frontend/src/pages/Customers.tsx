import { useState, useEffect, FormEvent } from 'react'
import { Plus, AlertCircle, CheckCircle2, Download, MessageCircle, FileText } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Modal } from '../components/ui/Modal'
import { InvoiceCustomerHistory } from '../components/InvoiceCustomerHistory'
import api from '../lib/api'
import { buildWhatsAppReminderUrl, formatCurrency } from '../lib/utils'
import { INDIA_STATES_UTS, getCitiesForState } from '../data/indiaLocations'

interface Customer {
  id: number
  name: string
  mobile: string
  email?: string
  gstin?: string
  address?: string
  state: string
  city: string
  pincode?: string
  created_at: string
  total_invoices: number
  outstanding_balance: number
}

const emptyCustomer = {
  name: '',
  mobile: '',
  email: '',
  gstin: '',
  address: '',
  state: '',
  city: '',
  pincode: '',
}

export function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [filter, setFilter] = useState('')
  const [showAddModal, setShowAddModal] = useState(false)
  const [newCustomer, setNewCustomer] = useState(emptyCustomer)
  const [saving, setSaving] = useState(false)
  const [historyCustomer, setHistoryCustomer] = useState<Customer | null>(null)

  useEffect(() => {
    fetchCustomers()
  }, [])

  const fetchCustomers = async () => {
    try {
      setLoading(true)
      setError(null)
      const res = await api.get('/customers')
      setCustomers(res.data || [])
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to fetch customers')
    } finally {
      setLoading(false)
    }
  }

  const handleCreateCustomer = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSaving(true)
      await api.post('/customers', newCustomer)
      setNewCustomer(emptyCustomer)
      setShowAddModal(false)
      fetchCustomers()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to add customer')
    } finally {
      setSaving(false)
    }
  }

  const handleDownloadStatement = async (customer: Customer) => {
    try {
      const res = await api.get(`/customers/${customer.id}/statement/pdf`, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `Statement_${customer.name.replace(/\s+/g, '_')}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      alert('Failed to download customer statement PDF')
    }
  }

  const filteredCustomers = customers.filter(customer => {
    const q = searchTerm.toLowerCase()
    const matchesSearch =
      customer.name.toLowerCase().includes(q) ||
      (customer.email || '').toLowerCase().includes(q) ||
      (customer.mobile || '').includes(searchTerm)

    const matchesFilter =
      !filter ||
      (filter === 'outstanding' && (customer.outstanding_balance || 0) > 0) ||
      (filter === 'active' && (customer.total_invoices || 0) > 0)

    return matchesSearch && matchesFilter
  })

  const getStatusBadge = (balance: number) => {
    if (balance > 0) {
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400">
          <AlertCircle className="w-3.5 h-3.5" /> Outstanding
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5" /> Settled
      </span>
    )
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
        <h3 className="text-lg font-medium text-red-900 dark:text-red-200">Error loading customers</h3>
        <p className="text-sm text-red-600 dark:text-red-400 mt-1">{error}</p>
        <Button variant="outline" className="mt-4" onClick={fetchCustomers}>Retry</Button>
      </Card>
    )
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-12">
      <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Customers</h1>

      <div className="flex flex-col sm:flex-row gap-4 justify-between items-center">
        <div className="flex gap-4 w-full sm:w-auto">
          <Input
            placeholder="Search by name, phone, or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="flex-grow"
          />
          <Select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            options={[
              { value: '', label: 'All Customers' },
              { value: 'active', label: 'Active Customers' },
              { value: 'outstanding', label: 'Outstanding Balance' },
            ]}
            className="w-48"
          />
        </div>
        <Button onClick={() => setShowAddModal(true)}>
          <Plus className="w-4 h-4 mr-2" /> Add Customer
        </Button>
      </div>

      <Card className="p-4 sm:p-8 overflow-hidden">
        <CardHeader>
          <CardTitle>Customer List</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="min-w-full table-auto">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs font-semibold uppercase text-gray-400">
                  <th className="py-3 px-4 text-left whitespace-nowrap">Customer Name</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Mobile</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">Email</th>
                  <th className="py-3 px-4 text-left whitespace-nowrap">City / State</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Invoices</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">Outstanding</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Status</th>
                  <th className="py-3 px-4 text-center whitespace-nowrap">Ledger &amp; Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCustomers.length > 0 ? (
                  filteredCustomers.map(customer => {
                    const waUrl =
                      (customer.outstanding_balance || 0) > 0
                        ? buildWhatsAppReminderUrl({
                            mobile: customer.mobile,
                            customerName: customer.name,
                            amountDue: customer.outstanding_balance,
                          })
                        : null

                    return (
                      <tr
                        key={customer.id}
                        className="border-b dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                      >
                        <td className="py-4 px-4 whitespace-nowrap font-medium text-gray-900 dark:text-white">{customer.name}</td>
                        <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300">{customer.mobile}</td>
                        <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300">{customer.email || '—'}</td>
                        <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300">
                          {[customer.city, customer.state].filter(Boolean).join(', ') || '—'}
                        </td>
                        <td className="py-4 px-4 text-right text-gray-600 dark:text-gray-300">{customer.total_invoices || 0}</td>
                        <td className="py-4 px-4 text-right font-semibold text-red-600 dark:text-red-400">
                          {formatCurrency(customer.outstanding_balance || 0)}
                        </td>
                        <td className="py-4 px-4 text-center">
                          {getStatusBadge(customer.outstanding_balance || 0)}
                        </td>
                        <td className="py-4 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setHistoryCustomer(customer)}
                              title="View Invoice Ledger"
                            >
                              <FileText className="w-3.5 h-3.5 mr-1" />
                              Ledger
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleDownloadStatement(customer)}
                              title="Download Statement PDF"
                            >
                              <Download className="w-3.5 h-3.5 mr-1" />
                              Statement
                            </Button>
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                                title="Send WhatsApp Balance Reminder"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                              </a>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })
                ) : (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-gray-500 dark:text-gray-400">
                      No customers found matching your criteria.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Modal isOpen={showAddModal} onClose={() => setShowAddModal(false)} title="Add New Customer" size="lg">
        <form onSubmit={handleCreateCustomer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Name *" required value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} />
            <Input label="Mobile *" required value={newCustomer.mobile} onChange={(e) => setNewCustomer({ ...newCustomer, mobile: e.target.value })} />
            <Input label="Email" type="email" value={newCustomer.email} onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })} />
            <Input label="GSTIN" value={newCustomer.gstin} onChange={(e) => setNewCustomer({ ...newCustomer, gstin: e.target.value })} />
            <div className="w-full">
              <label className="label">State *</label>
              <input
                required
                value={newCustomer.state}
                onChange={(e) => setNewCustomer({ ...newCustomer, state: e.target.value, city: '' })}
                list="cust-states-list"
                className="input"
                placeholder="Search or type state"
              />
              <datalist id="cust-states-list">
                {INDIA_STATES_UTS.map(s => (
                  <option key={s.name} value={s.name} />
                ))}
              </datalist>
            </div>
            <div className="w-full">
              <label className="label">City *</label>
              <input
                required
                value={newCustomer.city}
                onChange={(e) => setNewCustomer({ ...newCustomer, city: e.target.value })}
                list="cust-cities-list"
                className="input"
                placeholder="Search or type city"
              />
              <datalist id="cust-cities-list">
                {newCustomer.state ? getCitiesForState(newCustomer.state).map(c => (
                  <option key={c} value={c} />
                )) : []}
              </datalist>
            </div>
            <Input label="PIN Code" maxLength={6} value={newCustomer.pincode} onChange={(e) => setNewCustomer({ ...newCustomer, pincode: e.target.value })} />
            <Input label="Address" value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-4">
            <Button variant="outline" type="button" onClick={() => setShowAddModal(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Customer'}</Button>
          </div>
        </form>
      </Modal>

      {historyCustomer && (
        <InvoiceCustomerHistory
          customerId={historyCustomer.id}
          customerName={historyCustomer.name}
          customerEmail={historyCustomer.email}
          customerMobile={historyCustomer.mobile}
          onClose={() => setHistoryCustomer(null)}
        />
      )}
    </div>
  )
}