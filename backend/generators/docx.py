import os
from datetime import datetime
from typing import Tuple

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from generators.pdf import (
    _resolve_pos_display,
    get_business_settings,
    get_logo_path,
    number_to_words_indian,
)


def _hex_to_rgb(hex_color: str) -> Tuple[int, int, int]:
    cleaned = (hex_color or "").strip().lstrip("#")
    if len(cleaned) == 6:
        try:
            return int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16)
        except ValueError:
            pass
    return 30, 64, 175


def _shade_cell(cell, hex_fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill.lstrip("#"))
    tc_pr.append(shd)


def _set_cell_text(
    cell,
    text: str,
    bold: bool = False,
    size: int = 9,
    align=WD_ALIGN_PARAGRAPH.LEFT,
    color: RGBColor = RGBColor(17, 24, 39),
) -> None:
    cell.text = ""
    p = cell.paragraphs[0]
    p.alignment = align
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(2)
    run = p.add_run(str(text or ""))
    run.font.name = "Calibri"
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color


def generate_invoice_docx(invoice, items) -> str:
    """Generate customer-facing Tax Invoice or Quotation DOCX (excludes internal cost/profit fields)."""
    os.makedirs("reports", exist_ok=True)
    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in invoice.invoice_number)
    is_quotation = (getattr(invoice, "doc_type", "INVOICE") or "INVOICE").upper() == "QUOTATION"
    prefix_name = "quotation" if is_quotation else "invoice"
    filename = f"reports/{prefix_name}_{safe_num}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.docx"

    curr = "\u20b9"
    settings = get_business_settings()
    r, g, b = _hex_to_rgb(getattr(settings, "pdf_theme_color", "#1E40AF"))
    accent_rgb = RGBColor(r, g, b)
    accent_hex = f"{r:02X}{g:02X}{b:02X}"

    doc = Document()
    for section in doc.sections:
        section.top_margin = Mm(12)
        section.bottom_margin = Mm(12)
        section.left_margin = Mm(14)
        section.right_margin = Mm(14)

    # Logo banner
    logo_path = get_logo_path(getattr(settings, "logo_url", ""))
    if logo_path:
        try:
            logo_p = doc.add_paragraph()
            logo_p.paragraph_format.space_after = Pt(4)
            logo_p.add_run().add_picture(logo_path, width=Mm(58))
        except Exception:
            pass

    # Business & Document Header
    header_table = doc.add_table(rows=5, cols=2)
    header_table.alignment = WD_TABLE_ALIGNMENT.CENTER
    header_table.style = "Table Grid"

    inv_date_str = invoice.invoice_date.strftime("%d/%m/%Y") if invoice.invoice_date else ""
    due_date_str = invoice.due_date.strftime("%d/%m/%Y") if invoice.due_date else "On Receipt"
    doc_label = f"QUOTATION / ESTIMATE: {invoice.invoice_number}" if is_quotation else f"TAX INVOICE: {invoice.invoice_number}"
    biz_title = settings.business_name or "Scratch Computers"
    city_state = ", ".join(filter(None, [settings.city, settings.state, settings.pincode]))
    pan_state = " | ".join(filter(None, [
        f"State Code: {settings.state_code}" if settings.state_code else "",
        f"PAN: {settings.pan}" if settings.pan else "",
    ]))

    header_rows = [
        (biz_title, doc_label, True, 14, 11, accent_rgb),
        (settings.address or "", f"Date: {inv_date_str}", False, 9, 9, RGBColor(55, 65, 81)),
        (city_state, f"{'Valid Until' if is_quotation else 'Due Date'}: {due_date_str}", False, 9, 9, RGBColor(55, 65, 81)),
        (f"Phone: {settings.phone}" if settings.phone else "", f"GSTIN: {settings.gstin}" if settings.gstin else "", False, 9, 9, RGBColor(55, 65, 81)),
        (f"Email: {settings.email}" if settings.email else "", pan_state, False, 9, 9, RGBColor(55, 65, 81)),
    ]

    for idx, (left_txt, right_txt, is_bold, l_size, r_size, l_color) in enumerate(header_rows):
        _set_cell_text(header_table.rows[idx].cells[0], left_txt, bold=is_bold, size=l_size, color=l_color)
        _set_cell_text(
            header_table.rows[idx].cells[1],
            right_txt,
            bold=is_bold,
            size=r_size,
            align=WD_ALIGN_PARAGRAPH.RIGHT,
        )

    spacer1 = doc.add_paragraph()
    spacer1.paragraph_format.space_after = Pt(4)

    # Bill To & Supply Details
    place_of_supply = _resolve_pos_display(
        invoice.customer_gstin,
        invoice.place_of_supply or invoice.customer_state,
        settings.state,
        settings.state_code,
    )
    reverse_charge = "Y" if getattr(invoice, "reverse_charge", False) else "N"
    city_state_pin = ", ".join(
        part for part in [invoice.customer_city, invoice.customer_state, getattr(invoice, "customer_pincode", None)] if part
    )

    cust_table = doc.add_table(rows=5, cols=2)
    cust_table.alignment = WD_TABLE_ALIGNMENT.CENTER
    cust_table.style = "Table Grid"

    _set_cell_text(cust_table.rows[0].cells[0], "Estimate For:" if is_quotation else "Bill To:", bold=True, size=9)
    _set_cell_text(cust_table.rows[0].cells[1], "Supply Details:", bold=True, size=9)
    _shade_cell(cust_table.rows[0].cells[0], "F3F4F6")
    _shade_cell(cust_table.rows[0].cells[1], "F3F4F6")

    cust_rows = [
        (invoice.customer_name or "N/A", f"Place of Supply: {place_of_supply}"),
        (invoice.customer_address or "N/A", "Document: Estimate / Quote" if is_quotation else f"Reverse Charge: {reverse_charge}"),
        (city_state_pin or "N/A", f"Supply Type: {'Interstate (IGST)' if invoice.is_interstate else 'Intrastate (CGST + SGST)'}"),
        (f"GSTIN: {invoice.customer_gstin or 'Unregistered'}", f"Mobile: {invoice.customer_mobile or 'N/A'}"),
    ]
    for idx, (left_txt, right_txt) in enumerate(cust_rows, start=1):
        _set_cell_text(cust_table.rows[idx].cells[0], left_txt, size=9)
        _set_cell_text(cust_table.rows[idx].cells[1], right_txt, size=9)

    spacer2 = doc.add_paragraph()
    spacer2.paragraph_format.space_after = Pt(4)

    # Line Items Table
    is_interstate = bool(invoice.is_interstate)
    if items:
        if is_interstate:
            headers = ["#", "Item / Serial & Warranty", "HSN/SAC", "Qty", "Unit", "Rate", "Taxable", "IGST", "Total"]
        else:
            headers = ["#", "Item / Serial & Warranty", "HSN/SAC", "Qty", "Unit", "Rate", "Taxable", "CGST", "SGST", "Total"]

        items_table = doc.add_table(rows=1, cols=len(headers))
        items_table.alignment = WD_TABLE_ALIGNMENT.CENTER
        items_table.style = "Table Grid"

        hdr_cells = items_table.rows[0].cells
        for col_idx, title_txt in enumerate(headers):
            _shade_cell(hdr_cells[col_idx], accent_hex)
            _set_cell_text(
                hdr_cells[col_idx],
                title_txt,
                bold=True,
                size=8,
                align=WD_ALIGN_PARAGRAPH.CENTER,
                color=RGBColor(255, 255, 255),
            )

        for idx, item in enumerate(items, start=1):
            row_cells = items_table.add_row().cells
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

            serial = (getattr(item, "serial_number", None) or "").strip()
            warranty = int(getattr(item, "warranty_months", 0) or 0)
            meta_parts = []
            if serial:
                meta_parts.append(f"S/N: {serial}")
            if warranty > 0:
                meta_parts.append(f"Warranty: {warranty}M")
            desc_text = item.item_name if not meta_parts else f"{item.item_name}\n{' | '.join(meta_parts)}"

            _set_cell_text(row_cells[0], str(idx), size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
            _set_cell_text(row_cells[1], desc_text, size=8)
            _set_cell_text(row_cells[2], item.hsn_sac or "-", size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
            _set_cell_text(row_cells[3], f"{qty:g}", size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
            _set_cell_text(row_cells[4], (item.unit or "PCS").upper(), size=8, align=WD_ALIGN_PARAGRAPH.CENTER)
            _set_cell_text(row_cells[5], f"{curr}{rate:.2f}", size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)
            _set_cell_text(row_cells[6], f"{curr}{taxable:.2f}", size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)

            if is_interstate:
                _set_cell_text(row_cells[7], f"{igst_rate:g}% {curr}{igst_amt:.2f}", size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)
                _set_cell_text(row_cells[8], f"{curr}{total:.2f}", bold=True, size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)
            else:
                _set_cell_text(row_cells[7], f"{cgst_rate:g}% {curr}{cgst_amt:.2f}", size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)
                _set_cell_text(row_cells[8], f"{sgst_rate:g}% {curr}{sgst_amt:.2f}", size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)
                _set_cell_text(row_cells[9], f"{curr}{total:.2f}", bold=True, size=8, align=WD_ALIGN_PARAGRAPH.RIGHT)

    spacer3 = doc.add_paragraph()
    spacer3.paragraph_format.space_after = Pt(4)

    # Tax Summary Table
    summary_rows = [("Taxable Value", f"{curr}{float(invoice.subtotal_selling or 0.0):.2f}")]
    if is_interstate:
        summary_rows.append(("IGST", f"{curr}{float(invoice.total_igst or 0.0):.2f}"))
    else:
        summary_rows.append(("CGST", f"{curr}{float(invoice.total_cgst or 0.0):.2f}"))
        summary_rows.append(("SGST", f"{curr}{float(invoice.total_sgst or 0.0):.2f}"))
    summary_rows.append(("Total Tax", f"{curr}{float(invoice.total_tax or 0.0):.2f}"))

    if float(invoice.discount_amount or 0.0) > 0:
        summary_rows.append(("Discount", f"(-) {curr}{float(invoice.discount_amount):.2f}"))
    if float(getattr(invoice, "round_off", 0.0) or 0.0) != 0:
        summary_rows.append(("Round Off", f"{curr}{float(invoice.round_off):+.2f}"))

    total_label = "ESTIMATED TOTAL" if is_quotation else "GRAND TOTAL"
    summary_rows.append((total_label, f"{curr}{float(invoice.grand_total or 0.0):.2f}"))
    if not is_quotation:
        summary_rows.append(("Paid / Balance Due", f"{curr}{float(invoice.paid_amount or 0.0):.2f} / {curr}{float(invoice.outstanding_amount or 0.0):.2f}"))

    summary_table = doc.add_table(rows=len(summary_rows), cols=2)
    summary_table.alignment = WD_TABLE_ALIGNMENT.RIGHT
    summary_table.style = "Table Grid"
    for idx, (label, val) in enumerate(summary_rows):
        is_grand = label == total_label
        if is_grand:
            _shade_cell(summary_table.rows[idx].cells[0], "F3F4F6")
            _shade_cell(summary_table.rows[idx].cells[1], "F3F4F6")
        _set_cell_text(
            summary_table.rows[idx].cells[0],
            label,
            bold=is_grand,
            size=10 if is_grand else 9,
            align=WD_ALIGN_PARAGRAPH.RIGHT,
        )
        _set_cell_text(
            summary_table.rows[idx].cells[1],
            val,
            bold=is_grand,
            size=10 if is_grand else 9,
            align=WD_ALIGN_PARAGRAPH.RIGHT,
        )

    words_p = doc.add_paragraph()
    words_p.paragraph_format.space_before = Pt(6)
    words_p.paragraph_format.space_after = Pt(6)
    w_lbl = words_p.add_run("Amount in Words: ")
    w_lbl.bold = True
    w_lbl.font.size = Pt(9)
    w_val = words_p.add_run(number_to_words_indian(float(invoice.grand_total or 0.0)))
    w_val.font.size = Pt(9)

    # Bank Details (only if configured)
    has_bank = any([settings.bank_name, settings.bank_account_number, settings.bank_ifsc, getattr(settings, "upi_id", "")])
    if has_bank:
        row_count = 4 if getattr(settings, "upi_id", "") else 3
        bank_table = doc.add_table(rows=row_count, cols=2)
        bank_table.alignment = WD_TABLE_ALIGNMENT.CENTER
        bank_table.style = "Table Grid"
        _set_cell_text(bank_table.rows[0].cells[0], "Bank Details:", bold=True, size=9)
        _set_cell_text(bank_table.rows[0].cells[1], f"Status: {invoice.status}", bold=True, size=9, align=WD_ALIGN_PARAGRAPH.RIGHT)
        _shade_cell(bank_table.rows[0].cells[0], "F3F4F6")
        _shade_cell(bank_table.rows[0].cells[1], "F3F4F6")

        bank_branch = f" ({settings.bank_branch})" if settings.bank_branch else ""
        _set_cell_text(bank_table.rows[1].cells[0], f"Bank: {settings.bank_name}{bank_branch}" if settings.bank_name else "", size=9)
        _set_cell_text(bank_table.rows[1].cells[1], f"A/c Name: {settings.bank_account_name}" if settings.bank_account_name else "", size=9)
        _set_cell_text(bank_table.rows[2].cells[0], f"A/c No: {settings.bank_account_number}" if settings.bank_account_number else "", size=9)
        _set_cell_text(bank_table.rows[2].cells[1], f"IFSC: {settings.bank_ifsc} ({settings.bank_account_type})" if settings.bank_ifsc else "", size=9)
        if getattr(settings, "upi_id", ""):
            _set_cell_text(bank_table.rows[3].cells[0], f"UPI ID: {settings.upi_id}", bold=True, size=9)
            _set_cell_text(bank_table.rows[3].cells[1], "", size=9)

    if invoice.terms_and_conditions:
        t_head = doc.add_paragraph()
        t_head.paragraph_format.space_before = Pt(8)
        t_head.paragraph_format.space_after = Pt(2)
        tr = t_head.add_run("Terms and Conditions:")
        tr.bold = True
        tr.font.size = Pt(9)

        t_body = doc.add_paragraph(invoice.terms_and_conditions)
        for run in t_body.runs:
            run.font.size = Pt(8.5)

    doc.save(filename)
    return filename