import { useState, useEffect, useMemo, FormEvent, ChangeEvent } from 'react'
import {
  Plus, Edit, Trash2, Search, Package,
  PackagePlus, Layers, Cpu, Upload, Download, CheckCircle2,
  ChevronLeft, ChevronRight, LayoutGrid, List, Barcode,
  SlidersHorizontal, Sparkles, Save, Printer, X, Tag, ShieldCheck
} from 'lucide-react'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Modal } from '../components/ui/Modal'
import { useAuth } from '../contexts/AuthContext'
import api from '../lib/api'
import { formatCurrency } from '../lib/utils'

type WarrantyUnit = 'months' | 'years'

interface CatalogItem {
  id: number
  name: string
  sku: string | null
  hsn_sac: string | null
  unit: string
  purchase_price: number
  selling_price: number
  purchase_gst_inclusive?: boolean
  selling_gst_inclusive?: boolean
  gst_rate: number
  warranty_months: number
  warranty_unit?: WarrantyUnit | string
  stock_qty: number
  low_stock_threshold: number
  is_active: boolean
  description: string | null
}

interface BundleItem {
  id?: number
  catalog_item_id: number
  quantity: number
  item_name?: string
  sku?: string
  selling_price?: number
  purchase_price?: number
  stock_qty?: number
}

interface ProductBundle {
  id: number
  name: string
  description: string
  total_selling_price: number
  total_purchase_price?: number
  estimated_profit?: number
  all_in_stock?: boolean
  shortage_count?: number
  items: BundleItem[]
}

type HardwareCategory =
  | 'ALL'
  | 'CPU'
  | 'GPU'
  | 'MB'
  | 'RAM'
  | 'SSD'
  | 'HDD'
  | 'PSU'
  | 'COOL'
  | 'MON'
  | 'OTHER'

type QuickFilter = 'all' | 'low_stock' | 'unpriced' | 'ready'
type SortOption = 'name_asc' | 'price_desc' | 'price_asc' | 'stock_asc' | 'stock_desc'

interface InlineEditDraft {
  purchase_price: string
  selling_price: string
  stock_qty: string
  warranty_months: string
}

function normalizeWarrantyUnit(unit?: string): WarrantyUnit {
  return (unit || 'months').toLowerCase() === 'years' ? 'years' : 'months'
}

function formatWarrantyDisplay(months?: number, unit?: string): string {
  const m = Number(months || 0)
  if (m <= 0) return '—'
  if (normalizeWarrantyUnit(unit) === 'years') {
    const yrs = Number((m / 12).toFixed(1))
    return `${yrs}Y`
  }
  return `${m}M`
}

const emptyItem = {
  name: '',
  sku: '',
  hsn_sac: '',
  unit: 'PCS',
  purchase_price: 0,
  selling_price: 0,
  purchase_gst_inclusive: false,
  selling_gst_inclusive: false,
  gst_rate: 18,
  warranty_value: 0,
  warranty_unit: 'months' as WarrantyUnit,
  stock_qty: 0,
  low_stock_threshold: 5,
  description: '',
}

const UNIT_OPTIONS = [
  { value: 'PCS', label: 'PCS (Pieces)' },
  { value: 'NOS', label: 'NOS (Numbers)' },
  { value: 'SET', label: 'SET (Sets)' },
  { value: 'BOX', label: 'BOX (Boxes)' },
  { value: 'UNT', label: 'UNT (Units)' },
  { value: 'KGS', label: 'KGS (Kilograms)' },
  { value: 'MTR', label: 'MTR (Meters)' },
  { value: 'OTH', label: 'OTH (Services / Other)' },
]

const GST_OPTIONS = [
  { value: '0', label: '0%' },
  { value: '5', label: '5%' },
  { value: '12', label: '12%' },
  { value: '18', label: '18%' },
  { value: '28', label: '28%' },
]

const HSN_PRESETS = [
  { label: 'CPU (84733010)', code: '84733010' },
  { label: 'Motherboard (84733020)', code: '84733020' },
  { label: 'GPU / RAM / Cooler (84733099)', code: '84733099' },
  { label: 'SSD (84717090)', code: '84717090' },
  { label: 'HDD (84717020)', code: '84717020' },
  { label: 'PSU / SMPS (85044090)', code: '85044090' },
  { label: 'Monitor (85285200)', code: '85285200' },
  { label: 'PC Repair / Build Service (998713)', code: '998713' },
]

const CATEGORY_META: Array<{
  key: HardwareCategory
  label: string
  badgeClass: string
}> = [
  { key: 'ALL', label: 'All Parts', badgeClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200' },
  { key: 'CPU', label: 'Processors', badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300' },
  { key: 'GPU', label: 'Graphics Cards', badgeClass: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300' },
  { key: 'MB', label: 'Motherboards', badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300' },
  { key: 'RAM', label: 'RAM', badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
  { key: 'SSD', label: 'SSDs', badgeClass: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/40 dark:text-cyan-300' },
  { key: 'HDD', label: 'HDDs', badgeClass: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300' },
  { key: 'PSU', label: 'Power Supplies', badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
  { key: 'COOL', label: 'CPU Coolers', badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300' },
  { key: 'MON', label: 'Monitors', badgeClass: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/40 dark:text-fuchsia-300' },
  { key: 'OTHER', label: 'Other / Custom', badgeClass: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300' },
]

const CODE39_MAP: Record<string, string> = {
  '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn',
  F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn',
  K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn', N: 'nnnnwnnww', O: 'wnnnwnnwn',
  P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn',
  U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '$': 'nwnwnwnnn',
  '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn',
}

function Code39Barcode({ value }: { value: string }) {
  const safeText = `*${value
    .toUpperCase()
    .replace(/[^0-9A-Z\-. $/+%]/g, '-')
    .slice(0, 18)}*`

  const bars: Array<{ x: number; w: number }> = []
  let cursor = 0
  const narrow = 1.6
  const wide = 3.8

  for (let i = 0; i < safeText.length; i++) {
    const pattern = CODE39_MAP[safeText[i]] || CODE39_MAP['-']
    for (let j = 0; j < pattern.length; j++) {
      const width = pattern[j] === 'w' ? wide : narrow
      if (j % 2 === 0) {
        bars.push({ x: cursor, w: width })
      }
      cursor += width
    }
    cursor += narrow
  }

  return (
    <svg
      viewBox={`0 0 ${Math.max(10, cursor)} 36`}
      className="w-full h-9"
      preserveAspectRatio="none"
      aria-label={`Barcode ${value}`}
    >
      {bars.map((b, idx) => (
        <rect key={idx} x={b.x} y={0} width={b.w} height={36} fill="#111827" />
      ))}
    </svg>
  )
}

function detectCategory(item: CatalogItem): HardwareCategory {
  const sku = (item.sku || '').trim().toUpperCase()
  if (sku.startsWith('CPU-')) return 'CPU'
  if (sku.startsWith('GPU-')) return 'GPU'
  if (sku.startsWith('MB-')) return 'MB'
  if (sku.startsWith('RAM-')) return 'RAM'
  if (sku.startsWith('SSD-')) return 'SSD'
  if (sku.startsWith('HDD-')) return 'HDD'
  if (sku.startsWith('PSU-')) return 'PSU'
  if (sku.startsWith('COOL-')) return 'COOL'
  if (sku.startsWith('MON-')) return 'MON'

  const text = `${item.name} ${item.description || ''}`.toLowerCase()
  if (/\b(ryzen|athlon|threadripper|core i\d|pentium|celeron|processor)\b/.test(text)) return 'CPU'
  if (/\b(rtx|gtx|radeon|rx\s*\d|geforce|gt\s*\d{3,4}|graphics)\b/.test(text)) return 'GPU'
  if (/\b(motherboard|b550|b650|b760|b850|x670|x870|z790|z890|h610|a520|a620)\b/.test(text)) return 'MB'
  if (/\b(ddr3|ddr4|ddr5|so-dimm|ram)\b/.test(text)) return 'RAM'
  if (/\b(nvme|m\.2|ssd)\b/.test(text)) return 'SSD'
  if (/\b(hdd|hard drive|barracuda|skyhawk|ironwolf|ultrastar)\b/.test(text)) return 'HDD'
  if (/\b(psu|smps|80\+|power supply|modular)\b/.test(text)) return 'PSU'
  if (/\b(cooler|aio|liquid cooler|air cooler|heatsink)\b/.test(text)) return 'COOL'
  if (/\b(monitor|display|ips|oled|hz)\b/.test(text)) return 'MON'
  return 'OTHER'
}

function getCategoryBadge(cat: HardwareCategory) {
  return CATEGORY_META.find((c) => c.key === cat) || CATEGORY_META[CATEGORY_META.length - 1]
}

const PAGE_SIZE = 50

export function Products() {
  const { isAdmin } = useAuth()
  const [activeTab, setActiveTab] = useState<'products' | 'bundles'>('products')
  const [items, setItems] = useState<CatalogItem[]>([])
  const [bundles, setBundles] = useState<ProductBundle[]>([])
  const [shopDefaults, setShopDefaults] = useState<{
    default_purchase_gst_inclusive: boolean
    default_selling_gst_inclusive: boolean
    default_gst_rate: number
  }>({
    default_purchase_gst_inclusive: false,
    default_selling_gst_inclusive: false,
    default_gst_rate: 18,
  })
  const [loading, setLoading] = useState(true)

  // Search, Filters, View & Sort
  const [searchTerm, setSearchTerm] = useState('')
  const [selectedCategory, setSelectedCategory] = useState<HardwareCategory>('ALL')
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('name_asc')
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table')
  const [page, setPage] = useState(1)

  // Fast Inline Edit Mode
  const [fastEditMode, setFastEditMode] = useState(false)
  const [inlineDrafts, setInlineDrafts] = useState<Record<number, InlineEditDraft>>({})
  const [savingInline, setSavingInline] = useState(false)

  // Bulk Selection & Actions
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [showBulkModal, setShowBulkModal] = useState(false)
  const [bulkMarkup, setBulkMarkup] = useState('')
  const [bulkGst, setBulkGst] = useState('')
  const [bulkWarranty, setBulkWarranty] = useState('')
  const [bulkHsn, setBulkHsn] = useState('')

  // Barcode / Shelf Label Print Modal
  const [labelItems, setLabelItems] = useState<CatalogItem[]>([])

  // Add/Edit Product modal
  const [showModal, setShowModal] = useState(false)
  const [editingItem, setEditingItem] = useState<CatalogItem | null>(null)
  const [formData, setFormData] = useState<any>(emptyItem)
  const [saving, setSaving] = useState(false)

  // Quick Restock modal
  const [restockTarget, setRestockTarget] = useState<CatalogItem | null>(null)
  const [restockQty, setRestockQty] = useState('5')
  const [restockPurchasePrice, setRestockPurchasePrice] = useState('')
  const [restockSellingPrice, setRestockSellingPrice] = useState('')

  // Import / Export modal
  const [showImportModal, setShowImportModal] = useState(false)
  const [updateExisting, setUpdateExisting] = useState(true)
  const [importing, setImporting] = useState(false)
  const [importSummary, setImportSummary] = useState<{
    total_processed: number
    created: number
    updated: number
    skipped: number
  } | null>(null)

  // PC Build Bundle modal
  const [showBundleModal, setShowBundleModal] = useState(false)
  const [editingBundle, setEditingBundle] = useState<ProductBundle | null>(null)
  const [bundleName, setBundleName] = useState('')
  const [bundleDesc, setBundleDesc] = useState('')
  const [bundleSearch, setBundleSearch] = useState('')
  const [bundleRows, setBundleRows] = useState<Array<{ catalog_item_id: number; quantity: number }>>([])

  const [bannerMsg, setBannerMsg] = useState<string | null>(null)

  useEffect(() => {
    fetchAll()
  }, [])

  useEffect(() => {
    setPage(1)
  }, [searchTerm, selectedCategory, quickFilter, sortBy])

  const fetchAll = async () => {
    try {
      setLoading(true)
      const [catRes, bunRes, setRes] = await Promise.all([
        api.get('/catalog?limit=5000'),
        api.get('/catalog/bundles').catch(() => ({ data: { bundles: [] } })),
        api.get('/settings').catch(() => ({ data: null })),
      ])
      const list: CatalogItem[] = Array.isArray(catRes.data) ? catRes.data : (catRes.data?.items || [])
      setItems(list)
      setBundles(bunRes.data?.bundles || [])
      if (setRes.data) {
        setShopDefaults({
          default_purchase_gst_inclusive: Boolean(setRes.data.default_purchase_gst_inclusive),
          default_selling_gst_inclusive: Boolean(setRes.data.default_selling_gst_inclusive),
          default_gst_rate: Number(setRes.data.default_gst_rate ?? 18),
        })
      }
    } catch (err: any) {
      console.error('Failed to load catalog:', err)
    } finally {
      setLoading(false)
    }
  }

  const categoryCounts = useMemo(() => {
    const counts: Record<HardwareCategory, number> = {
      ALL: items.length,
      CPU: 0,
      GPU: 0,
      MB: 0,
      RAM: 0,
      SSD: 0,
      HDD: 0,
      PSU: 0,
      COOL: 0,
      MON: 0,
      OTHER: 0,
    }
    for (const item of items) {
      counts[detectCategory(item)] += 1
    }
    return counts
  }, [items])

  const stats = useMemo(() => {
    let lowStock = 0
    let unpriced = 0
    let readyToSell = 0
    let costValue = 0
    let retailValue = 0

    for (const item of items) {
      const qty = item.stock_qty || 0
      const sell = item.selling_price || 0
      const buy = item.purchase_price || 0
      if (qty <= item.low_stock_threshold) lowStock += 1
      if (sell <= 0) unpriced += 1
      if (sell > 0 && qty > 0) readyToSell += 1
      costValue += qty * buy
      retailValue += qty * sell
    }

    return {
      total: items.length,
      lowStock,
      unpriced,
      readyToSell,
      costValue,
      retailValue,
      potentialProfit: retailValue - costValue,
    }
  }, [items])

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase()
    const list = items.filter((item) => {
      if (selectedCategory !== 'ALL' && detectCategory(item) !== selectedCategory) return false
      if (quickFilter === 'low_stock' && item.stock_qty > item.low_stock_threshold) return false
      if (quickFilter === 'unpriced' && (item.selling_price || 0) > 0) return false
      if (quickFilter === 'ready' && ((item.selling_price || 0) <= 0 || (item.stock_qty || 0) <= 0)) return false

      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        (item.sku || '').toLowerCase().includes(q) ||
        (item.hsn_sac || '').toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q)
      )
    })

    const sorted = [...list]
    sorted.sort((a, b) => {
      if (sortBy === 'price_desc') return (b.selling_price || 0) - (a.selling_price || 0)
      if (sortBy === 'price_asc') return (a.selling_price || 0) - (b.selling_price || 0)
      if (sortBy === 'stock_asc') return (a.stock_qty || 0) - (b.stock_qty || 0)
      if (sortBy === 'stock_desc') return (b.stock_qty || 0) - (a.stock_qty || 0)
      return a.name.localeCompare(b.name)
    })
    return sorted
  }, [items, searchTerm, selectedCategory, quickFilter, sortBy])

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const paginatedItems = filteredItems.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const downloadCatalogFile = async (apiPath: string, filename: string) => {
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

  const handleImportUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const payload = new FormData()
    payload.append('file', file)
    payload.append('update_existing', String(updateExisting))

    try {
      setImporting(true)
      setImportSummary(null)
      const res = await api.post('/catalog/import', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setImportSummary(res.data)
      await fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'Failed to import product list')
    } finally {
      setImporting(false)
    }
  }

  const toggleSelectAllOnPage = () => {
    const pageIds = paginatedItems.map((i) => i.id)
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id))
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)))
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])))
    }
  }

  const toggleSelectRow = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const updateInlineDraft = (item: CatalogItem, field: keyof InlineEditDraft, value: string) => {
    setInlineDrafts((prev) => {
      const current = prev[item.id] || {
        purchase_price: String(item.purchase_price || 0),
        selling_price: String(item.selling_price || 0),
        stock_qty: String(item.stock_qty || 0),
        warranty_months: String(item.warranty_months || 0),
      }
      return {
        ...prev,
        [item.id]: { ...current, [field]: value },
      }
    })
  }

  const dirtyInlineCount = Object.keys(inlineDrafts).length

  const handleSaveAllInline = async () => {
    if (dirtyInlineCount === 0) return
    try {
      setSavingInline(true)
      const updates = Object.entries(inlineDrafts).map(([idStr, d]) => ({
        id: Number(idStr),
        purchase_price: isAdmin ? Math.max(0, Number(d.purchase_price) || 0) : undefined,
        selling_price: Math.max(0, Number(d.selling_price) || 0),
        stock_qty: Math.max(0, Number(d.stock_qty) || 0),
        warranty_months: Math.max(0, parseInt(d.warranty_months || '0', 10) || 0),
      }))
      const res = await api.post('/catalog/bulk-update', {
        action: 'inline_batch',
        updates,
      })
      setInlineDrafts({})
      setFastEditMode(false)
      setBannerMsg(`Saved quick edits for ${res.data?.updated || updates.length} product(s).`)
      await fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to save inline edits')
    } finally {
      setSavingInline(false)
    }
  }

  const handleBulkUpdateSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (selectedIds.length === 0) return
    try {
      setSaving(true)
      const res = await api.post('/catalog/bulk-update', {
        action: 'update',
        ids: selectedIds,
        markup_pct: isAdmin && bulkMarkup !== '' ? Number(bulkMarkup) : null,
        gst_rate: bulkGst !== '' ? Number(bulkGst) : null,
        warranty_months: bulkWarranty !== '' ? Number(bulkWarranty) : null,
        hsn_sac: bulkHsn.trim() || null,
      })
      setShowBulkModal(false)
      setBulkMarkup('')
      setBulkGst('')
      setBulkWarranty('')
      setBulkHsn('')
      setSelectedIds([])
      setBannerMsg(`Updated ${res.data?.updated || 0} selected product(s).`)
      await fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Bulk update failed')
    } finally {
      setSaving(false)
    }
  }

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return
    if (!window.confirm(`Remove ${selectedIds.length} selected product(s) from your active catalog?`)) return
    try {
      setSaving(true)
      const res = await api.post('/catalog/bulk-update', {
        action: 'delete',
        ids: selectedIds,
      })
      setSelectedIds([])
      setBannerMsg(`Removed ${res.data?.deleted || 0} product(s) from catalog.`)
      await fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Bulk delete failed')
    } finally {
      setSaving(false)
    }
  }

  const openBarcodeLabelsForSelected = () => {
    const selected = items.filter((i) => selectedIds.includes(i.id))
    if (selected.length > 0) {
      setLabelItems(selected)
    }
  }

  const openAdd = () => {
    setEditingItem(null)
    setFormData({
      ...emptyItem,
      purchase_gst_inclusive: shopDefaults.default_purchase_gst_inclusive,
      selling_gst_inclusive: shopDefaults.default_selling_gst_inclusive,
      gst_rate: shopDefaults.default_gst_rate,
    })
    setShowModal(true)
  }

  const openEdit = (item: CatalogItem) => {
    const wUnit = normalizeWarrantyUnit(item.warranty_unit)
    const wMonths = Number(item.warranty_months || 0)
    const wValue = wUnit === 'years' ? Number((wMonths / 12).toFixed(2)) : wMonths
    setEditingItem(item)
    setFormData({
      name: item.name,
      sku: item.sku || '',
      hsn_sac: item.hsn_sac || '',
      unit: item.unit || 'PCS',
      purchase_price: item.purchase_price || 0,
      selling_price: item.selling_price || 0,
      purchase_gst_inclusive: Boolean(item.purchase_gst_inclusive),
      selling_gst_inclusive: Boolean(item.selling_gst_inclusive),
      gst_rate: item.gst_rate ?? 18,
      warranty_value: wValue,
      warranty_unit: wUnit,
      stock_qty: item.stock_qty || 0,
      low_stock_threshold: item.low_stock_threshold ?? 5,
      description: item.description || '',
    })
    setShowModal(true)
  }

  const handleSave = async (e: FormEvent) => {
    e.preventDefault()
    try {
      setSaving(true)
      const wUnit = normalizeWarrantyUnit(formData.warranty_unit)
      const wVal = Math.max(0, Number(formData.warranty_value) || 0)
      const wMonths = wUnit === 'years' ? Math.round(wVal * 12) : Math.round(wVal)

      const payload = {
        name: formData.name,
        sku: formData.sku,
        hsn_sac: formData.hsn_sac,
        unit: formData.unit,
        purchase_price: Number(formData.purchase_price) || 0,
        selling_price: Number(formData.selling_price) || 0,
        purchase_gst_inclusive: Boolean(formData.purchase_gst_inclusive),
        selling_gst_inclusive: Boolean(formData.selling_gst_inclusive),
        gst_rate: Number(formData.gst_rate ?? 18),
        warranty_months: wMonths,
        warranty_unit: wUnit,
        stock_qty: Number(formData.stock_qty) || 0,
        low_stock_threshold: Number(formData.low_stock_threshold ?? 5),
        description: formData.description,
      }
      if (editingItem) {
        await api.put(`/catalog/${editingItem.id}`, payload)
      } else {
        await api.post('/catalog', payload)
      }
      setShowModal(false)
      setEditingItem(null)
      setFormData(emptyItem)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to save product')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: number) => {
    if (!window.confirm('Remove this product from active catalog?')) return
    try {
      await api.delete(`/catalog/${id}`)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to delete product')
    }
  }

  const openRestock = (item: CatalogItem) => {
    setRestockTarget(item)
    setRestockQty('5')
    setRestockPurchasePrice(String(item.purchase_price || 0))
    setRestockSellingPrice(String(item.selling_price || 0))
  }

  const handleRestockSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!restockTarget) return
    try {
      setSaving(true)
      await api.post(`/catalog/${restockTarget.id}/restock`, {
        qty_added: Number(restockQty) || 0,
        new_purchase_price: isAdmin && restockPurchasePrice !== '' ? Number(restockPurchasePrice) : undefined,
        new_selling_price: restockSellingPrice !== '' ? Number(restockSellingPrice) : undefined,
      })
      setRestockTarget(null)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to add stock')
    } finally {
      setSaving(false)
    }
  }

  const openNewBundle = () => {
    setEditingBundle(null)
    setBundleName('')
    setBundleDesc('')
    setBundleSearch('')
    setBundleRows(items.length > 0 ? [{ catalog_item_id: items[0].id, quantity: 1 }] : [])
    setShowBundleModal(true)
  }

  const openEditBundle = (b: ProductBundle) => {
    setEditingBundle(b)
    setBundleName(b.name)
    setBundleDesc(b.description || '')
    setBundleSearch('')
    setBundleRows(b.items.map((i) => ({ catalog_item_id: i.catalog_item_id, quantity: i.quantity })))
    setShowBundleModal(true)
  }

  const handleSaveBundle = async (e: FormEvent) => {
    e.preventDefault()
    const cleanRows = bundleRows.filter((r) => r.catalog_item_id > 0 && r.quantity > 0)
    if (cleanRows.length === 0) {
      alert('Add at least one catalog component to the bundle.')
      return
    }
    try {
      setSaving(true)
      const payload = { name: bundleName, description: bundleDesc, items: cleanRows }
      if (editingBundle) {
        await api.put(`/catalog/bundles/${editingBundle.id}`, payload)
      } else {
        await api.post('/catalog/bundles', payload)
      }
      setShowBundleModal(false)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to save bundle')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteBundle = async (id: number) => {
    if (!window.confirm('Delete this PC Build Bundle?')) return
    try {
      await api.delete(`/catalog/bundles/${id}`)
      fetchAll()
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to delete bundle')
    }
  }

  const bundleCatalogChoices = useMemo(() => {
    const q = bundleSearch.trim().toLowerCase()
    if (!q) return items.slice(0, 150)
    return items.filter(
      (c) => c.name.toLowerCase().includes(q) || (c.sku || '').toLowerCase().includes(q)
    ).slice(0, 150)
  }, [items, bundleSearch])

  const modalGst = Number(formData.gst_rate ?? 18)
  const rawBuy = Number(formData.purchase_price) || 0
  const rawSell = Number(formData.selling_price) || 0
  const netBuy = formData.purchase_gst_inclusive && modalGst > 0 ? rawBuy / (1 + modalGst / 100) : rawBuy
  const netSell = formData.selling_gst_inclusive && modalGst > 0 ? rawSell / (1 + modalGst / 100) : rawSell
  const modalProfit = netSell - netBuy
  const modalMarginPct = netSell > 0 ? (modalProfit / netSell) * 100 : 0

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Dark-Glass Hardware Catalog Command Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 shadow-lg border border-indigo-500/20 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              Hardware Inventory &amp; PC Build Studio
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Products, Stock &amp; PC Bundles
            </h1>
            <p className="text-sm text-slate-300">
              {stats.total.toLocaleString('en-IN')} parts • {stats.readyToSell.toLocaleString('en-IN')} priced &amp; in stock
              {stats.unpriced > 0 && (
                <span className="text-amber-300"> • {stats.unpriced.toLocaleString('en-IN')} awaiting price</span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'products' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setImportSummary(null)
                    setShowImportModal(true)
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-medium transition-colors"
                >
                  <Upload className="w-4 h-4 text-cyan-400" />
                  Import List
                </button>
                <button
                  type="button"
                  onClick={() => downloadCatalogFile('/catalog/export?format=xlsx', 'Scratch_Products.xlsx')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-sm font-medium transition-colors"
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  Export Excel
                </button>
                <button
                  type="button"
                  onClick={() => downloadCatalogFile('/catalog/export?format=csv', 'Scratch_Products.csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-sm font-medium transition-colors"
                >
                  CSV
                </button>
                <button
                  type="button"
                  onClick={openAdd}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-semibold transition-colors shadow-sm"
                >
                  <Plus className="w-4 h-4" />
                  Add Product
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={openNewBundle}
                disabled={items.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-500 hover:bg-indigo-600 text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                New PC Build Bundle
              </button>
            )}
          </div>
        </div>

        {/* Live Metric Strip */}
        <div className={`grid grid-cols-2 ${isAdmin ? 'sm:grid-cols-5' : 'sm:grid-cols-3'} gap-3 mt-5 pt-4 border-t border-white/10`}>
          <button
            type="button"
            onClick={() => { setActiveTab('products'); setQuickFilter('all') }}
            className="text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <p className="text-[11px] uppercase tracking-wider text-slate-300">Total Parts</p>
            <p className="text-xl font-bold mt-0.5">{stats.total.toLocaleString('en-IN')}</p>
          </button>

          <button
            type="button"
            onClick={() => { setActiveTab('products'); setQuickFilter(quickFilter === 'ready' ? 'all' : 'ready') }}
            className="text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <p className="text-[11px] uppercase tracking-wider text-emerald-300">Ready to Sell</p>
            <p className="text-xl font-bold text-emerald-300 mt-0.5">{stats.readyToSell.toLocaleString('en-IN')}</p>
          </button>

          <button
            type="button"
            onClick={() => { setActiveTab('products'); setQuickFilter(quickFilter === 'low_stock' ? 'all' : 'low_stock') }}
            className="text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <p className="text-[11px] uppercase tracking-wider text-amber-300">Low / Out Stock</p>
            <p className="text-xl font-bold text-amber-300 mt-0.5">{stats.lowStock.toLocaleString('en-IN')}</p>
          </button>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => { setActiveTab('products'); setQuickFilter(quickFilter === 'unpriced' ? 'all' : 'unpriced') }}
                className="text-left p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
              >
                <p className="text-[11px] uppercase tracking-wider text-cyan-300">Needs Price (₹0)</p>
                <p className="text-xl font-bold text-cyan-300 mt-0.5">{stats.unpriced.toLocaleString('en-IN')}</p>
              </button>

              <div className="p-3 rounded-xl bg-white/5 border border-white/10">
                <p className="text-[11px] uppercase tracking-wider text-indigo-200">Stock Value (Cost)</p>
                <p className="text-xl font-bold mt-0.5">{formatCurrency(stats.costValue)}</p>
                <p className="text-[11px] text-emerald-300">Est. Retail {formatCurrency(stats.retailValue)}</p>
              </div>
            </>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm print:hidden">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {bannerMsg}
          </span>
          <button type="button" onClick={() => setBannerMsg(null)} className="p-1 hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main View Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 dark:border-gray-700 print:hidden">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('products')}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'products'
                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
            }`}
          >
            <Layers className="w-4 h-4" />
            Products &amp; Inventory ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('bundles')}
            className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'bundles'
                ? 'border-primary-600 text-primary-600 dark:text-primary-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
            }`}
          >
            <Cpu className="w-4 h-4" />
            PC Build Bundles ({bundles.length})
          </button>
        </div>

        {activeTab === 'products' && (
          <div className="flex items-center gap-2 pb-1.5">
            <button
              type="button"
              onClick={() => {
                if (fastEditMode && dirtyInlineCount > 0 && !confirm('Discard unsaved inline edits?')) return
                setInlineDrafts({})
                setFastEditMode(!fastEditMode)
                setViewMode('table')
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                fastEditMode
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {fastEditMode ? 'Exit Fast Price Grid' : 'Fast Price & Stock Grid'}
            </button>

            {fastEditMode && dirtyInlineCount > 0 && (
              <Button size="sm" onClick={handleSaveAllInline} disabled={savingInline}>
                <Save className="w-3.5 h-3.5 mr-1.5" />
                {savingInline ? 'Saving...' : `Save ${dirtyInlineCount} Change(s)`}
              </Button>
            )}

            <div className="inline-flex rounded-lg bg-gray-100 dark:bg-gray-800 p-0.5 border dark:border-gray-700">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md ${viewMode === 'table' ? 'bg-white dark:bg-gray-700 shadow-sm text-primary-600' : 'text-gray-500'}`}
                title="Table View"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setFastEditMode(false)
                  setViewMode('cards')
                }}
                className={`p-1.5 rounded-md ${viewMode === 'cards' ? 'bg-white dark:bg-gray-700 shadow-sm text-primary-600' : 'text-gray-500'}`}
                title="Card Grid View"
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {activeTab === 'products' ? (
        <>
          {/* Hardware Category Pill Strip */}
          <div className="flex flex-wrap gap-2 print:hidden">
            {CATEGORY_META.filter((c) => c.key === 'ALL' || categoryCounts[c.key] > 0).map((cat) => {
              const active = selectedCategory === cat.key
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setSelectedCategory(cat.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-indigo-400'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                      active ? 'bg-white/20 text-white' : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'
                    }`}
                  >
                    {categoryCounts[cat.key]}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Search, Quick Filter & Sort Toolbar */}
          <Card className="print:hidden">
            <CardContent className="p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
              <div className="relative flex-1 lg:max-w-md">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by part name, model, SKU (e.g. GPU-001), or HSN..."
                  className="input pl-9"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {([
                  { key: 'all', label: 'All' },
                  { key: 'ready', label: 'Ready to Sell' },
                  { key: 'low_stock', label: `Low Stock (${stats.lowStock})` },
                  ...(isAdmin ? [{ key: 'unpriced', label: `Unpriced ₹0 (${stats.unpriced})` }] : []),
                ] as Array<{ key: QuickFilter; label: string }>).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setQuickFilter(f.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      quickFilter === f.key
                        ? 'bg-primary-600 text-white border-primary-600'
                        : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  className="input w-44 py-1.5 text-xs"
                >
                  <option value="name_asc">Sort: Name (A → Z)</option>
                  <option value="price_desc">Sort: Price (High → Low)</option>
                  <option value="price_asc">Sort: Price (Low → High)</option>
                  <option value="stock_asc">Sort: Stock (Low → High)</option>
                  <option value="stock_desc">Sort: Stock (High → Low)</option>
                </select>
              </div>
            </CardContent>
          </Card>

          {/* Floating Bulk Selection Bar */}
          {selectedIds.length > 0 && (
            <div className="rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 p-3.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-2 text-sm font-medium text-indigo-900 dark:text-indigo-200">
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-600 text-white text-xs font-bold">
                  {selectedIds.length}
                </span>
                product(s) selected
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline ml-2"
                >
                  Clear selection
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={openBarcodeLabelsForSelected}>
                  <Barcode className="w-3.5 h-3.5 mr-1.5" />
                  Print Barcode Labels
                </Button>
                <Button size="sm" onClick={() => setShowBulkModal(true)}>
                  <Tag className="w-3.5 h-3.5 mr-1.5" />
                  Bulk Edit {isAdmin ? '/ Markup %' : ''}
                </Button>
                {isAdmin && (
                  <Button variant="danger" size="sm" onClick={handleBulkDelete} disabled={saving}>
                    <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                    Delete Selected
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Catalog Display (Table or Cards) */}
          <Card className="print:hidden">
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <CardTitle>
                Catalog ({filteredItems.length.toLocaleString('en-IN')} matching)
              </CardTitle>
              {totalPages > 1 && (
                <div className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                  <span>
                    Page {safePage} of {totalPages}
                  </span>
                  <Button variant="outline" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <Button variant="outline" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent>
              {paginatedItems.length === 0 ? (
                <div className="text-center py-12 text-gray-500 dark:text-gray-400">
                  <Package className="w-10 h-10 mx-auto mb-2 opacity-50" />
                  <p>No products match your filters. Try clearing search or importing your Excel list.</p>
                </div>
              ) : viewMode === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {paginatedItems.map((item) => {
                    const cat = getCategoryBadge(detectCategory(item))
                    const isOut = item.stock_qty <= 0
                    const isLow = item.stock_qty <= item.low_stock_threshold
                    const profit = (item.selling_price || 0) - (item.purchase_price || 0)
                    const marginPct = (item.selling_price || 0) > 0 ? (profit / item.selling_price) * 100 : 0
                    const isChecked = selectedIds.includes(item.id)
                    const wLabel = formatWarrantyDisplay(item.warranty_months, item.warranty_unit)

                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-4 flex flex-col justify-between gap-3 transition-all ${
                          isChecked
                            ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20'
                            : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/70 hover:border-indigo-300'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectRow(item.id)}
                                className="h-4 w-4 rounded border-gray-300 text-primary-600"
                              />
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${cat.badgeClass}`}>
                                {cat.key}
                              </span>
                              {item.sku && (
                                <span className="font-mono text-[11px] text-gray-500 dark:text-gray-400">
                                  {item.sku}
                                </span>
                              )}
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                              isOut
                                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                                : isLow
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            }`}>
                              {item.stock_qty} {item.unit}
                            </span>
                          </div>

                          <h4 className="font-semibold text-sm text-gray-900 dark:text-white leading-snug line-clamp-2" title={item.name}>
                            {item.name}
                          </h4>

                          <div className="flex flex-wrap gap-2 text-[11px] text-gray-500 dark:text-gray-400">
                            <span>HSN: {item.hsn_sac || '—'}</span>
                            <span>• GST {item.gst_rate}%</span>
                            {wLabel !== '—' && (
                              <span className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 font-medium">
                                • <ShieldCheck className="w-3 h-3" /> {wLabel}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="pt-3 border-t dark:border-gray-700 flex items-end justify-between gap-2">
                          <div>
                            <p className="text-base font-bold text-gray-900 dark:text-white">
                              {item.selling_price > 0 ? (
                                <>
                                  {formatCurrency(item.selling_price)}
                                  {item.selling_gst_inclusive && (
                                    <span className="ml-1 text-[10px] font-medium text-indigo-600 dark:text-indigo-400">Incl.</span>
                                  )}
                                </>
                              ) : (
                                <span className="text-amber-600 dark:text-amber-400 text-xs font-semibold">Price Not Set</span>
                              )}
                            </p>
                            {isAdmin && (
                              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                                Cost: {formatCurrency(item.purchase_price)}
                                {item.purchase_gst_inclusive ? ' (Incl.)' : ''}
                                {item.selling_price > 0 && (
                                  <span className={profit >= 0 ? ' text-emerald-600' : ' text-red-500'}>
                                    {' '}({marginPct.toFixed(1)}%)
                                  </span>
                                )}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            <Button variant="outline" size="sm" onClick={() => openRestock(item)} title="Quick +Stock">
                              <PackagePlus className="w-3.5 h-3.5 text-emerald-600" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setLabelItems([item])} title="Print Barcode Label">
                              <Barcode className="w-4 h-4 text-indigo-500" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => openEdit(item)} title="Edit">
                              <Edit className="w-4 h-4" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full table-auto">
                    <thead>
                      <tr className="border-b dark:border-gray-700 text-xs font-semibold uppercase text-gray-400">
                        <th className="py-3 px-3 text-center w-10">
                          <input
                            type="checkbox"
                            checked={
                              paginatedItems.length > 0 &&
                              paginatedItems.every((i) => selectedIds.includes(i.id))
                            }
                            onChange={toggleSelectAllOnPage}
                            className="h-4 w-4 rounded border-gray-300 text-primary-600"
                          />
                        </th>
                        <th className="py-3 px-3 text-left">Product Name</th>
                        <th className="py-3 px-3 text-left">SKU / HSN</th>
                        <th className="py-3 px-3 text-center">Warranty</th>
                        {isAdmin && <th className="py-3 px-3 text-right">Purchase Price</th>}
                        <th className="py-3 px-3 text-right">Selling Price</th>
                        <th className="py-3 px-3 text-center">GST %</th>
                        <th className="py-3 px-3 text-right">Stock Qty</th>
                        <th className="py-3 px-3 text-center">Status</th>
                        <th className="py-3 px-3 text-center">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {paginatedItems.map((item) => {
                        const cat = getCategoryBadge(detectCategory(item))
                        const isOut = item.stock_qty <= 0
                        const isLow = item.stock_qty <= item.low_stock_threshold
                        const draft = inlineDrafts[item.id]
                        const isDirty = Boolean(draft)
                        const isChecked = selectedIds.includes(item.id)

                        return (
                          <tr
                            key={item.id}
                            className={`border-b dark:border-gray-700 transition-colors ${
                              isDirty
                                ? 'bg-amber-50/60 dark:bg-amber-950/20'
                                : isChecked
                                ? 'bg-indigo-50/40 dark:bg-indigo-950/20'
                                : 'hover:bg-gray-50 dark:hover:bg-gray-800'
                            }`}
                          >
                            <td className="py-3 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelectRow(item.id)}
                                className="h-4 w-4 rounded border-gray-300 text-primary-600"
                              />
                            </td>
                            <td className="py-3 px-3 font-medium text-gray-900 dark:text-white max-w-md">
                              <div className="flex items-center gap-2">
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${cat.badgeClass}`}>
                                  {cat.key}
                                </span>
                                <span className="truncate" title={item.name}>{item.name}</span>
                              </div>
                            </td>
                            <td className="py-3 px-3 font-mono text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
                              {[item.sku, item.hsn_sac].filter(Boolean).join(' / ') || '-'}
                            </td>
                            <td className="py-3 px-3 text-center text-xs text-gray-600 dark:text-gray-300">
                              {fastEditMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={draft ? draft.warranty_months : String(item.warranty_months || 0)}
                                  onChange={(e) => updateInlineDraft(item, 'warranty_months', e.target.value)}
                                  className="input w-16 py-1 px-2 text-center text-xs"
                                />
                              ) : formatWarrantyDisplay(item.warranty_months, item.warranty_unit)}
                            </td>
                            {isAdmin && (
                              <td className="py-3 px-3 text-right text-gray-600 dark:text-gray-300">
                                {fastEditMode ? (
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={draft ? draft.purchase_price : String(item.purchase_price || 0)}
                                    onChange={(e) => updateInlineDraft(item, 'purchase_price', e.target.value)}
                                    className="input w-24 py-1 px-2 text-right text-xs"
                                  />
                                ) : (
                                  <div>
                                    <span>{formatCurrency(item.purchase_price)}</span>
                                    {item.purchase_gst_inclusive && (
                                      <span className="block text-[10px] text-gray-400">Incl. GST</span>
                                    )}
                                  </div>
                                )}
                              </td>
                            )}
                            <td className="py-3 px-3 text-right font-semibold text-gray-900 dark:text-white">
                              {fastEditMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={draft ? draft.selling_price : String(item.selling_price || 0)}
                                  onChange={(e) => updateInlineDraft(item, 'selling_price', e.target.value)}
                                  className="input w-24 py-1 px-2 text-right text-xs font-semibold"
                                />
                              ) : item.selling_price > 0 ? (
                                <div>
                                  <span>{formatCurrency(item.selling_price)}</span>
                                  {item.selling_gst_inclusive && (
                                    <span className="block text-[10px] font-normal text-indigo-600 dark:text-indigo-400">Incl. GST</span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-amber-600 dark:text-amber-400">₹0.00</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center text-gray-600 dark:text-gray-300">{item.gst_rate}%</td>
                            <td className="py-3 px-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                              {fastEditMode ? (
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={draft ? draft.stock_qty : String(item.stock_qty || 0)}
                                  onChange={(e) => updateInlineDraft(item, 'stock_qty', e.target.value)}
                                  className="input w-20 py-1 px-2 text-right text-xs"
                                />
                              ) : `${item.stock_qty} ${item.unit}`}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              {isOut ? (
                                <span className="badge badge-danger">Out of Stock</span>
                              ) : isLow ? (
                                <span className="badge badge-warning">Low Stock</span>
                              ) : (
                                <span className="badge badge-success">In Stock</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <div className="flex justify-center gap-1">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openRestock(item)}
                                  title="Quick + Stock"
                                >
                                  <PackagePlus className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                                  +Stock
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setLabelItems([item])}
                                  title="Print Barcode Sticker"
                                >
                                  <Barcode className="w-4 h-4 text-indigo-500" />
                                </Button>
                                <Button variant="ghost" size="sm" onClick={() => openEdit(item)} aria-label="Edit">
                                  <Edit className="w-4 h-4" />
                                </Button>
                                {isAdmin && (
                                  <Button variant="ghost" size="sm" onClick={() => handleDelete(item.id)} aria-label="Delete">
                                    <Trash2 className="w-4 h-4 text-red-600" />
                                  </Button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print:hidden">
          {bundles.length === 0 ? (
            <Card className="md:col-span-2 p-10 text-center text-gray-500 dark:text-gray-400">
              <Cpu className="w-10 h-10 mx-auto mb-2 opacity-50" />
              <p>No PC Build Bundles yet. Create a preset (e.g., &quot;Entry 1080p Gaming PC&quot;) to drop all components into an invoice in 1 click.</p>
            </Card>
          ) : (
            bundles.map((bundle) => (
              <Card key={bundle.id}>
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle>{bundle.name}</CardTitle>
                      {bundle.all_in_stock ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                          Ready to Build
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                          {bundle.shortage_count || 1} part(s) low/out
                        </span>
                      )}
                    </div>
                    {bundle.description && (
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{bundle.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="ghost" size="sm" onClick={() => openEditBundle(bundle)}><Edit className="w-4 h-4" /></Button>
                    {isAdmin && (
                      <Button variant="ghost" size="sm" onClick={() => handleDeleteBundle(bundle.id)}>
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1.5 text-sm">
                    {bundle.items.map((bi, idx) => (
                      <div key={idx} className="flex justify-between items-center text-gray-700 dark:text-gray-300 gap-2">
                        <span className="truncate">
                          {bi.quantity} × {bi.item_name}
                          <span className={`ml-1.5 text-[11px] ${(bi.stock_qty || 0) < bi.quantity ? 'text-red-500' : 'text-gray-400'}`}>
                            (Stock: {bi.stock_qty || 0})
                          </span>
                        </span>
                        <span className="font-medium shrink-0">{formatCurrency((bi.selling_price || 0) * bi.quantity)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="pt-2 border-t dark:border-gray-700 space-y-1 text-sm">
                    <div className="flex justify-between font-bold">
                      <span>Bundle Selling Subtotal</span>
                      <span className="text-indigo-600 dark:text-indigo-400">{formatCurrency(bundle.total_selling_price)}</span>
                    </div>
                    {isAdmin && (
                      <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400">
                        <span>Cost: {formatCurrency(bundle.total_purchase_price || 0)}</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          Est. Profit: {formatCurrency(bundle.estimated_profit || 0)}
                        </span>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      )}

      {/* Printable Barcode / Shelf Label Modal */}
      <Modal
        isOpen={labelItems.length > 0}
        onClose={() => setLabelItems([])}
        title={`Barcode & Shelf Labels (${labelItems.length})`}
        size="lg"
      >
        <div className="space-y-4">
          <div className="flex justify-between items-center print:hidden">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Prints clean Code-39 barcode labels (scannable by standard USB barcode scanners).
            </p>
            <Button size="sm" onClick={() => window.print()}>
              <Printer className="w-4 h-4 mr-1.5" />
              Print Labels
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto print:max-h-none print:overflow-visible">
            {labelItems.map((item) => {
              const codeVal = item.sku || `ITEM-${item.id}`
              const wLabel = formatWarrantyDisplay(item.warranty_months, item.warranty_unit)
              return (
                <div
                  key={item.id}
                  className="p-3 rounded-lg border-2 border-dashed border-gray-300 bg-white text-gray-900 space-y-1.5"
                >
                  <p className="text-xs font-bold leading-tight line-clamp-2">{item.name}</p>
                  <Code39Barcode value={codeVal} />
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="font-bold">{codeVal}</span>
                    <span>
                      {item.selling_price > 0 ? formatCurrency(item.selling_price) : 'MRP: ____'}
                      {wLabel !== '—' ? ` • ${wLabel} War.` : ''}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </Modal>

      {/* Bulk Edit / Markup Modal */}
      <Modal
        isOpen={showBulkModal}
        onClose={() => setShowBulkModal(false)}
        title={`Bulk Update ${selectedIds.length} Selected Product(s)`}
      >
        <form onSubmit={handleBulkUpdateSubmit} className="space-y-4">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Leave any field blank to keep its existing value untouched.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {isAdmin && (
              <Input
                label="Markup % over Purchase Price"
                type="number"
                step="0.1"
                value={bulkMarkup}
                onChange={(e) => setBulkMarkup(e.target.value)}
                placeholder="e.g., 12 (sets Selling = Cost + 12%)"
              />
            )}
            <Select
              label="Set GST Rate"
              value={bulkGst}
              onChange={(e) => setBulkGst(e.target.value)}
              options={[{ value: '', label: 'Keep existing GST %' }, ...GST_OPTIONS]}
            />
            <Input
              label="Set Warranty (Months)"
              type="number"
              min="0"
              step="1"
              value={bulkWarranty}
              onChange={(e) => setBulkWarranty(e.target.value)}
              placeholder="e.g., 12 or 36"
            />
            <Input
              label="Set HSN / SAC Code"
              value={bulkHsn}
              onChange={(e) => setBulkHsn(e.target.value)}
              placeholder="e.g., 84733099"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setShowBulkModal(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Applying...' : 'Apply Bulk Update'}</Button>
          </div>
        </form>
      </Modal>

      {/* Bulk Import Modal */}
      <Modal isOpen={showImportModal} onClose={() => !importing && setShowImportModal(false)} title="Import Product List (Excel / CSV)" size="lg">
        <div className="space-y-4">
          <div className="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-800 dark:text-indigo-200 space-y-1">
            <p className="font-semibold">Supported Formats:</p>
            <p>• Cleaned workbook like <code>Scratch_Computers_Invoice_Products.xlsx</code> or any <code>.xlsx</code> / <code>.csv</code> exported from Scratch Computers.</p>
            <p>• Multi-sheet hardware catalogs — automatically assigns HSN codes (8528, 8473, 8471, 8504) and 18% GST.</p>
          </div>

          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={updateExisting}
              onChange={(e) => setUpdateExisting(e.target.checked)}
              className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
            />
            Update existing items when SKU matches (uncheck to skip duplicates)
          </label>

          {importSummary && (
            <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-sm text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>
                Processed <strong>{importSummary.total_processed}</strong> rows: <strong>{importSummary.created}</strong> added,{' '}
                <strong>{importSummary.updated}</strong> updated, <strong>{importSummary.skipped}</strong> skipped.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => downloadCatalogFile('/catalog/import-template', 'Scratch_Product_Import_Template.xlsx')}
            >
              <Download className="w-4 h-4 mr-2" />
              Download Sample Template
            </Button>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-700 text-white text-sm font-medium cursor-pointer">
              <Upload className="w-4 h-4" />
              {importing ? 'Importing...' : 'Choose .xlsx or .csv File'}
              <input type="file" accept=".xlsx,.csv" className="hidden" onChange={handleImportUpload} disabled={importing} />
            </label>
          </div>
        </div>
      </Modal>

      {/* Add / Edit Product Modal */}
      <Modal isOpen={showModal} onClose={() => setShowModal(false)} title={editingItem ? 'Edit Product' : 'Add Product'} size="lg">
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Product / Service Name *"
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g., MSI GeForce RTX 4060 8GB"
            />
            <Input
              label="SKU / Part No."
              value={formData.sku}
              onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
              placeholder="e.g., GPU-001"
            />
            <div className="sm:col-span-2 space-y-1.5">
              <Input
                label="HSN / SAC Code"
                value={formData.hsn_sac}
                onChange={(e) => setFormData({ ...formData, hsn_sac: e.target.value })}
                placeholder="e.g., 84733099"
              />
              <div className="flex flex-wrap gap-1.5">
                {HSN_PRESETS.map((p) => (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => setFormData({ ...formData, hsn_sac: p.code })}
                    className="px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 text-[11px] text-gray-700 dark:text-gray-300 border dark:border-gray-700"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <Select
              label="Unit (UQC)"
              value={formData.unit}
              onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
              options={UNIT_OPTIONS}
            />
            <Select
              label="GST Rate"
              value={String(formData.gst_rate)}
              onChange={(e) => setFormData({ ...formData, gst_rate: Number(e.target.value) })}
              options={GST_OPTIONS}
            />

            {isAdmin && (
              <div className="space-y-1">
                <Input
                  label="Purchase Price (₹)"
                  type="number"
                  step="0.01"
                  min="0"
                  value={formData.purchase_price}
                  onChange={(e) => setFormData({ ...formData, purchase_price: e.target.value })}
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(formData.purchase_gst_inclusive)}
                    onChange={(e) => setFormData({ ...formData, purchase_gst_inclusive: e.target.checked })}
                    className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                  />
                  <span>GST already added in Purchase Price</span>
                </label>
              </div>
            )}

            <div className="space-y-1">
              <Input
                label="Selling Price (₹) *"
                type="number"
                step="0.01"
                min="0"
                required
                value={formData.selling_price}
                onChange={(e) => setFormData({ ...formData, selling_price: e.target.value })}
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(formData.selling_gst_inclusive)}
                  onChange={(e) => setFormData({ ...formData, selling_gst_inclusive: e.target.checked })}
                  className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
                <span>GST already added in Selling Price</span>
              </label>
            </div>

            {/* Warranty Value + Months/Years Picker */}
            <div>
              <label className="label">Default Warranty</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step={formData.warranty_unit === 'years' ? '0.5' : '1'}
                  min="0"
                  value={formData.warranty_value}
                  onChange={(e) => setFormData({ ...formData, warranty_value: e.target.value })}
                  placeholder="0"
                  className="input w-24"
                />
                <select
                  value={formData.warranty_unit}
                  onChange={(e) => setFormData({ ...formData, warranty_unit: e.target.value as WarrantyUnit })}
                  className="input flex-1"
                >
                  <option value="months">Months</option>
                  <option value="years">Years</option>
                </select>
              </div>
            </div>

            <Input
              label="Opening / Current Stock Qty"
              type="number"
              step="0.01"
              value={formData.stock_qty}
              onChange={(e) => setFormData({ ...formData, stock_qty: e.target.value })}
            />
            <Input
              label="Low Stock Alert Threshold"
              type="number"
              step="1"
              min="0"
              value={formData.low_stock_threshold}
              onChange={(e) => setFormData({ ...formData, low_stock_threshold: e.target.value })}
            />
            <Input
              label="Description / Specs"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder="Optional specs"
            />
          </div>

          {isAdmin && rawSell > 0 && (
            <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-gray-500">
                Net Excl. GST: Cost {formatCurrency(netBuy)} → Sell {formatCurrency(netSell)}
              </span>
              <span className={`font-bold ${modalProfit >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                Profit {formatCurrency(modalProfit)} ({modalMarginPct.toFixed(1)}% margin)
              </span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setShowModal(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : editingItem ? 'Update Product' : 'Create Product'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Quick Restock Modal */}
      <Modal
        isOpen={restockTarget !== null}
        onClose={() => setRestockTarget(null)}
        title={restockTarget ? `Add Stock: ${restockTarget.name}` : 'Add Stock'}
      >
        {restockTarget && (
          <form onSubmit={handleRestockSubmit} className="space-y-4">
            <div className="p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700 text-sm flex justify-between">
              <span className="text-gray-500">Current Stock:</span>
              <span className="font-semibold text-gray-900 dark:text-white">
                {restockTarget.stock_qty} {restockTarget.unit} → {(restockTarget.stock_qty + (Number(restockQty) || 0))} {restockTarget.unit}
              </span>
            </div>
            <Input
              label={`Quantity Received (${restockTarget.unit}) *`}
              type="number"
              step="0.01"
              min="0.01"
              required
              autoFocus
              value={restockQty}
              onChange={(e) => setRestockQty(e.target.value)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {isAdmin && (
                <Input
                  label="Update Purchase Cost (₹)"
                  type="number"
                  step="0.01"
                  min="0"
                  value={restockPurchasePrice}
                  onChange={(e) => setRestockPurchasePrice(e.target.value)}
                />
              )}
              <Input
                label="Update Selling Price (₹)"
                type="number"
                step="0.01"
                min="0"
                value={restockSellingPrice}
                onChange={(e) => setRestockSellingPrice(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setRestockTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? 'Updating...' : 'Add Stock'}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* PC Build Bundle Modal */}
      <Modal
        isOpen={showBundleModal}
        onClose={() => setShowBundleModal(false)}
        title={editingBundle ? 'Edit PC Build Bundle' : 'Create PC Build Bundle'}
        size="lg"
      >
        <form onSubmit={handleSaveBundle} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Bundle Name *"
              required
              value={bundleName}
              onChange={(e) => setBundleName(e.target.value)}
              placeholder="e.g., Entry 1080p Gaming PC"
            />
            <Input
              label="Description"
              value={bundleDesc}
              onChange={(e) => setBundleDesc(e.target.value)}
              placeholder="e.g., Ryzen 5 + RTX 4060 + 16GB RAM"
            />
          </div>

          <Input
            label="Filter Components"
            value={bundleSearch}
            onChange={(e) => setBundleSearch(e.target.value)}
            placeholder="Type part name or SKU to narrow component dropdowns..."
          />

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="label mb-0">Components</label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setBundleRows([...bundleRows, { catalog_item_id: bundleCatalogChoices[0]?.id || items[0]?.id || 0, quantity: 1 }])
                }
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> Add Part
              </Button>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-2">
              {bundleRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <select
                    value={row.catalog_item_id}
                    onChange={(e) => {
                      const next = [...bundleRows]
                      next[idx] = { ...next[idx], catalog_item_id: Number(e.target.value) }
                      setBundleRows(next)
                    }}
                    className="input flex-1"
                  >
                    {bundleCatalogChoices.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.sku ? `[${c.sku}] ` : ''}{c.name} ({formatCurrency(c.selling_price)} • Stock: {c.stock_qty})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={row.quantity}
                    onChange={(e) => {
                      const next = [...bundleRows]
                      next[idx] = { ...next[idx], quantity: Number(e.target.value) || 1 }
                      setBundleRows(next)
                    }}
                    className="input w-20 text-center"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setBundleRows(bundleRows.filter((_, i) => i !== idx))}
                  >
                    <Trash2 className="w-4 h-4 text-red-500" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setShowBundleModal(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save Bundle'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}