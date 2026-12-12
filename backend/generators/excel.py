import os
from datetime import datetime
from typing import Any, Dict, List, Optional
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import or_


def _auto_fit_columns(ws) -> None:
    for col in ws.columns:
        max_len = 0
        col_letter = get_column_letter(col[0].column)
        for cell in col:
            val = str(cell.value or "")
            if len(val) > max_len:
                max_len = len(val)
        ws.column_dimensions[col_letter].width = min(max(max_len + 4, 12), 42)


def _style_header_row(ws, row_idx: int, headers: List[str], fill_hex: str) -> None:
    fill = PatternFill(start_color=fill_hex, end_color=fill_hex, fill_type="solid")
    for col, header in enumerate(headers, 1):
        cell = ws.cell(row=row_idx, column=col, value=header)
        cell.font = Font(bold=True)
        cell.fill = fill
        cell.alignment = Alignment(horizontal="center")


def generate_sales_excel(start_date: Optional[datetime] = None, end_date: Optional[datetime] = None, db=None) -> str:
    """Generate sales Excel report (Tax Invoices only, excludes Quotations)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Sales Report"

    headers = [
        "Invoice Number", "Date", "Customer", "Subtotal", "CGST",
        "SGST", "IGST", "Total Tax", "Grand Total", "Paid",
        "Outstanding", "Status",
    ]

    ws.cell(row=1, column=1, value="Sales Report").font = Font(size=16, bold=True)
    ws.cell(row=2, column=1, value=f"Generated: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}")

    start_row = 4
    _style_header_row(ws, start_row, headers, "D9E1F2")

    if db:
        from models import Invoice

        query = db.query(Invoice).filter(
            or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None)),
            Invoice.status.in_(["Finalized", "Paid", "Partially Paid", "Overdue"]),
        )
        if start_date:
            query = query.filter(Invoice.invoice_date >= start_date)
        if end_date:
            query = query.filter(Invoice.invoice_date <= end_date)

        for row_idx, inv in enumerate(query.all(), start_row + 1):
            ws.cell(row=row_idx, column=1, value=inv.invoice_number)
            ws.cell(row=row_idx, column=2, value=inv.invoice_date.strftime("%d/%m/%Y") if inv.invoice_date else "")
            ws.cell(row=row_idx, column=3, value=inv.customer_name)
            ws.cell(row=row_idx, column=4, value=float(inv.subtotal_selling or 0))
            ws.cell(row=row_idx, column=5, value=float(inv.total_cgst or 0))
            ws.cell(row=row_idx, column=6, value=float(inv.total_sgst or 0))
            ws.cell(row=row_idx, column=7, value=float(inv.total_igst or 0))
            ws.cell(row=row_idx, column=8, value=float(inv.total_tax or 0))
            ws.cell(row=row_idx, column=9, value=float(inv.grand_total or 0))
            ws.cell(row=row_idx, column=10, value=float(inv.paid_amount or 0))
            ws.cell(row=row_idx, column=11, value=float(inv.outstanding_amount or 0))
            ws.cell(row=row_idx, column=12, value=inv.status)

    _auto_fit_columns(ws)
    os.makedirs("reports", exist_ok=True)
    filename = f"reports/sales_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename


def generate_purchase_excel(start_date: Optional[datetime] = None, end_date: Optional[datetime] = None, db=None) -> str:
    """Generate purchase Excel report."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Purchases"

    headers = [
        "Purchase No", "Date", "Vendor", "Vendor GSTIN", "Invoice Ref", "Vendor Invoice Date",
        "HSN/SAC", "Taxable Value", "GST %", "CGST", "SGST", "IGST", "Total Amount",
        "ITC Type", "ITC Eligible", "Payment Status",
    ]

    ws.cell(row=1, column=1, value="Purchase Report").font = Font(size=16, bold=True)
    ws.cell(row=2, column=1, value=f"Generated: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}")

    start_row = 4
    _style_header_row(ws, start_row, headers, "D9EAD3")

    if db:
        from models import Purchase

        query = db.query(Purchase)
        if start_date:
            query = query.filter(Purchase.purchase_date >= start_date)
        if end_date:
            query = query.filter(Purchase.purchase_date <= end_date)

        for row_idx, p in enumerate(query.all(), start_row + 1):
            ws.cell(row=row_idx, column=1, value=p.purchase_number)
            ws.cell(row=row_idx, column=2, value=p.purchase_date.strftime("%d/%m/%Y") if p.purchase_date else "")
            ws.cell(row=row_idx, column=3, value=p.vendor_name)
            ws.cell(row=row_idx, column=4, value=p.vendor_gstin or "")
            ws.cell(row=row_idx, column=5, value=p.invoice_ref_number or "")
            ws.cell(row=row_idx, column=6, value=p.vendor_invoice_date.strftime("%d/%m/%Y") if p.vendor_invoice_date else "")
            ws.cell(row=row_idx, column=7, value=p.hsn_sac or "")
            ws.cell(row=row_idx, column=8, value=float(p.taxable_value or 0))
            ws.cell(row=row_idx, column=9, value=float(p.gst_rate or 18))
            ws.cell(row=row_idx, column=10, value=float(p.cgst_amount or 0))
            ws.cell(row=row_idx, column=11, value=float(p.sgst_amount or 0))
            ws.cell(row=row_idx, column=12, value=float(p.igst_amount or 0))
            ws.cell(row=row_idx, column=13, value=float(p.total_amount or 0))
            ws.cell(row=row_idx, column=14, value=getattr(p, "itc_type", None) or "Eligible")
            ws.cell(row=row_idx, column=15, value="Yes" if p.itc_eligible else "No")
            ws.cell(row=row_idx, column=16, value=p.payment_status)

    _auto_fit_columns(ws)
    os.makedirs("reports", exist_ok=True)
    filename = f"reports/purchases_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename


def generate_expense_excel(start_date: Optional[datetime] = None, end_date: Optional[datetime] = None, db=None) -> str:
    """Generate expense Excel report."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Expenses"

    headers = ["Expense No", "Date", "Category", "Amount", "Payment Mode", "Vendor/Payee"]

    ws.cell(row=1, column=1, value="Expense Report").font = Font(size=16, bold=True)
    ws.cell(row=2, column=1, value=f"Generated: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}")

    start_row = 4
    _style_header_row(ws, start_row, headers, "FCE4D6")

    if db:
        from models import Expense

        query = db.query(Expense)
        if start_date:
            query = query.filter(Expense.expense_date >= start_date)
        if end_date:
            query = query.filter(Expense.expense_date <= end_date)

        for row_idx, e in enumerate(query.all(), start_row + 1):
            ws.cell(row=row_idx, column=1, value=e.expense_number)
            ws.cell(row=row_idx, column=2, value=e.expense_date.strftime("%d/%m/%Y") if e.expense_date else "")
            ws.cell(row=row_idx, column=3, value=e.category)
            ws.cell(row=row_idx, column=4, value=float(e.amount or 0))
            ws.cell(row=row_idx, column=5, value=e.payment_mode)
            ws.cell(row=row_idx, column=6, value=e.vendor_payee or "")

    _auto_fit_columns(ws)
    os.makedirs("reports", exist_ok=True)
    filename = f"reports/expenses_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename


def generate_gst_excel(start_date: Optional[datetime] = None, end_date: Optional[datetime] = None, db=None) -> str:
    """Generate multi-sheet GST Excel report (Tax Invoices only, excludes Quotations)."""
    from sqlalchemy.orm import joinedload
    from models import CreditDebitNote, Invoice, Purchase

    wb = Workbook()

    invoices = []
    purchases = []
    notes = []
    if db:
        inv_query = (
            db.query(Invoice)
            .options(joinedload(Invoice.items))
            .filter(
                or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None)),
                Invoice.status.in_(["Finalized", "Paid", "Partially Paid", "Overdue", "Cancelled"]),
            )
        )
        if start_date:
            inv_query = inv_query.filter(Invoice.invoice_date >= start_date)
        if end_date:
            inv_query = inv_query.filter(Invoice.invoice_date <= end_date)
        invoices = inv_query.all()

        pur_query = db.query(Purchase)
        if start_date:
            pur_query = pur_query.filter(Purchase.purchase_date >= start_date)
        if end_date:
            pur_query = pur_query.filter(Purchase.purchase_date <= end_date)
        purchases = pur_query.all()

        note_query = db.query(CreditDebitNote).filter(CreditDebitNote.status != "Cancelled")
        if start_date:
            note_query = note_query.filter(CreditDebitNote.note_date >= start_date)
        if end_date:
            note_query = note_query.filter(CreditDebitNote.note_date <= end_date)
        notes = note_query.all()

    active_invoices = [i for i in invoices if i.status != "Cancelled"]

    # 1. Tax_Summary
    ws_summary = wb.active
    ws_summary.title = "Tax_Summary"
    ws_summary.cell(row=1, column=1, value="GST Tax Summary").font = Font(size=14, bold=True)
    _style_header_row(ws_summary, 4, ["Category", "Taxable Value", "CGST", "SGST", "IGST", "Total Tax"], "E8F4FD")

    out_taxable = sum(float(i.subtotal_selling or 0) for i in active_invoices)
    out_cgst = sum(float(i.total_cgst or 0) for i in active_invoices)
    out_sgst = sum(float(i.total_sgst or 0) for i in active_invoices)
    out_igst = sum(float(i.total_igst or 0) for i in active_invoices)

    for n in notes:
        sign = -1.0 if n.note_type == "C" else 1.0
        out_taxable += sign * float(n.taxable_value or 0)
        out_cgst += sign * float(n.cgst_amount or 0)
        out_sgst += sign * float(n.sgst_amount or 0)
        out_igst += sign * float(n.igst_amount or 0)

    eligible_purchases = [
        p for p in purchases
        if p.itc_eligible and (getattr(p, "itc_type", None) or "Eligible") != "Ineligible_17_5"
    ]
    itc_taxable = sum(float(p.taxable_value or 0) for p in eligible_purchases)
    itc_cgst = sum(float(p.cgst_amount or 0) for p in eligible_purchases)
    itc_sgst = sum(float(p.sgst_amount or 0) for p in eligible_purchases)
    itc_igst = sum(float(p.igst_amount or 0) for p in eligible_purchases)

    summary_rows = [
        ["Output Tax (Net of Credit/Debit Notes)", round(out_taxable, 2), round(out_cgst, 2), round(out_sgst, 2), round(out_igst, 2), round(out_cgst + out_sgst + out_igst, 2)],
        ["Eligible Input ITC (Purchases)", round(itc_taxable, 2), round(itc_cgst, 2), round(itc_sgst, 2), round(itc_igst, 2), round(itc_cgst + itc_sgst + itc_igst, 2)],
        ["Net GST Payable", "", round(max(0.0, out_cgst - itc_cgst), 2), round(max(0.0, out_sgst - itc_sgst), 2), round(max(0.0, out_igst - itc_igst), 2), round(max(0.0, out_cgst - itc_cgst) + max(0.0, out_sgst - itc_sgst) + max(0.0, out_igst - itc_igst), 2)],
    ]
    for row_idx, r in enumerate(summary_rows, 5):
        for col_idx, val in enumerate(r, 1):
            ws_summary.cell(row=row_idx, column=col_idx, value=val)

    # 2. B2B
    ws_b2b = wb.create_sheet("B2B")
    _style_header_row(ws_b2b, 1, ["Buyer GSTIN", "Buyer Name", "Invoice No", "Invoice Date", "POS", "Taxable", "CGST", "SGST", "IGST", "Invoice Value"], "E8F4FD")
    b2b_invoices = [i for i in active_invoices if (i.customer_gstin or "").strip()]
    for row_idx, inv in enumerate(b2b_invoices, 2):
        pos_code = (inv.customer_gstin or "")[:2] if inv.customer_gstin else "27"
        ws_b2b.cell(row=row_idx, column=1, value=inv.customer_gstin)
        ws_b2b.cell(row=row_idx, column=2, value=inv.customer_name)
        ws_b2b.cell(row=row_idx, column=3, value=inv.invoice_number)
        ws_b2b.cell(row=row_idx, column=4, value=inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "")
        ws_b2b.cell(row=row_idx, column=5, value=pos_code)
        ws_b2b.cell(row=row_idx, column=6, value=round(float(inv.subtotal_selling or 0), 2))
        ws_b2b.cell(row=row_idx, column=7, value=round(float(inv.total_cgst or 0), 2))
        ws_b2b.cell(row=row_idx, column=8, value=round(float(inv.total_sgst or 0), 2))
        ws_b2b.cell(row=row_idx, column=9, value=round(float(inv.total_igst or 0), 2))
        ws_b2b.cell(row=row_idx, column=10, value=round(float(inv.grand_total or 0), 2))

    # 3. B2CL
    ws_b2cl = wb.create_sheet("B2CL")
    _style_header_row(ws_b2cl, 1, ["Invoice No", "Invoice Date", "Customer", "State", "Taxable", "IGST", "Invoice Value"], "FDE9E1")
    b2cl_invoices = [i for i in active_invoices if not (i.customer_gstin or "").strip() and i.is_interstate and float(i.grand_total or 0) > 100000]
    for row_idx, inv in enumerate(b2cl_invoices, 2):
        ws_b2cl.cell(row=row_idx, column=1, value=inv.invoice_number)
        ws_b2cl.cell(row=row_idx, column=2, value=inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "")
        ws_b2cl.cell(row=row_idx, column=3, value=inv.customer_name)
        ws_b2cl.cell(row=row_idx, column=4, value=inv.place_of_supply or inv.customer_state)
        ws_b2cl.cell(row=row_idx, column=5, value=round(float(inv.subtotal_selling or 0), 2))
        ws_b2cl.cell(row=row_idx, column=6, value=round(float(inv.total_igst or 0), 2))
        ws_b2cl.cell(row=row_idx, column=7, value=round(float(inv.grand_total or 0), 2))

    # 4. B2CS
    ws_b2cs = wb.create_sheet("B2CS")
    _style_header_row(ws_b2cs, 1, ["Supply Type", "Place of Supply", "GST Rate", "Taxable", "CGST", "SGST", "IGST"], "FFF4CC")
    b2cs_map: Dict[Any, Dict[str, Any]] = {}
    for inv in active_invoices:
        if (inv.customer_gstin or "").strip():
            continue
        if inv.is_interstate and float(inv.grand_total or 0) > 100000:
            continue
        supply_type = "INTER" if inv.is_interstate else "INTRA"
        pos = inv.place_of_supply or inv.customer_state or "Maharashtra"
        for item in inv.items or []:
            rate = float(item.gst_rate or 0)
            key = (supply_type, pos, rate)
            b = b2cs_map.setdefault(key, {"taxable": 0.0, "cgst": 0.0, "sgst": 0.0, "igst": 0.0})
            b["taxable"] += float(item.amount or 0)
            if inv.is_interstate:
                b["igst"] += float(item.igst_amount or 0)
            else:
                b["cgst"] += float(item.cgst_amount or 0)
                b["sgst"] += float(item.sgst_amount or 0)

    for row_idx, ((st, pos, rt), vals) in enumerate(sorted(b2cs_map.items()), 2):
        ws_b2cs.cell(row=row_idx, column=1, value=st)
        ws_b2cs.cell(row=row_idx, column=2, value=pos)
        ws_b2cs.cell(row=row_idx, column=3, value=rt)
        ws_b2cs.cell(row=row_idx, column=4, value=round(vals["taxable"], 2))
        ws_b2cs.cell(row=row_idx, column=5, value=round(vals["cgst"], 2))
        ws_b2cs.cell(row=row_idx, column=6, value=round(vals["sgst"], 2))
        ws_b2cs.cell(row=row_idx, column=7, value=round(vals["igst"], 2))

    # 5 & 6. HSN_B2B and HSN_B2C
    hsn_headers = ["HSN/SAC", "Unit", "GST Rate", "Qty", "Taxable", "CGST", "SGST", "IGST"]
    ws_hsn_b2b = wb.create_sheet("HSN_B2B")
    _style_header_row(ws_hsn_b2b, 1, hsn_headers, "FFF3CD")
    ws_hsn_b2c = wb.create_sheet("HSN_B2C")
    _style_header_row(ws_hsn_b2c, 1, hsn_headers, "FFEFD5")

    hsn_b2b: Dict[Any, Dict[str, float]] = {}
    hsn_b2c: Dict[Any, Dict[str, float]] = {}
    for inv in active_invoices:
        target = hsn_b2b if (inv.customer_gstin or "").strip() else hsn_b2c
        for item in inv.items or []:
            key = (item.hsn_sac or "99999999", item.unit or "PCS", float(item.gst_rate or 0))
            b = target.setdefault(key, {"qty": 0.0, "taxable": 0.0, "cgst": 0.0, "sgst": 0.0, "igst": 0.0})
            b["qty"] += float(item.quantity or 0)
            b["taxable"] += float(item.amount or 0)
            b["cgst"] += float(item.cgst_amount or 0)
            b["sgst"] += float(item.sgst_amount or 0)
            b["igst"] += float(item.igst_amount or 0)

    for sheet, bucket in ((ws_hsn_b2b, hsn_b2b), (ws_hsn_b2c, hsn_b2c)):
        for row_idx, ((hsn, unit, rt), vals) in enumerate(sorted(bucket.items()), 2):
            sheet.cell(row=row_idx, column=1, value=hsn)
            sheet.cell(row=row_idx, column=2, value=unit)
            sheet.cell(row=row_idx, column=3, value=rt)
            sheet.cell(row=row_idx, column=4, value=round(vals["qty"], 2))
            sheet.cell(row=row_idx, column=5, value=round(vals["taxable"], 2))
            sheet.cell(row=row_idx, column=6, value=round(vals["cgst"], 2))
            sheet.cell(row=row_idx, column=7, value=round(vals["sgst"], 2))
            sheet.cell(row=row_idx, column=8, value=round(vals["igst"], 2))

    # 7. Doc_Summary
    ws_doc = wb.create_sheet("Doc_Summary")
    _style_header_row(ws_doc, 1, ["Min Invoice No", "Max Invoice No", "Total Issued", "Cancelled", "Net Issued"], "F1F8E9")
    all_numbers = [i.invoice_number for i in invoices if i.invoice_number]
    cancelled_count = len([i for i in invoices if i.status == "Cancelled"])
    ws_doc.cell(row=2, column=1, value=min(all_numbers) if all_numbers else "")
    ws_doc.cell(row=2, column=2, value=max(all_numbers) if all_numbers else "")
    ws_doc.cell(row=2, column=3, value=len(invoices))
    ws_doc.cell(row=2, column=4, value=cancelled_count)
    ws_doc.cell(row=2, column=5, value=len(invoices) - cancelled_count)

    for ws in [ws_summary, ws_b2b, ws_b2cl, ws_b2cs, ws_hsn_b2b, ws_hsn_b2c, ws_doc]:
        _auto_fit_columns(ws)

    os.makedirs("reports", exist_ok=True)
    filename = f"reports/gst_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename


def generate_reconciliation_excel(data: Dict[str, Any]) -> str:
    """Generate 5-sheet GSTR-2B reconciliation Excel workbook."""
    wb = Workbook()

    # 1. Summary
    ws_sum = wb.active
    ws_sum.title = "Summary"
    ws_sum.cell(row=1, column=1, value="GSTR-2B Reconciliation Summary").font = Font(size=14, bold=True)
    summary = data.get("summary") or {}
    rows = [
        ("GSTR-2B Records", summary.get("total_2b_records", 0)),
        ("Local Purchase Records", summary.get("total_books_records", 0)),
        ("Matched", summary.get("matched_count", 0)),
        ("Value / Tax Mismatch", summary.get("mismatch_count", 0)),
        ("Missing in Books (In 2B Only)", summary.get("missing_in_books_count", 0)),
        ("Missing in GSTR-2B (In Books Only)", summary.get("missing_in_2b_count", 0)),
        ("Eligible ITC per GSTR-2B", summary.get("total_2b_itc", 0)),
        ("Eligible ITC per Books", summary.get("total_books_itc", 0)),
        ("ITC Difference (2B - Books)", summary.get("itc_difference", 0)),
    ]
    for idx, (label, val) in enumerate(rows, 3):
        ws_sum.cell(row=idx, column=1, value=label).font = Font(bold=True)
        ws_sum.cell(row=idx, column=2, value=val)

    # 2 & 3. Matched and Mismatch
    match_headers = ["Supplier GSTIN", "Supplier Name", "Invoice No", "Date", "2B Taxable", "Books Taxable", "2B Tax", "Books Tax", "Tax Diff"]
    for title, key, color in [("Matched", "matched", "D9EAD3"), ("Mismatch", "mismatch", "FFF2CC")]:
        ws = wb.create_sheet(title)
        _style_header_row(ws, 1, match_headers, color)
        for row_idx, r in enumerate(data.get(key) or [], 2):
            ws.cell(row=row_idx, column=1, value=r.get("supplier_gstin", ""))
            ws.cell(row=row_idx, column=2, value=r.get("supplier_name", ""))
            ws.cell(row=row_idx, column=3, value=r.get("invoice_number", ""))
            ws.cell(row=row_idx, column=4, value=r.get("invoice_date", ""))
            ws.cell(row=row_idx, column=5, value=r.get("gstr2b_taxable", 0))
            ws.cell(row=row_idx, column=6, value=r.get("books_taxable", 0))
            ws.cell(row=row_idx, column=7, value=r.get("gstr2b_tax", 0))
            ws.cell(row=row_idx, column=8, value=r.get("books_tax", 0))
            ws.cell(row=row_idx, column=9, value=r.get("tax_diff", 0))

    # 4 & 5. Missing in Books and Missing in 2B
    miss_headers = ["Supplier GSTIN", "Supplier Name", "Invoice No", "Date", "Taxable", "CGST", "SGST", "IGST", "Total"]
    for title, key, color in [("Missing_In_Books", "missing_in_books", "FCE4D6"), ("Missing_In_2B", "missing_in_2b", "F4CCCC")]:
        ws = wb.create_sheet(title)
        _style_header_row(ws, 1, miss_headers, color)
        for row_idx, r in enumerate(data.get(key) or [], 2):
            ws.cell(row=row_idx, column=1, value=r.get("supplier_gstin", ""))
            ws.cell(row=row_idx, column=2, value=r.get("supplier_name", ""))
            ws.cell(row=row_idx, column=3, value=r.get("invoice_number", ""))
            ws.cell(row=row_idx, column=4, value=r.get("invoice_date", ""))
            ws.cell(row=row_idx, column=5, value=r.get("taxable_value", 0))
            ws.cell(row=row_idx, column=6, value=r.get("cgst", 0))
            ws.cell(row=row_idx, column=7, value=r.get("sgst", 0))
            ws.cell(row=row_idx, column=8, value=r.get("igst", 0))
            ws.cell(row=row_idx, column=9, value=r.get("total_amount", 0))

    for ws in wb.worksheets:
        _auto_fit_columns(ws)

    os.makedirs("reports", exist_ok=True)
    filename = f"reports/gstr2b_reconciliation_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename


def generate_profit_loss_excel(start_date: Optional[datetime] = None, end_date: Optional[datetime] = None, db=None) -> str:
    """Generate Profit & Loss Excel report (excludes Quotations)."""
    wb = Workbook()
    ws = wb.active
    ws.title = "P&L Statement"

    ws.cell(row=1, column=1, value="Profit & Loss Statement").font = Font(size=16, bold=True)
    ws.cell(
        row=2,
        column=1,
        value=f"Period: {start_date.strftime('%d/%m/%Y') if start_date else 'All'} to {end_date.strftime('%d/%m/%Y') if end_date else 'All'}",
    )
    ws.cell(row=3, column=1, value=f"Generated: {datetime.now().strftime('%d/%m/%Y %H:%M:%S')}")

    start_row = 5
    ws.cell(row=start_row, column=1, value="Sales").font = Font(bold=True)

    if db:
        from models import Expense, Invoice, Purchase

        sales_query = db.query(Invoice).filter(
            or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None)),
            Invoice.status.in_(["Finalized", "Paid", "Partially Paid", "Overdue"]),
        )
        if start_date:
            sales_query = sales_query.filter(Invoice.invoice_date >= start_date)
        if end_date:
            sales_query = sales_query.filter(Invoice.invoice_date <= end_date)

        total_sales = sum(float(s.grand_total or 0) for s in sales_query.all())
        ws.cell(row=start_row, column=2, value=total_sales)

        purchases_query = db.query(Purchase)
        if start_date:
            purchases_query = purchases_query.filter(Purchase.purchase_date >= start_date)
        if end_date:
            purchases_query = purchases_query.filter(Purchase.purchase_date <= end_date)
        total_purchases = sum(float(p.total_amount or 0) for p in purchases_query.all())

        expenses_query = db.query(Expense)
        if start_date:
            expenses_query = expenses_query.filter(Expense.expense_date >= start_date)
        if end_date:
            expenses_query = expenses_query.filter(Expense.expense_date <= end_date)
        total_expenses = sum(float(e.amount or 0) for e in expenses_query.all())

        gross_profit = total_sales - total_purchases
        ws.cell(row=start_row + 1, column=1, value="Less: Purchases")
        ws.cell(row=start_row + 1, column=2, value=total_purchases)
        ws.cell(row=start_row + 2, column=1, value="Gross Profit").font = Font(bold=True)
        ws.cell(row=start_row + 2, column=2, value=gross_profit)

        ws.cell(row=start_row + 3, column=1, value="Less: Expenses")
        ws.cell(row=start_row + 3, column=2, value=total_expenses)
        ws.cell(row=start_row + 4, column=1, value="Net Profit").font = Font(bold=True)
        ws.cell(row=start_row + 4, column=2, value=gross_profit - total_expenses)

    _auto_fit_columns(ws)
    os.makedirs("reports", exist_ok=True)
    filename = f"reports/profit_loss_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
    wb.save(filename)
    return filename