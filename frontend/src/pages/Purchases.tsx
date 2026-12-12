import { useState, useEffect, FormEvent } from 'react'
import { Plus, Edit, Trash2, AlertCircle, Download, Search, Minus } from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Modal } from '../components/ui/Modal'
import api from '../lib/api'
import { formatCurrency, formatDate } from '../lib/utils'
import { INDIA_STATES_UTS, getCitiesForState, detectInterstate } from '../data/indiaLocations'

interface PurchaseItemLine {
  catalog_item_id?: number | null
  item_name: string
  hsn_sac: string
  quantity: number
  unit: string
  purchase_price: number
  gst_rate: number
  taxable_value: number
}

interface Purchase {
  id: number
  purchase_number: string
  vendor_name: string
  vendor_gstin: string
  vendor_state: string
  vendor_city: string
  purchase_date: string
  vendor_invoice_date: string
  invoice_ref_number: string
  category: string
  hsn_sac: string
  taxable_value: number
  gst_rate: number
  cgst_amount: number
  sgst_amount: number
  igst_amount: number
  is_interstate: boolean
  place_of_supply: string
  itc_eligible: boolean
  itc_type?: string
  total_amount: number
  payment_status: string
  notes: string
  items?: PurchaseItemLine[]
}

interface CatalogItem {
  id: number
  name: string
  sku?: string
  hsn_sac?: string
  unit: string
  purchase_price: number
  gst_rate: number
  stock_qty: number
}

const emptyLine = (): PurchaseItemLine => ({
  catalog_item_id: null,
  item_name: '',
  hsn_sac: '',
  quantity: 1,
  unit: 'PCS',
  purchase_price: 0,
  gst_rate: 18,
  taxable_value: 0,
})

const emptyPurchase = () => ({
  vendor_name: '',
  vendor_gstin: '',
  vendor_state: '',
  vendor_city: '',
  purchase_date: new Date().toISOString().split('T')[0],
  vendor_invoice_date: '',
  invoice_ref_number: '',
  category: 'Finished Goods',
  is_interstate: false,
  itc_eligible: true,
  itc_type: 'Eligible',
  payment_status: 'Paid',
  notes: '',
  items: [emptyLine()],
})

const GST_RATES = [
  { value: '0', label: '0%' },
  { value: '5', label: '5%' },
  { value: '12', label: '12%' },
  { value: '18', label: '18%' },
  { value: '28', label: '28%' },
]

const CATEGORIES = [
  { value: 'Finished Goods', label: 'Finished Goods' },
  { value: 'Raw Materials', label: 'Raw Materials' },
  { value: 'Services', label: 'Services' },
  { value: 'Machinery', label: 'Machinery' },
  { value: 'Office Supplies', label: 'Office Supplies' },
  { value: 'Other', label: 'Other' },
]

const ITC_TYPES = [
  { value: 'Eligible', label: 'Eligible ITC' },
  { value: 'Ineligible_17_5', label: 'Ineligible / Blocked (Sec 17(5))' },
  { value: 'RCM', label: 'Reverse Charge (RCM)' },
]

const PAYMENT_STATUSES = [
  { value: 'Paid', label: 'Paid' },
  { value: 'Unpaid', label: 'Unpaid' },
  { value: 'Partial', label: 'Partial' },
]

const paymentStatusColors: Record<string, string> = {
  Paid: 'badge-success',
  Unpaid: 'badge-warning',
  Partial: 'badge-info',
}

export function Purchases() {
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([])
  const [sellerState, setSellerState] = useState('Maharashtra')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'week'>('all')
  const [itcFilter, setITCFilter] = useState<'all' | 'eligible' | 'not-eligible'>('all')
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'Paid' | 'Unpaid' | 'Partial'>('all')
  const [showAddModal, setShowAddModal] = useState(false)
  const [showCatalogModal, setShowCatalogModal] = useState(false)
  const [catalogTargetIndex, setCatalogTargetIndex] = useState(0)
  const [catalogSearch, setCatalogSearch] = useState('')
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null)
  const [newPurchase, setNewPurchase] = useState<any>(emptyPurchase())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetchAll()
  }, [])

  const fetchAll = async () => {
    try {
      setLoading(true)
      setError(null)
      const [purRes, catRes, setRes] = await Promise.all([
        api.get('/purchases'),
        api.get('/catalog').catch(() => ({ data: { items: [] } })),
        api.get('/settings').catch(() => ({ data: null })),
      ])
      setPurchases(purRes.data.purchases || [])
      const catList = Array.isArray(catRes.data) ? catRes.data : (catRes.data?.items || [])
      setCatalogItems(catList)
      if (setRes.data?.default_state || setRes.data?.state) {
        setSellerState(setRes.data.default_state || setRes.data.state)
      }
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to fetch purchases')
    } finally {
      setLoading(false)
    }
  }

  const computeTotals = (items: PurchaseItemLine[], isInterstate: boolean) => {
    let taxable = 0
    let cgst = 0
    let sgst = 0
    let igst = 0

    items.forEach((line) => {
      const lineTaxable = Number(line.quantity || 0) * Number(line.purchase_price || 0)
      const rate = Number(line.gst_rate || 0)
      taxable += lineTaxable
      if (isInterstate) {
        igst += (lineTaxable * rate) / 100
      } else {
        const half = (lineTaxable * (rate / 2)) / 100
        cgst += half
        sgst += half
      }
    })

    return {
      taxable_value: Math.round(taxable * 100) / 100,
      cgst_amount: Math.round(cgst * 100) / 100,
      sgst_amount: Math.round(sgst * 100) / 100,
      igst_amount: Math.round(igst * 100) / 100,
      total_amount: Math.round((taxable + cgst + sgst + igst) * 100) / 100,
    }
  }

  const previewTotals = computeTotals(newPurchase.items || [], Boolean(newPurchase.is_interstate))

  const updateLine = (index: number, patch: Partial<PurchaseItemLine>) => {
    const nextItems = [...(newPurchase.items || [])]
    const updated = { ...nextItems[index], ...patch }
    updated.taxable_value = Math.round((Number(updated.quantity || 0) * Number(updated.purchase_price || 0)) * 100) / 100
    nextItems[index] = updated
    setNewPurchase({ ...newPurchase, items: nextItems })
  }

  const addLine = () => {
    setNewPurchase({
      ...newPurchase,
      items: [...(newPurchase.items || []), emptyLine()],
    })
  }

  const removeLine = (index: number) => {
    const nextItems = [...(newPurchase.items || [])]
    if (nextItems.length <= 1) return
    nextItems.splice(index, 1)
    setNewPurchase({ ...newPurchase, items: nextItems })
  }

  const handleSelectCatalog = (cat: CatalogItem) => {
    updateLine(catalogTargetIndex, {
      catalog_item_id: cat.id,
      item_name: cat.name,
      hsn_sac: cat.hsn_sac || '',
      unit: cat.unit || 'PCS',
      purchase_price: cat.purchase_price || 0,
      gst_rate: cat.gst_rate ?? 18,
    })
    setShowCatalogModal(false)
    setCatalogSearch('')
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSaving(true)
      const cleanItems = (newPurchase.items || []).map((line: PurchaseItemLine) => {
        const qty = Number(line.quantity) || 1
        const price = Number(line.purchase_price) || 0
        return {
          catalog_item_id: line.catalog_item_id || null,
          item_name: line.item_name || 'Item',
          hsn_sac: line.hsn_sac || '',
          quantity: qty,
          unit: line.unit || 'PCS',
          purchase_price: price,
          gst_rate: Number(line.gst_rate ?? 18),
          taxable_value: Math.round(qty * price * 100) / 100,
        }
      })

      const payload = {
        vendor_name: newPurchase.vendor_name,
        vendor_gstin: newPurchase.vendor_gstin,
        vendor_state: newPurchase.vendor_state,
        vendor_city: newPurchase.vendor_city,
        purchase_date: newPurchase.purchase_date,
        vendor_invoice_date: newPurchase.vendor_invoice_date || null,
        invoice_ref_number: newPurchase.invoice_ref_number,
        category: newPurchase.category,
        is_interstate: Boolean(newPurchase.is_interstate),
        itc_type: newPurchase.itc_type || 'Eligible',
        itc_eligible: newPurchase.itc_type !== 'Ineligible_17_5',
        payment_status: newPurchase.payment_status,
        notes: newPurchase.notes,
        items: cleanItems,
      }

      if (editingPurchase) {
        await api.put(`/purchases/${editingPurchase.id}`, payload)
      } else {
        await api.post('/purchases', payload)
      }
      setShowAddModal(false)
      setEditingPurchase(null)
      setNewPurchase(emptyPurchase())
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to save purchase')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (!window.confirm('Are you sure you want to delete this purchase? Linked catalog stock will be reversed.')) return
    try {
      await api.delete(`/purchases/${id}`)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to delete purchase')
    }
  }

  const handleEdit = (purchase: Purchase) => {
    setEditingPurchase(purchase)
    const lines: PurchaseItemLine[] =
      purchase.items && purchase.items.length > 0
        ? purchase.items.map((it) => ({
            catalog_item_id: it.catalog_item_id ?? null,
            item_name: it.item_name || '',
            hsn_sac: it.hsn_sac || '',
            quantity: Number(it.quantity || 1),
            unit: it.unit || 'PCS',
            purchase_price: Number(it.purchase_price || 0),
            gst_rate: Number(it.gst_rate ?? 18),
            taxable_value: Number(it.taxable_value || 0),
          }))
        : [
            {
              catalog_item_id: null,
              item_name: purchase.hsn_sac || purchase.category || 'Purchase Item',
              hsn_sac: purchase.hsn_sac || '',
              quantity: 1,
              unit: 'PCS',
              purchase_price: Number(purchase.taxable_value || 0),
              gst_rate: Number(purchase.gst_rate ?? 18),
              taxable_value: Number(purchase.taxable_value || 0),
            },
          ]

    setNewPurchase({
      vendor_name: purchase.vendor_name || '',
      vendor_gstin: purchase.vendor_gstin || '',
      vendor_state: purchase.vendor_state || '',
      vendor_city: purchase.vendor_city || '',
      purchase_date: purchase.purchase_date ? String(purchase.purchase_date).slice(0, 10) : '',
      vendor_invoice_date: purchase.vendor_invoice_date ? String(purchase.vendor_invoice_date).slice(0, 10) : '',
      invoice_ref_number: purchase.invoice_ref_number || '',
      category: purchase.category || 'Finished Goods',
      is_interstate: Boolean(purchase.is_interstate),
      itc_eligible: purchase.itc_eligible !== false,
      itc_type: purchase.itc_type || (purchase.itc_eligible ? 'Eligible' : 'Ineligible_17_5'),
      payment_status: purchase.payment_status || 'Paid',
      notes: purchase.notes || '',
      items: lines,
    })
    setShowAddModal(true)
  }

  const handleAddNew = () => {
    setEditingPurchase(null)
    setNewPurchase(emptyPurchase())
    setShowAddModal(true)
  }

  const filteredPurchases = purchases.filter((p) => {
    const matchesSearch =
      p.vendor_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.invoice_ref_number || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.purchase_number || '').toLowerCase().includes(searchTerm.toLowerCase())

    const matchesDateFilter =
      dateFilter === 'all' ||
      (dateFilter === 'today' && p.purchase_date === new Date().toISOString().split('T')[0]) ||
      (dateFilter === 'week' && p.purchase_date >= new Date(Date.now() - 7 * 86400000).toISOString().split('T')[0])

    const matchesITC =
      itcFilter === 'all' ||
      (itcFilter === 'eligible' && p.itc_eligible) ||
      (itcFilter === 'not-eligible' && !p.itc_eligible)

    const matchesPayment = paymentStatusFilter === 'all' || p.payment_status === paymentStatusFilter

    return matchesSearch && matchesDateFilter && matchesITC && matchesPayment
  })

  const totals = {
    totalPurchases: filteredPurchases.reduce((sum, p) => sum + (p.total_amount || 0), 0),
    eligibleITC: filteredPurchases
      .filter((p) => p.itc_eligible && p.itc_type !== 'Ineligible_17_5')
      .reduce((sum, p) => sum + (p.cgst_amount || 0) + (p.sgst_amount || 0) + (p.igst_amount || 0), 0),
    unpaid: filteredPurchases
      .filter((p) => p.payment_status === 'Unpaid' || p.payment_status === 'Partial')
      .reduce((sum, p) => sum + (p.total_amount || 0), 0),
  }

  const exportExcel = async () => {
    try {
      const response = await fetch('/api/v1/reports/export/purchases/excel')
      if (response.ok) {
        const blob = await response.blob()
        const url = window.URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'purchases_report.xlsx'
        a.click()
        window.URL.revokeObjectURL(url)
      }
    } catch {
      alert('Failed to export Excel')
    }
  }

  const filteredCatalog = catalogItems.filter((c) => {
    const q = catalogSearch.trim().toLowerCase()
    return !q || c.name.toLowerCase().includes(q) || (c.sku || '').toLowerCase().includes(q) || (c.hsn_sac || '').toLowerCase().includes(q)
  })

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
        <h3 className="text-lg font-medium text-red-900 dark:text-red-200">Error loading purchases</h3>
        <p className="text-sm text-red-600 dark:text-red-400 mt-1">{error}</p>
        <Button variant="outline" className="mt-4" onClick={fetchAll}>Retry</Button>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Purchases</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Manage multi-item vendor bills, catalog restocking, and ITC classification</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={exportExcel}>
            <Download className="w-4 h-4 mr-2" />
            Export Excel
          </Button>
          <Button onClick={handleAddNew}>
            <Plus className="w-4 h-4 mr-2" />
            Add Purchase
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-gray-600 dark:text-gray-400">Total Purchases</p>
            <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(totals.totalPurchases)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-gray-600 dark:text-gray-400">Eligible Input Tax Credit (GST)</p>
            <p className="text-2xl font-bold text-green-600">{formatCurrency(totals.eligibleITC)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-sm text-gray-600 dark:text-gray-400">Unpaid / Payable</p>
            <p className="text-2xl font-bold text-orange-600">{formatCurrency(totals.unpaid)}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Input
              placeholder="Search vendor, purchase #, or ref..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <Select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value as any)}
              options={[
                { value: 'all', label: 'All Dates' },
                { value: 'today', label: 'Today' },
                { value: 'week', label: 'This Week' },
              ]}
            />
            <Select
              value={itcFilter}
              onChange={(e) => setITCFilter(e.target.value as any)}
              options={[
                { value: 'all', label: 'All ITC' },
                { value: 'eligible', label: 'ITC Eligible' },
                { value: 'not-eligible', label: 'ITC Ineligible' },
              ]}
            />
            <Select
              value={paymentStatusFilter}
              onChange={(e) => setPaymentStatusFilter(e.target.value as any)}
              options={[
                { value: 'all', label: 'All Status' },
                { value: 'Paid', label: 'Paid' },
                { value: 'Unpaid', label: 'Unpaid' },
                { value: 'Partial', label: 'Partial' },
              ]}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Purchases ({filteredPurchases.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {filteredPurchases.length === 0 ? (
            <div className="text-center py-8 text-gray-500 dark:text-gray-400">
              <p>No purchases found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full table-auto">
                <thead>
                  <tr className="border-b dark:border-gray-700 text-xs font-semibold uppercase text-gray-400">
                    <th className="py-3 px-4 text-left whitespace-nowrap">Purchase No</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Vendor</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">GSTIN</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Date</th>
                    <th className="py-3 px-4 text-left whitespace-nowrap">Items / HSN</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Taxable</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Total</th>
                    <th className="py-3 px-4 text-center whitespace-nowrap">ITC</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">Status</th>
                    <th className="py-3 px-4 text-center whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPurchases.map((purchase) => (
                    <tr
                      key={purchase.id}
                      className="border-b dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                    >
                      <td className="py-4 px-4 whitespace-nowrap font-medium text-gray-900 dark:text-white">
                        {purchase.purchase_number}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300">
                        {purchase.vendor_name}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300 font-mono text-xs">
                        {purchase.vendor_gstin || '-'}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300">
                        {formatDate(purchase.purchase_date)}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap text-gray-600 dark:text-gray-300 text-sm">
                        {purchase.items && purchase.items.length > 1
                          ? `${purchase.items.length} items`
                          : purchase.hsn_sac || purchase.items?.[0]?.item_name || '-'}
                      </td>
                      <td className="py-4 px-4 text-right text-gray-600 dark:text-gray-300">
                        {formatCurrency(purchase.taxable_value)}
                      </td>
                      <td className="py-4 px-4 text-right font-semibold text-gray-900 dark:text-white">
                        {formatCurrency(purchase.total_amount)}
                      </td>
                      <td className="py-4 px-4 text-center">
                        {purchase.itc_type === 'Ineligible_17_5' || !purchase.itc_eligible ? (
                          <span className="badge badge-warning">Blocked</span>
                        ) : purchase.itc_type === 'RCM' ? (
                          <span className="badge badge-info">RCM</span>
                        ) : (
                          <span className="badge badge-success">Eligible</span>
                        )}
                      </td>
                      <td className="py-4 px-4 text-right">
                        <span className={`badge ${paymentStatusColors[purchase.payment_status] || 'badge-info'}`}>
                          {purchase.payment_status}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-center">
                        <div className="flex gap-2 justify-center">
                          <Button variant="ghost" size="sm" onClick={() => handleEdit(purchase)}>
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => handleDelete(purchase.id)}>
                            <Trash2 className="w-4 h-4 text-red-600" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Modal isOpen={showAddModal} onClose={() => setShowAddModal(false)} title={editingPurchase ? 'Edit Purchase' : 'Add Purchase'} size="xl">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Input
              label="Vendor Name *"
              required
              value={newPurchase.vendor_name}
              onChange={(e) => setNewPurchase({ ...newPurchase, vendor_name: e.target.value })}
              placeholder="Vendor legal name"
            />
            <Input
              label="Vendor GSTIN"
              value={newPurchase.vendor_gstin}
              onChange={(e) => {
                const gstin = e.target.value.toUpperCase()
                const detection = detectInterstate(gstin, newPurchase.vendor_state || '', sellerState)
                setNewPurchase({
                  ...newPurchase,
                  vendor_gstin: gstin,
                  vendor_state: detection.placeOfSupply || newPurchase.vendor_state,
                  is_interstate: detection.isInterstate,
                })
              }}
              placeholder="27AAAAA0000A1Z5"
              maxLength={15}
            />
            <div>
              <label className="label">Vendor State *</label>
              <input
                required
                value={newPurchase.vendor_state}
                onChange={(e) => {
                  const st = e.target.value
                  const detection = detectInterstate(newPurchase.vendor_gstin || '', st, sellerState)
                  setNewPurchase({
                    ...newPurchase,
                    vendor_state: st,
                    vendor_city: '',
                    is_interstate: detection.isInterstate,
                  })
                }}
                list="purchase-states-list"
                className="input"
                placeholder="Search or type state"
              />
              <datalist id="purchase-states-list">
                {INDIA_STATES_UTS.map((s) => (
                  <option key={s.name} value={s.name} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="label">Vendor City *</label>
              <input
                required
                value={newPurchase.vendor_city}
                onChange={(e) => setNewPurchase({ ...newPurchase, vendor_city: e.target.value })}
                list="purchase-cities-list"
                className="input"
                placeholder="Search or type city"
              />
              <datalist id="purchase-cities-list">
                {newPurchase.vendor_state
                  ? getCitiesForState(newPurchase.vendor_state).map((c) => <option key={c} value={c} />)
                  : []}
              </datalist>
            </div>
            <Input
              label="Purchase Date *"
              type="date"
              required
              value={newPurchase.purchase_date}
              onChange={(e) => setNewPurchase({ ...newPurchase, purchase_date: e.target.value })}
            />
            <Input
              label="Vendor Invoice Date"
              type="date"
              value={newPurchase.vendor_invoice_date}
              onChange={(e) => setNewPurchase({ ...newPurchase, vendor_invoice_date: e.target.value })}
            />
            <Input
              label="Invoice Ref No."
              value={newPurchase.invoice_ref_number}
              onChange={(e) => setNewPurchase({ ...newPurchase, invoice_ref_number: e.target.value })}
              placeholder="Vendor invoice #"
            />
            <Select
              label="Category"
              value={newPurchase.category}
              onChange={(e) => setNewPurchase({ ...newPurchase, category: e.target.value })}
              options={CATEGORIES}
            />
            <Select
              label="ITC Classification"
              value={newPurchase.itc_type}
              onChange={(e) =>
                setNewPurchase({
                  ...newPurchase,
                  itc_type: e.target.value,
                  itc_eligible: e.target.value !== 'Ineligible_17_5',
                })
              }
              options={ITC_TYPES}
            />
            <Select
              label="Payment Status"
              value={newPurchase.payment_status}
              onChange={(e) => setNewPurchase({ ...newPurchase, payment_status: e.target.value })}
              options={PAYMENT_STATUSES}
            />
            <div className="flex items-end">
              <Button
                type="button"
                variant={newPurchase.is_interstate ? 'primary' : 'outline'}
                onClick={() => setNewPurchase({ ...newPurchase, is_interstate: !newPurchase.is_interstate })}
              >
                {newPurchase.is_interstate ? 'Supply: Inter-State (IGST)' : 'Supply: Intra-State (CGST+SGST)'}
              </Button>
            </div>
          </div>

          {/* Multi-item lines */}
          <div className="border-t border-gray-200 dark:border-gray-700 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-gray-900 dark:text-white">Line Items</h4>
              <Button type="button" variant="outline" size="sm" onClick={addLine}>
                <Plus className="w-4 h-4 mr-1" />
                Add Item Line
              </Button>
            </div>

            {(newPurchase.items || []).map((line: PurchaseItemLine, idx: number) => {
              const lineTaxable = Number(line.quantity || 0) * Number(line.purchase_price || 0)
              const lineTotal = lineTaxable * (1 + Number(line.gst_rate || 0) / 100)
              return (
                <div key={idx} className="p-3 rounded-lg border border-gray-200 dark:border-gray-700 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase text-gray-500">Item {idx + 1}</span>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setCatalogTargetIndex(idx)
                          setShowCatalogModal(true)
                        }}
                      >
                        <Search className="w-3.5 h-3.5 mr-1" />
                        From Catalog
                      </Button>
                      {(newPurchase.items || []).length > 1 && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => removeLine(idx)}>
                          <Minus className="w-3.5 h-3.5 text-red-600" />
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
                    <div className="lg:col-span-2">
                      <Input
                        label="Item Name *"
                        required
                        value={line.item_name}
                        onChange={(e) => updateLine(idx, { item_name: e.target.value })}
                        placeholder="Part / item description"
                      />
                    </div>
                    <Input
                      label="HSN/SAC"
                      value={line.hsn_sac}
                      onChange={(e) => updateLine(idx, { hsn_sac: e.target.value })}
                      placeholder="HSN code"
                      maxLength={8}
                    />
                    <Input
                      label="Qty *"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={line.quantity}
                      onChange={(e) => updateLine(idx, { quantity: parseFloat(e.target.value) || 0 })}
                    />
                    <Input
                      label="Rate (₹) *"
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={line.purchase_price}
                      onChange={(e) => updateLine(idx, { purchase_price: parseFloat(e.target.value) || 0 })}
                    />
                    <Select
                      label="GST %"
                      value={String(line.gst_rate)}
                      onChange={(e) => updateLine(idx, { gst_rate: Number(e.target.value) })}
                      options={GST_RATES}
                    />
                  </div>
                  <div className="flex justify-end gap-4 text-xs text-gray-500 dark:text-gray-400">
                    <span>Taxable: {formatCurrency(lineTaxable)}</span>
                    <span className="font-semibold text-gray-900 dark:text-white">Line Total: {formatCurrency(lineTotal)}</span>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="p-4 bg-gray-50 dark:bg-gray-700/30 rounded-lg">
            <h4 className="font-medium text-gray-900 dark:text-white mb-2">GST Preview</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div>
                <span className="text-gray-600 dark:text-gray-400">Taxable Value</span>
                <p className="font-medium">{formatCurrency(previewTotals.taxable_value)}</p>
              </div>
              {!newPurchase.is_interstate ? (
                <>
                  <div>
                    <span className="text-gray-600 dark:text-gray-400">CGST</span>
                    <p className="font-medium">{formatCurrency(previewTotals.cgst_amount)}</p>
                  </div>
                  <div>
                    <span className="text-gray-600 dark:text-gray-400">SGST</span>
                    <p className="font-medium">{formatCurrency(previewTotals.sgst_amount)}</p>
                  </div>
                </>
              ) : (
                <div>
                  <span className="text-gray-600 dark:text-gray-400">IGST</span>
                  <p className="font-medium">{formatCurrency(previewTotals.igst_amount)}</p>
                </div>
              )}
              <div>
                <span className="text-gray-600 dark:text-gray-400">Total Bill Amount</span>
                <p className="font-semibold text-primary-600">{formatCurrency(previewTotals.total_amount)}</p>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4">
            <Button type="button" variant="outline" onClick={() => setShowAddModal(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editingPurchase ? 'Update Purchase' : 'Create Purchase'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showCatalogModal} onClose={() => setShowCatalogModal(false)} title="Pick Product from Catalog" size="lg">
        <div className="space-y-4">
          <Input
            placeholder="Search by product name, SKU, or HSN..."
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
          />
          <div className="max-h-80 overflow-y-auto space-y-2">
            {filteredCatalog.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectCatalog(item)}
                className="w-full p-3 text-left border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700/50"
              >
                <div className="flex justify-between">
                  <span className="font-medium text-gray-900 dark:text-white">{item.name}</span>
                  <span className="text-xs text-gray-500">Stock: {item.stock_qty} {item.unit}</span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  HSN: {item.hsn_sac || '-'} • Purchase Price: {formatCurrency(item.purchase_price)} • GST: {item.gst_rate}%
                </p>
              </button>
            ))}
            {filteredCatalog.length === 0 && (
              <p className="text-center text-gray-500 py-6">No matching catalog products found.</p>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}