from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from database import get_db
from generators.pdf import generate_customer_statement_pdf
from models import Customer, Invoice

router = APIRouter()

VALID_CUSTOMER_COLUMNS = {
    col.name for col in Customer.__table__.columns if col.name not in ("id", "created_at", "updated_at")
}


def serialize_customer(customer: Customer, include_stats: bool = True) -> dict:
    data = {k: v for k, v in customer.__dict__.items() if not k.startswith("_") and k != "invoices"}
    if include_stats:
        active_invoices = [
            inv
            for inv in (customer.invoices or [])
            if inv.status != "Cancelled" and (getattr(inv, "doc_type", None) or "INVOICE") == "INVOICE"
        ]
        data["total_invoices"] = len(active_invoices)
        data["outstanding_balance"] = float(
            sum(
                inv.outstanding_amount or 0.0
                for inv in active_invoices
                if inv.status in ("Finalized", "Partially Paid", "Overdue")
            )
        )
    return data


@router.get("", response_model=List[dict])
@router.get("/", response_model=List[dict])
def list_customers(
    skip: int = 0,
    limit: int = 200,
    search: Optional[str] = Query(None, description="Search by name, phone, or email"),
    email: Optional[str] = Query(None, description="Filter by exact email"),
    db: Session = Depends(get_db),
):
    """List all customers with optional search."""
    query = db.query(Customer).options(joinedload(Customer.invoices))
    if email:
        query = query.filter(Customer.email == email)
    if search:
        query = query.filter(
            or_(
                Customer.name.ilike(f"%{search}%"),
                Customer.mobile.ilike(f"%{search}%"),
                Customer.email.ilike(f"%{search}%"),
            )
        )
    customers = query.order_by(Customer.name.asc()).offset(skip).limit(limit).all()
    return [serialize_customer(c) for c in customers]


@router.post("", response_model=dict)
@router.post("/", response_model=dict)
def create_customer(customer_data: dict, db: Session = Depends(get_db)):
    """Create a new customer."""
    mobile = (customer_data.get("mobile") or "").strip()
    email = (customer_data.get("email") or "").strip() or None

    filters = []
    if mobile:
        filters.append(Customer.mobile == mobile)
    if email:
        filters.append(Customer.email == email)

    if filters:
        existing = db.query(Customer).filter(or_(*filters)).first()
        if existing:
            return serialize_customer(existing)

    filtered_data = {k: v for k, v in customer_data.items() if k in VALID_CUSTOMER_COLUMNS}
    filtered_data["email"] = email
    customer = Customer(**filtered_data)
    db.add(customer)
    db.commit()
    db.refresh(customer)
    return serialize_customer(customer)


@router.put("/{customer_id}", response_model=dict)
def update_customer(customer_id: int, customer_data: dict, db: Session = Depends(get_db)):
    """Update a customer."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    for field, value in customer_data.items():
        if field in VALID_CUSTOMER_COLUMNS:
            setattr(customer, field, value)

    db.commit()
    db.refresh(customer)
    return serialize_customer(customer)


@router.delete("/{customer_id}", status_code=204)
def delete_customer(customer_id: int, db: Session = Depends(get_db)):
    """Delete a customer."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    db.delete(customer)
    db.commit()
    return


@router.get("/by-contact/{contact}", response_model=dict)
def get_customer_by_contact(contact: str, db: Session = Depends(get_db)):
    """Get customer by mobile or email."""
    customer = db.query(Customer).filter(
        or_(Customer.mobile == contact, Customer.email == contact)
    ).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return serialize_customer(customer)


@router.get("/{customer_id}/statement/pdf", response_class=FileResponse)
def download_customer_statement_pdf(customer_id: int, db: Session = Depends(get_db)):
    """Generate and download Customer Ledger / Statement PDF."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")

    invoices = (
        db.query(Invoice)
        .filter(
            Invoice.customer_id == customer_id,
            Invoice.status != "Cancelled",
            or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None)),
        )
        .order_by(Invoice.invoice_date.asc(), Invoice.id.asc())
        .all()
    )
    pdf_path = generate_customer_statement_pdf(customer, invoices)
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in (customer.name or "Customer"))
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"Statement_{safe_name}.pdf",
    )


@router.get("/{customer_id}", response_model=dict)
def get_customer(customer_id: int, db: Session = Depends(get_db)):
    """Get a specific customer."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return serialize_customer(customer)