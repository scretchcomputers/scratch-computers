export function formatCurrency(amount: number, currency = '₹'): string {
  const safeVal = Number.isFinite(amount) ? amount : 0
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
    .format(safeVal)
    .replace('₹', currency)
}

export function formatNumber(num: number): string {
  return new Intl.NumberFormat('en-IN').format(Number.isFinite(num) ? num : 0)
}

export function formatDate(date: string | Date, format: 'short' | 'long' = 'short'): string {
  if (!date) return '—'
  const d = new Date(date)
  if (Number.isNaN(d.getTime())) return String(date)
  if (format === 'short') {
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' })
  }
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })
}

export function getStatusBadgeClass(status: string): string {
  const classes: Record<string, string> = {
    Draft: 'badge-draft',
    Finalized: 'badge-finalized',
    Paid: 'badge-paid',
    'Partially Paid': 'badge-partial',
    Overdue: 'badge-overdue',
    Cancelled: 'badge-cancelled',
    Converted: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  }
  return classes[status] || 'badge-draft'
}

export function getStatusColor(status: string): string {
  const colors: Record<string, string> = {
    Draft: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300',
    Finalized: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
    Paid: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    'Partially Paid': 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
    Overdue: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
    Cancelled: 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400',
    Converted: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  }
  return colors[status] || colors.Draft
}

export function cn(...classes: (string | boolean | undefined | null)[]): string {
  return classes.filter(Boolean).join(' ')
}

export function generateInvoiceNumber(prefix: string, nextNumber: number): string {
  return `${prefix}${nextNumber.toString().padStart(4, '0')}`
}

export function normalizePhoneForWhatsApp(mobile?: string | null): string | null {
  const digits = String(mobile || '').replace(/\D/g, '')
  if (!digits || digits.length < 10) return null
  if (digits.length === 10) return `91${digits}`
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`
  return digits
}

export function buildWhatsAppReminderUrl(params: {
  mobile?: string | null
  customerName?: string
  invoiceNumber?: string
  amountDue: number
  businessName?: string
}): string | null {
  const phone = normalizePhoneForWhatsApp(params.mobile)
  if (!phone) return null
  const name = params.customerName || 'Customer'
  const shop = params.businessName || 'Scratch Computers'
  const invPart = params.invoiceNumber ? ` for Invoice *${params.invoiceNumber}*` : ''
  const msg = `Hello ${name},\n\nThis is a friendly payment reminder from *${shop}*${invPart}.\nOutstanding Balance: *${formatCurrency(params.amountDue)}*.\n\nPlease let us know once completed. Thank you!`
  return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`
}

export function calculateGST(
  amount: number,
  gstRate: number,
  isInterstate: boolean,
  inclusive: boolean = false
): { cgst: number; sgst: number; igst: number; taxableValue: number; total: number } {
  let taxableValue: number
  if (inclusive) {
    taxableValue = gstRate > 0 ? amount / (1 + gstRate / 100) : amount
  } else {
    taxableValue = amount
  }

  if (isInterstate) {
    const igst = (taxableValue * gstRate) / 100
    return { cgst: 0, sgst: 0, igst, taxableValue, total: taxableValue + igst }
  }
  const halfRate = gstRate / 2
  const cgst = (taxableValue * halfRate) / 100
  const sgst = (taxableValue * halfRate) / 100
  return { cgst, sgst, igst: 0, taxableValue, total: taxableValue + cgst + sgst }
}

export function numberToWords(num: number): string {
  const units = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
  const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

  function convertHundreds(n: number): string {
    let result = ''
    if (n >= 100) {
      result += units[Math.floor(n / 100)] + ' Hundred '
      n %= 100
    }
    if (n >= 20) {
      result += tens[Math.floor(n / 10)] + ' '
      n %= 10
    } else if (n >= 10) {
      result += teens[n - 10] + ' '
      n = 0
    }
    if (n > 0) {
      result += units[n] + ' '
    }
    return result.trim()
  }

  if (num === 0) return 'Zero'

  let result = ''
  const crore = Math.floor(num / 10000000)
  num %= 10000000
  if (crore > 0) result += convertHundreds(crore) + ' Crore '

  const lakh = Math.floor(num / 100000)
  num %= 100000
  if (lakh > 0) result += convertHundreds(lakh) + ' Lakh '

  const thousand = Math.floor(num / 1000)
  num %= 1000
  if (thousand > 0) result += convertHundreds(thousand) + ' Thousand '

  if (num > 0) result += convertHundreds(num)

  return result.trim() + ' Rupees Only'
}