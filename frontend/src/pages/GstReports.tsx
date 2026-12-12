import { useState, useEffect, ChangeEvent } from 'react'
import { Download, AlertCircle, CheckCircle2, FileDown, Upload, Archive } from 'lucide-react'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Select } from '../components/ui/Select'
import { Button } from '../components/ui/Button'
import api from '../lib/api'
import { formatCurrency } from '../lib/utils'

interface GSTSummary {
  period: { start?: string; end?: string; gstin?: string }
  output_tax: { taxable_value: number; cgst: number; sgst: number; igst: number; total: number }
  input_itc: { cgst: number; sgst: number; igst: number; total: number }
  net_gst_payable: { cgst: number; sgst: number; igst: number; total: number }
}

interface Gstr3bData {
  period: { start?: string; end?: string; gstin?: string }
  table_3_1: {
    outward_taxable: { txval: number; igst: number; cgst: number; sgst: number }
    outward_nil_exempt: number
    inward_rcm: { txval: number; igst: number; cgst: number; sgst: number }
    non_gst: number
  }
  table_4: {
    rcm_itc: { igst: number; cgst: number; sgst: number; total: number }
    other_itc: { igst: number; cgst: number; sgst: number; total: number }
    eligible_itc: { igst: number; cgst: number; sgst: number; total: number }
    ineligible_17_5_itc: { igst: number; cgst: number; sgst: number; total: number }
  }
  setoff: {
    liability: { igst: number; cgst: number; sgst: number; total: number }
    utilization: {
      igst_used_on_igst: number
      igst_used_on_cgst: number
      igst_used_on_sgst: number
      cgst_used_on_cgst: number
      cgst_used_on_igst: number
      sgst_used_on_sgst: number
      sgst_used_on_igst: number
    }
    cash_payable_forward_charge: { igst: number; cgst: number; sgst: number; total: number }
    rcm_cash_payable: { igst: number; cgst: number; sgst: number; total: number }
    total_cash_payable: { igst: number; cgst: number; sgst: number; total: number }
    closing_itc_balance: { igst: number; cgst: number; sgst: number; total: number }
  }
}

interface ValidationResult {
  valid: boolean
  errors: Array<{ code: string; message: string; invoice_number?: string; gstin?: string }>
  warnings: Array<{ code: string; message: string; invoice_number?: string; grand_total?: number }>
  summary: { total_invoices: number; cancelled_invoices: number; error_count: number; warning_count: number }
}

interface Reconcile2BResult {
  fp?: string
  summary: {
    total_2b_records: number
    total_books_records: number
    matched_count: number
    mismatch_count: number
    missing_in_books_count: number
    missing_in_2b_count: number
    total_2b_itc: number
    total_books_itc: number
    itc_difference: number
  }
  matched: any[]
  mismatch: any[]
  missing_in_books: any[]
  missing_in_2b: any[]
}

const MONTHS = [
  { value: '01', label: 'January' }, { value: '02', label: 'February' }, { value: '03', label: 'March' },
  { value: '04', label: 'April' }, { value: '05', label: 'May' }, { value: '06', label: 'June' },
  { value: '07', label: 'July' }, { value: '08', label: 'August' }, { value: '09', label: 'September' },
  { value: '10', label: 'October' }, { value: '11', label: 'November' }, { value: '12', label: 'December' },
]

const YEARS = Array.from({ length: 6 }, (_, i) => ({ value: (2024 + i).toString(), label: (2024 + i).toString() }))

export function GstReports() {
  const [summary, setSummary] = useState<GSTSummary | null>(null)
  const [gstr3b, setGstr3b] = useState<Gstr3bData | null>(null)
  const [validation, setValidation] = useState<ValidationResult | null>(null)
  const [b2bRows, setB2bRows] = useState<any[]>([])
  const [b2clRows, setB2clRows] = useState<any[]>([])
  const [b2csRows, setB2csRows] = useState<any[]>([])
  const [hsnData, setHsnData] = useState<{ hsn_b2b: any[]; hsn_b2c: any[] }>({ hsn_b2b: [], hsn_b2c: [] })
  const [docData, setDocData] = useState<{ doc_issue: any; series: any[] } | null>(null)
  const [notesRows, setNotesRows] = useState<any[]>([])

  const [loading, setLoading] = useState(false)
  const [downloadingBundle, setDownloadingBundle] = useState(false)
  const [activeTab, setActiveTab] = useState<'summary' | 'gstr3b' | 'b2b' | 'b2cl' | 'b2cs' | 'hsn' | 'doc' | 'notes' | 'reconcile'>('summary')
  const [month, setMonth] = useState(new Date().toISOString().slice(5, 7))
  const [year, setYear] = useState(new Date().getFullYear().toString())

  const [reconcileResult, setReconcileResult] = useState<Reconcile2BResult | null>(null)
  const [reconcileTab, setReconcileTab] = useState<'matched' | 'mismatch' | 'missing_in_books' | 'missing_in_2b'>('mismatch')
  const [reconciling, setReconciling] = useState(false)

  const getPeriodDates = () => {
    const startDate = `${year}-${month}-01`
    const lastDay = new Date(parseInt(year, 10), parseInt(month, 10), 0).getDate()
    const endDate = `${year}-${month}-${String(lastDay).padStart(2, '0')}`
    return { startDate, endDate }
  }

  const fetchAllReports = async () => {
    const { startDate, endDate } = getPeriodDates()
    const qs = `start_date=${startDate}&end_date=${endDate}`
    setLoading(true)
    try {
      const [sumRes, g3bRes, valRes, b2bRes, b2clRes, b2csRes, hsnRes, docRes, notesRes] = await Promise.all([
        api.get(`/gst/summary?${qs}`),
        api.get(`/gst/gstr3b?${qs}`),
        api.get(`/gst/validate?${qs}`),
        api.get(`/gst/b2b?${qs}`),
        api.get(`/gst/b2cl?${qs}`),
        api.get(`/gst/b2cs?${qs}`),
        api.get(`/gst/hsn?${qs}`),
        api.get(`/gst/doc-summary?${qs}`),
        api.get(`/gst/notes?${qs}`),
      ])
      setSummary(sumRes.data)
      setGstr3b(g3bRes.data)
      setValidation(valRes.data)
      setB2bRows(b2bRes.data?.b2b || [])
      setB2clRows(b2clRes.data?.b2cl || [])
      setB2csRows(b2csRes.data?.b2cs || [])
      setHsnData({ hsn_b2b: hsnRes.data?.hsn_b2b || [], hsn_b2c: hsnRes.data?.hsn_b2c || [] })
      setDocData(docRes.data)
      setNotesRows(notesRes.data?.notes || [])
    } catch (err: any) {
      console.error('Failed to load GST reports:', err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAllReports()
  }, [month, year])

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    window.URL.revokeObjectURL(url)
  }

  const exportGSTR1 = async () => {
    const { startDate, endDate } = getPeriodDates()
    try {
      const res = await api.get(`/gst/export/gstr1-json?start_date=${startDate}&end_date=${endDate}`, { responseType: 'blob' })
      downloadBlob(res.data, `GSTR1_${summary?.period?.gstin || 'RET'}_${month}${year}.json`)
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to export GSTR-1 JSON')
    }
  }

  const exportExcel = async () => {
    const { startDate, endDate } = getPeriodDates()
    try {
      const res = await api.get(`/gst/export/excel?start_date=${startDate}&end_date=${endDate}`, { responseType: 'blob' })
      downloadBlob(res.data, `GST_Report_${month}${year}.xlsx`)
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to export GST Excel')
    }
  }

  const exportCaBundle = async () => {
    const { startDate, endDate } = getPeriodDates()
    try {
      setDownloadingBundle(true)
      const res = await api.get(`/gst/export/ca-bundle?start_date=${startDate}&end_date=${endDate}`, { responseType: 'blob' })
      downloadBlob(res.data, `CA_Bundle_${summary?.period?.gstin || 'RET'}_${month}${year}.zip`)
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to export CA Bundle')
    } finally {
      setDownloadingBundle(false)
    }
  }

  const handle2BUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const { startDate, endDate } = getPeriodDates()
    const payload = new FormData()
    payload.append('file', file)
    payload.append('start_date', startDate)
    payload.append('end_date', endDate)
    payload.append('fp', `${month}${year}`)

    try {
      setReconciling(true)
      const res = await api.post('/gst/reconcile-2b', payload, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setReconcileResult(res.data)
      setActiveTab('reconcile')
    } catch (err: any) {
      alert(err.response?.data?.detail || err.message || 'GSTR-2B reconciliation failed')
    } finally {
      setReconciling(false)
    }
  }

  const handleImsChange = async (
    bucket: 'matched' | 'mismatch' | 'missing_in_books' | 'missing_in_2b',
    rowIndex: number,
    row: any,
    imsStatus: string
  ) => {
    try {
      const fp = row.fp || reconcileResult?.fp || `${month}${year}`
      await api.post('/gst/ims-action', {
        fp,
        supplier_gstin: row.supplier_gstin || '',
        invoice_number: row.invoice_number,
        ims_status: imsStatus,
      })
      if (!reconcileResult) return
      const updatedRows = [...reconcileResult[bucket]]
      updatedRows[rowIndex] = { ...updatedRows[rowIndex], ims_status: imsStatus }
      setReconcileResult({ ...reconcileResult, [bucket]: updatedRows })
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to save IMS action')
    }
  }

  const exportReconciliation = async () => {
    if (!reconcileResult) return
    try {
      const res = await api.post('/gst/reconcile-2b/export', reconcileResult, { responseType: 'blob' })
      downloadBlob(res.data, `GSTR2B_Reconciliation_${month}${year}.xlsx`)
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to export reconciliation')
    }
  }

  if (loading && !summary) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">GST Reports & Filing</h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">GSTR-1 tables, GSTR-3B set-off, CA bundles, and GSTR-2B IMS reconciliation</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportGSTR1}>
            <FileDown className="w-4 h-4 mr-2" />
            Download GSTR-1 JSON
          </Button>
          <Button variant="outline" onClick={exportExcel}>
            <Download className="w-4 h-4 mr-2" />
            Export Excel
          </Button>
          <Button onClick={exportCaBundle} disabled={downloadingBundle}>
            <Archive className="w-4 h-4 mr-2" />
            {downloadingBundle ? 'Packing ZIP...' : 'Download CA Bundle (.zip)'}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Return Period</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select label="Month" value={month} onChange={(e) => setMonth(e.target.value)} options={MONTHS} />
            <Select label="Year" value={year} onChange={(e) => setYear(e.target.value)} options={YEARS} />
          </div>
        </CardContent>
      </Card>

      {validation && validation.errors.length > 0 && (
        <Card className="bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800">
          <CardHeader>
            <CardTitle className="text-red-800 dark:text-red-200 flex items-center gap-2">
              <AlertCircle className="w-5 h-5" />
              Pre-Filing Validation Errors ({validation.summary.error_count})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 max-h-48 overflow-y-auto">
            {validation.errors.map((err, i) => (
              <div key={i} className="text-sm bg-white dark:bg-gray-800 p-2 rounded">
                <span className="font-semibold text-red-600">{err.code}</span>: {err.message}
                {err.invoice_number && ` (Invoice: ${err.invoice_number})`}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {validation && validation.warnings.length > 0 && (
        <Card className="bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-800">
          <CardHeader>
            <CardTitle className="text-yellow-800 dark:text-yellow-200 flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" />
              Warnings ({validation.summary.warning_count})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 max-h-40 overflow-y-auto">
            {validation.warnings.map((w, i) => (
              <div key={i} className="text-sm bg-white dark:bg-gray-800 p-2 rounded">
                <span className="font-semibold text-yellow-600">{w.code}</span>: {w.message}
                {w.invoice_number && ` (Invoice: ${w.invoice_number})`}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">Net Taxable Sales</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(summary.output_tax.taxable_value)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">Output GST</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white">{formatCurrency(summary.output_tax.total)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">Eligible Purchase ITC</p>
              <p className="text-2xl font-bold text-emerald-600">{formatCurrency(summary.input_itc.total)}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">Cash Payable (3B Set-Off)</p>
              <p className="text-2xl font-bold text-orange-600">
                {formatCurrency(gstr3b ? gstr3b.setoff.total_cash_payable.total : summary.net_gst_payable.total)}
              </p>
            </CardContent>
          </Card>
        </div>
      )}

      <div className="border-b border-gray-200 dark:border-gray-700 overflow-x-auto">
        <nav className="-mb-px flex gap-2">
          {[
            { id: 'summary', name: 'Tax Summary' },
            { id: 'gstr3b', name: 'GSTR-3B Set-Off' },
            { id: 'b2b', name: `B2B (${b2bRows.length})` },
            { id: 'b2cl', name: `B2CL (${b2clRows.length})` },
            { id: 'b2cs', name: `B2CS (${b2csRows.length})` },
            { id: 'hsn', name: 'HSN Summary' },
            { id: 'notes', name: `CDNR/Notes (${notesRows.length})` },
            { id: 'doc', name: 'Doc Summary' },
            { id: 'reconcile', name: 'GSTR-2B Reconciliation' },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`py-2.5 px-3 border-b-2 font-medium text-sm whitespace-nowrap ${
                activeTab === tab.id
                  ? 'border-primary-500 text-primary-600 dark:text-primary-400'
                  : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400'
              }`}
            >
              {tab.name}
            </button>
          ))}
        </nav>
      </div>

      {activeTab === 'summary' && summary && (
        <Card>
          <CardHeader><CardTitle>Tax Liability vs. ITC Breakdown</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Head</th>
                  <th className="py-2 px-3 text-right">CGST</th>
                  <th className="py-2 px-3 text-right">SGST</th>
                  <th className="py-2 px-3 text-right">IGST</th>
                  <th className="py-2 px-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                <tr>
                  <td className="py-3 px-3 font-medium">Output Tax (Sales & Notes)</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.output_tax.cgst)}</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.output_tax.sgst)}</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.output_tax.igst)}</td>
                  <td className="py-3 px-3 text-right font-semibold">{formatCurrency(summary.output_tax.total)}</td>
                </tr>
                <tr>
                  <td className="py-3 px-3 font-medium text-emerald-600">Eligible Input ITC (Purchases)</td>
                  <td className="py-3 px-3 text-right text-emerald-600">{formatCurrency(summary.input_itc.cgst)}</td>
                  <td className="py-3 px-3 text-right text-emerald-600">{formatCurrency(summary.input_itc.sgst)}</td>
                  <td className="py-3 px-3 text-right text-emerald-600">{formatCurrency(summary.input_itc.igst)}</td>
                  <td className="py-3 px-3 text-right font-semibold text-emerald-600">{formatCurrency(summary.input_itc.total)}</td>
                </tr>
                <tr className="font-bold">
                  <td className="py-3 px-3">Head-to-Head Difference</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.net_gst_payable.cgst)}</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.net_gst_payable.sgst)}</td>
                  <td className="py-3 px-3 text-right">{formatCurrency(summary.net_gst_payable.igst)}</td>
                  <td className="py-3 px-3 text-right text-orange-600">{formatCurrency(summary.net_gst_payable.total)}</td>
                </tr>
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'gstr3b' && gstr3b && (
        <div className="space-y-6">
          <Card>
            <CardHeader><CardTitle>Table 3.1 — Outward & Reverse Charge Inward Supplies</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                    <th className="py-2 px-3">Nature of Supplies</th>
                    <th className="py-2 px-3 text-right">Taxable Value</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-gray-700">
                  <tr>
                    <td className="py-2.5 px-3 font-medium">(a) Outward taxable supplies (other than zero/nil/exempt)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.outward_taxable.txval)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.outward_taxable.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.outward_taxable.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.outward_taxable.sgst)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-medium">(c) Other outward supplies (Nil rated, exempted)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.outward_nil_exempt)}</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-medium">(d) Inward supplies liable to Reverse Charge (RCM)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.inward_rcm.txval)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.inward_rcm.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.inward_rcm.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.inward_rcm.sgst)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-medium">(e) Non-GST outward supplies</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_3_1.non_gst)}</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Table 4 — Eligible ITC vs. Ineligible (Sec 17(5))</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                    <th className="py-2 px-3">ITC Details</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                    <th className="py-2 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-gray-700">
                  <tr>
                    <td className="py-2.5 px-3">(A)(3) Inward supplies liable to Reverse Charge (RCM)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.rcm_itc.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.rcm_itc.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.rcm_itc.sgst)}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{formatCurrency(gstr3b.table_4.rcm_itc.total)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3">(A)(5) All other eligible ITC (Purchases)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.other_itc.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.other_itc.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.other_itc.sgst)}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{formatCurrency(gstr3b.table_4.other_itc.total)}</td>
                  </tr>
                  <tr className="font-semibold text-emerald-700 dark:text-emerald-400">
                    <td className="py-2.5 px-3">(C) Net Eligible ITC Available</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.eligible_itc.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.eligible_itc.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.eligible_itc.sgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.eligible_itc.total)}</td>
                  </tr>
                  <tr className="text-red-600 dark:text-red-400">
                    <td className="py-2.5 px-3">(D)(1) Ineligible / Blocked ITC (Section 17(5))</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.ineligible_17_5_itc.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.ineligible_17_5_itc.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.table_4.ineligible_17_5_itc.sgst)}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{formatCurrency(gstr3b.table_4.ineligible_17_5_itc.total)}</td>
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Rule 88A ITC Set-Off & Net Cash Payable</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto space-y-4">
              <table className="min-w-full text-sm">
                <thead>
                  <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                    <th className="py-2 px-3">Payment / Utilization Breakdown</th>
                    <th className="py-2 px-3 text-right">IGST</th>
                    <th className="py-2 px-3 text-right">CGST</th>
                    <th className="py-2 px-3 text-right">SGST</th>
                    <th className="py-2 px-3 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y dark:divide-gray-700">
                  <tr>
                    <td className="py-2.5 px-3 font-medium">Output Tax Liability (Forward Charge)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.liability.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.liability.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.liability.sgst)}</td>
                    <td className="py-2.5 px-3 text-right font-semibold">{formatCurrency(gstr3b.setoff.liability.total)}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-emerald-600">Paid via IGST Credit (exhausted first)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.igst_used_on_igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.igst_used_on_cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.igst_used_on_sgst)}</td>
                    <td className="py-2.5 px-3 text-right">
                      {formatCurrency(
                        gstr3b.setoff.utilization.igst_used_on_igst +
                        gstr3b.setoff.utilization.igst_used_on_cgst +
                        gstr3b.setoff.utilization.igst_used_on_sgst
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-emerald-600">Paid via CGST Credit (CGST → IGST)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.cgst_used_on_igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.cgst_used_on_cgst)}</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">
                      {formatCurrency(gstr3b.setoff.utilization.cgst_used_on_igst + gstr3b.setoff.utilization.cgst_used_on_cgst)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 text-emerald-600">Paid via SGST Credit (SGST → IGST)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.sgst_used_on_igst)}</td>
                    <td className="py-2.5 px-3 text-right">—</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.utilization.sgst_used_on_sgst)}</td>
                    <td className="py-2.5 px-3 text-right">
                      {formatCurrency(gstr3b.setoff.utilization.sgst_used_on_igst + gstr3b.setoff.utilization.sgst_used_on_sgst)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3">RCM Liability (Payable in Cash)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.rcm_cash_payable.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.rcm_cash_payable.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.rcm_cash_payable.sgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.rcm_cash_payable.total)}</td>
                  </tr>
                  <tr className="font-bold bg-orange-50/70 dark:bg-orange-900/20">
                    <td className="py-3 px-3">Total Net Cash Payable (Challan)</td>
                    <td className="py-3 px-3 text-right">{formatCurrency(gstr3b.setoff.total_cash_payable.igst)}</td>
                    <td className="py-3 px-3 text-right">{formatCurrency(gstr3b.setoff.total_cash_payable.cgst)}</td>
                    <td className="py-3 px-3 text-right">{formatCurrency(gstr3b.setoff.total_cash_payable.sgst)}</td>
                    <td className="py-3 px-3 text-right text-orange-600">{formatCurrency(gstr3b.setoff.total_cash_payable.total)}</td>
                  </tr>
                  <tr className="text-emerald-700 dark:text-emerald-400">
                    <td className="py-2.5 px-3 font-medium">Closing Unutilized ITC Balance (Carry Forward)</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.closing_itc_balance.igst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.closing_itc_balance.cgst)}</td>
                    <td className="py-2.5 px-3 text-right">{formatCurrency(gstr3b.setoff.closing_itc_balance.sgst)}</td>
                    <td className="py-2.5 px-3 text-right font-semibold">{formatCurrency(gstr3b.setoff.closing_itc_balance.total)}</td>
                  </tr>
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'b2b' && (
        <Card>
          <CardHeader><CardTitle>Table 4 — B2B Supplies (Registered Buyers)</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Buyer GSTIN</th>
                  <th className="py-2 px-3">Buyer Name</th>
                  <th className="py-2 px-3">Invoice No</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">POS</th>
                  <th className="py-2 px-3 text-center">RCM</th>
                  <th className="py-2 px-3 text-right">Taxable</th>
                  <th className="py-2 px-3 text-right">CGST</th>
                  <th className="py-2 px-3 text-right">SGST</th>
                  <th className="py-2 px-3 text-right">IGST</th>
                  <th className="py-2 px-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                {b2bRows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-mono text-xs">{r.buyer_gstin}</td>
                    <td className="py-2 px-3">{r.buyer_name}</td>
                    <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                    <td className="py-2 px-3">{r.invoice_date}</td>
                    <td className="py-2 px-3">{r.pos}</td>
                    <td className="py-2 px-3 text-center">{r.rchrg || 'N'}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.taxable_value)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.cgst)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.sgst)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.igst)}</td>
                    <td className="py-2 px-3 text-right font-semibold">{formatCurrency(r.invoice_value)}</td>
                  </tr>
                ))}
                {b2bRows.length === 0 && (
                  <tr><td colSpan={11} className="py-8 text-center text-gray-500">No B2B invoices in this period.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'b2cl' && (
        <Card>
          <CardHeader><CardTitle>Table 5 — B2CL (Unregistered Interstate &gt; ₹1,00,000)</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Invoice No</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">POS</th>
                  <th className="py-2 px-3 text-right">Taxable</th>
                  <th className="py-2 px-3 text-right">IGST</th>
                  <th className="py-2 px-3 text-right">Invoice Value</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                {b2clRows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                    <td className="py-2 px-3">{r.invoice_date}</td>
                    <td className="py-2 px-3">{r.buyer_name}</td>
                    <td className="py-2 px-3">{r.pos}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.taxable_value)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.igst)}</td>
                    <td className="py-2 px-3 text-right font-semibold">{formatCurrency(r.invoice_value)}</td>
                  </tr>
                ))}
                {b2clRows.length === 0 && (
                  <tr><td colSpan={7} className="py-8 text-center text-gray-500">No B2CL invoices in this period.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'b2cs' && (
        <Card>
          <CardHeader><CardTitle>Table 7 — B2CS (Summary by Supply Type, POS &amp; Rate)</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">POS</th>
                  <th className="py-2 px-3 text-right">Rate %</th>
                  <th className="py-2 px-3 text-right">Taxable</th>
                  <th className="py-2 px-3 text-right">CGST</th>
                  <th className="py-2 px-3 text-right">SGST</th>
                  <th className="py-2 px-3 text-right">IGST</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                {b2csRows.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3">{r.supply_type}</td>
                    <td className="py-2 px-3">{r.pos}</td>
                    <td className="py-2 px-3 text-right">{r.gst_rate}%</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.taxable_value)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.cgst)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.sgst)}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(r.igst)}</td>
                  </tr>
                ))}
                {b2csRows.length === 0 && (
                  <tr><td colSpan={7} className="py-8 text-center text-gray-500">No B2CS supplies in this period.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'hsn' && (
        <div className="space-y-6">
          {[
            { title: 'Table 12 — HSN Summary (B2B)', rows: hsnData.hsn_b2b },
            { title: 'Table 12 — HSN Summary (B2C)', rows: hsnData.hsn_b2c },
          ].map((section) => (
            <Card key={section.title}>
              <CardHeader><CardTitle>{section.title}</CardTitle></CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                      <th className="py-2 px-3">HSN/SAC</th>
                      <th className="py-2 px-3">UQC</th>
                      <th className="py-2 px-3 text-right">Rate %</th>
                      <th className="py-2 px-3 text-right">Qty</th>
                      <th className="py-2 px-3 text-right">Taxable</th>
                      <th className="py-2 px-3 text-right">CGST</th>
                      <th className="py-2 px-3 text-right">SGST</th>
                      <th className="py-2 px-3 text-right">IGST</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y dark:divide-gray-700">
                    {section.rows.map((r, i) => (
                      <tr key={i}>
                        <td className="py-2 px-3 font-mono">{r.hsn_sac}</td>
                        <td className="py-2 px-3">{r.unit}</td>
                        <td className="py-2 px-3 text-right">{r.gst_rate}%</td>
                        <td className="py-2 px-3 text-right">{r.qty}</td>
                        <td className="py-2 px-3 text-right">{formatCurrency(r.taxable_value)}</td>
                        <td className="py-2 px-3 text-right">{formatCurrency(r.cgst)}</td>
                        <td className="py-2 px-3 text-right">{formatCurrency(r.sgst)}</td>
                        <td className="py-2 px-3 text-right">{formatCurrency(r.igst)}</td>
                      </tr>
                    ))}
                    {section.rows.length === 0 && (
                      <tr><td colSpan={8} className="py-6 text-center text-gray-500">No items in this bucket.</td></tr>
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'notes' && (
        <Card>
          <CardHeader><CardTitle>Table 9B — Credit &amp; Debit Notes</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Note No</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Invoice</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">GSTIN</th>
                  <th className="py-2 px-3 text-right">Taxable</th>
                  <th className="py-2 px-3 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                {notesRows.map((n) => (
                  <tr key={n.id}>
                    <td className="py-2 px-3 font-medium">{n.note_number}</td>
                    <td className="py-2 px-3">{n.note_type === 'C' ? 'Credit' : 'Debit'}</td>
                    <td className="py-2 px-3">{n.note_date}</td>
                    <td className="py-2 px-3">{n.invoice_number}</td>
                    <td className="py-2 px-3">{n.customer_name}</td>
                    <td className="py-2 px-3 font-mono text-xs">{n.customer_gstin || 'Unregistered'}</td>
                    <td className="py-2 px-3 text-right">{formatCurrency(n.taxable_value)}</td>
                    <td className="py-2 px-3 text-right font-semibold">{formatCurrency(n.total_amount)}</td>
                  </tr>
                ))}
                {notesRows.length === 0 && (
                  <tr><td colSpan={8} className="py-8 text-center text-gray-500">No Credit/Debit notes in this period.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'doc' && docData && (
        <Card>
          <CardHeader><CardTitle>Table 13 — Document Summary</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                  <th className="py-2 px-3">Document Type</th>
                  <th className="py-2 px-3">Sr. No. From</th>
                  <th className="py-2 px-3">Sr. No. To</th>
                  <th className="py-2 px-3 text-right">Total Issued</th>
                  <th className="py-2 px-3 text-right">Cancelled</th>
                  <th className="py-2 px-3 text-right">Net Issued</th>
                </tr>
              </thead>
              <tbody className="divide-y dark:divide-gray-700">
                {(docData.series || []).map((s, i) => (
                  <tr key={i}>
                    <td className="py-2 px-3 font-medium">{s.doc_type}</td>
                    <td className="py-2 px-3 font-mono">{s.from_no}</td>
                    <td className="py-2 px-3 font-mono">{s.to_no}</td>
                    <td className="py-2 px-3 text-right">{s.total_issued}</td>
                    <td className="py-2 px-3 text-right text-red-600">{s.cancelled}</td>
                    <td className="py-2 px-3 text-right font-semibold">{s.net_issued}</td>
                  </tr>
                ))}
                {(!docData.series || docData.series.length === 0) && (
                  <tr><td colSpan={6} className="py-8 text-center text-gray-500">No documents issued in this period.</td></tr>
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      {activeTab === 'reconcile' && (
        <div className="space-y-6">
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <CardTitle>Upload GSTR-2B (JSON, XLSX, or CSV)</CardTitle>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-medium cursor-pointer hover:bg-primary-700">
                  <Upload className="w-4 h-4" />
                  {reconciling ? 'Matching...' : 'Upload GSTR-2B File'}
                  <input type="file" accept=".json,.xlsx,.csv" className="hidden" onChange={handle2BUpload} disabled={reconciling} />
                </label>
                {reconcileResult && (
                  <Button variant="outline" onClick={exportReconciliation}>
                    <Download className="w-4 h-4 mr-2" />
                    Export Reconciliation Excel
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {!reconcileResult ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  Upload the GSTR-2B JSON or Excel downloaded from the GST portal to compare supplier invoices against your recorded Purchases for {MONTHS.find(m => m.value === month)?.label} {year} (±₹1 rounding tolerance) and track IMS Accept/Reject actions.
                </p>
              ) : (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800">
                      <p className="text-xs text-gray-500">Matched</p>
                      <p className="text-xl font-bold text-emerald-600">{reconcileResult.summary.matched_count}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                      <p className="text-xs text-gray-500">Mismatched</p>
                      <p className="text-xl font-bold text-amber-600">{reconcileResult.summary.mismatch_count}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800">
                      <p className="text-xs text-gray-500">Missing in Books</p>
                      <p className="text-xl font-bold text-orange-600">{reconcileResult.summary.missing_in_books_count}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
                      <p className="text-xs text-gray-500">Missing in GSTR-2B</p>
                      <p className="text-xl font-bold text-red-600">{reconcileResult.summary.missing_in_2b_count}</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm p-3 rounded-lg bg-gray-50 dark:bg-gray-900/50 border dark:border-gray-700">
                    <div><span className="text-gray-500">GSTR-2B ITC: </span><strong>{formatCurrency(reconcileResult.summary.total_2b_itc)}</strong></div>
                    <div><span className="text-gray-500">Books ITC: </span><strong>{formatCurrency(reconcileResult.summary.total_books_itc)}</strong></div>
                    <div><span className="text-gray-500">Difference (2B - Books): </span><strong>{formatCurrency(reconcileResult.summary.itc_difference)}</strong></div>
                  </div>

                  <div className="flex flex-wrap gap-2 border-b dark:border-gray-700 pb-2">
                    {[
                      { id: 'mismatch', label: `Mismatches (${reconcileResult.summary.mismatch_count})` },
                      { id: 'missing_in_books', label: `Missing in Books (${reconcileResult.summary.missing_in_books_count})` },
                      { id: 'missing_in_2b', label: `Missing in GSTR-2B (${reconcileResult.summary.missing_in_2b_count})` },
                      { id: 'matched', label: `Matched (${reconcileResult.summary.matched_count})` },
                    ].map(t => (
                      <Button
                        key={t.id}
                        size="sm"
                        variant={reconcileTab === t.id ? 'primary' : 'outline'}
                        onClick={() => setReconcileTab(t.id as any)}
                      >
                        {t.label}
                      </Button>
                    ))}
                  </div>

                  <div className="overflow-x-auto">
                    {(reconcileTab === 'matched' || reconcileTab === 'mismatch') ? (
                      <table className="min-w-full text-sm">
                        <thead>
                          <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                            <th className="py-2 px-3">Supplier GSTIN</th>
                            <th className="py-2 px-3">Supplier</th>
                            <th className="py-2 px-3">Invoice No</th>
                            <th className="py-2 px-3 text-right">2B Taxable</th>
                            <th className="py-2 px-3 text-right">Books Taxable</th>
                            <th className="py-2 px-3 text-right">2B Tax</th>
                            <th className="py-2 px-3 text-right">Books Tax</th>
                            <th className="py-2 px-3 text-right">Diff</th>
                            <th className="py-2 px-3">IMS Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y dark:divide-gray-700">
                          {reconcileResult[reconcileTab].map((r, i) => (
                            <tr key={i}>
                              <td className="py-2 px-3 font-mono text-xs">{r.supplier_gstin}</td>
                              <td className="py-2 px-3">{r.supplier_name}</td>
                              <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.gstr2b_taxable)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.books_taxable)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.gstr2b_tax)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.books_tax)}</td>
                              <td className="py-2 px-3 text-right font-semibold">{formatCurrency(r.tax_diff)}</td>
                              <td className="py-2 px-3">
                                <select
                                  value={r.ims_status || 'Pending'}
                                  onChange={(e) => handleImsChange(reconcileTab, i, r, e.target.value)}
                                  className="input py-1 px-2 text-xs"
                                >
                                  <option value="Pending">Pending</option>
                                  <option value="Accepted">Accepted</option>
                                  <option value="Rejected">Rejected</option>
                                </select>
                              </td>
                            </tr>
                          ))}
                          {reconcileResult[reconcileTab].length === 0 && (
                            <tr><td colSpan={9} className="py-6 text-center text-gray-500">No records in this category.</td></tr>
                          )}
                        </tbody>
                      </table>
                    ) : (
                      <table className="min-w-full text-sm">
                        <thead>
                          <tr className="border-b dark:border-gray-700 text-xs uppercase text-gray-400 text-left">
                            <th className="py-2 px-3">Supplier GSTIN</th>
                            <th className="py-2 px-3">Supplier</th>
                            <th className="py-2 px-3">Invoice No</th>
                            <th className="py-2 px-3">Date</th>
                            <th className="py-2 px-3 text-right">Taxable</th>
                            <th className="py-2 px-3 text-right">CGST</th>
                            <th className="py-2 px-3 text-right">SGST</th>
                            <th className="py-2 px-3 text-right">IGST</th>
                            <th className="py-2 px-3 text-right">Total</th>
                            <th className="py-2 px-3">IMS Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y dark:divide-gray-700">
                          {reconcileResult[reconcileTab].map((r, i) => (
                            <tr key={i}>
                              <td className="py-2 px-3 font-mono text-xs">{r.supplier_gstin || '—'}</td>
                              <td className="py-2 px-3">{r.supplier_name}</td>
                              <td className="py-2 px-3 font-medium">{r.invoice_number}</td>
                              <td className="py-2 px-3">{r.invoice_date}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.taxable_value)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.cgst)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.sgst)}</td>
                              <td className="py-2 px-3 text-right">{formatCurrency(r.igst)}</td>
                              <td className="py-2 px-3 text-right font-semibold">{formatCurrency(r.total_amount)}</td>
                              <td className="py-2 px-3">
                                <select
                                  value={r.ims_status || 'Pending'}
                                  onChange={(e) => handleImsChange(reconcileTab, i, r, e.target.value)}
                                  className="input py-1 px-2 text-xs"
                                >
                                  <option value="Pending">Pending</option>
                                  <option value="Accepted">Accepted</option>
                                  <option value="Rejected">Rejected</option>
                                </select>
                              </td>
                            </tr>
                          ))}
                          {reconcileResult[reconcileTab].length === 0 && (
                            <tr><td colSpan={10} className="py-6 text-center text-gray-500">No records in this category.</td></tr>
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}