import { useState, useEffect } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Plus, Minus, Save, X, Search, UserPlus,
  AlertTriangle, CheckCircle, AlertCircle, Cpu, QrCode
} from 'lucide-react'
import { useForm, useFieldArray, Controller } from 'react-hook-form'
import api from '../lib/api'
import { formatCurrency, calculateGST, numberToWords } from '../lib/utils'
import { useAuth } from '../contexts/AuthContext'
import { Card, CardHeader, CardBody } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Modal } from '../components/ui/Modal'
import { INDIA_STATES_UTS, getCitiesForState, detectInterstate, checkB2CWarning } from '../data/indiaLocations'

type WarrantyUnit = 'months' | 'years'

interface InvoiceForm {
  doc_type: 'INVOICE' | 'QUOTATION'
  invoice_date: string
  due_date: string
  status: string
  pricing_mode: string
  reverse_charge: boolean
  customer_id?: number
  customer_data: CustomerForm
  place_of_supply: string
  is_interstate: boolean
  discount_type: string
  discount_value: number
  discount_amount: number
  round_off: number
  labour_charges: number
  courier_charges: number
  extra_expenses: number
  notes: string
  terms_and_conditions: string
  items: InvoiceItemForm[]
}

interface CustomerForm {
  name: string
  mobile: string
  alt_phone: string
  email: string
  pan: string
  gstin: string
  address: string
  state: string
  city: string
  pincode: string
  country: string
}

interface InvoiceItemForm {
  catalog_item_id?: number
  item_name: string
  hsn_sac: string
  serial_number: string
  warranty_value: number
  warranty_unit: WarrantyUnit
  quantity: number
  unit: string
  purchase_price: number
  selling_price: number
  purchase_gst_inclusive: boolean
  selling_gst_inclusive: boolean
  gst_rate: number
  supply_nature: string
  amount: number
}

interface CatalogItem {
  id: number
  name: string
  sku?: string
  hsn_sac: string
  purchase_price: number
  selling_price: number
  purchase_gst_inclusive?: boolean
  selling_gst_inclusive?: boolean
  gst_rate: number
  warranty_months?: number
  warranty_unit?: WarrantyUnit | string
  unit: string
  stock_qty?: number
}

interface ProductBundle {
  id: number
  name: string
  description: string
  total_selling_price: number
  items: Array<{
    catalog_item_id: number
    quantity: number
    item_name: string
    hsn_sac: string
    unit: string
    purchase_price: number
    selling_price: number
    purchase_gst_inclusive?: boolean
    selling_gst_inclusive?: boolean
    gst_rate: number
    warranty_months: number
    warranty_unit?: WarrantyUnit | string
    stock_qty: number
  }>
}

function normalizeWarrantyUnit(unit?: string): WarrantyUnit {
  return (unit || 'months').toLowerCase() === 'years' ? 'years' : 'months'
}

function monthsToDisplayValue(months: number, unit: WarrantyUnit): number {
  const m = Math.max(0, Number(months || 0))
  if (unit === 'years') {
    return Number((m / 12).toFixed(2))
  }
  return Math.round(m)
}

function displayValueToMonths(val: number, unit: WarrantyUnit): number {
  const n = Math.max(0, Number(val || 0))
  return unit === 'years' ? Math.round(n * 12) : Math.round(n)
}

function formatCatalogWarranty(months?: number, unit?: string): string {
  const m = Number(months || 0)
  if (m <= 0) return ''
  const u = normalizeWarrantyUnit(unit)
  if (u === 'years') {
    const yrs = Number((m / 12).toFixed(1))
    return `${yrs} ${yrs === 1 ? 'Year' : 'Years'}`
  }
  return `${m} ${m === 1 ? 'Month' : 'Months'}`
}

const defaultCustomer: CustomerForm = {
  name: '', mobile: '', alt_phone: '', email: '', pan: '', gstin: '',
  address: '', state: '', city: '', pincode: '', country: 'India'
}

const createDefaultItem = (
  defaultPurchaseIncl = false,
  defaultSellingIncl = false,
  defaultGstRate = 18
): InvoiceItemForm => ({
  item_name: '',
  hsn_sac: '',
  serial_number: '',
  warranty_value: 0,
  warranty_unit: 'months',
  quantity: 1,
  unit: 'PCS',
  purchase_price: 0,
  selling_price: 0,
  purchase_gst_inclusive: defaultPurchaseIncl,
  selling_gst_inclusive: defaultSellingIncl,
  gst_rate: defaultGstRate,
  supply_nature: 'Taxable',
  amount: 0,
})

export function InvoiceCreate() {
  const { id } = useParams<{ id?: string }>()
  const [searchParams] = useSearchParams()
  const isEditMode = Boolean(id)
  const initialDocType = searchParams.get('type')?.toUpperCase() === 'QUOTATION' ? 'QUOTATION' : 'INVOICE'

  const navigate = useNavigate()
  const { isAdmin } = useAuth()
  const [customers, setCustomers] = useState<any[]>([])
  const [customerSearch, setCustomerSearch] = useState('')
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([])
  const [bundles, setBundles] = useState<ProductBundle[]>([])
  const [catalogSearch, setCatalogSearch] = useState('')
  const [catalogTargetIndex, setCatalogTargetIndex] = useState(0)
  const [settings, setSettings] = useState<any>(null)
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [showItemCatalog, setShowItemCatalog] = useState(false)
  const [showBundleModal, setShowBundleModal] = useState(false)
  const [loadingInvoice, setLoadingInvoice] = useState(false)
  const [saving, setSaving] = useState(false)

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    reset,
  } = useForm<InvoiceForm>({
    defaultValues: {
      doc_type: initialDocType,
      invoice_date: new Date().toISOString().split('T')[0],
      due_date: '',
      status: 'Draft',
      pricing_mode: 'exclusive',
      reverse_charge: false,
      customer_data: defaultCustomer,
      place_of_supply: '',
      is_interstate: false,
      discount_type: 'flat',
      discount_value: 0,
      discount_amount: 0,
      round_off: 0,
      labour_charges: 0,
      courier_charges: 0,
      extra_expenses: 0,
      notes: '',
      terms_and_conditions: '',
      items: [createDefaultItem()],
    }
  })

  const { fields, append, remove, replace } = useFieldArray({
    control,
    name: 'items',
  })

  const watchedValues = watch()
  const isQuotation = watchedValues.doc_type === 'QUOTATION'

  useEffect(() => {
    fetchInitialData()
  }, [id])

  const fetchInitialData = async () => {
    try {
      if (isEditMode) {
        setLoadingInvoice(true)
      }

      const [customersRes, catalogRes, bundlesRes, settingsRes, invoiceRes] = await Promise.all([
        api.get('/customers').catch(() => ({ data: [] })),
        api.get('/catalog').catch(() => ({ data: { items: [] } })),
        api.get('/catalog/bundles').catch(() => ({ data: { bundles: [] } })),
        api.get('/settings').catch(() => ({ data: null })),
        isEditMode ? api.get(`/invoices/${id}`).catch(() => ({ data: null })) : Promise.resolve({ data: null }),
      ])

      setCustomers(Array.isArray(customersRes.data) ? customersRes.data : (customersRes.data?.customers || []))
      const loadedCatalog = Array.isArray(catalogRes.data) ? catalogRes.data : (catalogRes.data?.items || [])
      setCatalogItems(loadedCatalog)
      setBundles(bundlesRes.data?.bundles || [])
      const loadedSettings = settingsRes.data || null
      if (loadedSettings) {
        setSettings(loadedSettings)
      }

      const defPurchIncl = Boolean(loadedSettings?.default_purchase_gst_inclusive)
      const defSellIncl = Boolean(loadedSettings?.default_selling_gst_inclusive)
      const defGst = Number(loadedSettings?.default_gst_rate ?? 18)

      if (isEditMode && invoiceRes.data?.invoice) {
        const inv = invoiceRes.data.invoice
        const invPricingInclusive = inv.pricing_mode === 'inclusive'
        const invItems: InvoiceItemForm[] = (invoiceRes.data.items || []).map((item: any) => {
          const wUnit = normalizeWarrantyUnit(item.warranty_unit)
          const wMonths = Number(item.warranty_months ?? 0)
          return {
            catalog_item_id: item.catalog_item_id ?? undefined,
            item_name: item.item_name || '',
            hsn_sac: item.hsn_sac || '',
            serial_number: item.serial_number || '',
            warranty_value: monthsToDisplayValue(wMonths, wUnit),
            warranty_unit: wUnit,
            quantity: Number(item.quantity ?? 1),
            unit: item.unit || 'PCS',
            purchase_price: Number(item.purchase_price ?? 0),
            selling_price: Number(item.selling_price ?? 0),
            purchase_gst_inclusive: Boolean(item.purchase_gst_inclusive ?? false),
            selling_gst_inclusive: Boolean(
              item.selling_gst_inclusive !== undefined ? item.selling_gst_inclusive : invPricingInclusive
            ),
            gst_rate: Number(item.gst_rate ?? 18),
            supply_nature: item.supply_nature || 'Taxable',
            amount: Number(item.amount ?? 0),
          }
        })

        reset({
          doc_type: (inv.doc_type || 'INVOICE').toUpperCase() === 'QUOTATION' ? 'QUOTATION' : 'INVOICE',
          invoice_date: inv.invoice_date ? String(inv.invoice_date).slice(0, 10) : new Date().toISOString().split('T')[0],
          due_date: inv.due_date ? String(inv.due_date).slice(0, 10) : '',
          status: inv.status || 'Draft',
          pricing_mode: inv.pricing_mode || 'exclusive',
          reverse_charge: Boolean(inv.reverse_charge),
          customer_id: inv.customer_id ?? undefined,
          customer_data: {
            name: inv.customer_name || '',
            mobile: inv.customer_mobile || '',
            alt_phone: '',
            email: inv.customer_email || '',
            pan: '',
            gstin: inv.customer_gstin || '',
            address: inv.customer_address || '',
            state: inv.customer_state || '',
            city: inv.customer_city || '',
            pincode: inv.customer_pincode || '',
            country: 'India',
          },
          place_of_supply: inv.place_of_supply || inv.customer_state || '',
          is_interstate: Boolean(inv.is_interstate),
          discount_type: inv.discount_type || 'flat',
          discount_value: Number(inv.discount_value ?? 0),
          discount_amount: Number(inv.discount_amount ?? 0),
          round_off: Number(inv.round_off ?? 0),
          labour_charges: Number(inv.labour_charges ?? 0),
          courier_charges: Number(inv.courier_charges ?? 0),
          extra_expenses: Number(inv.extra_expenses ?? 0),
          notes: inv.notes || '',
          terms_and_conditions: inv.terms_and_conditions || loadedSettings?.invoice_terms || '',
          items: invItems.length > 0 ? invItems : [createDefaultItem(defPurchIncl, defSellIncl, defGst)],
        })
      } else if (loadedSettings) {
        setValue('terms_and_conditions', loadedSettings.invoice_terms || '')
        const defaultState = loadedSettings.default_state || loadedSettings.state || ''
        setValue('customer_data.state', defaultState)
        setValue('place_of_supply', defaultState)
        setValue('pricing_mode', defSellIncl ? 'inclusive' : 'exclusive')
        replace([createDefaultItem(defPurchIncl, defSellIncl, defGst)])
      }
    } catch (error) {
      console.error('Failed to fetch initial data:', error)
    } finally {
      setLoadingInvoice(false)
    }
  }

  const calculateItemTotals = (item: InvoiceItemForm, isInterstate: boolean) => {
    const qty = Number(item.quantity || 0)
    const sellingPrice = Number(item.selling_price || 0)
    const purchasePrice = Number(item.purchase_price || 0)
    const isTaxable = (item.supply_nature || 'Taxable') === 'Taxable'
    const gstRate = isTaxable ? Number(item.gst_rate || 0) : 0

    const grossSelling = qty * sellingPrice
    const taxableAmount = (item.selling_gst_inclusive && gstRate > 0)
      ? grossSelling / (1 + gstRate / 100)
      : grossSelling

    const grossPurchase = qty * purchasePrice
    const netPurchaseCost = (item.purchase_gst_inclusive && gstRate > 0)
      ? grossPurchase / (1 + gstRate / 100)
      : grossPurchase

    const gst = calculateGST(taxableAmount, gstRate, isInterstate)
    const totalAmount = taxableAmount + gst.total

    return {
      amount: taxableAmount,
      net_purchase_cost: netPurchaseCost,
      gross_amount: totalAmount,
      cgst: gst.cgst,
      sgst: gst.sgst,
      igst: gst.igst,
      total_tax: gst.total,
      item_profit: taxableAmount - netPurchaseCost,
    }
  }

  const calculateTotals = () => {
    const values = getValues()
    const isInterstate = Boolean(values.is_interstate)
    const itemsList = values.items || []

    let subtotal_selling = 0
    let subtotal_purchase = 0
    let total_cgst = 0
    let total_sgst = 0
    let total_igst = 0

    itemsList.forEach((item: InvoiceItemForm) => {
      const { amount, net_purchase_cost, cgst, sgst, igst } = calculateItemTotals(item, isInterstate)
      subtotal_selling += amount
      subtotal_purchase += net_purchase_cost
      total_cgst += cgst
      total_sgst += sgst
      total_igst += igst
    })

    const total_tax = total_cgst + total_sgst + total_igst
    const discount_amount = values.discount_type === 'percentage'
      ? (subtotal_selling * Number(values.discount_value || 0)) / 100
      : Number(values.discount_value || 0)
    const labour = Number(values.labour_charges || 0)
    const courier = Number(values.courier_charges || 0)
    const extra = Number(values.extra_expenses || 0)
    const roundOff = Number(values.round_off || 0)

    const grand_total = subtotal_selling + total_tax - discount_amount + labour + courier + extra + roundOff
    const total_purchase_cost = subtotal_purchase + labour + courier + extra
    const gross_profit = subtotal_selling - subtotal_purchase
    const net_profit = grand_total - total_tax - total_purchase_cost
    const profit_margin = grand_total > 0 ? (net_profit / grand_total) * 100 : 0

    return {
      subtotal_selling,
      subtotal_purchase,
      total_cgst,
      total_sgst,
      total_igst,
      total_tax,
      discount_amount,
      grand_total,
      total_purchase_cost,
      gross_profit,
      net_profit,
      profit_margin,
    }
  }

  const totals = calculateTotals()

  const handleGlobalPricingModeChange = (mode: string) => {
    setValue('pricing_mode', mode)
    const isIncl = mode === 'inclusive'
    const currentItems = getValues('items') || []
    currentItems.forEach((_, idx) => {
      setValue(`items.${idx}.selling_gst_inclusive`, isIncl)
    })
  }

  const handleCustomerSelect = (customer: any) => {
    const sellerState = settings?.default_state || settings?.state || ''
    setValue('customer_id', customer.id)
    setValue('customer_data', {
      name: customer.name,
      mobile: customer.mobile,
      alt_phone: customer.alt_phone || '',
      email: customer.email || '',
      pan: customer.pan || '',
      gstin: customer.gstin || '',
      address: customer.address || '',
      state: customer.state || '',
      city: customer.city || '',
      pincode: customer.pincode || '',
      country: 'India'
    })
    setValue('place_of_supply', customer.state || sellerState)
    const detection = detectInterstate(customer.gstin || '', customer.state || '', sellerState)
    setValue('is_interstate', detection.isInterstate)
    setShowCustomerModal(false)
  }

  const handleCatalogItemSelect = (catalogItem: CatalogItem, index: number) => {
    const qty = Number(getValues(`items.${index}.quantity`) || 1)
    const wUnit = normalizeWarrantyUnit(catalogItem.warranty_unit)
    const wMonths = Number(catalogItem.warranty_months || 0)

    setValue(`items.${index}.catalog_item_id`, catalogItem.id)
    setValue(`items.${index}.item_name`, catalogItem.name)
    setValue(`items.${index}.hsn_sac`, catalogItem.hsn_sac || '')
    setValue(`items.${index}.warranty_unit`, wUnit)
    setValue(`items.${index}.warranty_value`, monthsToDisplayValue(wMonths, wUnit))
    setValue(`items.${index}.purchase_price`, catalogItem.purchase_price || 0)
    setValue(`items.${index}.selling_price`, catalogItem.selling_price || 0)
    setValue(
      `items.${index}.purchase_gst_inclusive`,
      Boolean(catalogItem.purchase_gst_inclusive ?? settings?.default_purchase_gst_inclusive ?? false)
    )
    setValue(
      `items.${index}.selling_gst_inclusive`,
      Boolean(catalogItem.selling_gst_inclusive ?? (getValues('pricing_mode') === 'inclusive'))
    )
    setValue(`items.${index}.gst_rate`, catalogItem.gst_rate ?? 18)
    setValue(`items.${index}.supply_nature`, 'Taxable')
    setValue(`items.${index}.unit`, catalogItem.unit || 'PCS')
    setValue(`items.${index}.amount`, qty * (catalogItem.selling_price || 0))
    setShowItemCatalog(false)
    setCatalogSearch('')
  }

  const handleApplyBundle = (bundle: ProductBundle) => {
    const defPurchIncl = Boolean(settings?.default_purchase_gst_inclusive)
    const defSellIncl = getValues('pricing_mode') === 'inclusive'

    const mapped: InvoiceItemForm[] = bundle.items.map((bi) => {
      const wUnit = normalizeWarrantyUnit(bi.warranty_unit)
      return {
        catalog_item_id: bi.catalog_item_id,
        item_name: bi.item_name,
        hsn_sac: bi.hsn_sac || '',
        serial_number: '',
        warranty_value: monthsToDisplayValue(Number(bi.warranty_months || 0), wUnit),
        warranty_unit: wUnit,
        quantity: Number(bi.quantity || 1),
        unit: bi.unit || 'PCS',
        purchase_price: Number(bi.purchase_price || 0),
        selling_price: Number(bi.selling_price || 0),
        purchase_gst_inclusive: Boolean(bi.purchase_gst_inclusive ?? defPurchIncl),
        selling_gst_inclusive: Boolean(bi.selling_gst_inclusive ?? defSellIncl),
        gst_rate: Number(bi.gst_rate ?? 18),
        supply_nature: 'Taxable',
        amount: Number(bi.quantity || 1) * Number(bi.selling_price || 0),
      }
    })

    const current = getValues('items') || []
    const nonBlank = current.filter((it) => (it.item_name || '').trim() !== '')
    replace([...nonBlank, ...mapped])
    setShowBundleModal(false)
  }

  const onSubmit = async (data: InvoiceForm, finalize = false, openCollectQr = false) => {
    setSaving(true)
    try {
      const normalizedItems = data.items.map((it) => {
        const wUnit = normalizeWarrantyUnit(it.warranty_unit)
        const wMonths = displayValueToMonths(it.warranty_value, wUnit)
        return {
          catalog_item_id: it.catalog_item_id,
          item_name: it.item_name,
          hsn_sac: it.hsn_sac,
          serial_number: (it.serial_number || '').trim(),
          warranty_months: wMonths,
          warranty_unit: wUnit,
          quantity: Number(it.quantity || 0),
          unit: it.unit || 'PCS',
          purchase_price: Number(it.purchase_price || 0),
          selling_price: Number(it.selling_price || 0),
          purchase_gst_inclusive: Boolean(it.purchase_gst_inclusive),
          selling_gst_inclusive: Boolean(it.selling_gst_inclusive),
          supply_nature: it.supply_nature || 'Taxable',
          gst_rate: (it.supply_nature || 'Taxable') === 'Taxable' ? Number(it.gst_rate || 0) : 0,
          amount: Number(it.amount || 0),
        }
      })

      // Keep invoice pricing_mode='exclusive' when items have mixed inclusive/exclusive flags so per-item flags govern accurately
      const allInclusive = normalizedItems.length > 0 && normalizedItems.every((it) => it.selling_gst_inclusive)
      const effectivePricingMode = allInclusive ? 'inclusive' : 'exclusive'

      if (isEditMode && id) {
        const updatePayload = {
          doc_type: data.doc_type,
          invoice_date: data.invoice_date,
          due_date: data.due_date || null,
          status: finalize ? 'Finalized' : data.status,
          reverse_charge: data.doc_type === 'INVOICE' ? Boolean(data.reverse_charge) : false,
          customer_id: data.customer_id,
          customer_name: data.customer_data.name,
          customer_mobile: data.customer_data.mobile,
          customer_email: data.customer_data.email || null,
          customer_gstin: data.customer_data.gstin || null,
          customer_address: data.customer_data.address || null,
          customer_state: data.customer_data.state,
          customer_city: data.customer_data.city || null,
          customer_pincode: data.customer_data.pincode || null,
          place_of_supply: data.place_of_supply || data.customer_data.state,
          is_interstate: data.is_interstate,
          pricing_mode: effectivePricingMode,
          discount_type: data.discount_type,
          discount_value: data.discount_value,
          discount_amount: totals.discount_amount,
          round_off: data.round_off,
          labour_charges: data.labour_charges,
          courier_charges: data.courier_charges,
          extra_expenses: data.extra_expenses,
          notes: data.notes,
          terms_and_conditions: data.terms_and_conditions,
          items: normalizedItems,
        }
        await api.put(`/invoices/${id}`, updatePayload)
        navigate(openCollectQr ? `/invoices/${id}?collect=1` : `/invoices/${id}`)
      } else {
        const submitData = {
          ...data,
          pricing_mode: effectivePricingMode,
          reverse_charge: data.doc_type === 'INVOICE' ? Boolean(data.reverse_charge) : false,
          items: normalizedItems,
          status: finalize ? 'Finalized' : 'Draft',
          discount_amount: totals.discount_amount,
        }

        const res = await api.post('/invoices', submitData)
        const savedId = res.data.invoice.id
        if (openCollectQr) {
          navigate(`/invoices/${savedId}?collect=1`)
        } else {
          const label = data.doc_type === 'QUOTATION' ? 'Quotation' : 'Invoice'
          alert(finalize ? `${label} finalized successfully!` : `${label} saved as draft!`)
          navigate(`/invoices/${savedId}`)
        }
      }
    } catch (error: any) {
      console.error('Failed to save invoice:', error)
      alert(error.response?.data?.detail || 'Failed to save document')
    } finally {
      setSaving(false)
    }
  }

  const filteredCustomers = customers.filter(c =>
    c.name.toLowerCase().includes(customerSearch.toLowerCase()) ||
    (c.mobile || '').includes(customerSearch) ||
    (c.email || '').toLowerCase().includes(customerSearch.toLowerCase())
  )

  const filteredCatalog = catalogItems.filter((item) => {
    const q = catalogSearch.trim().toLowerCase()
    return (
      !q ||
      item.name.toLowerCase().includes(q) ||
      (item.sku || '').toLowerCase().includes(q) ||
      (item.hsn_sac || '').toLowerCase().includes(q)
    )
  })

  if (loadingInvoice) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {isEditMode
              ? (isQuotation ? 'Edit Quotation / Estimate' : 'Edit Tax Invoice')
              : (isQuotation ? 'Create PC Build Quotation / Estimate' : 'Create Tax Invoice')}
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">
            {isQuotation
              ? 'Estimates do not deduct stock or count toward GST until converted to an invoice'
              : 'Create an invoice, collect payment via QR popup, then send the clean Paid PDF via WhatsApp or Email'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isEditMode && (
            <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-1 text-xs font-medium border dark:border-gray-700">
              <button
                type="button"
                onClick={() => setValue('doc_type', 'INVOICE')}
                className={`px-3 py-1.5 rounded-md transition-colors ${
                  !isQuotation
                    ? 'bg-primary-600 text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300'
                }`}
              >
                Tax Invoice
              </button>
              <button
                type="button"
                onClick={() => setValue('doc_type', 'QUOTATION')}
                className={`px-3 py-1.5 rounded-md transition-colors ${
                  isQuotation
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300'
                }`}
              >
                Quotation / Estimate
              </button>
            </div>
          )}

          <Button variant="outline" type="button" onClick={() => navigate(isEditMode ? `/invoices/${id}` : '/invoices')}>
            <X className="w-4 h-4 mr-2" />
            Cancel
          </Button>
          {!isQuotation && (
            <Button
              type="button"
              onClick={handleSubmit((data) => onSubmit(data, true, true))}
              disabled={saving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <QrCode className="w-4 h-4 mr-2" />
              {saving ? 'Saving...' : 'Save & Collect Payment (QR)'}
            </Button>
          )}
          <Button type="button" onClick={handleSubmit((data) => onSubmit(data, true, false))} disabled={saving}>
            <CheckCircle className="w-4 h-4 mr-2" />
            {saving ? 'Saving...' : isQuotation ? 'Save Final Quote' : isEditMode ? 'Update & Finalize' : 'Finalize & Save'}
          </Button>
        </div>
      </div>

      <form onSubmit={handleSubmit((data) => onSubmit(data, false, false))}>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <Card>
              <CardHeader className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Customer Details</h3>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowCustomerModal(true)}>
                    <Search className="w-4 h-4 mr-1" />
                    Search Saved
                  </Button>
                  <Button variant="secondary" size="sm" type="button" onClick={() => setShowCustomerModal(true)}>
                    <UserPlus className="w-4 h-4 mr-1" />
                    Select Customer
                  </Button>
                </div>
              </CardHeader>
              <CardBody>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Controller
                    name="customer_data.name"
                    control={control}
                    render={({ field }) => <Input label="Customer Name *" {...field} placeholder="Enter customer name" required />}
                  />
                  <Controller
                    name="customer_data.mobile"
                    control={control}
                    render={({ field }) => <Input label="Mobile Number *" {...field} type="tel" placeholder="9876543210" required />}
                  />
                  <Controller
                    name="customer_data.alt_phone"
                    control={control}
                    render={({ field }) => <Input label="Alternate Phone" {...field} type="tel" placeholder="Alternate number" />}
                  />
                  <Controller
                    name="customer_data.email"
                    control={control}
                    render={({ field }) => <Input label="Email" {...field} type="email" placeholder="customer@example.com" />}
                  />
                  <Controller
                    name="customer_data.gstin"
                    control={control}
                    render={({ field }) => (
                      <Input
                        label="GSTIN"
                        {...field}
                        placeholder="15-character GSTIN (if B2B)"
                        onChange={(e) => {
                          const gstin = e.target.value.toUpperCase()
                          field.onChange(gstin)
                          const sellerState = settings?.default_state || settings?.state || ''
                          const detection = detectInterstate(gstin, watchedValues.customer_data.state || '', sellerState)
                          setValue('is_interstate', detection.isInterstate)
                          if (detection.placeOfSupply) {
                            setValue('place_of_supply', detection.placeOfSupply)
                          }
                        }}
                      />
                    )}
                  />
                  <Controller
                    name="customer_data.pan"
                    control={control}
                    render={({ field }) => <Input label="PAN" {...field} placeholder="Optional PAN" />}
                  />
                  <Controller
                    name="customer_data.address"
                    control={control}
                    render={({ field }) => (
                      <div className="sm:col-span-2">
                        <Input label="Address" {...field} placeholder="Full address" />
                      </div>
                    )}
                  />
                  <Controller
                    name="customer_data.state"
                    control={control}
                    render={({ field }) => (
                      <div className="w-full">
                        <label className="label">State *</label>
                        <input
                          {...field}
                          required
                          list="states-list"
                          className="input"
                          placeholder="Search or type state"
                          onChange={(e) => {
                            const value = e.target.value
                            field.onChange(value)
                            setValue('customer_data.city', '')
                            setValue('place_of_supply', value)
                            const sellerState = settings?.default_state || settings?.state || ''
                            const detection = detectInterstate(watchedValues.customer_data.gstin || '', value, sellerState)
                            setValue('is_interstate', detection.isInterstate)
                          }}
                        />
                        <datalist id="states-list">
                          {INDIA_STATES_UTS.map(s => (
                            <option key={s.name as string} value={s.name} />
                          ))}
                        </datalist>
                      </div>
                    )}
                  />
                  <Controller
                    name="customer_data.city"
                    control={control}
                    render={({ field }) => {
                      const state = watchedValues.customer_data.state
                      const cities: string[] = state ? getCitiesForState(state) : []
                      return (
                        <div className="w-full">
                          <label className="label">City *</label>
                          <input
                            {...field}
                            required
                            list="cities-list"
                            className="input"
                            placeholder="Search or type city"
                          />
                          <datalist id="cities-list">
                            {cities.map(c => (
                              <option key={c} value={c} />
                            ))}
                          </datalist>
                        </div>
                      )
                    }}
                  />
                  <Controller
                    name="customer_data.pincode"
                    control={control}
                    render={({ field }) => <Input label="PIN Code" {...field} placeholder="6-digit PIN" maxLength={6} />}
                  />
                  <Controller
                    name="customer_data.country"
                    control={control}
                    render={({ field }) => <Input label="Country" {...field} readOnly />}
                  />
                </div>

                {!isQuotation && (() => {
                  const b2cCheck = checkB2CWarning(
                    watchedValues.customer_data.gstin,
                    watchedValues.customer_data.state,
                    watchedValues.customer_data.address,
                    totals.subtotal_selling
                  )
                  return b2cCheck.warning ? (
                    <div className="sm:col-span-2 mt-4 p-3 bg-yellow-50 dark:bg-yellow-900/30 border border-yellow-200 dark:border-yellow-800 rounded-lg flex items-start gap-2">
                      <AlertCircle className="w-5 h-5 text-yellow-600 dark:text-yellow-400 mt-0.5 flex-shrink-0" />
                      <p className="text-sm text-yellow-800 dark:text-yellow-300">{b2cCheck.message}</p>
                    </div>
                  ) : null
                })()}
              </CardBody>
            </Card>

            <Card>
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {isQuotation ? 'Quoted Parts & Services' : 'Invoice Items'}
                </h3>
                <div className="flex gap-2">
                  {bundles.length > 0 && (
                    <Button variant="secondary" size="sm" type="button" onClick={() => setShowBundleModal(true)}>
                      <Cpu className="w-4 h-4 mr-1" />
                      Load PC Bundle
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={() =>
                      append(
                        createDefaultItem(
                          Boolean(settings?.default_purchase_gst_inclusive),
                          watchedValues.pricing_mode === 'inclusive',
                          Number(settings?.default_gst_rate ?? 18)
                        )
                      )
                    }
                  >
                    <Plus className="w-4 h-4 mr-1" />
                    Add Item
                  </Button>
                </div>
              </CardHeader>
              <CardBody>
                {fields.map((field, index) => {
                  const currentItem = watchedValues.items?.[index] || createDefaultItem()
                  const lineNature = currentItem.supply_nature || 'Taxable'
                  const isInterstate = Boolean(watchedValues.is_interstate)
                  const {
                    amount,
                    net_purchase_cost,
                    cgst,
                    sgst,
                    igst,
                    total_tax,
                    gross_amount,
                    item_profit,
                  } = calculateItemTotals(currentItem, isInterstate)

                  return (
                    <div key={field.id} className="border border-gray-200 dark:border-gray-700 rounded-lg p-4 mb-4 space-y-4">
                      <div className="flex items-center justify-between">
                        <h4 className="font-medium text-gray-900 dark:text-white">Item {index + 1}</h4>
                        <div className="flex gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            type="button"
                            onClick={() => {
                              setCatalogTargetIndex(index)
                              setShowItemCatalog(true)
                            }}
                          >
                            <Search className="w-4 h-4 mr-1" />
                            From Catalog
                          </Button>
                          {fields.length > 1 && (
                            <Button variant="ghost" size="sm" type="button" onClick={() => remove(index)}>
                              <Minus className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <Controller
                          name={`items.${index}.item_name`}
                          control={control}
                          render={({ field }) => <Input label="Item Name *" {...field} placeholder="Part / service name" required />}
                        />
                        <Controller
                          name={`items.${index}.hsn_sac`}
                          control={control}
                          render={({ field }) => <Input label="HSN/SAC" {...field} placeholder="HSN code" />}
                        />
                        <Controller
                          name={`items.${index}.serial_number`}
                          control={control}
                          render={({ field }) => <Input label="Serial No. (RMA)" {...field} placeholder="Optional S/N" />}
                        />

                        {/* Warranty Value + Unit (Months / Years) */}
                        <div className="w-full">
                          <label className="label">Warranty</label>
                          <div className="flex gap-1.5">
                            <Controller
                              name={`items.${index}.warranty_value`}
                              control={control}
                              render={({ field }) => (
                                <input
                                  type="number"
                                  min="0"
                                  step={currentItem.warranty_unit === 'years' ? '0.5' : '1'}
                                  value={field.value ?? 0}
                                  onChange={(e) => field.onChange(Math.max(0, parseFloat(e.target.value) || 0))}
                                  placeholder="0"
                                  className="input w-20"
                                />
                              )}
                            />
                            <Controller
                              name={`items.${index}.warranty_unit`}
                              control={control}
                              render={({ field }) => (
                                <select
                                  value={field.value || 'months'}
                                  onChange={(e) => field.onChange(e.target.value as WarrantyUnit)}
                                  className="input flex-1"
                                >
                                  <option value="months">Months</option>
                                  <option value="years">Years</option>
                                </select>
                              )}
                            />
                          </div>
                        </div>

                        <Controller
                          name={`items.${index}.quantity`}
                          control={control}
                          render={({ field }) => (
                            <Input
                              label="Qty *"
                              {...field}
                              type="number"
                              step="0.01"
                              min="0"
                              onChange={(e) => {
                                const qty = parseFloat(e.target.value) || 0
                                field.onChange(qty)
                                setValue(`items.${index}.amount`, qty * (getValues(`items.${index}.selling_price`) || 0))
                              }}
                            />
                          )}
                        />
                        <Controller
                          name={`items.${index}.unit`}
                          control={control}
                          render={({ field }) => <Input label="Unit" {...field} placeholder="PCS" />}
                        />

                        {/* Purchase Price + GST Already Added toggle (Admin Only) */}
                        {isAdmin && (
                          <div className="w-full space-y-1">
                            <Controller
                              name={`items.${index}.purchase_price`}
                              control={control}
                              render={({ field }) => (
                                <Input
                                  label="Purchase Price"
                                  {...field}
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder="Cost price"
                                  onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                                />
                              )}
                            />
                            <Controller
                              name={`items.${index}.purchase_gst_inclusive`}
                              control={control}
                              render={({ field }) => (
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-gray-600 dark:text-gray-300 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(field.value)}
                                    onChange={(e) => field.onChange(e.target.checked)}
                                    className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                                  />
                                  <span>GST already added</span>
                                </label>
                              )}
                            />
                          </div>
                        )}

                        {/* Selling Price + GST Already Added toggle */}
                        <div className="w-full space-y-1">
                          <Controller
                            name={`items.${index}.selling_price`}
                            control={control}
                            render={({ field }) => (
                              <Input
                                label="Selling Price *"
                                {...field}
                                type="number"
                                step="0.01"
                                min="0"
                                onChange={(e) => {
                                  const price = parseFloat(e.target.value) || 0
                                  field.onChange(price)
                                  setValue(`items.${index}.amount`, price * (getValues(`items.${index}.quantity`) || 0))
                                }}
                              />
                            )}
                          />
                          <Controller
                            name={`items.${index}.selling_gst_inclusive`}
                            control={control}
                            render={({ field }) => (
                              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={Boolean(field.value)}
                                  onChange={(e) => field.onChange(e.target.checked)}
                                  className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                                />
                                <span>GST already added</span>
                              </label>
                            )}
                          />
                        </div>

                        <Controller
                          name={`items.${index}.supply_nature`}
                          control={control}
                          render={({ field }) => (
                            <Select
                              label="Supply Nature"
                              value={field.value || 'Taxable'}
                              options={[
                                { value: 'Taxable', label: 'Taxable' },
                                { value: 'Nil_Rated', label: 'Nil Rated (0%)' },
                                { value: 'Exempt', label: 'Exempt (Table 8)' },
                                { value: 'Non_GST', label: 'Non-GST' },
                              ]}
                              onChange={(e) => {
                                const nature = e.target.value
                                field.onChange(nature)
                                if (nature !== 'Taxable') {
                                  setValue(`items.${index}.gst_rate`, 0)
                                } else if (Number(getValues(`items.${index}.gst_rate`)) === 0) {
                                  setValue(`items.${index}.gst_rate`, Number(settings?.default_gst_rate ?? 18))
                                }
                              }}
                            />
                          )}
                        />
                        <Controller
                          name={`items.${index}.gst_rate`}
                          control={control}
                          render={({ field }) => (
                            <Select
                              label="GST %"
                              value={lineNature !== 'Taxable' ? '0' : String(field.value)}
                              disabled={lineNature !== 'Taxable'}
                              options={[
                                { value: '0', label: '0%' },
                                { value: '5', label: '5%' },
                                { value: '12', label: '12%' },
                                { value: '18', label: '18%' },
                                { value: '28', label: '28%' },
                              ]}
                              onChange={(e) => field.onChange(Number(e.target.value))}
                            />
                          )}
                        />
                      </div>

                      {/* Separated Live Columns: Taxable Amt | GST % | GST Amt | Total Amt (+ Profit for Admin) */}
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/30 rounded-lg p-2.5 text-sm">
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-gray-500 block">Taxable Amt</label>
                          <p className="font-semibold text-gray-900 dark:text-white">{formatCurrency(amount)}</p>
                        </div>
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-gray-500 block">GST %</label>
                          <p className="font-semibold text-gray-900 dark:text-white">
                            {lineNature === 'Taxable' ? `${currentItem.gst_rate}%` : '0%'}
                          </p>
                        </div>
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-gray-500 block">
                            {isInterstate ? 'IGST Amt' : 'GST Amt (C+S)'}
                          </label>
                          <p className="font-semibold text-gray-900 dark:text-white">{formatCurrency(total_tax)}</p>
                          {!isInterstate && total_tax > 0 && (
                            <p className="text-[10px] text-gray-500">
                              C: {formatCurrency(cgst)} · S: {formatCurrency(sgst)}
                            </p>
                          )}
                          {isInterstate && total_tax > 0 && (
                            <p className="text-[10px] text-gray-500">IGST: {formatCurrency(igst)}</p>
                          )}
                        </div>
                        <div>
                          <label className="text-[11px] uppercase tracking-wider text-gray-500 block">Total Amt</label>
                          <p className="font-bold text-primary-600 dark:text-primary-400">{formatCurrency(gross_amount)}</p>
                        </div>
                        {isAdmin && (
                          <div>
                            <label className="text-[11px] uppercase tracking-wider text-purple-500 block">Net Profit</label>
                            <p className={`font-semibold ${item_profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
                              {formatCurrency(item_profit)}
                            </p>
                            <p className="text-[10px] text-gray-500">Cost: {formatCurrency(net_purchase_cost)}</p>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}

                {fields.length === 0 && (
                  <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                    <p>No items added yet</p>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      onClick={() =>
                        append(
                          createDefaultItem(
                            Boolean(settings?.default_purchase_gst_inclusive),
                            watchedValues.pricing_mode === 'inclusive',
                            Number(settings?.default_gst_rate ?? 18)
                          )
                        )
                      }
                      className="mt-2"
                    >
                      <Plus className="w-4 h-4 mr-1" />
                      Add First Item
                    </Button>
                  </div>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Additional Charges</h3>
              </CardHeader>
              <CardBody>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <Controller
                    name="labour_charges"
                    control={control}
                    render={({ field }) => (
                      <Input
                        label="Assembly / Labour Charges"
                        {...field}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                      />
                    )}
                  />
                  <Controller
                    name="courier_charges"
                    control={control}
                    render={({ field }) => (
                      <Input
                        label="Courier Charges"
                        {...field}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                      />
                    )}
                  />
                  <Controller
                    name="extra_expenses"
                    control={control}
                    render={({ field }) => (
                      <Input
                        label="Extra Expenses"
                        {...field}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                      />
                    )}
                  />
                </div>
              </CardBody>
            </Card>
          </div>

          <div className="space-y-6">
            <Card>
              <CardHeader>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {isQuotation ? 'Quotation Settings' : 'Invoice Settings'}
                </h3>
              </CardHeader>
              <CardBody className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <Controller
                    name="invoice_date"
                    control={control}
                    render={({ field }) => <Input label="Date *" {...field} type="date" required />}
                  />
                  <Controller
                    name="due_date"
                    control={control}
                    render={({ field }) => (
                      <Input label={isQuotation ? 'Valid Until' : 'Due Date'} {...field} type="date" />
                    )}
                  />
                </div>

                <Controller
                  name="pricing_mode"
                  control={control}
                  render={({ field }) => (
                    <Select
                      label="Apply GST Mode to All Selling Prices"
                      value={field.value}
                      options={[
                        { value: 'exclusive', label: 'GST Exclusive (Add GST on top)' },
                        { value: 'inclusive', label: 'GST Inclusive (GST already added)' },
                      ]}
                      onChange={(e) => handleGlobalPricingModeChange(e.target.value)}
                    />
                  )}
                />

                {!isQuotation && (
                  <Controller
                    name="reverse_charge"
                    control={control}
                    render={({ field }) => (
                      <label className="flex items-center justify-between p-3 rounded-lg border border-gray-200 dark:border-gray-700 cursor-pointer">
                        <div>
                          <p className="text-sm font-medium text-gray-900 dark:text-white">Reverse Charge (RCM)</p>
                          <p className="text-xs text-gray-500 dark:text-gray-400">Tax payable by recipient under RCM</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(field.value)}
                          onChange={(e) => field.onChange(e.target.checked)}
                          className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                        />
                      </label>
                    )}
                  />
                )}

                <div className="grid grid-cols-2 gap-4">
                  <Controller
                    name="discount_type"
                    control={control}
                    render={({ field }) => (
                      <Select
                        label="Discount Type"
                        value={field.value}
                        options={[
                          { value: 'flat', label: 'Flat Amount' },
                          { value: 'percentage', label: 'Percentage' },
                        ]}
                        onChange={(e) => field.onChange(e.target.value)}
                      />
                    )}
                  />
                  <Controller
                    name="discount_value"
                    control={control}
                    render={({ field }) => (
                      <Input
                        label="Discount Value"
                        {...field}
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder={watch('discount_type') === 'percentage' ? '%' : '₹'}
                        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                      />
                    )}
                  />
                </div>

                <Controller
                  name="round_off"
                  control={control}
                  render={({ field }) => (
                    <Input
                      label="Round Off"
                      {...field}
                      type="number"
                      step="0.01"
                      placeholder="0.00"
                      onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                    />
                  )}
                />

                <Controller
                  name="notes"
                  control={control}
                  render={({ field }) => (
                    <div className="w-full">
                      <label className="label">Notes</label>
                      <textarea
                        {...field}
                        rows={3}
                        className="input resize-none"
                        placeholder="Additional notes..."
                      />
                    </div>
                  )}
                />
              </CardBody>
            </Card>

            <Card className="bg-gradient-to-br from-primary-50 to-primary-100 dark:from-primary-900/30 dark:to-primary-900/10 border-primary-200 dark:border-primary-800">
              <CardHeader>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Financial Summary</h3>
              </CardHeader>
              <CardBody className="space-y-3">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">Taxable Subtotal</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.subtotal_selling)}</span>
                </div>
                {isAdmin && (
                  <>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-600 dark:text-gray-400">Net Purchase Cost</span>
                      <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.subtotal_purchase)}</span>
                    </div>
                    <div className="flex justify-between text-sm text-green-600 dark:text-green-400">
                      <span>Gross Profit</span>
                      <span className="font-medium">{formatCurrency(totals.gross_profit)}</span>
                    </div>
                  </>
                )}
                <hr className="border-gray-300 dark:border-gray-600" />
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">CGST</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.total_cgst)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">SGST</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.total_sgst)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">IGST</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.total_igst)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">Total GST</span>
                  <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.total_tax)}</span>
                </div>
                <hr className="border-gray-300 dark:border-gray-600" />
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">Discount</span>
                  <span className="font-medium text-red-600 dark:text-red-400">- {formatCurrency(totals.discount_amount)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-600 dark:text-gray-400">Labour + Courier + Extra</span>
                  <span className="font-medium text-gray-900 dark:text-white">
                    {formatCurrency(Number(watchedValues.labour_charges || 0) + Number(watchedValues.courier_charges || 0) + Number(watchedValues.extra_expenses || 0))}
                  </span>
                </div>
                <hr className="border-gray-300 dark:border-gray-600" />
                <div className="flex justify-between text-lg font-bold">
                  <span className="text-gray-900 dark:text-white">{isQuotation ? 'Estimated Total' : 'Grand Total'}</span>
                  <span className="text-primary-600 dark:text-primary-400">{formatCurrency(totals.grand_total)}</span>
                </div>
                <div className="text-sm text-gray-700 dark:text-gray-300 font-medium">
                  {numberToWords(Math.round(totals.grand_total))}
                </div>
              </CardBody>
            </Card>

            {isAdmin && (
              <Card className="bg-gradient-to-br from-purple-50 to-purple-100 dark:from-purple-900/30 dark:to-purple-900/10 border-purple-200 dark:border-purple-800">
                <CardHeader className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 text-purple-600" />
                    Internal Financials (Private)
                  </h3>
                </CardHeader>
                <CardBody className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Total Purchase Cost (Excl. GST)</span>
                    <span className="font-medium text-gray-900 dark:text-white">{formatCurrency(totals.total_purchase_cost)}</span>
                  </div>
                  <div className="flex justify-between text-green-600 dark:text-green-400">
                    <span>Gross Profit</span>
                    <span className="font-medium">{formatCurrency(totals.gross_profit)}</span>
                  </div>
                  <div className="flex justify-between text-purple-600 dark:text-purple-400">
                    <span>Net Profit</span>
                    <span className="font-medium">{formatCurrency(totals.net_profit)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-600 dark:text-gray-400">Profit Margin</span>
                    <span className="font-bold text-gray-900 dark:text-white">{totals.profit_margin.toFixed(2)}%</span>
                  </div>
                </CardBody>
              </Card>
            )}
          </div>
        </div>

        <Card>
          <CardHeader>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Terms &amp; Conditions</h3>
          </CardHeader>
          <CardBody>
            <Controller
              name="terms_and_conditions"
              control={control}
              render={({ field }) => (
                <textarea
                  {...field}
                  rows={4}
                  className="input resize-none font-mono text-sm"
                  placeholder="Enter terms and conditions..."
                />
              )}
            />
          </CardBody>
        </Card>

        <div className="flex flex-wrap justify-end gap-3 sticky bottom-0 bg-white/80 dark:bg-gray-900/80 backdrop-blur-sm p-4 border-t border-gray-200 dark:border-gray-700">
          <Button variant="outline" type="button" onClick={() => navigate(isEditMode ? `/invoices/${id}` : '/invoices')}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            <Save className="w-4 h-4 mr-2" />
            {saving ? 'Saving...' : isEditMode ? 'Save Changes' : 'Save as Draft'}
          </Button>
          <Button variant="outline" type="button" onClick={handleSubmit((data) => onSubmit(data, true, false))} disabled={saving}>
            <CheckCircle className="w-4 h-4 mr-2" />
            {isQuotation ? 'Save Final Quote' : isEditMode ? 'Update & Finalize' : 'Finalize & Save'}
          </Button>
          {!isQuotation && (
            <Button
              type="button"
              onClick={handleSubmit((data) => onSubmit(data, true, true))}
              disabled={saving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
            >
              <QrCode className="w-4 h-4 mr-2" />
              Save &amp; Collect Payment (QR)
            </Button>
          )}
        </div>
      </form>

      <Modal isOpen={showCustomerModal} onClose={() => setShowCustomerModal(false)} title="Select Customer" size="lg">
        <div className="space-y-4">
          <Input
            placeholder="Search customers by name, phone, email..."
            className="mb-4"
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
          />
          <div className="max-h-96 overflow-y-auto space-y-2">
            {filteredCustomers.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => handleCustomerSelect(customer)}
                className="w-full p-3 text-left border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
              >
                <p className="font-medium text-gray-900 dark:text-white">{customer.name}</p>
                <p className="text-sm text-gray-500 dark:text-gray-400">{customer.mobile} • {customer.email || 'No email'}</p>
                <p className="text-xs text-gray-400 dark:text-gray-500">{[customer.city, customer.state].filter(Boolean).join(', ')}</p>
              </button>
            ))}
            {filteredCustomers.length === 0 && (
              <p className="text-center text-gray-500 dark:text-gray-400 py-8">No customers found. Enter details directly above.</p>
            )}
          </div>
        </div>
      </Modal>

      <Modal isOpen={showItemCatalog} onClose={() => setShowItemCatalog(false)} title="Select from Catalog" size="lg">
        <div className="space-y-4">
          <Input
            placeholder="Search items by name, SKU, or HSN..."
            className="mb-4"
            value={catalogSearch}
            onChange={(e) => setCatalogSearch(e.target.value)}
          />
          <div className="max-h-96 overflow-y-auto space-y-2">
            {filteredCatalog.map((item) => {
              const wLabel = formatCatalogWarranty(item.warranty_months, item.warranty_unit)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleCatalogItemSelect(item, catalogTargetIndex)}
                  className="w-full p-3 text-left border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                >
                  <div className="flex justify-between items-center">
                    <p className="font-medium text-gray-900 dark:text-white">{item.name}</p>
                    {item.stock_qty !== undefined && (
                      <span className={`text-xs font-medium ${item.stock_qty <= 0 ? 'text-red-500' : 'text-green-600'}`}>
                        Stock: {item.stock_qty} {item.unit}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    HSN: {item.hsn_sac || '-'} • Rate: {formatCurrency(item.selling_price)}
                    {item.selling_gst_inclusive ? ' (Incl. GST)' : ''} • GST: {item.gst_rate}%
                    {wLabel ? ` • Warranty: ${wLabel}` : ''}
                  </p>
                  {isAdmin && (
                    <p className="text-xs text-gray-400 dark:text-gray-500">
                      Purchase: {formatCurrency(item.purchase_price)}
                      {item.purchase_gst_inclusive ? ' (Incl. GST)' : ''}
                    </p>
                  )}
                </button>
              )
            })}
            {filteredCatalog.length === 0 && (
              <p className="text-center text-gray-500 dark:text-gray-400 py-8">No items in catalog.</p>
            )}
          </div>
        </div>
      </Modal>

      <Modal isOpen={showBundleModal} onClose={() => setShowBundleModal(false)} title="Load PC Build Bundle" size="lg">
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {bundles.map((bundle) => (
            <button
              key={bundle.id}
              type="button"
              onClick={() => handleApplyBundle(bundle)}
              className="w-full text-left p-4 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-indigo-400 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition-colors"
            >
              <div className="flex justify-between items-start gap-3">
                <div>
                  <p className="font-semibold text-gray-900 dark:text-white">{bundle.name}</p>
                  {bundle.description && <p className="text-xs text-gray-500 mt-0.5">{bundle.description}</p>}
                </div>
                <span className="font-bold text-indigo-600 dark:text-indigo-400 text-sm">
                  {formatCurrency(bundle.total_selling_price)}
                </span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                {bundle.items.map((bi) => `${bi.quantity}× ${bi.item_name}`).join(' · ')}
              </p>
            </button>
          ))}
        </div>
      </Modal>
    </div>
  )
}