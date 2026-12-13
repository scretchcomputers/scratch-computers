import json
import os
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from config import get_runtime_dir
from database import get_db
from generators.docx import generate_invoice_docx
from generators.excel import generate_gst_excel, generate_purchase_excel, generate_sales_excel
from generators.gstr1_json import generate_gstr1_json
from generators.pdf import (
    generate_invoice_pdf,
    generate_note_pdf,
    generate_sales_summary_pdf,
    generate_thermal_receipt_pdf,
)
from models import (
    BackupLog,
    BusinessSettings,
    CatalogItem,
    CreditDebitNote,
    Customer,
    Expense,
    Invoice,
    InvoiceItem,
    InvoicePayment,
    Purchase,
)

router = APIRouter()

ACTIVE_SALES_STATUSES = ["Finalized", "Paid", "Partially Paid", "Overdue"]


def _only_tax_invoices():
    return or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None))


def serialize_model(obj) -> dict:
    return {k: v for k, v in obj.__dict__.items() if not k.startswith("_")}


def _generate_expense_number(db: Session) -> str:
    count = db.query(Expense).count()
    candidate = 1001 + count
    while db.query(Expense).filter(Expense.expense_number == f"EXP-{candidate}").first():
        candidate += 1
    return f"EXP-{candidate}"


@router.get("/status-check")
def status_check(db: Session = Depends(get_db)):
    """Check Tax Invoice status and calculate outstanding amounts (excludes Quotations)."""
    base = db.query(Invoice).filter(_only_tax_invoices())
    total_invoices = base.count()
    paid_invoices = base.filter(Invoice.status == "Paid").count()
    draft_invoices = base.filter(Invoice.status == "Draft").count()
    cancelled_invoices = base.filter(Invoice.status == "Cancelled").count()

    total_outstanding = (
        db.query(func.sum(Invoice.outstanding_amount))
        .filter(_only_tax_invoices(), Invoice.status.in_(["Finalized", "Partially Paid", "Overdue"]))
        .scalar()
        or 0
    )

    return {
        "total_invoices": total_invoices,
        "paid_count": paid_invoices,
        "draft_count": draft_invoices,
        "cancelled_count": cancelled_invoices,
        "total_outstanding": float(total_outstanding),
    }


@router.get("/notifications")
def get_notifications(db: Session = Depends(get_db)):
    """Return real actionable notifications for unpaid bills, low stock, GST due dates, and backups."""
    today_dt = date.today()
    alerts: List[Dict[str, Any]] = []

    unpaid = (
        db.query(Invoice)
        .filter(
            _only_tax_invoices(),
            Invoice.status.in_(["Finalized", "Partially Paid", "Overdue"]),
            Invoice.outstanding_amount > 0,
        )
        .order_by(Invoice.due_date.asc(), Invoice.invoice_date.asc())
        .limit(5)
        .all()
    )
    for inv in unpaid:
        is_overdue = bool(inv.due_date and inv.due_date < today_dt)
        alerts.append({
            "id": f"inv-{inv.id}",
            "type": "payment",
            "severity": "danger" if is_overdue else "warning",
            "title": f"{'Overdue' if is_overdue else 'Payment Due'}: {inv.invoice_number}",
            "message": f"{inv.customer_name} • Balance ₹{float(inv.outstanding_amount or 0):,.2f}",
            "link": f"/invoices/{inv.id}",
            "admin_only": False,
        })

    active_items = db.query(CatalogItem).filter(CatalogItem.is_active == True).all()
    low_stock = [
        c for c in active_items
        if float(c.stock_qty or 0.0) <= float(c.low_stock_threshold if c.low_stock_threshold is not None else 5.0)
    ]
    low_stock.sort(key=lambda x: float(x.stock_qty or 0.0))
    for item in low_stock[:5]:
        qty = float(item.stock_qty or 0.0)
        alerts.append({
            "id": f"stk-{item.id}",
            "type": "stock",
            "severity": "danger" if qty <= 0 else "warning",
            "title": f"{'Out of Stock' if qty <= 0 else 'Low Stock'}: {item.name}",
            "message": f"{qty:g} {item.unit or 'PCS'} remaining (threshold: {float(item.low_stock_threshold or 5):g})",
            "link": "/products",
            "admin_only": False,
        })

    for label, due_day in (("GSTR-1", 11), ("GSTR-3B", 20)):
        if today_dt.day <= due_day:
            due_dt = today_dt.replace(day=due_day)
        else:
            next_month = (today_dt.replace(day=28) + timedelta(days=4)).replace(day=1)
            due_dt = next_month.replace(day=due_day)
        days_left = (due_dt - today_dt).days
        if 0 <= days_left <= 7:
            alerts.append({
                "id": f"gst-{label}",
                "type": "gst",
                "severity": "warning" if days_left <= 2 else "info",
                "title": f"{label} Due in {days_left} day{'s' if days_left != 1 else ''}",
                "message": f"Monthly filing deadline: {due_dt.strftime('%d %b %Y')}",
                "link": "/gst-reports",
                "admin_only": True,
            })

    latest_backup = (
        db.query(BackupLog)
        .filter(BackupLog.status == "success")
        .order_by(BackupLog.created_at.desc())
        .first()
    )
    if not latest_backup or (datetime.utcnow() - latest_backup.created_at).days >= 7:
        alerts.append({
            "id": "backup-reminder",
            "type": "backup",
            "severity": "info",
            "title": "Database Backup Recommended",
            "message": "No backup created in the last 7 days. Export a .db copy for safety.",
            "link": "/settings?tab=database",
            "admin_only": True,
        })

    return {"count": len(alerts), "alerts": alerts}


@router.post("/quick-expense", response_model=dict)
def create_quick_expense(payload: dict, db: Session = Depends(get_db)):
    """Log a shop expense directly from the Dashboard."""
    amount = float(payload.get("amount") or 0.0)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Expense amount must be greater than 0")

    exp_date_raw = payload.get("expense_date")
    exp_date = date.today()
    if isinstance(exp_date_raw, str) and exp_date_raw.strip():
        try:
            exp_date = date.fromisoformat(exp_date_raw[:10])
        except ValueError:
            exp_date = date.today()

    expense = Expense(
        expense_number=_generate_expense_number(db),
        expense_date=exp_date,
        category=(payload.get("category") or "Other").strip() or "Other",
        amount=round(amount, 2),
        payment_mode=(payload.get("payment_mode") or "UPI").strip() or "UPI",
        vendor_payee=(payload.get("vendor_payee") or "").strip() or None,
        notes=(payload.get("notes") or "").strip() or None,
    )
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return serialize_model(expense)


@router.delete("/quick-expense/{expense_id}", status_code=204)
def delete_quick_expense(expense_id: int, db: Session = Depends(get_db)):
    """Delete a logged expense."""
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    db.delete(expense)
    db.commit()
    return


@router.get("/dashboard", response_model=dict)
def dashboard_overview(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Comprehensive dashboard summary using COGS-based Gross & Net Profit (excludes Quotations)."""
    inv_query = (
        db.query(Invoice)
        .options(joinedload(Invoice.items))
        .filter(_only_tax_invoices(), Invoice.status != "Cancelled")
    )
    if start_date:
        inv_query = inv_query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        inv_query = inv_query.filter(Invoice.invoice_date <= end_date)
    period_invoices = inv_query.order_by(Invoice.invoice_date.desc(), Invoice.id.desc()).all()

    active_invoices = [i for i in period_invoices if i.status in ACTIVE_SALES_STATUSES]

    exp_query = db.query(Expense)
    if start_date:
        exp_query = exp_query.filter(Expense.expense_date >= start_date)
    if end_date:
        exp_query = exp_query.filter(Expense.expense_date <= end_date)
    period_expenses = exp_query.order_by(Expense.expense_date.desc(), Expense.id.desc()).all()

    pay_query = db.query(InvoicePayment)
    if start_date:
        pay_query = pay_query.filter(InvoicePayment.payment_date >= start_date)
    if end_date:
        pay_query = pay_query.filter(InvoicePayment.payment_date <= end_date)
    period_payments = pay_query.all()

    pur_query = db.query(Purchase).filter(Purchase.itc_eligible == True)
    if start_date:
        pur_query = pur_query.filter(Purchase.purchase_date >= start_date)
    if end_date:
        pur_query = pur_query.filter(Purchase.purchase_date <= end_date)
    eligible_purchases = [
        p for p in pur_query.all()
        if (getattr(p, "itc_type", None) or "Eligible") != "Ineligible_17_5"
    ]

    note_query = db.query(CreditDebitNote).filter(CreditDebitNote.status != "Cancelled")
    if start_date:
        note_query = note_query.filter(CreditDebitNote.note_date >= start_date)
    if end_date:
        note_query = note_query.filter(CreditDebitNote.note_date <= end_date)
    period_notes = note_query.all()

    revenue_excl_gst = sum(float(i.subtotal_selling or 0.0) for i in active_invoices)
    billed_total_incl_gst = sum(float(i.grand_total or 0.0) for i in active_invoices)
    cogs_total = sum(float(i.subtotal_purchase or 0.0) for i in active_invoices)
    gross_profit = sum(float(i.gross_profit or 0.0) for i in active_invoices)
    invoice_net_profit = sum(float(i.net_profit or 0.0) for i in active_invoices)
    total_expenses = sum(float(e.amount or 0.0) for e in period_expenses)
    shop_net_profit = invoice_net_profit - total_expenses

    gross_margin_pct = (gross_profit / revenue_excl_gst * 100.0) if revenue_excl_gst > 0 else 0.0
    net_margin_pct = (shop_net_profit / revenue_excl_gst * 100.0) if revenue_excl_gst > 0 else 0.0
    avg_invoice_value = (billed_total_incl_gst / len(active_invoices)) if active_invoices else 0.0

    paid_in_period = sum(float(i.paid_amount or 0.0) for i in active_invoices)
    collection_rate_pct = (paid_in_period / billed_total_incl_gst * 100.0) if billed_total_incl_gst > 0 else 0.0

    output_gst = sum(float(i.total_tax or 0.0) for i in active_invoices)
    for note in period_notes:
        sign = -1.0 if note.note_type == "C" else 1.0
        output_gst += sign * (float(note.cgst_amount or 0.0) + float(note.sgst_amount or 0.0) + float(note.igst_amount or 0.0))

    input_itc = sum(
        float(p.cgst_amount or 0.0) + float(p.sgst_amount or 0.0) + float(p.igst_amount or 0.0)
        for p in eligible_purchases
    )

    b2b_invoices = [i for i in active_invoices if (i.customer_gstin or "").strip()]
    b2c_invoices = [i for i in active_invoices if not (i.customer_gstin or "").strip()]
    b2b_revenue = sum(float(i.grand_total or 0.0) for i in b2b_invoices)
    b2c_revenue = sum(float(i.grand_total or 0.0) for i in b2c_invoices)

    mode_map: Dict[str, Dict[str, Any]] = {}
    for pay in period_payments:
        m = (pay.payment_mode or "Other").strip()
        bucket = mode_map.setdefault(m, {"mode": m, "amount": 0.0, "count": 0})
        bucket["amount"] += float(pay.amount or 0.0)
        bucket["count"] += 1
    payment_modes = sorted(
        [{"mode": k, "amount": round(v["amount"], 2), "count": v["count"]} for k, v in mode_map.items()],
        key=lambda x: x["amount"],
        reverse=True,
    )

    exp_cat_map: Dict[str, float] = {}
    for exp in period_expenses:
        cat = (exp.category or "Other").strip()
        exp_cat_map[cat] = exp_cat_map.get(cat, 0.0) + float(exp.amount or 0.0)
    expense_breakdown = sorted(
        [{"category": k, "amount": round(v, 2)} for k, v in exp_cat_map.items()],
        key=lambda x: x["amount"],
        reverse=True,
    )

    today_dt = date.today()
    unpaid_invoices = (
        db.query(Invoice)
        .filter(
            _only_tax_invoices(),
            Invoice.status.in_(["Finalized", "Partially Paid", "Overdue"]),
            Invoice.outstanding_amount > 0,
        )
        .order_by(Invoice.due_date.asc(), Invoice.invoice_date.asc())
        .all()
    )
    total_outstanding = sum(float(i.outstanding_amount or 0.0) for i in unpaid_invoices)

    active_catalog = db.query(CatalogItem).filter(CatalogItem.is_active == True).all()
    low_stock_items = [
        {
            "id": c.id,
            "name": c.name,
            "sku": c.sku,
            "unit": c.unit or "PCS",
            "stock_qty": float(c.stock_qty or 0.0),
            "low_stock_threshold": float(c.low_stock_threshold if c.low_stock_threshold is not None else 5.0),
            "selling_price": float(c.selling_price or 0.0),
        }
        for c in active_catalog
        if float(c.stock_qty or 0.0) <= float(c.low_stock_threshold if c.low_stock_threshold is not None else 5.0)
    ]
    low_stock_items.sort(key=lambda x: x["stock_qty"])

    trend_inv_query = db.query(Invoice).filter(_only_tax_invoices(), Invoice.status.in_(ACTIVE_SALES_STATUSES))
    trend_exp_query = db.query(Expense)
    if start_date:
        trend_inv_query = trend_inv_query.filter(Invoice.invoice_date >= start_date)
        trend_exp_query = trend_exp_query.filter(Expense.expense_date >= start_date)
    if end_date:
        trend_inv_query = trend_inv_query.filter(Invoice.invoice_date <= end_date)
        trend_exp_query = trend_exp_query.filter(Expense.expense_date <= end_date)

    monthly_map: Dict[str, Dict[str, float]] = {}
    for inv in trend_inv_query.all():
        if not inv.invoice_date:
            continue
        ym = inv.invoice_date.strftime("%Y-%m")
        bucket = monthly_map.setdefault(ym, {"sales": 0.0, "expenses": 0.0, "inv_net": 0.0})
        bucket["sales"] += float(inv.subtotal_selling or 0.0)
        bucket["inv_net"] += float(inv.net_profit or 0.0)

    for exp in trend_exp_query.all():
        if not exp.expense_date:
            continue
        ym = exp.expense_date.strftime("%Y-%m")
        bucket = monthly_map.setdefault(ym, {"sales": 0.0, "expenses": 0.0, "inv_net": 0.0})
        bucket["expenses"] += float(exp.amount or 0.0)

    chart_data = []
    for ym in sorted(monthly_map.keys())[-12:]:
        vals = monthly_map[ym]
        label = datetime.strptime(ym, "%Y-%m").strftime("%b %Y")
        chart_data.append({
            "month": label,
            "sales": round(vals["sales"], 2),
            "expenses": round(vals["expenses"], 2),
            "profit": round(vals["inv_net"] - vals["expenses"], 2),
        })

    product_stats: Dict[str, Dict[str, Any]] = {}
    for inv in active_invoices:
        for item in inv.items or []:
            name = (item.item_name or "Item").strip()
            bucket = product_stats.setdefault(name, {"name": name, "qty": 0.0, "revenue": 0.0, "profit": 0.0})
            bucket["qty"] += float(item.quantity or 0.0)
            bucket["revenue"] += float(item.amount or 0.0)
            bucket["profit"] += float(item.item_profit or 0.0)

    top_products = sorted(product_stats.values(), key=lambda x: x["revenue"], reverse=True)[:5]
    for p in top_products:
        rev = p["revenue"]
        prof = p["profit"]
        p["qty"] = round(p["qty"], 2)
        p["revenue"] = round(rev, 2)
        p["profit"] = round(prof, 2)
        p["margin_pct"] = round((prof / rev * 100.0) if rev > 0 else 0.0, 1)

    cust_stats: Dict[str, Dict[str, Any]] = {}
    for inv in active_invoices:
        cname = (inv.customer_name or "Walk-in").strip()
        key = f"{inv.customer_id or cname}"
        bucket = cust_stats.setdefault(
            key,
            {"customer_id": inv.customer_id, "name": cname, "invoices_count": 0, "revenue": 0.0, "profit": 0.0},
        )
        bucket["invoices_count"] += 1
        bucket["revenue"] += float(inv.grand_total or 0.0)
        bucket["profit"] += float(inv.gross_profit or 0.0)

    top_customers = sorted(cust_stats.values(), key=lambda x: x["revenue"], reverse=True)[:5]
    for c in top_customers:
        c["revenue"] = round(c["revenue"], 2)
        c["profit"] = round(c["profit"], 2)

    status_counts = {
        "Paid": len([i for i in period_invoices if i.status == "Paid"]),
        "Partially Paid": len([i for i in period_invoices if i.status == "Partially Paid"]),
        "Finalized": len([i for i in period_invoices if i.status == "Finalized"]),
        "Overdue": len([i for i in period_invoices if i.status == "Overdue"]),
        "Draft": len([i for i in period_invoices if i.status == "Draft"]),
    }

    recent_invoices = [
        {
            "id": i.id,
            "doc_type": (getattr(i, "doc_type", None) or "INVOICE").upper(),
            "invoice_number": i.invoice_number,
            "customer_name": i.customer_name,
            "invoice_date": i.invoice_date.isoformat() if i.invoice_date else "",
            "grand_total": round(float(i.grand_total or 0.0), 2),
            "gross_profit": round(float(i.gross_profit or 0.0), 2),
            "outstanding_amount": round(float(i.outstanding_amount or 0.0), 2),
            "status": i.status,
        }
        for i in period_invoices[:6]
    ]

    recent_expenses = [
        {
            "id": e.id,
            "expense_number": e.expense_number,
            "expense_date": e.expense_date.isoformat() if e.expense_date else "",
            "category": e.category,
            "amount": round(float(e.amount or 0.0), 2),
            "payment_mode": e.payment_mode,
            "vendor_payee": e.vendor_payee,
            "notes": e.notes,
        }
        for e in period_expenses[:6]
    ]

    pending_receivables = [
        {
            "id": i.id,
            "invoice_number": i.invoice_number,
            "customer_name": i.customer_name,
            "customer_mobile": i.customer_mobile or "",
            "invoice_date": i.invoice_date.isoformat() if i.invoice_date else "",
            "due_date": i.due_date.isoformat() if i.due_date else None,
            "is_overdue": bool(i.due_date and i.due_date < today_dt),
            "grand_total": round(float(i.grand_total or 0.0), 2),
            "outstanding_amount": round(float(i.outstanding_amount or 0.0), 2),
            "status": i.status,
        }
        for i in unpaid_invoices[:6]
    ]

    total_customers = db.query(Customer).count()
    quotations_open_count = (
        db.query(Invoice)
        .filter(Invoice.doc_type == "QUOTATION", Invoice.status.notin_(["Cancelled", "Converted"]))
        .count()
    )

    bs = db.query(BusinessSettings).first()
    setup_incomplete = (
        not bs
        or not (bs.business_name or "").strip()
        or not (bs.address or "").strip()
        or not (bs.phone or "").strip()
    )

    return {
        "setup_status": {
            "incomplete": setup_incomplete,
            "business_name": (bs.business_name or "").strip() if bs else "",
        },
        "kpis": {
            "revenue_excl_gst": round(revenue_excl_gst, 2),
            "billed_total_incl_gst": round(billed_total_incl_gst, 2),
            "cogs_total": round(cogs_total, 2),
            "gross_profit": round(gross_profit, 2),
            "gross_margin_pct": round(gross_margin_pct, 1),
            "total_expenses": round(total_expenses, 2),
            "net_profit": round(shop_net_profit, 2),
            "net_margin_pct": round(net_margin_pct, 1),
            "avg_invoice_value": round(avg_invoice_value, 2),
            "paid_in_period": round(paid_in_period, 2),
            "outstanding_payments": round(total_outstanding, 2),
            "unpaid_invoice_count": len(unpaid_invoices),
            "collection_rate_pct": round(collection_rate_pct, 1),
            "low_stock_count": len(low_stock_items),
            "active_products_count": len(active_catalog),
            "total_customers": total_customers,
            "invoice_count": len(period_invoices),
            "open_quotations_count": quotations_open_count,
        },
        "gst": {
            "output_gst": round(output_gst, 2),
            "input_itc": round(input_itc, 2),
            "net_gst_payable": round(max(0.0, output_gst - input_itc), 2),
        },
        "b2b_b2c": {
            "b2b_revenue": round(b2b_revenue, 2),
            "b2b_count": len(b2b_invoices),
            "b2c_revenue": round(b2c_revenue, 2),
            "b2c_count": len(b2c_invoices),
        },
        "payment_modes": payment_modes,
        "expense_breakdown": expense_breakdown,
        "status_counts": status_counts,
        "chart_data": chart_data,
        "top_products": top_products,
        "top_customers": top_customers,
        "low_stock_items": low_stock_items[:6],
        "recent_invoices": recent_invoices,
        "recent_expenses": recent_expenses,
        "pending_receivables": pending_receivables,
    }


@router.get("/invoice/{invoice_id}/pdf", response_class=FileResponse)
def download_invoice_pdf(
    invoice_id: int,
    color_mode: Optional[str] = Query(None, description="'color' or 'bw' (defaults to Settings)"),
    show_logo: Optional[bool] = Query(None, description="Include business logo (defaults to Settings)"),
    db: Session = Depends(get_db),
):
    """Generate and download invoice or quotation PDF (Color or Black & White, optional Logo)."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    items = db.query(InvoiceItem).filter(InvoiceItem.invoice_id == invoice_id).all()
    pdf_path = generate_invoice_pdf(invoice, items, color_mode=color_mode, show_logo=show_logo)
    prefix = "Quotation" if (getattr(invoice, "doc_type", "INVOICE") or "INVOICE").upper() == "QUOTATION" else "Invoice"
    suffix = "_BW" if (color_mode or "").lower() in ("bw", "b&w", "black_white") else ""
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"{prefix}_{invoice.invoice_number}{suffix}.pdf",
    )


@router.get("/invoice/{invoice_id}/thermal-pdf", response_class=FileResponse)
def download_invoice_thermal_pdf(invoice_id: int, db: Session = Depends(get_db)):
    """Generate and download 80mm thermal receipt PDF."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    items = db.query(InvoiceItem).filter(InvoiceItem.invoice_id == invoice_id).all()
    pdf_path = generate_thermal_receipt_pdf(invoice, items)
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"Receipt_80mm_{invoice.invoice_number}.pdf",
    )


@router.get("/note/{note_id}/pdf", response_class=FileResponse)
def download_note_pdf(
    note_id: int,
    color_mode: Optional[str] = Query(None),
    show_logo: Optional[bool] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate and download Credit/Debit Note PDF."""
    note = db.query(CreditDebitNote).filter(CreditDebitNote.id == note_id).first()
    if not note:
        raise HTTPException(status_code=404, detail="Credit/Debit Note not found")

    invoice = None
    if note.invoice_id:
        invoice = db.query(Invoice).filter(Invoice.id == note.invoice_id).first()

    pdf_path = generate_note_pdf(note, invoice, color_mode=color_mode, show_logo=show_logo)
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"Note_{note.note_number}.pdf",
    )


@router.get("/invoice/{invoice_id}/docx", response_class=FileResponse)
def download_invoice_docx(invoice_id: int, db: Session = Depends(get_db)):
    """Generate and download invoice or quotation DOCX."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    items = db.query(InvoiceItem).filter(InvoiceItem.invoice_id == invoice_id).all()
    docx_path = generate_invoice_docx(invoice, items)
    prefix = "Quotation" if (getattr(invoice, "doc_type", "INVOICE") or "INVOICE").upper() == "QUOTATION" else "Invoice"
    return FileResponse(
        docx_path,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        filename=f"{prefix}_{invoice.invoice_number}.docx",
    )


@router.get("/sales", response_model=dict)
def sales_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate sales report."""
    query = db.query(Invoice).filter(_only_tax_invoices(), Invoice.status.in_(ACTIVE_SALES_STATUSES))

    if start_date:
        query = query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        query = query.filter(Invoice.invoice_date <= end_date)

    invoices = query.all()
    total_sales = sum(float(i.grand_total or 0.0) for i in invoices)
    total_profit = sum(float(i.net_profit or 0.0) for i in invoices)

    return {
        "invoices": [serialize_model(i) for i in invoices],
        "total_sales": total_sales,
        "total_profit": total_profit,
        "count": len(invoices),
    }


@router.get("/purchases", response_model=dict)
def purchases_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate purchase report."""
    query = db.query(Purchase)

    if start_date:
        query = query.filter(Purchase.purchase_date >= start_date)
    if end_date:
        query = query.filter(Purchase.purchase_date <= end_date)

    purchases = query.all()
    total = sum(float(p.total_amount or 0.0) for p in purchases)

    return {
        "purchases": [serialize_model(p) for p in purchases],
        "total": total,
        "count": len(purchases),
    }


@router.get("/expenses", response_model=dict)
def expenses_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate expense report."""
    query = db.query(Expense)

    if start_date:
        query = query.filter(Expense.expense_date >= start_date)
    if end_date:
        query = query.filter(Expense.expense_date <= end_date)

    expenses = query.all()
    total = sum(float(e.amount or 0.0) for e in expenses)

    return {
        "expenses": [serialize_model(e) for e in expenses],
        "total": total,
        "count": len(expenses),
    }


@router.get("/profit-loss", response_model=dict)
def profit_loss_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate COGS-based Profit & Loss report."""
    sales_query = db.query(Invoice).filter(_only_tax_invoices(), Invoice.status.in_(ACTIVE_SALES_STATUSES))

    if start_date:
        sales_query = sales_query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        sales_query = sales_query.filter(Invoice.invoice_date <= end_date)

    sales = sales_query.all()
    total_sales_incl_gst = sum(float(s.grand_total or 0.0) for s in sales)
    revenue_excl_gst = sum(float(s.subtotal_selling or 0.0) for s in sales)
    cogs_total = sum(float(s.subtotal_purchase or 0.0) for s in sales)
    gross_profit = sum(float(s.gross_profit or 0.0) for s in sales)
    invoice_net_profit = sum(float(s.net_profit or 0.0) for s in sales)

    purchases_query = db.query(Purchase)
    if start_date:
        purchases_query = purchases_query.filter(Purchase.purchase_date >= start_date)
    if end_date:
        purchases_query = purchases_query.filter(Purchase.purchase_date <= end_date)

    purchases = purchases_query.all()
    total_purchases = sum(float(p.total_amount or 0.0) for p in purchases)

    expenses_query = db.query(Expense)
    if start_date:
        expenses_query = expenses_query.filter(Expense.expense_date >= start_date)
    if end_date:
        expenses_query = expenses_query.filter(Expense.expense_date <= end_date)

    expenses = expenses_query.all()
    total_expenses = sum(float(e.amount or 0.0) for e in expenses)

    net_profit = invoice_net_profit - total_expenses

    return {
        "period": {"start": str(start_date), "end": str(end_date)} if start_date and end_date else {},
        "sales": {"total": total_sales_incl_gst, "excl_gst": revenue_excl_gst, "count": len(sales)},
        "cogs": {"total": cogs_total},
        "purchases": {"total": total_purchases, "count": len(purchases)},
        "expenses": {"total": total_expenses, "count": len(expenses)},
        "gross_profit": gross_profit,
        "net_profit": net_profit,
    }


@router.get("/gst-report", response_model=dict)
def gst_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Generate GST report."""
    query = db.query(Invoice).filter(_only_tax_invoices(), Invoice.status.in_(ACTIVE_SALES_STATUSES))

    if start_date:
        query = query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        query = query.filter(Invoice.invoice_date <= end_date)

    invoices = query.all()
    total_cgst = sum(float(i.total_cgst or 0.0) for i in invoices)
    total_sgst = sum(float(i.total_sgst or 0.0) for i in invoices)
    total_igst = sum(float(i.total_igst or 0.0) for i in invoices)

    return {
        "cgst": total_cgst,
        "sgst": total_sgst,
        "igst": total_igst,
        "total_gst": total_cgst + total_sgst + total_igst,
    }


@router.get("/export/sales/pdf", response_class=FileResponse)
def export_sales_pdf(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export sales report as PDF."""
    data = sales_report(start_date, end_date, db)
    pdf_path = generate_sales_summary_pdf(data)
    return FileResponse(pdf_path, media_type="application/pdf", filename="sales_report.pdf")


@router.get("/export/sales/excel", response_class=FileResponse)
def export_sales_excel(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export sales report as Excel."""
    excel_path = generate_sales_excel(start_date, end_date, db)
    return FileResponse(
        excel_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="sales_report.xlsx",
    )


@router.get("/export/purchases/excel", response_class=FileResponse)
def export_purchases_excel(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export purchases report as Excel."""
    excel_path = generate_purchase_excel(start_date, end_date, db)
    return FileResponse(
        excel_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="purchases_report.xlsx",
    )


@router.get("/export/gst/gstr1-json", response_class=FileResponse)
def export_gstr1_json(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export GSTR-1 JSON for GST portal."""
    gstr1_data = generate_gstr1_json(start_date, end_date, db)

    fp = end_date.strftime("%m%Y") if end_date else date.today().strftime("%m%Y")
    filename = f"GSTR1_{gstr1_data.get('gstin') or 'UNREGISTERED'}_{fp}.json"
    reports_dir = get_runtime_dir("reports")
    filepath = os.path.join(reports_dir, filename)

    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(gstr1_data, f, indent=2)

    return FileResponse(
        filepath,
        media_type="application/json",
        filename=filename,
    )


@router.get("/export/gst/excel", response_class=FileResponse)
def export_gst_excel(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export GST report as multi-sheet Excel."""
    excel_path = generate_gst_excel(start_date, end_date, db)
    return FileResponse(
        excel_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="gst_report.xlsx",
    )