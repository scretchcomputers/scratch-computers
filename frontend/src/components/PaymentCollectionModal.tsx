import { useEffect, useState } from 'react'
import {
  QrCode, CheckCircle2, Copy, Check, Download, Mail,
  MessageCircle, Send, RefreshCw, AlertCircle, CreditCard
} from 'lucide-react'
import api from '../lib/api'
import { formatCurrency, normalizePhoneForWhatsApp } from '../lib/utils'
import { Modal } from './ui/Modal'
import { Button } from './ui/Button'
import { Input } from './ui/Input'
import { Select } from './ui/Select'

interface InvoiceSummary {
  id: number
  invoice_number: string
  customer_name: string
  customer_mobile?: string
  customer_email?: string
  grand_total: number
  paid_amount: number
  outstanding_amount: number
  status: string
}

interface PaymentCollectionModalProps {
  isOpen: boolean
  onClose: () => void
  invoice: InvoiceSummary
  businessName?: string
  onUpdated: () => void | Promise<void>
}

interface QrPayload {
  mode: 'upi' | 'razorpay' | 'paid'
  paid: boolean
  amount_due: number
  invoice_number: string
  upi_id?: string
  upi_uri?: string
  qr_svg?: string
  razorpay_qr_id?: string
  image_url?: string
  auto_polling?: boolean
}

function svgStringToPngDataUrl(svgString: string, size = 320): Promise<string> {
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(svgBlob)
    const img = new Image()
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        const pad = 20
        canvas.width = size + pad * 2
        canvas.height = size + pad * 2
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          URL.revokeObjectURL(url)
          reject(new Error('Canvas context unavailable'))
          return
        }
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, pad, pad, size, size)
        URL.revokeObjectURL(url)
        resolve(canvas.toDataURL('image/png'))
      } catch (err) {
        URL.revokeObjectURL(url)
        reject(err)
      }
    }
    img.onerror = (err) => {
      URL.revokeObjectURL(url)
      reject(err)
    }
    img.src = url
  })
}

export function PaymentCollectionModal({
  isOpen,
  onClose,
  invoice,
  businessName = 'Scratch Computers',
  onUpdated,
}: PaymentCollectionModalProps) {
  const [loadingQr, setLoadingQr] = useState(false)
  const [qrData, setQrData] = useState<QrPayload | null>(null)
  const [qrPngUrl, setQrPngUrl] = useState<string>('')
  const [qrError, setQrError] = useState<string | null>(null)

  const [isPaid, setIsPaid] = useState(false)
  const [copiedQr, setCopiedQr] = useState(false)

  // Manual payment confirmation state
  const [payAmount, setPayAmount] = useState('')
  const [payMode, setPayMode] = useState('UPI')
  const [payRef, setPayRef] = useState('')
  const [markingPaid, setMarkingPaid] = useState(false)

  // Post-payment & QR send state
  const [targetEmail, setTargetEmail] = useState('')
  const [targetMobile, setTargetMobile] = useState('')
  const [sendingEmail, setSendingEmail] = useState(false)
  const [sendFeedback, setSendFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!isOpen) return
    setTargetEmail(invoice.customer_email || '')
    setTargetMobile(invoice.customer_mobile || '')
    setSendFeedback(null)
    setQrError(null)
    setPayRef('')

    const due = invoice.outstanding_amount > 0
      ? invoice.outstanding_amount
      : (invoice.paid_amount === 0 ? invoice.grand_total : 0)
    setPayAmount(due > 0 ? String(due) : '')

    const alreadyPaid = invoice.status === 'Paid' || (invoice.paid_amount > 0 && invoice.outstanding_amount <= 0)
    setIsPaid(alreadyPaid)

    if (!alreadyPaid) {
      loadPaymentQr('auto')
    }
  }, [isOpen, invoice.id, invoice.status, invoice.outstanding_amount])

  // Auto-poll Razorpay Dynamic QR status every 4 seconds when active
  useEffect(() => {
    if (!isOpen || isPaid || !qrData || qrData.mode !== 'razorpay' || !qrData.auto_polling) {
      return
    }
    const timer = window.setInterval(async () => {
      try {
        const res = await api.get(`/invoices/${invoice.id}/payment-qr/status`)
        if (res.data?.paid) {
          setIsPaid(true)
          setSendFeedback({
            type: 'ok',
            text: `Payment automatically verified via Razorpay${res.data.reference_number ? ` (Ref: ${res.data.reference_number})` : ''}!`,
          })
          await onUpdated()
        }
      } catch {
        // Ignore transient network failures during polling
      }
    }, 4000)

    return () => window.clearInterval(timer)
  }, [isOpen, isPaid, qrData, invoice.id])

  const loadPaymentQr = async (mode: 'auto' | 'upi' = 'auto') => {
    try {
      setLoadingQr(true)
      setQrError(null)
      setQrPngUrl('')
      const res = await api.post(`/invoices/${invoice.id}/payment-qr`, { mode })
      const payload: QrPayload = res.data
      setQrData(payload)

      if (payload.paid || payload.mode === 'paid') {
        setIsPaid(true)
        await onUpdated()
        return
      }

      if (payload.mode === 'upi' && payload.qr_svg) {
        const png = await svgStringToPngDataUrl(payload.qr_svg, 320).catch(() => '')
        setQrPngUrl(png)
      }
    } catch (err: any) {
      setQrError(err.response?.data?.detail || err.message || 'Could not generate Payment QR')
    } finally {
      setLoadingQr(false)
    }
  }

  const handleCopyQrImage = async () => {
    try {
      if (qrPngUrl && navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        const res = await fetch(qrPngUrl)
        const blob = await res.blob()
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        setCopiedQr(true)
        setTimeout(() => setCopiedQr(false), 2500)
        return true
      }
    } catch {
      // Fallback below
    }
    if (qrData?.upi_uri) {
      await navigator.clipboard.writeText(qrData.upi_uri).catch(() => {})
      setCopiedQr(true)
      setTimeout(() => setCopiedQr(false), 2500)
    }
    return false
  }

  const handleDownloadQrPng = () => {
    if (qrPngUrl) {
      const a = document.createElement('a')
      a.href = qrPngUrl
      a.download = `Pay_QR_${invoice.invoice_number}.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      return
    }
    if (qrData?.image_url) {
      window.open(qrData.image_url, '_blank', 'noreferrer')
    }
  }

  const handleWhatsAppQrRequest = async () => {
    const phone = normalizePhoneForWhatsApp(targetMobile)
    if (!phone) {
      setSendFeedback({ type: 'err', text: 'Enter a valid 10-digit customer mobile number first.' })
      return
    }

    const copied = await handleCopyQrImage()
    const amountDue = qrData?.amount_due ?? (parseFloat(payAmount) || invoice.grand_total)
    const lines = [
      `Hello ${invoice.customer_name},`,
      '',
      `Payment request from *${businessName}* for *${invoice.invoice_number}*.`,
      `Amount Payable: *${formatCurrency(amountDue)}*`,
      qrData?.upi_id ? `UPI ID: *${qrData.upi_id}*` : '',
      qrData?.image_url ? `Payment QR Link: ${qrData.image_url}` : '',
      '',
      'Please scan and pay. Once paid, we will send your Tax Invoice.',
    ].filter(Boolean)

    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noreferrer')
    setSendFeedback({
      type: 'ok',
      text: copied
        ? 'WhatsApp opened and QR image copied to clipboard — press Ctrl+V in the chat to paste the QR!'
        : 'WhatsApp opened with payment details. Attach the downloaded QR image if needed.',
    })
  }

  const handleSendEmail = async (mode: 'qr' | 'invoice') => {
    const email = targetEmail.trim()
    if (!email || !email.includes('@')) {
      setSendFeedback({ type: 'err', text: 'Enter a valid customer email address first.' })
      return
    }

    try {
      setSendingEmail(true)
      setSendFeedback(null)
      const res = await api.post(`/invoices/${invoice.id}/send-email`, {
        mode,
        to_email: email,
        qr_png_base64: mode === 'qr' ? qrPngUrl : undefined,
      })
      setSendFeedback({ type: 'ok', text: res.data?.message || `Email sent to ${email}` })
    } catch (err: any) {
      setSendFeedback({
        type: 'err',
        text: err.response?.data?.detail || err.message || 'Failed to send email',
      })
    } finally {
      setSendingEmail(false)
    }
  }

  const handleMarkPaid = async () => {
    const amt = parseFloat(payAmount) || 0
    if (amt <= 0) {
      setSendFeedback({ type: 'err', text: 'Enter a valid payment amount greater than 0.' })
      return
    }
    try {
      setMarkingPaid(true)
      setSendFeedback(null)
      const res = await api.post(`/invoices/${invoice.id}/payments`, {
        amount: amt,
        payment_mode: payMode,
        reference_number: payRef.trim() || undefined,
      })
      const updatedInv = res.data?.invoice
      if (updatedInv && (updatedInv.status === 'Paid' || updatedInv.outstanding_amount <= 0)) {
        setIsPaid(true)
        setSendFeedback({ type: 'ok', text: 'Payment recorded! Invoice is now PAID — choose how to send it below.' })
      } else {
        setPayAmount(String(updatedInv?.outstanding_amount ?? 0))
        setSendFeedback({
          type: 'ok',
          text: `Partial payment of ${formatCurrency(amt)} recorded. Remaining balance: ${formatCurrency(updatedInv?.outstanding_amount ?? 0)}.`,
        })
        await loadPaymentQr('auto')
      }
      await onUpdated()
    } catch (err: any) {
      setSendFeedback({
        type: 'err',
        text: err.response?.data?.detail || err.message || 'Failed to record payment',
      })
    } finally {
      setMarkingPaid(false)
    }
  }

  const downloadCleanInvoicePdf = async () => {
    try {
      const res = await api.get(`/reports/invoice/${invoice.id}/pdf`, { responseType: 'blob' })
      const url = window.URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `Invoice_${invoice.invoice_number}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      setSendFeedback({ type: 'err', text: 'Failed to download Invoice PDF' })
    }
  }

  const handleSendWhatsAppInvoice = async () => {
    const phone = normalizePhoneForWhatsApp(targetMobile)
    if (!phone) {
      setSendFeedback({ type: 'err', text: 'Enter a valid 10-digit customer mobile number first.' })
      return
    }

    await downloadCleanInvoicePdf()
    const lines = [
      `Hello ${invoice.customer_name},`,
      '',
      `Thank you! Payment received for Tax Invoice *${invoice.invoice_number}* (${formatCurrency(invoice.grand_total)}).`,
      `Status: *PAID*`,
      '',
      `We have downloaded your clean Invoice PDF and attached/prepared it for you. Thank you for shopping with *${businessName}*!`,
    ]
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank', 'noreferrer')
    setSendFeedback({
      type: 'ok',
      text: `Clean PDF downloaded ("Invoice_${invoice.invoice_number}.pdf") & WhatsApp chat opened — drag the downloaded PDF into chat!`,
    })
  }

  const handleSendBoth = async () => {
    const emailOk = targetEmail.trim().includes('@')
    const phoneOk = Boolean(normalizePhoneForWhatsApp(targetMobile))
    if (!emailOk || !phoneOk) {
      setSendFeedback({
        type: 'err',
        text: 'To send to Both, provide both a valid customer Email and 10-digit Mobile number.',
      })
      return
    }
    await handleSendEmail('invoice')
    await handleSendWhatsAppInvoice()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isPaid ? `Paid & Send Invoice: ${invoice.invoice_number}` : `Collect Payment: ${invoice.invoice_number}`}
      size="lg"
    >
      <div className="space-y-5">
        {sendFeedback && (
          <div
            className={`flex items-start gap-2 p-3 rounded-lg border text-sm ${
              sendFeedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
            }`}
          >
            {sendFeedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            )}
            <span>{sendFeedback.text}</span>
          </div>
        )}

        {/* Step 1: Collect Payment via QR (Not embedded on Invoice PDF) */}
        {!isPaid && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              {/* Left: QR Display */}
              <div className="p-4 rounded-xl border dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 flex flex-col items-center text-center space-y-3">
                {loadingQr ? (
                  <div className="h-60 flex flex-col items-center justify-center text-sm text-gray-500 gap-2">
                    <RefreshCw className="w-6 h-6 animate-spin text-indigo-500" />
                    Generating Payment QR...
                  </div>
                ) : qrError ? (
                  <div className="h-60 flex flex-col items-center justify-center text-center px-3 space-y-3">
                    <AlertCircle className="w-8 h-8 text-amber-500" />
                    <p className="text-xs text-red-600 dark:text-red-400">{qrError}</p>
                    <Button size="sm" variant="outline" onClick={() => loadPaymentQr('auto')}>
                      Retry
                    </Button>
                  </div>
                ) : qrData ? (
                  <>
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                      <QrCode className="w-4 h-4" />
                      {qrData.mode === 'razorpay' ? 'Razorpay Dynamic QR (Auto-Verify)' : 'Shop UPI QR'}
                    </div>

                    <div className="p-3 bg-white rounded-xl border shadow-sm">
                      {qrData.mode === 'razorpay' && qrData.image_url ? (
                        <img src={qrData.image_url} alt="Razorpay Payment QR" className="w-52 h-52 object-contain" />
                      ) : qrPngUrl ? (
                        <img src={qrPngUrl} alt="UPI Payment QR" className="w-52 h-52 object-contain" />
                      ) : qrData.qr_svg ? (
                        <div
                          className="w-52 h-52"
                          dangerouslySetInnerHTML={{ __html: qrData.qr_svg }}
                        />
                      ) : null}
                    </div>

                    <div>
                      <p className="text-lg font-bold text-gray-900 dark:text-white">
                        {formatCurrency(qrData.amount_due)}
                      </p>
                      {qrData.upi_id && (
                        <p className="text-xs text-gray-500 dark:text-gray-400">UPI: {qrData.upi_id}</p>
                      )}
                      {qrData.mode === 'razorpay' && qrData.auto_polling && (
                        <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center justify-center gap-1.5 mt-1">
                          <RefreshCw className="w-3 h-3 animate-spin" />
                          Auto-checking payment every 4s...
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                      <Button type="button" variant="outline" size="sm" onClick={handleCopyQrImage}>
                        {copiedQr ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
                        {copiedQr ? 'Copied' : 'Copy QR'}
                      </Button>
                      <Button type="button" variant="outline" size="sm" onClick={handleDownloadQrPng}>
                        <Download className="w-3.5 h-3.5 mr-1" />
                        Save PNG
                      </Button>
                      {qrData.mode === 'razorpay' && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => loadPaymentQr('upi')}>
                          Use Free UPI QR
                        </Button>
                      )}
                    </div>
                  </>
                ) : null}
              </div>

              {/* Right: Send QR to Customer + Mark Paid */}
              <div className="space-y-4">
                <div className="p-4 rounded-xl border dark:border-gray-700 space-y-3">
                  <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                    1. Send Payment QR to {invoice.customer_name}
                  </h4>
                  <div className="grid grid-cols-1 gap-2.5">
                    <Input
                      label="Customer WhatsApp Mobile"
                      value={targetMobile}
                      onChange={(e) => setTargetMobile(e.target.value)}
                      placeholder="10-digit mobile number"
                    />
                    <Input
                      label="Customer Email"
                      type="email"
                      value={targetEmail}
                      onChange={(e) => setTargetEmail(e.target.value)}
                      placeholder="customer@example.com"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleWhatsAppQrRequest}
                      disabled={!qrData}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <MessageCircle className="w-3.5 h-3.5 mr-1.5" />
                      Send QR on WhatsApp
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={sendingEmail || !qrData}
                      onClick={() => handleSendEmail('qr')}
                    >
                      <Mail className="w-3.5 h-3.5 mr-1.5" />
                      {sendingEmail ? 'Sending...' : 'Email QR'}
                    </Button>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-3">
                  <h4 className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-emerald-600" />
                    2. Confirm Payment Received
                  </h4>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Input
                      label="Amount Received (₹)"
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                    />
                    <Select
                      label="Mode"
                      value={payMode}
                      onChange={(e) => setPayMode(e.target.value)}
                      options={[
                        { value: 'UPI', label: 'UPI' },
                        { value: 'Bank Transfer', label: 'Bank Transfer' },
                        { value: 'Cash', label: 'Cash' },
                        { value: 'Card', label: 'Card' },
                      ]}
                    />
                  </div>
                  <Input
                    label="UTR / Reference No. (Optional)"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="e.g., 434512890123"
                  />
                  <Button
                    type="button"
                    onClick={handleMarkPaid}
                    disabled={markingPaid}
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    <CheckCircle2 className="w-4 h-4 mr-2" />
                    {markingPaid ? 'Recording...' : 'Payment Received — Mark Paid'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Paid Status & Send Clean Invoice (No QR on PDF) */}
        {isPaid && (
          <div className="space-y-5">
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-base font-bold text-emerald-900 dark:text-emerald-200">
                    PAID — {formatCurrency(invoice.grand_total)}
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Clean Tax Invoice PDF (without payment QR) is ready to send to {invoice.customer_name}.
                  </p>
                </div>
              </div>
              <Button variant="outline" size="sm" onClick={downloadCleanInvoicePdf}>
                <Download className="w-4 h-4 mr-1.5" />
                PDF
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Customer WhatsApp Mobile"
                value={targetMobile}
                onChange={(e) => setTargetMobile(e.target.value)}
                placeholder="10-digit mobile number"
              />
              <Input
                label="Customer Email"
                type="email"
                value={targetEmail}
                onChange={(e) => setTargetEmail(e.target.value)}
                placeholder="customer@example.com"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={sendingEmail}
                onClick={() => handleSendEmail('invoice')}
              >
                <Mail className="w-4 h-4 mr-2 text-indigo-600" />
                {sendingEmail ? 'Sending Email...' : 'Send via Email'}
              </Button>

              <Button
                type="button"
                onClick={handleSendWhatsAppInvoice}
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <MessageCircle className="w-4 h-4 mr-2" />
                Send via WhatsApp
              </Button>

              <Button
                type="button"
                disabled={sendingEmail}
                onClick={handleSendBoth}
              >
                <Send className="w-4 h-4 mr-2" />
                Send Both
              </Button>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400">
              Email attaches the clean PDF directly via your Gmail App Password. WhatsApp downloads the clean PDF and opens the customer&apos;s chat ready to drop the file in.
            </p>
          </div>
        )}
      </div>
    </Modal>
  )
}