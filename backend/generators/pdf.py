import os
import sys
from datetime import datetime
from typing import Optional, Tuple
from urllib.parse import quote
from xml.sax.saxutils import escape

from reportlab.graphics import renderSVG
from reportlab.graphics.barcode import qr
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _configure_fonts() -> Tuple[str, str, str]:
    """Use Windows Arial TTF (supports ₹) when available, else Helvetica + 'Rs. '."""
    regular_font = "Helvetica"
    bold_font = "Helvetica-Bold"
    currency = "Rs. "

    arial_reg = r"C:\Windows\Fonts\arial.ttf"
    arial_bold = r"C:\Windows\Fonts\arialbd.ttf"
    if os.path.exists(arial_reg) and os.path.exists(arial_bold):
        try:
            if "AppArial" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("AppArial", arial_reg))
            if "AppArial-Bold" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("AppArial-Bold", arial_bold))
            regular_font = "AppArial"
            bold_font = "AppArial-Bold"
            currency = "\u20b9"
        except Exception:
            pass

    return regular_font, bold_font, currency


def _wrap_text(text: Optional[str], font_name: str, font_size: float = 8.0, leading: float = 10.0) -> Paragraph:
    """Create an XML-safe wrapped Paragraph for ReportLab table cells."""
    safe = escape(str(text or "")).replace("\n", "<br/>")
    style = ParagraphStyle(
        name=f"Cell_{font_name}_{font_size}",
        fontName=font_name,
        fontSize=font_size,
        leading=leading,
    )
    return Paragraph(safe, style)


def _wrap_item_cell(item, font_name: str, font_size: float = 8.0, leading: float = 10.0) -> Paragraph:
    """Render item name plus optional Serial No. and Warranty months inside the description cell."""
    parts = [escape(str(item.item_name or ""))]
    meta = []
    serial = (getattr(item, "serial_number", None) or "").strip()
    warranty = int(getattr(item, "warranty_months", 0) or 0)
    if serial:
        meta.append(f"S/N: {escape(serial)}")
    if warranty > 0:
        meta.append(f"Warranty: {warranty}M")
    if meta:
        parts.append(f"<font size='7' color='#4B5563'>{' | '.join(meta)}</font>")
    style = ParagraphStyle(
        name=f"ItemCell_{font_name}_{font_size}",
        fontName=font_name,
        fontSize=font_size,
        leading=leading,
    )
    return Paragraph("<br/>".join(parts), style)


def generate_upi_qr_svg(
    upi_id: str,
    payee_name: Optional[str],
    amount: float,
    note: str,
    size_px: int = 260,
) -> Tuple[str, str]:
    """Generate a standalone UPI QR SVG string and URI for the payment collection modal (never embedded on invoice PDFs)."""
    pa = (upi_id or "").strip()
    pn = quote((payee_name or "Merchant").strip() or "Merchant")
    tn = quote((note or "Invoice Payment").strip())
    uri = f"upi://pay?pa={quote(pa)}&pn={pn}&am={amount:.2f}&cu=INR&tn={tn}"

    widget = qr.QrCodeWidget(uri)
    bounds = widget.getBounds()
    w = max(1.0, bounds[2] - bounds[0])
    h = max(1.0, bounds[3] - bounds[1])
    d = Drawing(size_px, size_px, transform=[size_px / w, 0, 0, size_px / h, 0, 0])
    d.add(widget)
    svg_str = renderSVG.drawToString(d)
    if isinstance(svg_str, bytes):
        svg_str = svg_str.decode("utf-8")
    return svg_str, uri


def get_logo_path(settings_logo_url: Optional[str] = None) -> Optional[str]:
    """Resolve uploaded logo or fallback bundled logo.png across dev and PyInstaller environments."""
    if settings_logo_url and settings_logo_url.startswith("/uploads/"):
        uploaded = os.path.join(".", settings_logo_url.lstrip("/"))
        if os.path.exists(uploaded):
            return uploaded

    logo_filename = "logo.png"

    if getattr(sys, "frozen", False):
        candidates = []
        if hasattr(sys, "_MEIPASS"):
            candidates.extend([
                os.path.join(sys._MEIPASS, "assets", logo_filename),
                os.path.join(sys._MEIPASS, "backend", "assets", logo_filename),
            ])
        exe_dir = os.path.dirname(sys.executable)
        candidates.extend([
            os.path.join(exe_dir, "assets", logo_filename),
            os.path.join(exe_dir, "_internal", "assets", logo_filename),
            os.path.join(os.path.dirname(exe_dir), "assets", logo_filename),
            os.path.join(os.path.dirname(os.path.dirname(exe_dir)), "assets", logo_filename),
        ])
        for path in candidates:
            if os.path.exists(path):
                return path
        return None

    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    project_root = os.path.dirname(backend_dir)
    possible_paths = [
        os.path.join(backend_dir, "assets", logo_filename),
        os.path.join(project_root, "frontend", "public", logo_filename),
    ]
    for path in possible_paths:
        if os.path.exists(path):
            return path
    return None


def number_to_words_indian(num: float) -> str:
    """Convert number to Indian currency words."""
    num = abs(round(num))
    units = [
        "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
        "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
        "Seventeen", "Eighteen", "Nineteen",
    ]
    tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]

    def convert_hundreds(n: int) -> str:
        result = ""
        if n >= 100:
            result += units[n // 100] + " Hundred "
            n %= 100
        if n >= 20:
            result += tens[n // 10] + " "
            n %= 10
        if n > 0:
            result += units[n] + " "
        return result.strip()

    if num == 0:
        return "Zero Rupees Only"

    result = ""
    crore = num // 10000000
    num %= 10000000
    if crore > 0:
        result += convert_hundreds(crore) + " Crore "

    lakh = num // 100000
    num %= 100000
    if lakh > 0:
        result += convert_hundreds(lakh) + " Lakh "

    thousand = num // 1000
    num %= 1000
    if thousand > 0:
        result += convert_hundreds(thousand) + " Thousand "

    if num > 0:
        result += convert_hundreds(num)

    return result.strip() + " Rupees Only"


def get_business_settings():
    """Get business settings from database without hardcoded placeholder identity."""
    db = None
    try:
        from database import SessionLocal
        from models import BusinessSettings

        db = SessionLocal()
        settings = db.query(BusinessSettings).first()
        if settings:
            return type(
                "obj",
                (object,),
                {
                    "business_name": (settings.business_name or "").strip(),
                    "tagline": (getattr(settings, "tagline", "") or "").strip(),
                    "logo_url": (getattr(settings, "logo_url", "") or "").strip(),
                    "address": (settings.address or "").strip(),
                    "city": (settings.city or "").strip(),
                    "state": (settings.state or "").strip(),
                    "pincode": (getattr(settings, "pincode", "") or "").strip(),
                    "phone": (settings.phone or "").strip(),
                    "email": (settings.email or "").strip(),
                    "gstin": (settings.gstin or "").strip(),
                    "pan": (settings.pan or "").strip(),
                    "state_code": (getattr(settings, "state_code", "") or "").strip(),
                    "bank_name": (getattr(settings, "bank_name", "") or "").strip(),
                    "bank_account_name": (getattr(settings, "bank_account_name", "") or "").strip(),
                    "bank_account_number": (getattr(settings, "bank_account_number", "") or "").strip(),
                    "bank_ifsc": (getattr(settings, "bank_ifsc", "") or "").strip(),
                    "bank_account_type": (getattr(settings, "bank_account_type", "") or "Current").strip(),
                    "bank_branch": (getattr(settings, "bank_branch", "") or "").strip(),
                    "upi_id": (getattr(settings, "upi_id", "") or "").strip(),
                    "pdf_theme_color": (getattr(settings, "pdf_theme_color", "") or "#1E40AF").strip(),
                },
            )()
    except Exception:
        pass
    finally:
        if db is not None:
            db.close()

    return type(
        "obj",
        (object,),
        {
            "business_name": "",
            "tagline": "",
            "logo_url": "",
            "address": "",
            "city": "",
            "state": "",
            "pincode": "",
            "phone": "",
            "email": "",
            "gstin": "",
            "pan": "",
            "state_code": "",
            "bank_name": "",
            "bank_account_name": "",
            "bank_account_number": "",
            "bank_ifsc": "",
            "bank_account_type": "Current",
            "bank_branch": "",
            "upi_id": "",
            "pdf_theme_color": "#1E40AF",
        },
    )()


def _resolve_pos_display(gstin: Optional[str], state_name: Optional[str], default_state: str, fallback_code: str) -> str:
    try:
        from routers.gst import get_pos_code

        code, resolved_name = get_pos_code(gstin, state_name, default_state or "Maharashtra")
        return f"{resolved_name} ({code})"
    except Exception:
        return f"{state_name or default_state} ({fallback_code})".strip()


def generate_invoice_pdf(invoice, items) -> str:
    """Generate clean GST-compliant Tax Invoice or Quotation PDF (no QR code embedded on invoice)."""
    os.makedirs("reports", exist_ok=True)
    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in invoice.invoice_number)
    is_quotation = (getattr(invoice, "doc_type", "INVOICE") or "INVOICE").upper() == "QUOTATION"
    prefix_name = "quotation" if is_quotation else "invoice"
    filename = f"reports/{prefix_name}_{safe_num}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pdf"

    font_reg, font_bold, curr = _configure_fonts()
    settings = get_business_settings()
    accent = colors.HexColor(settings.pdf_theme_color or "#1E40AF")

    doc = SimpleDocTemplate(
        filename,
        pagesize=A4,
        rightMargin=28,
        leftMargin=28,
        topMargin=24,
        bottomMargin=24,
    )

    story = []

    logo_path = get_logo_path(settings.logo_url)
    if logo_path:
        try:
            logo_img = Image(logo_path, width=64 * mm, height=14 * mm, kind="proportional")
            logo_img.hAlign = "LEFT"
            story.append(logo_img)
            story.append(Spacer(1, 6))
        except Exception:
            pass

    doc_title = f"QUOTATION / ESTIMATE: {invoice.invoice_number}" if is_quotation else f"TAX INVOICE: {invoice.invoice_number}"
    biz_title = settings.business_name or "Scratch Computers"
    city_state = ", ".join(filter(None, [settings.city, settings.state, settings.pincode]))
    phone_line = f"Phone: {settings.phone}" if settings.phone else ""
    email_line = f"Email: {settings.email}" if settings.email else ""
    gst_line = f"GSTIN: {settings.gstin}" if settings.gstin else ""
    pan_line = " | ".join(filter(None, [
        f"State Code: {settings.state_code}" if settings.state_code else "",
        f"PAN: {settings.pan}" if settings.pan else "",
    ]))

    header_table = Table(
        [
            [biz_title, doc_title],
            [_wrap_text(settings.address, font_reg, 8.5, 10.5), f"Date: {invoice.invoice_date.strftime('%d/%m/%Y') if invoice.invoice_date else ''}"],
            [city_state, f"{'Valid Until' if is_quotation else 'Due Date'}: {invoice.due_date.strftime('%d/%m/%Y') if invoice.due_date else 'On Receipt'}"],
            [phone_line, gst_line],
            [email_line, pan_line],
        ],
        colWidths=[105 * mm, 80 * mm],
    )
    header_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (0, 0), font_bold),
        ("FONTNAME", (1, 0), (1, 0), font_bold),
        ("FONTSIZE", (0, 0), (0, 0), 16),
        ("FONTSIZE", (1, 0), (1, 0), 11),
        ("FONTSIZE", (0, 1), (-1, -1), 8.5),
        ("ALIGN", (0, 0), (0, -1), "LEFT"),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("TEXTCOLOR", (0, 0), (0, 0), accent),
        ("LINEBELOW", (0, -1), (-1, -1), 1.5, colors.black),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 10))

    place_of_supply = _resolve_pos_display(
        invoice.customer_gstin,
        invoice.place_of_supply or invoice.customer_state,
        settings.state,
        settings.state_code,
    )
    reverse_charge = "Y" if getattr(invoice, "reverse_charge", False) else "N"

    customer_data = [
        ["Estimate For:" if is_quotation else "Bill To:", "Supply Details:"],
        [_wrap_text(invoice.customer_name or "N/A", font_reg, 8.5, 10.5), f"Place of Supply: {place_of_supply}"],
        [_wrap_text(invoice.customer_address or "N/A", font_reg, 8.5, 10.5), "Document: Estimate / Quote" if is_quotation else f"Reverse Charge: {reverse_charge}"],
        [
            _wrap_text(", ".join(filter(None, [invoice.customer_city, invoice.customer_state, invoice.customer_pincode])) or "N/A", font_reg, 8.5, 10.5),
            f"Supply Type: {'Interstate (IGST)' if invoice.is_interstate else 'Intrastate (CGST+SGST)'}",
        ],
        [f"GSTIN: {invoice.customer_gstin or 'Unregistered'}", f"Mobile: {invoice.customer_mobile or 'N/A'}"],
    ]
    customer_table = Table(customer_data, colWidths=[95 * mm, 90 * mm])
    customer_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 0), (-1, 0), 1, colors.black),
        ("LINEBELOW", (0, 0), (-1, 0), 0.5, colors.grey),
        ("LINEBELOW", (0, -1), (-1, -1), 1, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    story.append(customer_table)
    story.append(Spacer(1, 10))

    is_interstate = bool(invoice.is_interstate)
    if items:
        if is_interstate:
            headers = ["#", "Item / Serial & Warranty", "HSN/SAC", "Qty", "Unit", "Rate", "Taxable", "IGST (%+Amt)", "Total"]
            col_widths = [7 * mm, 47 * mm, 17 * mm, 10 * mm, 11 * mm, 19 * mm, 22 * mm, 29 * mm, 23 * mm]
        else:
            headers = ["#", "Item / Serial & Warranty", "HSN/SAC", "Qty", "Unit", "Rate", "Taxable", "CGST", "SGST", "Total"]
            col_widths = [7 * mm, 43 * mm, 16 * mm, 9 * mm, 10 * mm, 17 * mm, 20 * mm, 21 * mm, 21 * mm, 21 * mm]

        data = [headers]
        for idx, item in enumerate(items, 1):
            qty = float(item.quantity or 0.0)
            rate = float(item.selling_price or 0.0)
            taxable = float(item.amount or 0.0)
            total = float(getattr(item, "total_amount", 0.0) or 0.0)
            cgst_rate = float(getattr(item, "cgst_rate", 0.0) or 0.0)
            cgst_amt = float(getattr(item, "cgst_amount", 0.0) or 0.0)
            sgst_rate = float(getattr(item, "sgst_rate", 0.0) or 0.0)
            sgst_amt = float(getattr(item, "sgst_amount", 0.0) or 0.0)
            igst_rate = float(getattr(item, "igst_rate", 0.0) or 0.0)
            igst_amt = float(getattr(item, "igst_amount", 0.0) or 0.0)

            item_desc = _wrap_item_cell(item, font_reg, 8.0, 10.0)
            unit_label = (item.unit or "PCS").upper()

            if is_interstate:
                data.append([
                    str(idx),
                    item_desc,
                    item.hsn_sac or "-",
                    f"{qty:g}",
                    unit_label,
                    f"{curr}{rate:.2f}",
                    f"{curr}{taxable:.2f}",
                    f"{igst_rate:.0f}% {curr}{igst_amt:.2f}",
                    f"{curr}{total:.2f}",
                ])
            else:
                data.append([
                    str(idx),
                    item_desc,
                    item.hsn_sac or "-",
                    f"{qty:g}",
                    unit_label,
                    f"{curr}{rate:.2f}",
                    f"{curr}{taxable:.2f}",
                    f"{cgst_rate:g}% {curr}{cgst_amt:.2f}",
                    f"{sgst_rate:g}% {curr}{sgst_amt:.2f}",
                    f"{curr}{total:.2f}",
                ])

        items_table = Table(data, colWidths=col_widths, repeatRows=1)
        items_table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), accent),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
            ("FONTNAME", (0, 0), (-1, 0), font_bold),
            ("FONTNAME", (0, 1), (-1, -1), font_reg),
            ("FONTSIZE", (0, 0), (-1, -1), 8),
            ("ALIGN", (0, 0), (-1, 0), "CENTER"),
            ("ALIGN", (0, 1), (0, -1), "CENTER"),
            ("ALIGN", (2, 1), (4, -1), "CENTER"),
            ("ALIGN", (5, 1), (-1, -1), "RIGHT"),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ]))
        story.append(items_table)
        story.append(Spacer(1, 10))

    summary_data = [["Taxable Value", f"{curr}{float(invoice.subtotal_selling or 0.0):.2f}"]]
    if not is_interstate:
        summary_data.append(["CGST", f"{curr}{float(invoice.total_cgst or 0.0):.2f}"])
        summary_data.append(["SGST", f"{curr}{float(invoice.total_sgst or 0.0):.2f}"])
    else:
        summary_data.append(["IGST", f"{curr}{float(invoice.total_igst or 0.0):.2f}"])

    summary_data.append(["Total Tax", f"{curr}{float(invoice.total_tax or 0.0):.2f}"])
    if float(invoice.discount_amount or 0.0) > 0:
        summary_data.append(["Discount", f"(-) {curr}{float(invoice.discount_amount):.2f}"])
    if float(invoice.round_off or 0.0) != 0:
        summary_data.append(["Round Off", f"{curr}{float(invoice.round_off):+.2f}"])
    summary_data.append(["ESTIMATED TOTAL" if is_quotation else "GRAND TOTAL", f"{curr}{float(invoice.grand_total or 0.0):.2f}"])
    if not is_quotation and float(invoice.paid_amount or 0.0) > 0:
        summary_data.append(["Paid Amount", f"{curr}{float(invoice.paid_amount or 0.0):.2f}"])
        summary_data.append(["Balance Due", f"{curr}{float(invoice.outstanding_amount or 0.0):.2f}"])

    summary_table = Table(summary_data, colWidths=[135 * mm, 50 * mm])
    summary_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, -1), (-1, -1), font_bold),
        ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("LINEABOVE", (0, -1), (-1, -1), 1, colors.black),
        ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#F3F4F6")),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(summary_table)
    story.append(Spacer(1, 8))

    words_table = Table(
        [["Amount in Words:", _wrap_text(number_to_words_indian(float(invoice.grand_total or 0.0)), font_reg, 9, 11)]],
        colWidths=[34 * mm, 151 * mm],
    )
    words_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (0, 0), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LINEABOVE", (0, 0), (-1, -1), 1, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(words_table)
    story.append(Spacer(1, 10))

    # Bank Details (clean text only — no QR code embedded on invoice)
    has_bank = any([settings.bank_name, settings.bank_account_number, settings.bank_ifsc])
    if has_bank:
        bank_lines_left = []
        bank_lines_right = []
        if settings.bank_name:
            bank_lines_left.append(f"Bank: {settings.bank_name}" + (f" ({settings.bank_branch})" if settings.bank_branch else ""))
        if settings.bank_account_number:
            bank_lines_left.append(f"A/c No: {settings.bank_account_number}")
        if settings.bank_account_name:
            bank_lines_right.append(f"A/c Name: {settings.bank_account_name}")
        if settings.bank_ifsc:
            bank_lines_right.append(f"IFSC: {settings.bank_ifsc} ({settings.bank_account_type})")

        bank_table = Table(
            [
                ["Bank Details:", f"Status: {invoice.status}"],
                [
                    _wrap_text("\n".join(bank_lines_left), font_reg, 8.5, 11),
                    _wrap_text("\n".join(bank_lines_right), font_reg, 8.5, 11),
                ],
            ],
            colWidths=[95 * mm, 90 * mm],
        )
        bank_table.setStyle(TableStyle([
            ("FONTNAME", (0, 0), (-1, 0), font_bold),
            ("FONTSIZE", (0, 0), (-1, -1), 8.5),
            ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LINEABOVE", (0, 0), (-1, 0), 1, colors.black),
            ("LINEBELOW", (0, -1), (-1, -1), 1, colors.black),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.append(bank_table)
        story.append(Spacer(1, 8))

    if invoice.terms_and_conditions:
        terms_table = Table([[_wrap_text(invoice.terms_and_conditions, font_reg, 8, 10.5)]], colWidths=[185 * mm])
        terms_table.setStyle(TableStyle([
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        story.append(terms_table)

    doc.build(story)
    return filename


def generate_note_pdf(note, invoice=None) -> str:
    """Generate GST-compliant Credit Note or Debit Note PDF."""
    os.makedirs("reports", exist_ok=True)
    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in note.note_number)
    filename = f"reports/note_{safe_num}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pdf"

    font_reg, font_bold, curr = _configure_fonts()
    settings = get_business_settings()
    accent = colors.HexColor(settings.pdf_theme_color or "#1E40AF")
    title_label = "CREDIT NOTE" if note.note_type == "C" else "DEBIT NOTE"

    doc = SimpleDocTemplate(filename, pagesize=A4, rightMargin=28, leftMargin=28, topMargin=24, bottomMargin=24)
    story = []

    logo_path = get_logo_path(settings.logo_url)
    if logo_path:
        try:
            logo_img = Image(logo_path, width=64 * mm, height=14 * mm, kind="proportional")
            logo_img.hAlign = "LEFT"
            story.append(logo_img)
            story.append(Spacer(1, 6))
        except Exception:
            pass

    header_table = Table(
        [
            [settings.business_name or "Business", f"{title_label}: {note.note_number}"],
            [_wrap_text(settings.address, font_reg, 8.5, 10.5), f"Note Date: {note.note_date.strftime('%d/%m/%Y') if note.note_date else ''}"],
            [", ".join(filter(None, [settings.city, settings.state])), f"Ref Invoice: {note.invoice_number or 'N/A'}"],
            [f"GSTIN: {settings.gstin}" if settings.gstin else "", f"Orig. Inv Date: {invoice.invoice_date.strftime('%d/%m/%Y') if (invoice and invoice.invoice_date) else 'N/A'}"],
        ],
        colWidths=[105 * mm, 80 * mm],
    )
    header_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTSIZE", (0, 0), (0, 0), 16),
        ("FONTSIZE", (1, 0), (1, 0), 12),
        ("FONTSIZE", (0, 1), (-1, -1), 8.5),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("TEXTCOLOR", (0, 0), (0, 0), accent),
        ("LINEBELOW", (0, -1), (-1, -1), 1.5, colors.black),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 10))

    pos_display = _resolve_pos_display(note.customer_gstin, note.place_of_supply, settings.state, settings.state_code)
    party_table = Table(
        [
            ["Issued To:", "GST Details:"],
            [_wrap_text(note.customer_name or "N/A", font_reg, 9, 11), f"Place of Supply: {pos_display}"],
            [f"GSTIN: {note.customer_gstin or 'Unregistered'}", f"Supply Type: {'Interstate' if note.is_interstate else 'Intrastate'}"],
            [_wrap_text(f"Reason: {note.reason or 'Adjustment / Sales Return'}", font_reg, 9, 11), f"Status: {note.status}"],
        ],
        colWidths=[95 * mm, 90 * mm],
    )
    party_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 0), (-1, 0), 1, colors.black),
        ("LINEBELOW", (0, -1), (-1, -1), 1, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(party_table)
    story.append(Spacer(1, 12))

    desc_para = _wrap_text(note.reason or f"{title_label} against {note.invoice_number}", font_reg, 9, 11)
    if note.is_interstate:
        tax_headers = ["Description", "Taxable Value", "IGST %", "IGST Amt", "Total Note Value"]
        tax_row = [
            desc_para,
            f"{curr}{float(note.taxable_value or 0.0):.2f}",
            f"{float(note.gst_rate or 0.0):g}%",
            f"{curr}{float(note.igst_amount or 0.0):.2f}",
            f"{curr}{float(note.total_amount or 0.0):.2f}",
        ]
        widths = [70 * mm, 32 * mm, 20 * mm, 28 * mm, 35 * mm]
    else:
        half_rate = float(note.gst_rate or 0.0) / 2.0
        tax_headers = ["Description", "Taxable Value", f"CGST ({half_rate:g}%)", f"SGST ({half_rate:g}%)", "Total Note Value"]
        tax_row = [
            desc_para,
            f"{curr}{float(note.taxable_value or 0.0):.2f}",
            f"{curr}{float(note.cgst_amount or 0.0):.2f}",
            f"{curr}{float(note.sgst_amount or 0.0):.2f}",
            f"{curr}{float(note.total_amount or 0.0):.2f}",
        ]
        widths = [65 * mm, 32 * mm, 26 * mm, 26 * mm, 36 * mm]

    details_table = Table([tax_headers, tax_row], colWidths=widths)
    details_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), accent),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTNAME", (0, 1), (-1, -1), font_reg),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("ALIGN", (1, 1), (-1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(details_table)
    story.append(Spacer(1, 12))

    words_table = Table(
        [["Amount in Words:", _wrap_text(number_to_words_indian(float(note.total_amount or 0.0)), font_reg, 9, 11)]],
        colWidths=[35 * mm, 150 * mm],
    )
    words_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (0, 0), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("LINEABOVE", (0, 0), (-1, -1), 1, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.append(words_table)
    story.append(Spacer(1, 24))

    sig_table = Table([["", f"For {settings.business_name or 'Authorised Signatory'}"], ["", "Authorised Signatory"]], colWidths=[125 * mm, 60 * mm])
    sig_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 9),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("TOPPADDING", (1, 1), (1, 1), 18),
    ]))
    story.append(sig_table)

    doc.build(story)
    return filename


def generate_thermal_receipt_pdf(invoice, items) -> str:
    """Generate clean 80mm thermal POS receipt PDF (no QR code embedded)."""
    os.makedirs("reports", exist_ok=True)
    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in invoice.invoice_number)
    filename = f"reports/thermal_{safe_num}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pdf"

    font_reg, font_bold, curr = _configure_fonts()
    settings = get_business_settings()
    is_quotation = (getattr(invoice, "doc_type", "INVOICE") or "INVOICE").upper() == "QUOTATION"

    item_count = max(1, len(items or []))
    page_height = (150 + item_count * 15) * mm

    doc = SimpleDocTemplate(
        filename,
        pagesize=(80 * mm, page_height),
        rightMargin=3 * mm,
        leftMargin=3 * mm,
        topMargin=4 * mm,
        bottomMargin=4 * mm,
    )

    story = []
    usable_w = 74 * mm

    loc_line = ", ".join(filter(None, [settings.address, settings.city]))
    meta_line = " | ".join(filter(None, [
        f"Ph: {settings.phone}" if settings.phone else "",
        f"GSTIN: {settings.gstin}" if settings.gstin else "",
    ]))

    header_rows = [[settings.business_name or "Scratch Computers"]]
    if loc_line:
        header_rows.append([_wrap_text(loc_line, font_reg, 7.2, 8.5)])
    if meta_line:
        header_rows.append([meta_line])
    header_rows.extend([
        ["----------------------------------------"],
        [f"{'Quote' if is_quotation else 'Bill'}: {invoice.invoice_number}  Dt: {invoice.invoice_date.strftime('%d/%m/%y') if invoice.invoice_date else ''}"],
        [f"Cust: {invoice.customer_name or 'Walk-in'}"],
    ])

    header = Table(header_rows, colWidths=[usable_w])
    header.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (0, 0), font_bold),
        ("FONTSIZE", (0, 0), (0, 0), 11),
        ("FONTSIZE", (0, 1), (-1, -1), 7.5),
        ("ALIGN", (0, 0), (0, -3), "CENTER"),
        ("TOPPADDING", (0, 0), (-1, -1), 1),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
    ]))
    story.append(header)
    story.append(Spacer(1, 3))

    rows = [["Item", "Qty", "Rate", "Amt"]]
    for item in items or []:
        rows.append([
            _wrap_item_cell(item, font_reg, 7.0, 8.5),
            f"{float(item.quantity or 0):g}",
            f"{float(item.selling_price or 0):.0f}",
            f"{float(item.total_amount or 0):.2f}",
        ])

    item_table = Table(rows, colWidths=[32 * mm, 10 * mm, 14 * mm, 18 * mm])
    item_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTNAME", (0, 1), (-1, -1), font_reg),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 0), (-1, 0), 0.7, colors.black),
        ("LINEBELOW", (0, 0), (-1, 0), 0.7, colors.black),
        ("LINEBELOW", (0, -1), (-1, -1), 0.7, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    story.append(item_table)
    story.append(Spacer(1, 3))

    totals_rows = [["Taxable", f"{curr}{float(invoice.subtotal_selling or 0):.2f}"]]
    if invoice.is_interstate:
        totals_rows.append(["IGST", f"{curr}{float(invoice.total_igst or 0):.2f}"])
    else:
        totals_rows.append(["CGST", f"{curr}{float(invoice.total_cgst or 0):.2f}"])
        totals_rows.append(["SGST", f"{curr}{float(invoice.total_sgst or 0):.2f}"])
    if float(invoice.discount_amount or 0) > 0:
        totals_rows.append(["Discount", f"-{curr}{float(invoice.discount_amount):.2f}"])
    totals_rows.append(["GRAND TOTAL", f"{curr}{float(invoice.grand_total or 0):.2f}"])
    if not is_quotation:
        totals_rows.append(["Paid / Due", f"{curr}{float(invoice.paid_amount or 0):.2f} / {curr}{float(invoice.outstanding_amount or 0):.2f}"])

    tot_table = Table(totals_rows, colWidths=[38 * mm, 36 * mm])
    tot_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, -2 if not is_quotation else -1), (-1, -2 if not is_quotation else -1), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("LINEABOVE", (0, -2 if not is_quotation else -1), (-1, -2 if not is_quotation else -1), 0.7, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    story.append(tot_table)
    story.append(Spacer(1, 5))

    footer = Table(
        [[settings.tagline or "Thank You For Your Business!"]],
        colWidths=[usable_w],
    )
    footer.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 7.5),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("LINEABOVE", (0, 0), (-1, -1), 0.5, colors.grey),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(footer)

    doc.build(story)
    return filename


def generate_customer_statement_pdf(customer, invoices) -> str:
    """Generate a clean Customer Ledger / Account Statement PDF across all active invoices."""
    os.makedirs("reports", exist_ok=True)
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (customer.name or "Customer"))
    filename = f"reports/statement_{safe_name}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pdf"

    font_reg, font_bold, curr = _configure_fonts()
    settings = get_business_settings()
    accent = colors.HexColor(settings.pdf_theme_color or "#1E40AF")

    doc = SimpleDocTemplate(filename, pagesize=A4, rightMargin=28, leftMargin=28, topMargin=24, bottomMargin=24)
    story = []

    logo_path = get_logo_path(settings.logo_url)
    if logo_path:
        try:
            logo_img = Image(logo_path, width=64 * mm, height=14 * mm, kind="proportional")
            logo_img.hAlign = "LEFT"
            story.append(logo_img)
            story.append(Spacer(1, 6))
        except Exception:
            pass

    header_table = Table(
        [
            [settings.business_name or "Scratch Computers", "CUSTOMER ACCOUNT STATEMENT"],
            [_wrap_text(settings.address, font_reg, 8.5, 10.5), f"Generated: {datetime.now().strftime('%d/%m/%Y')}"],
            [", ".join(filter(None, [settings.city, settings.state])), f"GSTIN: {settings.gstin}" if settings.gstin else ""],
        ],
        colWidths=[105 * mm, 80 * mm],
    )
    header_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTSIZE", (0, 0), (0, 0), 16),
        ("FONTSIZE", (1, 0), (1, 0), 11),
        ("FONTSIZE", (0, 1), (-1, -1), 8.5),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("TEXTCOLOR", (0, 0), (0, 0), accent),
        ("LINEBELOW", (0, -1), (-1, -1), 1.5, colors.black),
        ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 10))

    total_billed = sum(float(i.grand_total or 0.0) for i in invoices)
    total_paid = sum(float(i.paid_amount or 0.0) for i in invoices)
    net_balance = sum(float(i.outstanding_amount or 0.0) for i in invoices)

    cust_table = Table(
        [
            ["Customer Details:", "Account Summary:"],
            [_wrap_text(customer.name or "N/A", font_reg, 9, 11), f"Total Invoices: {len(invoices)}"],
            [f"Mobile: {customer.mobile or 'N/A'} | Email: {customer.email or 'N/A'}", f"Total Billed: {curr}{total_billed:,.2f}"],
            [_wrap_text(", ".join(filter(None, [customer.address, customer.city, customer.state, customer.pincode])) or "N/A", font_reg, 8.5, 10.5), f"Total Paid: {curr}{total_paid:,.2f}"],
            [f"GSTIN: {customer.gstin or 'Unregistered'}", f"Net Balance Due: {curr}{net_balance:,.2f}"],
        ],
        colWidths=[105 * mm, 80 * mm],
    )
    cust_table.setStyle(TableStyle([
        ("FONTNAME", (0, 0), (-1, -1), font_reg),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTNAME", (1, 4), (1, 4), font_bold),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 0), (-1, 0), 1, colors.black),
        ("LINEBELOW", (0, -1), (-1, -1), 1, colors.black),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]))
    story.append(cust_table)
    story.append(Spacer(1, 10))

    rows = [["#", "Date", "Invoice No.", "Status", "Billed", "Paid", "Balance Due"]]
    for idx, inv in enumerate(invoices, 1):
        rows.append([
            str(idx),
            inv.invoice_date.strftime("%d/%m/%Y") if inv.invoice_date else "",
            inv.invoice_number,
            inv.status,
            f"{curr}{float(inv.grand_total or 0.0):,.2f}",
            f"{curr}{float(inv.paid_amount or 0.0):,.2f}",
            f"{curr}{float(inv.outstanding_amount or 0.0):,.2f}",
        ])

    rows.append(["", "", "", "TOTAL", f"{curr}{total_billed:,.2f}", f"{curr}{total_paid:,.2f}", f"{curr}{net_balance:,.2f}"])

    ledger = Table(rows, colWidths=[10 * mm, 24 * mm, 36 * mm, 28 * mm, 29 * mm, 29 * mm, 29 * mm], repeatRows=1)
    ledger.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), accent),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
        ("FONTNAME", (0, 0), (-1, 0), font_bold),
        ("FONTNAME", (0, 1), (-1, -2), font_reg),
        ("FONTNAME", (0, -1), (-1, -1), font_bold),
        ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#F3F4F6")),
        ("FONTSIZE", (0, 0), (-1, -1), 8.5),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (4, 0), (-1, -1), "RIGHT"),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(ledger)

    doc.build(story)
    return filename


def generate_sales_summary_pdf(data) -> str:
    """Generate sales summary PDF."""
    os.makedirs("reports", exist_ok=True)
    filename = f"reports/sales_summary_{datetime.now().strftime('%Y%m%d_%H%M%S')}.pdf"
    font_reg, font_bold, curr = _configure_fonts()

    doc = SimpleDocTemplate(filename, pagesize=A4)
    styles = getSampleStyleSheet()
    story = []

    story.append(Paragraph("Sales Summary Report", styles["Title"]))
    story.append(Spacer(1, 10))
    story.append(Paragraph(f"Generated on: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}", styles["Normal"]))
    story.append(Spacer(1, 12))

    summary = [
        ["Total Sales", f"{curr}{data['total_sales']:.2f}"],
        ["Total Profit", f"{curr}{data['total_profit']:.2f}"],
        ["Number of Invoices", str(data["count"])],
    ]

    table = Table(summary, colWidths=[80 * mm, 60 * mm])
    table.setStyle(TableStyle([
        ("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
        ("FONTNAME", (0, 0), (0, -1), font_bold),
        ("FONTNAME", (1, 0), (1, -1), font_reg),
        ("ALIGN", (1, 0), (1, -1), "RIGHT"),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(table)

    doc.build(story)
    return filename