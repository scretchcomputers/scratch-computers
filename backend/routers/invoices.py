import base64
import json
import smtplib
import ssl
import urllib.error
import urllib.request
from datetime import date
from email.message import EmailMessage
from enum import Enum
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from database import get_db
from generators.pdf import generate_invoice_pdf, generate_upi_qr_svg
from models import (
    BusinessSettings,
    CatalogItem,
    CreditDebitNote,
    Customer,
    Invoice,
    InvoiceItem,
    InvoicePayment,
)
from routers.gst import UQC_MAP, get_pos_code

router = APIRouter()

VALID_CUSTOMER_COLUMNS = {
    col.name for col in Customer.__table__.columns if col.name not in ("id", "created_at", "updated_at")
}
VALID_INVOICE_COLUMNS = {
    col.name
    for col in Invoice.__table__.columns
    if col.name
    not in (
        "id",
        "created_at",
        "updated_at",
        "stock_deducted",
        "razorpay_qr_id",
        "razorpay_qr_url",
        "razorpay_payment_link_id",
        "razorpay_payment_link_url",
    )
}
VALID_ITEM_COLUMNS = {
    col.name for col in InvoiceItem.__table__.columns if col.name not in ("id", "invoice_id")
}
ACTIVE_STOCK_STATUSES = {"Finalized", "Paid", "Partially Paid", "Overdue"}
VALID_SUPPLY_NATURES = {"Taxable", "Nil_Rated", "Exempt", "Non_GST"}
NPCI_GALLERY_UPI_LIMIT = 2000.0


class InvoiceStatus(str, Enum):
    DRAFT = "Draft"
    FINALIZED = "Finalized"
    PARTIALLY_PAID = "Partially Paid"
    PAID = "Paid"
    OVERDUE = "Overdue"
    CANCELLED = "Cancelled"
    CONVERTED = "Converted"


def serialize_model(obj) -> dict:
    """Serialize SQLAlchemy model to dict, stripping private and relationship fields."""
    d = obj.__dict__.copy()
    return {
        k: v
        for k, v in d.items()
        if not k.startswith("_")
        and k not in ("items", "payments", "customer", "credit_debit_notes", "invoice", "catalog_item")
    }


def serialize_invoice(invoice: Invoice, include_items: bool = True) -> dict:
    data = serialize_model(invoice)
    data["doc_type"] = (data.get("doc_type") or "INVOICE").upper()
    if include_items:
        data["items"] = [serialize_model(item) for item in (invoice.items or [])]
    return data


def parse_date(value, default: Optional[date] = None) -> Optional[date]:
    if value is None or value == "":
        return default
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value[:10])
    return default


def _normalize_supply_nature(value: Optional[str]) -> str:
    cleaned = (value or "Taxable").strip()
    return cleaned if cleaned in VALID_SUPPLY_NATURES else "Taxable"


def _normalize_doc_type(value: Optional[str]) -> str:
    cleaned = (value or "INVOICE").strip().upper()
    return "QUOTATION" if cleaned == "QUOTATION" else "INVOICE"


def _normalize_warranty_unit(value: Optional[str]) -> str:
    cleaned = (value or "months").strip().lower()
    return "years" if cleaned in ("year", "years", "yr", "yrs") else "months"


def _razorpay_request(
    method: str,
    path: str,
    key_id: str,
    key_secret: str,
    body: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    url = f"https://api.razorpay.com/v1{path}"
    token = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
    data_bytes = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=data_bytes,
        method=method.upper(),
        headers={
            "Authorization": f"Basic {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        err_body = err.read().decode("utf-8", errors="ignore")
        detail = err_body
        try:
            parsed = json.loads(err_body)
            detail = parsed.get("error", {}).get("description") or err_body
        except Exception:
            pass
        raise HTTPException(status_code=400, detail=f"Razorpay API error: {detail}")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not reach Razorpay: {exc}")


def _create_or_get_razorpay_payment_link(
    invoice: Invoice,
    amount_due: float,
    settings: BusinessSettings,
    db: Session,
) -> Optional[str]:
    """Create a Razorpay Payment Link (no ₹2,000 gallery UPI cap) when Razorpay keys are configured."""
    rzp_key = (settings.razorpay_key_id if settings else "" or "").strip()
    rzp_secret = (settings.razorpay_key_secret if settings else "" or "").strip()
    if not rzp_key or not rzp_secret or amount_due <= 0:
        return None

    if invoice.razorpay_payment_link_url and invoice.razorpay_payment_link_id:
        return invoice.razorpay_payment_link_url

    customer_payload: Dict[str, Any] = {"name": (invoice.customer_name or "Customer")[:80]}
    if invoice.customer_email and "@" in invoice.customer_email:
        customer_payload["email"] = invoice.customer_email.strip()
    mobile_digits = "".join(ch for ch in (invoice.customer_mobile or "") if ch.isdigit())
    if len(mobile_digits) >= 10:
        customer_payload["contact"] = f"+91{mobile_digits[-10:]}"

    link_resp = _razorpay_request(
        "POST",
        "/payment_links",
        rzp_key,
        rzp_secret,
        {
            "amount": int(round(amount_due * 100)),
            "currency": "INR",
            "accept_partial": True,
            "description": f"Invoice {invoice.invoice_number} - {(settings.business_name or 'Scratch Computers')[:60]}",
            "customer": customer_payload,
            "notify": {"sms": False, "email": False},
            "reminder_enable": False,
            "notes": {
                "invoice_id": str(invoice.id),
                "invoice_number": invoice.invoice_number,
            },
        },
    )
    invoice.razorpay_payment_link_id = link_resp.get("id")
    invoice.razorpay_payment_link_url = link_resp.get("short_url")
    db.commit()
    return invoice.razorpay_payment_link_url


def calculate_gst_for_item(item: InvoiceItem, is_interstate: bool, pricing_mode: str = "exclusive"):
    """Calculate GST amounts & net purchase cost for an invoice item (supports per-item GST-inclusive flags)."""
    qty = float(item.quantity or 0.0)
    selling_price = float(item.selling_price or 0.0)
    purchase_price = float(item.purchase_price or 0.0)
    supply_nature = _normalize_supply_nature(getattr(item, "supply_nature", "Taxable"))
    item.supply_nature = supply_nature

    if supply_nature != "Taxable":
        item.gst_rate = 0.0

    gst_rate = float(item.gst_rate or 0.0)
    selling_inclusive = bool(getattr(item, "selling_gst_inclusive", False)) or (pricing_mode == "inclusive")
    purchase_inclusive = bool(getattr(item, "purchase_gst_inclusive", False))

    gross_selling = qty * selling_price
    if selling_inclusive and gst_rate > 0:
        taxable = gross_selling / (1.0 + gst_rate / 100.0)
    else:
        taxable = gross_selling

    gross_purchase = qty * purchase_price
    if purchase_inclusive and gst_rate > 0:
        net_purchase_cost = gross_purchase / (1.0 + gst_rate / 100.0)
    else:
        net_purchase_cost = gross_purchase

    item.amount = round(taxable, 2)
    item.item_purchase_cost = round(net_purchase_cost, 2)

    if is_interstate:
        item.igst_rate = gst_rate
        item.igst_amount = round(item.amount * (gst_rate / 100.0), 2)
        item.cgst_rate = 0.0
        item.cgst_amount = 0.0
        item.sgst_rate = 0.0
        item.sgst_amount = 0.0
    else:
        half_gst = gst_rate / 2.0
        item.cgst_rate = half_gst
        item.cgst_amount = round(item.amount * (half_gst / 100.0), 2)
        item.sgst_rate = half_gst
        item.sgst_amount = round(item.amount * (half_gst / 100.0), 2)
        item.igst_rate = 0.0
        item.igst_amount = 0.0

    item.total_tax = round(item.cgst_amount + item.sgst_amount + item.igst_amount, 2)
    item.total_amount = round(item.amount + item.total_tax, 2)
    item.item_profit = round(item.amount - item.item_purchase_cost, 2)


def _adjust_catalog_stock_for_invoice(db: Session, invoice: Invoice, deduct: bool) -> None:
    """Deduct or restore catalog stock for Invoices (never for Quotations)."""
    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        return
    if deduct and invoice.stock_deducted:
        return
    if not deduct and not invoice.stock_deducted:
        return

    sign = -1.0 if deduct else 1.0
    for item in invoice.items or []:
        if not item.catalog_item_id:
            continue
        catalog_item = db.query(CatalogItem).filter(CatalogItem.id == item.catalog_item_id).first()
        if catalog_item:
            new_qty = float(catalog_item.stock_qty or 0.0) + sign * float(item.quantity or 0.0)
            catalog_item.stock_qty = round(max(0.0, new_qty), 4)

    invoice.stock_deducted = deduct


def generate_invoice_number(db: Session, doc_type: str = "INVOICE") -> str:
    """Generate unique sequential Invoice or Quotation number."""
    settings = db.query(BusinessSettings).first()
    if not settings:
        settings = BusinessSettings()
        db.add(settings)
        db.flush()

    if doc_type == "QUOTATION":
        prefix = settings.quotation_prefix or "QT-"
        num = int(settings.next_quotation_number or 1001)
        while db.query(Invoice).filter(Invoice.invoice_number == f"{prefix}{num}").first():
            num += 1
        settings.next_quotation_number = num + 1
        return f"{prefix}{num}"

    prefix = settings.invoice_prefix or "INV-"
    num = int(settings.next_invoice_number or 1001)
    while db.query(Invoice).filter(Invoice.invoice_number == f"{prefix}{num}").first():
        num += 1
    settings.next_invoice_number = num + 1
    return f"{prefix}{num}"


def generate_note_number(db: Session, note_type: str) -> str:
    """Generate unique CN-/DN- sequential note number."""
    prefix = "CN-" if note_type == "C" else "DN-"
    count = db.query(CreditDebitNote).filter(CreditDebitNote.note_type == note_type).count()
    candidate_num = 1001 + count
    while db.query(CreditDebitNote).filter(CreditDebitNote.note_number == f"{prefix}{candidate_num}").first():
        candidate_num += 1
    return f"{prefix}{candidate_num}"


def calculate_invoice_totals(invoice: Invoice):
    """Calculate all financial totals for an invoice or quotation."""
    invoice.subtotal_selling = round(sum(float(item.amount or 0.0) for item in invoice.items), 2)
    invoice.subtotal_purchase = round(sum(float(item.item_purchase_cost or 0.0) for item in invoice.items), 2)

    invoice.total_cgst = round(sum(float(item.cgst_amount or 0.0) for item in invoice.items), 2)
    invoice.total_sgst = round(sum(float(item.sgst_amount or 0.0) for item in invoice.items), 2)
    invoice.total_igst = round(sum(float(item.igst_amount or 0.0) for item in invoice.items), 2)
    invoice.total_tax = round(invoice.total_cgst + invoice.total_sgst + invoice.total_igst, 2)

    labour = float(invoice.labour_charges or 0.0)
    courier = float(invoice.courier_charges or 0.0)
    extra = float(invoice.extra_expenses or 0.0)
    discount = float(invoice.discount_amount or 0.0)
    round_off = float(invoice.round_off or 0.0)

    invoice.grand_total = round(
        invoice.subtotal_selling
        + invoice.total_tax
        - discount
        + labour
        + courier
        + extra
        + round_off,
        2,
    )

    invoice.total_purchase_cost = round(invoice.subtotal_purchase + labour + courier + extra, 2)
    invoice.gross_profit = round(invoice.subtotal_selling - invoice.subtotal_purchase, 2)
    invoice.net_profit = round(invoice.grand_total - invoice.total_tax - invoice.total_purchase_cost, 2)

    if invoice.grand_total > 0:
        invoice.profit_margin_pct = round((invoice.net_profit / invoice.grand_total) * 100.0, 2)
    else:
        invoice.profit_margin_pct = 0.0


def update_invoice_status(invoice: Invoice):
    """Update invoice status based on payments without overriding Draft/Cancelled/Converted."""
    if invoice.status in (InvoiceStatus.CANCELLED, "Cancelled", InvoiceStatus.CONVERTED, "Converted"):
        return
    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        return

    if float(invoice.paid_amount or 0.0) > 0:
        if float(invoice.outstanding_amount or 0.0) <= 0:
            invoice.status = InvoiceStatus.PAID
        elif float(invoice.paid_amount or 0.0) < float(invoice.grand_total or 0.0):
            invoice.status = InvoiceStatus.PARTIALLY_PAID


@router.post("", response_model=dict)
@router.post("/", response_model=dict)
def create_invoice(invoice_data: dict, db: Session = Depends(get_db)):
    """Create a new Tax Invoice or Quotation / Estimate."""
    settings = db.query(BusinessSettings).first()
    if not settings:
        settings = BusinessSettings()
        db.add(settings)
        db.flush()

    doc_type = _normalize_doc_type(invoice_data.get("doc_type"))
    customer_id = invoice_data.get("customer_id")
    customer = None

    if customer_id:
        customer = db.query(Customer).filter(Customer.id == customer_id).first()
        if not customer:
            raise HTTPException(status_code=404, detail="Customer not found")
    else:
        customer_data = invoice_data.get("customer_data")
        if not customer_data:
            raise HTTPException(status_code=400, detail="Customer ID or customer data required")

        mobile = (customer_data.get("mobile") or "").strip()
        email = (customer_data.get("email") or "").strip()

        filters = []
        if mobile:
            filters.append(Customer.mobile == mobile)
        if email:
            filters.append(Customer.email == email)

        if filters:
            customer = db.query(Customer).filter(or_(*filters)).first()

        if not customer:
            filtered_cust = {k: v for k, v in customer_data.items() if k in VALID_CUSTOMER_COLUMNS}
            filtered_cust["mobile"] = mobile or "N/A"
            filtered_cust["email"] = email or None
            filtered_cust["state"] = filtered_cust.get("state") or settings.default_state or settings.state or ""
            filtered_cust["city"] = filtered_cust.get("city") if filtered_cust.get("city") is not None else ""
            filtered_cust["country"] = filtered_cust.get("country") or "India"
            customer = Customer(**filtered_cust)
            db.add(customer)
            db.flush()

        customer_id = customer.id

    invoice_number = invoice_data.get("invoice_number") or generate_invoice_number(db, doc_type)
    seller_state = settings.default_state or settings.state or ""
    pos = invoice_data.get("place_of_supply") or customer.state or seller_state
    default_mode = "inclusive" if getattr(settings, "default_selling_gst_inclusive", False) else "exclusive"

    invoice = Invoice(
        doc_type=doc_type,
        invoice_number=invoice_number,
        invoice_date=parse_date(invoice_data.get("invoice_date"), date.today()),
        due_date=parse_date(invoice_data.get("due_date"), None),
        status=invoice_data.get("status", InvoiceStatus.DRAFT),
        customer_id=customer_id,
        customer_name=customer.name,
        customer_mobile=customer.mobile,
        customer_email=customer.email,
        customer_gstin=customer.gstin,
        customer_address=customer.address,
        customer_state=customer.state or "",
        customer_city=customer.city,
        customer_pincode=customer.pincode,
        place_of_supply=pos,
        is_interstate=bool(invoice_data.get("is_interstate", bool(seller_state and customer.state and customer.state != seller_state))),
        pricing_mode=invoice_data.get("pricing_mode", default_mode),
        reverse_charge=bool(invoice_data.get("reverse_charge", False)) if doc_type == "INVOICE" else False,
        discount_type=invoice_data.get("discount_type", "flat"),
        discount_value=float(invoice_data.get("discount_value", 0.0) or 0.0),
        discount_amount=float(invoice_data.get("discount_amount", 0.0) or 0.0),
        round_off=float(invoice_data.get("round_off", 0.0) or 0.0),
        labour_charges=float(invoice_data.get("labour_charges", 0.0) or 0.0),
        courier_charges=float(invoice_data.get("courier_charges", 0.0) or 0.0),
        extra_expenses=float(invoice_data.get("extra_expenses", 0.0) or 0.0),
        notes=invoice_data.get("notes"),
        terms_and_conditions=invoice_data.get("terms_and_conditions", settings.invoice_terms),
    )

    db.add(invoice)
    db.flush()

    default_purch_incl = bool(getattr(settings, "default_purchase_gst_inclusive", False))
    items_data = invoice_data.get("items", [])
    for item_data in items_data:
        qty = float(item_data.get("quantity", 1.0) or 0.0)
        purchase_price = float(item_data.get("purchase_price", 0.0) or 0.0)
        selling_price = float(item_data.get("selling_price", 0.0) or 0.0)
        supply_nature = _normalize_supply_nature(item_data.get("supply_nature"))
        gst_rate = 0.0 if supply_nature != "Taxable" else float(item_data.get("gst_rate", 18.0) or 0.0)
        warranty_unit = _normalize_warranty_unit(item_data.get("warranty_unit"))
        selling_incl = bool(
            item_data["selling_gst_inclusive"]
            if "selling_gst_inclusive" in item_data
            else (invoice.pricing_mode == "inclusive")
        )
        purchase_incl = bool(
            item_data["purchase_gst_inclusive"]
            if "purchase_gst_inclusive" in item_data
            else default_purch_incl
        )

        item = InvoiceItem(
            invoice_id=invoice.id,
            catalog_item_id=item_data.get("catalog_item_id"),
            item_name=item_data.get("item_name", "Item"),
            hsn_sac=item_data.get("hsn_sac"),
            serial_number=(item_data.get("serial_number") or "").strip() or None,
            warranty_months=max(0, int(item_data.get("warranty_months") or 0)),
            warranty_unit=warranty_unit,
            quantity=qty,
            unit=item_data.get("unit", "PCS"),
            purchase_price=purchase_price,
            selling_price=selling_price,
            purchase_gst_inclusive=purchase_incl,
            selling_gst_inclusive=selling_incl,
            gst_rate=gst_rate,
            supply_nature=supply_nature,
            amount=selling_price * qty,
            item_purchase_cost=purchase_price * qty,
        )

        calculate_gst_for_item(item, invoice.is_interstate, invoice.pricing_mode)
        db.add(item)

    db.flush()
    db.refresh(invoice)

    calculate_invoice_totals(invoice)
    invoice.outstanding_amount = (
        0.0 if doc_type == "QUOTATION" else max(0.0, invoice.grand_total - float(invoice.paid_amount or 0.0))
    )
    update_invoice_status(invoice)

    if doc_type == "INVOICE" and invoice.status in ACTIVE_STOCK_STATUSES:
        _adjust_catalog_stock_for_invoice(db, invoice, deduct=True)

    db.commit()
    db.refresh(invoice)

    return {
        "invoice": serialize_invoice(invoice, include_items=False),
        "items": [serialize_model(item) for item in invoice.items],
    }


@router.get("", response_model=dict)
@router.get("/", response_model=dict)
def list_invoices(
    skip: int = 0,
    limit: int = 200,
    doc_type: Optional[str] = Query(None, description="Filter by doc_type: INVOICE, QUOTATION, or ALL"),
    customer_id: Optional[int] = Query(None, description="Filter by customer ID"),
    status: Optional[str] = Query(None, description="Filter by status"),
    search: Optional[str] = Query(None, description="Search by invoice number, customer, or serial number"),
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    include_cancelled: bool = Query(False),
    db: Session = Depends(get_db),
):
    """List invoices and quotations with filters including serial-number warranty lookup."""
    query = db.query(Invoice).options(joinedload(Invoice.items))

    if doc_type and doc_type.upper() in ("INVOICE", "QUOTATION"):
        dt_norm = doc_type.upper()
        if dt_norm == "INVOICE":
            query = query.filter(or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None)))
        else:
            query = query.filter(Invoice.doc_type == "QUOTATION")

    if customer_id is not None:
        query = query.filter(Invoice.customer_id == customer_id)

    if status and status != "All":
        query = query.filter(Invoice.status == status)
    if search:
        pattern = f"%{search}%"
        query = query.filter(
            or_(
                Invoice.invoice_number.ilike(pattern),
                Invoice.customer_name.ilike(pattern),
                Invoice.customer_mobile.ilike(pattern),
                Invoice.items.any(InvoiceItem.serial_number.ilike(pattern)),
            )
        )
    if start_date:
        query = query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        query = query.filter(Invoice.invoice_date <= end_date)
    if not include_cancelled:
        query = query.filter(Invoice.status != "Cancelled")

    invoices = query.order_by(Invoice.invoice_date.desc(), Invoice.id.desc()).offset(skip).limit(limit).all()

    return {
        "total": len(invoices),
        "invoices": [serialize_invoice(i) for i in invoices],
    }


@router.get("/{invoice_id}", response_model=dict)
def get_invoice(invoice_id: int, db: Session = Depends(get_db)):
    """Get a specific invoice/quotation with items, payments, and credit/debit notes."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    items = db.query(InvoiceItem).filter(InvoiceItem.invoice_id == invoice_id).all()
    payments = (
        db.query(InvoicePayment)
        .filter(InvoicePayment.invoice_id == invoice_id)
        .order_by(InvoicePayment.payment_date.desc())
        .all()
    )
    notes = (
        db.query(CreditDebitNote)
        .filter(CreditDebitNote.invoice_id == invoice_id)
        .order_by(CreditDebitNote.note_date.desc(), CreditDebitNote.id.desc())
        .all()
    )

    return {
        "invoice": serialize_invoice(invoice, include_items=False),
        "items": [serialize_model(item) for item in items],
        "payments": [serialize_model(p) for p in payments],
        "credit_debit_notes": [serialize_model(n) for n in notes],
    }


@router.post("/{invoice_id}/payment-link", response_model=dict)
def create_payment_link(invoice_id: int, db: Session = Depends(get_db)):
    """Create a Razorpay Payment Link for remote email/WhatsApp payments above NPCI's ₹2,000 gallery QR cap."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        raise HTTPException(status_code=400, detail="Convert this quotation to a Tax Invoice before collecting payment")

    amount_due = float(invoice.outstanding_amount or 0.0)
    if amount_due <= 0 and float(invoice.paid_amount or 0.0) == 0:
        amount_due = float(invoice.grand_total or 0.0)
    if amount_due <= 0 or invoice.status == InvoiceStatus.PAID:
        return {"paid": True, "amount_due": 0.0, "payment_link_url": None}

    settings = db.query(BusinessSettings).first()
    if not settings or not (settings.razorpay_key_id or "").strip() or not (settings.razorpay_key_secret or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Add your Razorpay Key ID & Secret in Settings -> Business & Bank to generate Payment Links (no ₹2,000 cap).",
        )

    short_url = _create_or_get_razorpay_payment_link(invoice, amount_due, settings, db)
    return {
        "paid": False,
        "amount_due": round(amount_due, 2),
        "invoice_number": invoice.invoice_number,
        "payment_link_id": invoice.razorpay_payment_link_id,
        "payment_link_url": short_url,
    }


@router.post("/{invoice_id}/payment-qr", response_model=dict)
def generate_payment_qr(invoice_id: int, payload: Optional[dict] = None, db: Session = Depends(get_db)):
    """Create a standalone Payment QR (Razorpay Dynamic QR if configured, else free Shop UPI QR) with NPCI ₹2,000 guard."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        raise HTTPException(status_code=400, detail="Convert this quotation to a Tax Invoice before collecting payment")

    amount_due = float(invoice.outstanding_amount or 0.0)
    if amount_due <= 0 and float(invoice.paid_amount or 0.0) == 0:
        amount_due = float(invoice.grand_total or 0.0)

    if amount_due <= 0 or invoice.status == InvoiceStatus.PAID:
        return {
            "mode": "paid",
            "paid": True,
            "amount_due": 0.0,
            "invoice_number": invoice.invoice_number,
        }

    settings = db.query(BusinessSettings).first()
    rzp_key = (settings.razorpay_key_id if settings else "" or "").strip()
    rzp_secret = (settings.razorpay_key_secret if settings else "" or "").strip()
    upi_id = (settings.upi_id if settings else "" or "").strip()
    requested_mode = str((payload or {}).get("mode") or "auto").lower()
    exceeds_gallery_limit = amount_due > NPCI_GALLERY_UPI_LIMIT

    if requested_mode != "upi" and rzp_key and rzp_secret:
        try:
            biz_label = (settings.business_name if settings else "") or "Scratch Computers"
            qr_resp = _razorpay_request(
                "POST",
                "/payments/qr_codes",
                rzp_key,
                rzp_secret,
                {
                    "type": "upi_qr",
                    "name": f"{biz_label[:30]} {invoice.invoice_number}"[:50],
                    "usage": "single_use",
                    "fixed_amount": True,
                    "payment_amount": int(round(amount_due * 100)),
                    "description": f"Invoice {invoice.invoice_number}",
                    "notes": {
                        "invoice_id": str(invoice.id),
                        "invoice_number": invoice.invoice_number,
                    },
                },
            )
            invoice.razorpay_qr_id = qr_resp.get("id")
            invoice.razorpay_qr_url = qr_resp.get("image_url")
            db.commit()
            return {
                "mode": "razorpay",
                "paid": False,
                "amount_due": round(amount_due, 2),
                "invoice_number": invoice.invoice_number,
                "razorpay_qr_id": invoice.razorpay_qr_id,
                "image_url": invoice.razorpay_qr_url,
                "payment_link_url": invoice.razorpay_payment_link_url,
                "exceeds_gallery_upi_limit": exceeds_gallery_limit,
                "has_razorpay": True,
                "auto_polling": True,
            }
        except HTTPException as exc:
            if not upi_id or requested_mode == "razorpay":
                raise exc

    if not upi_id:
        raise HTTPException(
            status_code=400,
            detail="Add your Shop UPI ID (or Razorpay API keys) in Settings -> Business & Bank first.",
        )

    payee_name = (settings.business_name or settings.bank_account_name or "Scratch Computers") if settings else "Scratch Computers"
    svg_str, upi_uri = generate_upi_qr_svg(
        upi_id=upi_id,
        payee_name=payee_name,
        amount=amount_due,
        note=f"Bill {invoice.invoice_number}",
        size_px=260,
    )
    return {
        "mode": "upi",
        "paid": False,
        "amount_due": round(amount_due, 2),
        "invoice_number": invoice.invoice_number,
        "upi_id": upi_id,
        "upi_uri": upi_uri,
        "qr_svg": svg_str,
        "payment_link_url": invoice.razorpay_payment_link_url,
        "exceeds_gallery_upi_limit": exceeds_gallery_limit,
        "has_razorpay": bool(rzp_key and rzp_secret),
        "auto_polling": False,
    }


@router.get("/{invoice_id}/payment-qr/status", response_model=dict)
def check_payment_qr_status(invoice_id: int, db: Session = Depends(get_db)):
    """Check invoice payment status; poll Razorpay QR and/or Payment Link and auto-mark Paid."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if invoice.status == InvoiceStatus.PAID or float(invoice.outstanding_amount or 0.0) <= 0:
        return {
            "paid": True,
            "status": invoice.status,
            "paid_amount": float(invoice.paid_amount or 0.0),
            "outstanding_amount": 0.0,
        }

    settings = db.query(BusinessSettings).first()
    rzp_key = (settings.razorpay_key_id if settings else "" or "").strip()
    rzp_secret = (settings.razorpay_key_secret if settings else "" or "").strip()

    if rzp_key and rzp_secret:
        # 1. Check Razorpay Dynamic QR
        if invoice.razorpay_qr_id:
            qr_info = _razorpay_request(
                "GET",
                f"/payments/qr_codes/{invoice.razorpay_qr_id}",
                rzp_key,
                rzp_secret,
            )
            received_paise = int(qr_info.get("payments_amount_received") or 0)
            received_count = int(qr_info.get("payments_count_received") or 0)
            if qr_info.get("close_reason") == "paid" or received_count > 0 or received_paise > 0:
                pay_ref = invoice.razorpay_qr_id
                pay_amount = round(received_paise / 100.0, 2) if received_paise > 0 else float(invoice.outstanding_amount or 0.0)
                try:
                    payments_list = _razorpay_request(
                        "GET",
                        f"/payments/qr_codes/{invoice.razorpay_qr_id}/payments?count=5",
                        rzp_key,
                        rzp_secret,
                    )
                    items = payments_list.get("items") or []
                    if items:
                        first_p = items[0]
                        pay_ref = first_p.get("acquirer_data", {}).get("rrn") or first_p.get("id") or pay_ref
                        if first_p.get("amount"):
                            pay_amount = round(int(first_p["amount"]) / 100.0, 2)
                except Exception:
                    pass

                existing_pay = (
                    db.query(InvoicePayment)
                    .filter(InvoicePayment.invoice_id == invoice.id, InvoicePayment.reference_number == pay_ref)
                    .first()
                )
                if not existing_pay and pay_amount > 0:
                    db.add(
                        InvoicePayment(
                            invoice_id=invoice.id,
                            payment_date=date.today(),
                            amount=pay_amount,
                            payment_mode="UPI (Razorpay QR)",
                            reference_number=pay_ref,
                            notes="Auto-verified via Razorpay Dynamic QR",
                        )
                    )
                    invoice.paid_amount = float(invoice.paid_amount or 0.0) + pay_amount
                    invoice.outstanding_amount = max(0.0, float(invoice.grand_total or 0.0) - invoice.paid_amount)
                    update_invoice_status(invoice)
                    db.commit()
                    db.refresh(invoice)

                return {
                    "paid": invoice.status == InvoiceStatus.PAID or float(invoice.outstanding_amount or 0.0) <= 0,
                    "status": invoice.status,
                    "paid_amount": float(invoice.paid_amount or 0.0),
                    "outstanding_amount": float(invoice.outstanding_amount or 0.0),
                    "reference_number": pay_ref,
                }

        # 2. Check Razorpay Payment Link
        if invoice.razorpay_payment_link_id:
            link_info = _razorpay_request(
                "GET",
                f"/payment_links/{invoice.razorpay_payment_link_id}",
                rzp_key,
                rzp_secret,
            )
            amount_paid_paise = int(link_info.get("amount_paid") or 0)
            if link_info.get("status") == "paid" or amount_paid_paise > 0:
                pay_ref = invoice.razorpay_payment_link_id
                pay_amount = round(amount_paid_paise / 100.0, 2) if amount_paid_paise > 0 else float(invoice.outstanding_amount or 0.0)
                existing_pay = (
                    db.query(InvoicePayment)
                    .filter(InvoicePayment.invoice_id == invoice.id, InvoicePayment.reference_number == pay_ref)
                    .first()
                )
                if not existing_pay and pay_amount > 0:
                    db.add(
                        InvoicePayment(
                            invoice_id=invoice.id,
                            payment_date=date.today(),
                            amount=pay_amount,
                            payment_mode="Razorpay Payment Link",
                            reference_number=pay_ref,
                            notes="Auto-verified via Razorpay Payment Link",
                        )
                    )
                    invoice.paid_amount = float(invoice.paid_amount or 0.0) + pay_amount
                    invoice.outstanding_amount = max(0.0, float(invoice.grand_total or 0.0) - invoice.paid_amount)
                    update_invoice_status(invoice)
                    db.commit()
                    db.refresh(invoice)

                return {
                    "paid": invoice.status == InvoiceStatus.PAID or float(invoice.outstanding_amount or 0.0) <= 0,
                    "status": invoice.status,
                    "paid_amount": float(invoice.paid_amount or 0.0),
                    "outstanding_amount": float(invoice.outstanding_amount or 0.0),
                    "reference_number": pay_ref,
                }

    return {
        "paid": False,
        "status": invoice.status,
        "paid_amount": float(invoice.paid_amount or 0.0),
        "outstanding_amount": float(invoice.outstanding_amount or 0.0),
    }


@router.post("/{invoice_id}/send-email", response_model=dict)
def send_invoice_or_qr_email(invoice_id: int, payload: dict, db: Session = Depends(get_db)):
    """Send Payment Request (with Payment Link for >₹2,000) or clean PDF Invoice (Color/B&W + Logo toggle)."""
    invoice = db.query(Invoice).options(joinedload(Invoice.items)).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    settings = db.query(BusinessSettings).first()
    smtp_email = (settings.smtp_email if settings else "" or "").strip()
    smtp_pw = (settings.smtp_app_password if settings else "" or "").strip().replace(" ", "")
    if not smtp_email or not smtp_pw:
        raise HTTPException(
            status_code=400,
            detail="Configure your Gmail & Google App Password in Settings -> Business & Bank -> Email & Payment first.",
        )

    to_email = (payload.get("to_email") or invoice.customer_email or "").strip()
    if not to_email or "@" not in to_email:
        raise HTTPException(status_code=400, detail="Valid customer email address is required.")

    send_mode = str(payload.get("mode") or "invoice").lower()
    biz_name = (
        (settings.smtp_sender_name if settings else "")
        or (settings.business_name if settings else "")
        or "Scratch Computers"
    ).strip()

    msg = EmailMessage()
    msg["From"] = f"{biz_name} <{smtp_email}>"
    msg["To"] = to_email

    if send_mode == "qr":
        amount_due = float(invoice.outstanding_amount or 0.0) or float(invoice.grand_total or 0.0)
        msg["Subject"] = f"Payment Request for {invoice.invoice_number} — ₹{amount_due:,.2f} ({biz_name})"

        payment_link_url = None
        if amount_due > NPCI_GALLERY_UPI_LIMIT and settings:
            try:
                payment_link_url = _create_or_get_razorpay_payment_link(invoice, amount_due, settings, db)
            except Exception:
                payment_link_url = invoice.razorpay_payment_link_url

        upi_id = (settings.upi_id if settings else "" or "").strip()
        bank_lines = []
        if settings and settings.bank_account_number:
            bank_lines.append(f"Bank: {settings.bank_name} ({settings.bank_branch})")
            bank_lines.append(f"Account Name: {settings.bank_account_name}")
            bank_lines.append(f"Account No: {settings.bank_account_number}")
            bank_lines.append(f"IFSC: {settings.bank_ifsc}")

        body_lines = [
            f"Dear {invoice.customer_name},",
            "",
            f"Please complete the payment of ₹{amount_due:,.2f} for {invoice.invoice_number}.",
        ]

        if payment_link_url:
            body_lines.extend([
                "",
                f"Direct Online Payment Link (Recommended for amounts above ₹2,000 — UPI / Cards / NetBanking):",
                payment_link_url,
            ])
        elif amount_due > NPCI_GALLERY_UPI_LIMIT:
            body_lines.extend([
                "",
                "Note: Per NPCI UPI rules, scanning a QR image from your phone gallery is capped at ₹2,000.",
                "To pay the full amount smoothly, please pay directly to our UPI ID or Bank Account below (or scan the QR from another screen):",
            ])

        if upi_id:
            body_lines.extend(["", f"Shop UPI ID: {upi_id}"])
        if bank_lines:
            body_lines.extend(["", "Bank Transfer (IMPS / NEFT):"] + bank_lines)

        body_lines.extend([
            "",
            "Once payment is received, we will email your clean GST Invoice.",
            "",
            f"Thank you,\n{biz_name}",
        ])
        msg.set_content("\n".join(body_lines))

        attached = False
        qr_png_b64 = (payload.get("qr_png_base64") or "").strip()
        if qr_png_b64:
            if "," in qr_png_b64:
                qr_png_b64 = qr_png_b64.split(",", 1)[1]
            try:
                png_bytes = base64.b64decode(qr_png_b64)
                msg.add_attachment(
                    png_bytes,
                    maintype="image",
                    subtype="png",
                    filename=f"Pay_QR_{invoice.invoice_number}.png",
                )
                attached = True
            except Exception:
                pass

        if not attached and invoice.razorpay_qr_url:
            try:
                with urllib.request.urlopen(invoice.razorpay_qr_url, timeout=12) as resp:
                    img_bytes = resp.read()
                msg.add_attachment(
                    img_bytes,
                    maintype="image",
                    subtype="png",
                    filename=f"Pay_QR_{invoice.invoice_number}.png",
                )
                attached = True
            except Exception:
                pass

        if not attached and upi_id:
            svg_str, _ = generate_upi_qr_svg(
                upi_id,
                biz_name,
                amount_due,
                f"Bill {invoice.invoice_number}",
            )
            msg.add_attachment(
                svg_str.encode("utf-8"),
                maintype="image",
                subtype="svg+xml",
                filename=f"Pay_QR_{invoice.invoice_number}.svg",
            )
    else:
        is_quote = _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION"
        doc_label = "Quotation" if is_quote else "Tax Invoice"
        msg["Subject"] = f"{doc_label} {invoice.invoice_number} from {biz_name}"
        status_line = "Status: PAID — Thank you for your payment!\n" if invoice.status == InvoiceStatus.PAID else ""
        msg.set_content(
            f"Dear {invoice.customer_name},\n\n"
            f"Please find attached your {doc_label} ({invoice.invoice_number}) dated "
            f"{invoice.invoice_date.strftime('%d/%m/%Y') if invoice.invoice_date else ''}.\n"
            f"Total Amount: ₹{float(invoice.grand_total or 0.0):,.2f}\n"
            f"{status_line}\n"
            f"Thank you for your business!\n{biz_name}"
        )

        color_mode = payload.get("color_mode")
        show_logo = payload.get("show_logo")
        pdf_path = generate_invoice_pdf(invoice, invoice.items or [], color_mode=color_mode, show_logo=show_logo)
        with open(pdf_path, "rb") as f:
            pdf_bytes = f.read()
        msg.add_attachment(
            pdf_bytes,
            maintype="application",
            subtype="pdf",
            filename=f"{doc_label.replace(' ', '_')}_{invoice.invoice_number}.pdf",
        )

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=context, timeout=25) as server:
            server.login(smtp_email, smtp_pw)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(
            status_code=400,
            detail="Gmail login failed. Check your Gmail & 16-character Google App Password in Settings.",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to send email: {exc}")

    return {"message": f"Email sent successfully to {to_email}"}


@router.post("/{invoice_id}/convert", response_model=dict)
def convert_quotation_to_invoice(invoice_id: int, db: Session = Depends(get_db)):
    """Convert a Quotation/Estimate into a Finalized Tax Invoice (assigns sequential INV number & deducts stock)."""
    quote = db.query(Invoice).options(joinedload(Invoice.items)).filter(Invoice.id == invoice_id).first()
    if not quote:
        raise HTTPException(status_code=404, detail="Quotation not found")

    if _normalize_doc_type(getattr(quote, "doc_type", "INVOICE")) != "QUOTATION":
        raise HTTPException(status_code=400, detail="Only quotations can be converted to a Tax Invoice")
    if quote.status == InvoiceStatus.CONVERTED:
        raise HTTPException(status_code=400, detail="This quotation has already been converted")

    settings = db.query(BusinessSettings).first()
    inv_number = generate_invoice_number(db, "INVOICE")

    new_inv = Invoice(
        doc_type="INVOICE",
        invoice_number=inv_number,
        invoice_date=date.today(),
        due_date=quote.due_date,
        status=InvoiceStatus.FINALIZED,
        customer_id=quote.customer_id,
        customer_name=quote.customer_name,
        customer_mobile=quote.customer_mobile,
        customer_email=quote.customer_email,
        customer_gstin=quote.customer_gstin,
        customer_address=quote.customer_address,
        customer_state=quote.customer_state,
        customer_city=quote.customer_city,
        customer_pincode=quote.customer_pincode,
        place_of_supply=quote.place_of_supply,
        is_interstate=bool(quote.is_interstate),
        pricing_mode=quote.pricing_mode or "exclusive",
        reverse_charge=bool(quote.reverse_charge),
        discount_type=quote.discount_type or "flat",
        discount_value=float(quote.discount_value or 0.0),
        discount_amount=float(quote.discount_amount or 0.0),
        round_off=float(quote.round_off or 0.0),
        labour_charges=float(quote.labour_charges or 0.0),
        courier_charges=float(quote.courier_charges or 0.0),
        extra_expenses=float(quote.extra_expenses or 0.0),
        notes=quote.notes,
        terms_and_conditions=quote.terms_and_conditions or (settings.invoice_terms if settings else ""),
    )
    db.add(new_inv)
    db.flush()

    for q_item in quote.items or []:
        item = InvoiceItem(
            invoice_id=new_inv.id,
            catalog_item_id=q_item.catalog_item_id,
            item_name=q_item.item_name,
            hsn_sac=q_item.hsn_sac,
            serial_number=q_item.serial_number,
            warranty_months=int(getattr(q_item, "warranty_months", 0) or 0),
            warranty_unit=_normalize_warranty_unit(getattr(q_item, "warranty_unit", "months")),
            quantity=float(q_item.quantity or 1.0),
            unit=q_item.unit or "PCS",
            purchase_price=float(q_item.purchase_price or 0.0),
            selling_price=float(q_item.selling_price or 0.0),
            purchase_gst_inclusive=bool(getattr(q_item, "purchase_gst_inclusive", False)),
            selling_gst_inclusive=bool(getattr(q_item, "selling_gst_inclusive", False)),
            gst_rate=float(q_item.gst_rate or 0.0),
            supply_nature=q_item.supply_nature or "Taxable",
            amount=float(q_item.amount or 0.0),
            item_purchase_cost=float(q_item.item_purchase_cost or 0.0),
        )
        calculate_gst_for_item(item, new_inv.is_interstate, new_inv.pricing_mode)
        db.add(item)

    db.flush()
    db.refresh(new_inv)
    calculate_invoice_totals(new_inv)
    new_inv.outstanding_amount = max(0.0, float(new_inv.grand_total or 0.0))
    _adjust_catalog_stock_for_invoice(db, new_inv, deduct=True)

    quote.status = InvoiceStatus.CONVERTED
    db.commit()
    db.refresh(new_inv)

    return {
        "invoice": serialize_invoice(new_inv, include_items=False),
        "items": [serialize_model(i) for i in new_inv.items],
    }


@router.put("/{invoice_id}", response_model=dict)
def update_invoice(invoice_id: int, invoice_data: dict, db: Session = Depends(get_db)):
    """Update an invoice or quotation and sync linked catalog stock."""
    invoice = db.query(Invoice).options(joinedload(Invoice.items)).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if invoice.status == InvoiceStatus.FINALIZED and "invoice_number" in invoice_data:
        raise HTTPException(status_code=400, detail="Cannot change invoice number after finalization")

    if "items" in invoice_data and invoice.stock_deducted:
        _adjust_catalog_stock_for_invoice(db, invoice, deduct=False)

    for field, value in invoice_data.items():
        if field == "items" or field not in VALID_INVOICE_COLUMNS:
            continue
        if field in ("invoice_date", "due_date"):
            setattr(invoice, field, parse_date(value, None))
        elif field == "reverse_charge":
            setattr(invoice, field, bool(value))
        elif field == "doc_type":
            setattr(invoice, field, _normalize_doc_type(value))
        else:
            setattr(invoice, field, value)

    if "items" in invoice_data:
        db.query(InvoiceItem).filter(InvoiceItem.invoice_id == invoice_id).delete()

        for item_data in invoice_data["items"]:
            filtered_item = {k: v for k, v in item_data.items() if k in VALID_ITEM_COLUMNS}
            filtered_item["supply_nature"] = _normalize_supply_nature(filtered_item.get("supply_nature"))
            if filtered_item["supply_nature"] != "Taxable":
                filtered_item["gst_rate"] = 0.0
            filtered_item["serial_number"] = (filtered_item.get("serial_number") or "").strip() or None
            filtered_item["warranty_months"] = max(0, int(filtered_item.get("warranty_months") or 0))
            filtered_item["warranty_unit"] = _normalize_warranty_unit(filtered_item.get("warranty_unit"))
            filtered_item["selling_gst_inclusive"] = bool(
                filtered_item["selling_gst_inclusive"]
                if "selling_gst_inclusive" in filtered_item
                else (invoice.pricing_mode == "inclusive")
            )
            filtered_item["purchase_gst_inclusive"] = bool(filtered_item.get("purchase_gst_inclusive", False))
            item = InvoiceItem(invoice_id=invoice_id, **filtered_item)
            calculate_gst_for_item(item, invoice.is_interstate, invoice.pricing_mode)
            db.add(item)

        db.flush()
        db.refresh(invoice)
        calculate_invoice_totals(invoice)

    doc_type = _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE"))
    invoice.outstanding_amount = (
        0.0 if doc_type == "QUOTATION" else max(0.0, float(invoice.grand_total or 0.0) - float(invoice.paid_amount or 0.0))
    )
    update_invoice_status(invoice)

    if doc_type == "INVOICE":
        if invoice.status in ACTIVE_STOCK_STATUSES and not invoice.stock_deducted:
            _adjust_catalog_stock_for_invoice(db, invoice, deduct=True)
        elif invoice.status in ("Draft", "Cancelled") and invoice.stock_deducted:
            _adjust_catalog_stock_for_invoice(db, invoice, deduct=False)

    db.commit()
    db.refresh(invoice)

    return serialize_invoice(invoice)


@router.delete("/{invoice_id}", status_code=204)
def cancel_invoice(invoice_id: int, reason: Optional[str] = Query(None), db: Session = Depends(get_db)):
    """Cancel an invoice or quotation and restore linked catalog stock."""
    invoice = db.query(Invoice).options(joinedload(Invoice.items)).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if invoice.status == InvoiceStatus.PAID:
        raise HTTPException(status_code=400, detail="Cannot cancel a paid invoice")

    _adjust_catalog_stock_for_invoice(db, invoice, deduct=False)
    invoice.status = InvoiceStatus.CANCELLED
    invoice.cancellation_reason = reason
    db.commit()
    return


@router.post("/{invoice_id}/payments", response_model=dict)
def record_payment(invoice_id: int, payment_data: dict, db: Session = Depends(get_db)):
    """Record a payment against an invoice."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        raise HTTPException(status_code=400, detail="Convert this quotation to a Tax Invoice before recording payment")

    if invoice.status == InvoiceStatus.CANCELLED:
        raise HTTPException(status_code=400, detail="Cannot make payments on a cancelled invoice")

    amount = float(payment_data.get("amount", 0.0) or 0.0)
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Payment amount must be greater than 0")

    if invoice.status == InvoiceStatus.DRAFT:
        invoice.status = InvoiceStatus.FINALIZED
        _adjust_catalog_stock_for_invoice(db, invoice, deduct=True)

    payment = InvoicePayment(
        invoice_id=invoice_id,
        payment_date=parse_date(payment_data.get("payment_date"), date.today()),
        amount=amount,
        payment_mode=payment_data.get("payment_mode", "UPI"),
        reference_number=payment_data.get("reference_number"),
        notes=payment_data.get("notes"),
    )

    db.add(payment)
    invoice.paid_amount = float(invoice.paid_amount or 0.0) + amount
    invoice.outstanding_amount = max(0.0, float(invoice.grand_total or 0.0) - invoice.paid_amount)

    update_invoice_status(invoice)
    db.commit()
    db.refresh(invoice)
    db.refresh(payment)

    return {
        "payment": serialize_model(payment),
        "invoice": serialize_invoice(invoice, include_items=False),
    }


@router.get("/{invoice_id}/payments", response_model=List[dict])
def list_invoice_payments(invoice_id: int, db: Session = Depends(get_db)):
    """List all payments for an invoice."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    payments = (
        db.query(InvoicePayment)
        .filter(InvoicePayment.invoice_id == invoice_id)
        .order_by(InvoicePayment.payment_date.desc())
        .all()
    )
    return [serialize_model(p) for p in payments]


@router.post("/{invoice_id}/notes", response_model=dict)
def create_credit_debit_note(invoice_id: int, note_data: dict, db: Session = Depends(get_db)):
    """Issue a GST Credit Note ('C') or Debit Note ('D') against an invoice."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if _normalize_doc_type(getattr(invoice, "doc_type", "INVOICE")) == "QUOTATION":
        raise HTTPException(status_code=400, detail="Cannot issue Credit/Debit Note against a Quotation")

    if invoice.status in (InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED, "Draft", "Cancelled"):
        raise HTTPException(status_code=400, detail="Cannot issue Credit/Debit Note on a Draft or Cancelled invoice")

    note_type = str(note_data.get("note_type") or "C").strip().upper()
    if note_type not in ("C", "D"):
        raise HTTPException(status_code=400, detail="note_type must be 'C' (Credit Note) or 'D' (Debit Note)")

    taxable_value = float(note_data.get("taxable_value", 0.0) or 0.0)
    if taxable_value <= 0:
        raise HTTPException(status_code=400, detail="Taxable value must be greater than 0")

    gst_rate = float(note_data.get("gst_rate", 18.0) or 0.0)
    is_interstate = bool(invoice.is_interstate)

    if is_interstate:
        igst_amount = round(taxable_value * (gst_rate / 100.0), 2)
        cgst_amount = 0.0
        sgst_amount = 0.0
    else:
        half_tax = round(taxable_value * (gst_rate / 200.0), 2)
        cgst_amount = half_tax
        sgst_amount = half_tax
        igst_amount = 0.0

    total_amount = round(taxable_value + cgst_amount + sgst_amount + igst_amount, 2)
    note_number = (note_data.get("note_number") or "").strip() or generate_note_number(db, note_type)

    note = CreditDebitNote(
        note_number=note_number,
        note_type=note_type,
        note_date=parse_date(note_data.get("note_date"), date.today()),
        invoice_id=invoice.id,
        invoice_number=invoice.invoice_number,
        customer_name=invoice.customer_name,
        customer_gstin=invoice.customer_gstin,
        place_of_supply=invoice.place_of_supply or invoice.customer_state,
        is_interstate=is_interstate,
        taxable_value=round(taxable_value, 2),
        gst_rate=gst_rate,
        cgst_amount=cgst_amount,
        sgst_amount=sgst_amount,
        igst_amount=igst_amount,
        total_amount=total_amount,
        reason=(note_data.get("reason") or "").strip() or None,
        status="Issued",
    )

    db.add(note)
    db.commit()
    db.refresh(note)
    return serialize_model(note)


@router.get("/{invoice_id}/notes", response_model=List[dict])
def list_invoice_notes(invoice_id: int, db: Session = Depends(get_db)):
    """List Credit/Debit Notes issued against an invoice."""
    invoice = db.query(Invoice).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    notes = (
        db.query(CreditDebitNote)
        .filter(CreditDebitNote.invoice_id == invoice_id)
        .order_by(CreditDebitNote.note_date.desc(), CreditDebitNote.id.desc())
        .all()
    )
    return [serialize_model(n) for n in notes]


@router.get("/{invoice_id}/eway-json")
def export_eway_bill_json(invoice_id: int, db: Session = Depends(get_db)):
    """Generate NIC E-Way Bill JSON payload for an invoice."""
    invoice = db.query(Invoice).options(joinedload(Invoice.items)).filter(Invoice.id == invoice_id).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    settings = db.query(BusinessSettings).first()
    seller_gstin = (settings.gstin or "").strip().upper() if settings else ""
    seller_name = (settings.business_name or "Business") if settings else "Business"
    seller_addr = (settings.address or "") if settings else ""
    seller_city = (settings.city or "") if settings else ""
    seller_state = (settings.state or "Uttar Pradesh") if settings else "Uttar Pradesh"
    seller_pin_raw = "".join(ch for ch in (settings.pincode or "201009") if ch.isdigit()) if settings else "201009"
    from_pin = int(seller_pin_raw[:6]) if seller_pin_raw else 201009
    from_code, _ = get_pos_code(seller_gstin, seller_state, seller_state or "Uttar Pradesh")

    buyer_gstin = (invoice.customer_gstin or "").strip().upper() or "URP"
    to_code, _ = get_pos_code(
        buyer_gstin if buyer_gstin != "URP" else "",
        invoice.place_of_supply or invoice.customer_state,
        seller_state or "Uttar Pradesh",
    )
    buyer_pin_raw = "".join(ch for ch in (invoice.customer_pincode or "") if ch.isdigit())
    to_pin = int(buyer_pin_raw[:6]) if buyer_pin_raw else from_pin

    item_list = []
    for idx, item in enumerate(invoice.items or [], start=1):
        hsn_digits = "".join(ch for ch in (item.hsn_sac or "8471") if ch.isdigit())
        hsn_int = int(hsn_digits[:8]) if hsn_digits else 8471
        raw_unit = (item.unit or "PCS").strip().upper()
        uqc = UQC_MAP.get(raw_unit, raw_unit[:3] or "PCS")
        item_list.append({
            "itemNo": idx,
            "productName": item.item_name,
            "productDesc": item.item_name,
            "hsnCode": hsn_int,
            "quantity": round(float(item.quantity or 0.0), 2),
            "qtyUnit": uqc,
            "taxableAmount": round(float(item.amount or 0.0), 2),
            "sgstRate": round(float(item.sgst_rate or 0.0), 2),
            "cgstRate": round(float(item.cgst_rate or 0.0), 2),
            "igstRate": round(float(item.igst_rate or 0.0), 2),
            "cessRate": 0,
        })

    payload = {
        "version": "1.0.0423",
        "billLists": [
            {
                "userGstin": seller_gstin,
                "supplyType": "O",
                "subSupplyType": 1,
                "docType": "INV",
                "docNo": invoice.invoice_number,
                "docDate": invoice.invoice_date.strftime("%d/%m/%Y") if invoice.invoice_date else date.today().strftime("%d/%m/%Y"),
                "fromGstin": seller_gstin,
                "fromTrdName": seller_name,
                "fromAddr1": seller_addr[:120],
                "fromAddr2": "",
                "fromPlace": seller_city[:50],
                "fromPincode": from_pin,
                "fromStateCode": int(from_code) if from_code.isdigit() else 9,
                "actFromStateCode": int(from_code) if from_code.isdigit() else 9,
                "toGstin": buyer_gstin,
                "toTrdName": (invoice.customer_name or "Customer")[:100],
                "toAddr1": (invoice.customer_address or invoice.customer_city or "")[:120],
                "toAddr2": "",
                "toPlace": (invoice.customer_city or invoice.place_of_supply or "")[:50],
                "toPincode": to_pin,
                "toStateCode": int(to_code) if to_code.isdigit() else 9,
                "actToStateCode": int(to_code) if to_code.isdigit() else 9,
                "transactionType": 1,
                "totalValue": round(float(invoice.subtotal_selling or 0.0), 2),
                "cgstValue": round(float(invoice.total_cgst or 0.0), 2),
                "sgstValue": round(float(invoice.total_sgst or 0.0), 2),
                "igstValue": round(float(invoice.total_igst or 0.0), 2),
                "cessValue": 0.0,
                "totInvValue": round(float(invoice.grand_total or 0.0), 2),
                "transMode": 1,
                "transDistance": 0,
                "itemList": item_list,
            }
        ],
    }

    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in invoice.invoice_number)
    return Response(
        content=json.dumps(payload, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="EWayBill_{safe_num}.json"'},
    )