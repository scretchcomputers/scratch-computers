from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload

from database import get_db
from models import BusinessSettings, CatalogItem, Purchase, PurchaseItem
from routers.gst import GST_STATE_CODES, get_pos_code

router = APIRouter()

VALID_PURCHASE_COLUMNS = {
    col.name
    for col in Purchase.__table__.columns
    if col.name not in ("id", "created_at", "items")
}


def serialize_purchase_item(item: PurchaseItem) -> dict:
    """Serialize purchase item model."""
    return {
        "id": item.id,
        "purchase_id": item.purchase_id,
        "catalog_item_id": item.catalog_item_id,
        "item_name": item.item_name,
        "hsn_sac": item.hsn_sac,
        "quantity": float(item.quantity or 0.0),
        "unit": item.unit,
        "purchase_price": float(item.purchase_price or 0.0),
        "gst_rate": float(item.gst_rate if item.gst_rate is not None else 18.0),
        "taxable_value": float(item.taxable_value or 0.0),
        "cgst_amount": float(item.cgst_amount or 0.0),
        "sgst_amount": float(item.sgst_amount or 0.0),
        "igst_amount": float(item.igst_amount or 0.0),
        "total_amount": float(item.total_amount or 0.0),
    }


def serialize_purchase(purchase: Purchase, include_items: bool = True) -> dict:
    """Serialize purchase model, excluding internal SQLAlchemy state."""
    data = {
        k: v
        for k, v in purchase.__dict__.items()
        if not k.startswith("_") and k != "items"
    }
    if include_items:
        data["items"] = [serialize_purchase_item(i) for i in (purchase.items or [])]
    return data


def parse_date_safe(value) -> Optional[date]:
    if value is None or value == "":
        return None
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value[:10])
        except (ValueError, TypeError):
            return None
    return None


def generate_purchase_number(db: Session) -> str:
    count = db.query(Purchase).count()
    candidate = 1001 + count
    while db.query(Purchase).filter(Purchase.purchase_number == f"PUR-{candidate}").first():
        candidate += 1
    return f"PUR-{candidate}"


def calculate_gst_for_purchase(taxable_value: float, gst_rate: float, is_interstate: bool) -> dict:
    taxable = float(taxable_value or 0.0)
    rate = float(gst_rate or 0.0)

    if is_interstate:
        igst = round(taxable * (rate / 100.0), 2)
        cgst = sgst = 0.0
    else:
        half_rate = rate / 2.0
        cgst = round(taxable * (half_rate / 100.0), 2)
        sgst = round(taxable * (half_rate / 100.0), 2)
        igst = 0.0

    return {
        "cgst_amount": cgst,
        "sgst_amount": sgst,
        "igst_amount": igst,
        "total_tax": round(cgst + sgst + igst, 2),
    }


def _resolve_seller_code(settings: Optional[BusinessSettings]) -> tuple:
    if not settings:
        return "27", "Maharashtra"
    seller_gstin = (settings.gstin or "").strip().upper()
    if len(seller_gstin) >= 2 and seller_gstin[:2] in GST_STATE_CODES:
        return seller_gstin[:2], GST_STATE_CODES[seller_gstin[:2]]
    if getattr(settings, "state_code", None) in GST_STATE_CODES:
        return settings.state_code, GST_STATE_CODES[settings.state_code]
    return get_pos_code("", settings.default_state or settings.state or "Maharashtra")


def _adjust_catalog_stock(db: Session, catalog_item_id: Optional[int], delta: float) -> None:
    if not catalog_item_id or delta == 0:
        return
    catalog_item = db.query(CatalogItem).filter(CatalogItem.id == catalog_item_id).first()
    if catalog_item:
        new_qty = float(catalog_item.stock_qty or 0.0) + float(delta)
        catalog_item.stock_qty = round(max(0.0, new_qty), 4)


def _normalize_itc(purchase_data: dict, fallback_eligible: bool = True, fallback_type: str = "Eligible") -> tuple:
    itc_type = (purchase_data.get("itc_type") or fallback_type or "Eligible").strip()
    if itc_type not in ("Eligible", "Ineligible_17_5", "RCM"):
        itc_type = "Eligible"
    if itc_type == "Ineligible_17_5":
        return False, itc_type
    itc_eligible = bool(purchase_data.get("itc_eligible", fallback_eligible))
    if not itc_eligible and itc_type == "Eligible":
        itc_type = "Ineligible_17_5"
    return itc_eligible, itc_type


@router.get("", response_model=dict)
@router.get("/", response_model=dict)
def list_purchases(
    skip: int = 0,
    limit: int = 100,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    category: Optional[str] = Query(None),
    payment_status: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    """List purchases with filters."""
    query = (
        db.query(Purchase)
        .options(joinedload(Purchase.items))
        .order_by(Purchase.purchase_date.desc(), Purchase.id.desc())
    )

    if start_date:
        query = query.filter(Purchase.purchase_date >= start_date)
    if end_date:
        query = query.filter(Purchase.purchase_date <= end_date)
    if category and category != "All":
        query = query.filter(Purchase.category == category)
    if payment_status and payment_status != "All":
        query = query.filter(Purchase.payment_status == payment_status)

    purchases = query.offset(skip).limit(limit).all()
    return {"total": len(purchases), "purchases": [serialize_purchase(p) for p in purchases]}


@router.post("", response_model=dict)
@router.post("/", response_model=dict)
def create_purchase(purchase_data: dict, db: Session = Depends(get_db)):
    """Create a single- or multi-item purchase with automatic GST, ITC, and stock update."""
    purchase_number = (purchase_data.get("purchase_number") or "").strip() or generate_purchase_number(db)

    existing = db.query(Purchase).filter(Purchase.purchase_number == purchase_number).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Purchase number {purchase_number} already exists")

    settings = db.query(BusinessSettings).first()
    seller_code, seller_state = _resolve_seller_code(settings)

    vendor_invoice_date = parse_date_safe(purchase_data.get("vendor_invoice_date"))
    purchase_date = parse_date_safe(purchase_data.get("purchase_date")) or date.today()

    vendor_gstin = (purchase_data.get("vendor_gstin") or "").strip().upper() or None
    vendor_state_input = (purchase_data.get("vendor_state") or "").strip() or None
    pos_code, pos_state = get_pos_code(vendor_gstin, vendor_state_input or seller_state, seller_state)

    if "is_interstate" in purchase_data and purchase_data["is_interstate"] is not None:
        is_interstate = bool(purchase_data["is_interstate"])
    else:
        is_interstate = pos_code != seller_code

    raw_items = purchase_data.get("items") or []
    if not raw_items:
        raw_items = [{
            "item_name": (purchase_data.get("hsn_sac") or purchase_data.get("category") or "Purchase Item"),
            "quantity": 1.0,
            "unit": "PCS",
            "purchase_price": float(purchase_data.get("taxable_value") or 0.0),
            "taxable_value": float(purchase_data.get("taxable_value") or 0.0),
            "gst_rate": float(purchase_data.get("gst_rate") if purchase_data.get("gst_rate") is not None else 18.0),
            "hsn_sac": purchase_data.get("hsn_sac"),
        }]

    total_taxable = 0.0
    total_cgst = 0.0
    total_sgst = 0.0
    total_igst = 0.0
    prepared_items = []
    hsn_list = []

    for item in raw_items:
        qty = float(item.get("quantity") or 1.0)
        price = float(item.get("purchase_price") or 0.0)
        rate = float(item.get("gst_rate") if item.get("gst_rate") is not None else 18.0)
        taxable = float(item.get("taxable_value") or 0.0)
        if taxable == 0.0 and qty > 0 and price > 0:
            taxable = round(qty * price, 2)
        elif price == 0.0 and qty > 0 and taxable > 0:
            price = round(taxable / qty, 2)

        gst_calc = calculate_gst_for_purchase(taxable, rate, is_interstate)
        total_taxable += taxable
        total_cgst += gst_calc["cgst_amount"]
        total_sgst += gst_calc["sgst_amount"]
        total_igst += gst_calc["igst_amount"]

        item_hsn = (item.get("hsn_sac") or "").strip() or None
        if item_hsn and item_hsn not in hsn_list:
            hsn_list.append(item_hsn)

        prepared_items.append({
            "catalog_item_id": item.get("catalog_item_id"),
            "item_name": (item.get("item_name") or "Item").strip(),
            "hsn_sac": item_hsn,
            "quantity": qty,
            "unit": (item.get("unit") or "PCS").strip() or "PCS",
            "purchase_price": price,
            "gst_rate": rate,
            "taxable_value": round(taxable, 2),
            "cgst_amount": gst_calc["cgst_amount"],
            "sgst_amount": gst_calc["sgst_amount"],
            "igst_amount": gst_calc["igst_amount"],
            "total_amount": round(taxable + gst_calc["total_tax"], 2),
        })

    total_tax = total_cgst + total_sgst + total_igst
    total_amount = round(total_taxable + total_tax, 2)
    summary_hsn = (purchase_data.get("hsn_sac") or "").strip() or (", ".join(hsn_list)[:50] if hsn_list else None)
    summary_rate = float(prepared_items[0]["gst_rate"]) if len(prepared_items) == 1 else float(purchase_data.get("gst_rate") or 18.0)
    itc_eligible, itc_type = _normalize_itc(purchase_data)

    purchase = Purchase(
        purchase_number=purchase_number,
        vendor_name=(purchase_data.get("vendor_name") or "").strip(),
        vendor_gstin=vendor_gstin,
        vendor_state=vendor_state_input or pos_state,
        vendor_city=(purchase_data.get("vendor_city") or "").strip() or None,
        purchase_date=purchase_date,
        vendor_invoice_date=vendor_invoice_date,
        invoice_ref_number=(purchase_data.get("invoice_ref_number") or "").strip() or None,
        category=purchase_data.get("category", "Raw Materials"),
        hsn_sac=summary_hsn,
        taxable_value=round(total_taxable, 2),
        gst_rate=summary_rate,
        cgst_amount=round(total_cgst, 2),
        sgst_amount=round(total_sgst, 2),
        igst_amount=round(total_igst, 2),
        is_interstate=is_interstate,
        place_of_supply=purchase_data.get("place_of_supply") or pos_state,
        itc_eligible=itc_eligible,
        itc_type=itc_type,
        total_amount=total_amount,
        payment_status=purchase_data.get("payment_status", "Paid"),
        notes=purchase_data.get("notes"),
    )

    db.add(purchase)
    db.flush()

    for p_item in prepared_items:
        db.add(PurchaseItem(purchase_id=purchase.id, **p_item))
        _adjust_catalog_stock(db, p_item["catalog_item_id"], p_item["quantity"])

    db.commit()
    db.refresh(purchase)
    return serialize_purchase(purchase)


@router.put("/{purchase_id}", response_model=dict)
def update_purchase(purchase_id: int, purchase_data: dict, db: Session = Depends(get_db)):
    """Update a purchase and sync multi-item totals + catalog stock."""
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")

    if "purchase_date" in purchase_data:
        purchase_data["purchase_date"] = parse_date_safe(purchase_data["purchase_date"]) or purchase.purchase_date
    if "vendor_invoice_date" in purchase_data:
        purchase_data["vendor_invoice_date"] = parse_date_safe(purchase_data["vendor_invoice_date"])
    if "vendor_gstin" in purchase_data:
        purchase_data["vendor_gstin"] = (purchase_data["vendor_gstin"] or "").strip().upper() or None

    if "itc_type" in purchase_data or "itc_eligible" in purchase_data:
        itc_eligible, itc_type = _normalize_itc(purchase_data, purchase.itc_eligible, purchase.itc_type)
        purchase_data["itc_eligible"] = itc_eligible
        purchase_data["itc_type"] = itc_type

    if "items" in purchase_data and isinstance(purchase_data["items"], list) and len(purchase_data["items"]) > 0:
        is_interstate = bool(purchase_data.get("is_interstate", purchase.is_interstate))
        total_taxable = 0.0
        total_cgst = 0.0
        total_sgst = 0.0
        total_igst = 0.0
        hsn_list = []

        # Reverse stock from old items before replacing
        for old_item in purchase.items or []:
            _adjust_catalog_stock(db, old_item.catalog_item_id, -float(old_item.quantity or 0.0))

        db.query(PurchaseItem).filter(PurchaseItem.purchase_id == purchase_id).delete()

        for item_data in purchase_data["items"]:
            qty = float(item_data.get("quantity") or 1.0)
            price = float(item_data.get("purchase_price") or 0.0)
            rate = float(item_data.get("gst_rate") if item_data.get("gst_rate") is not None else 18.0)

            taxable = float(item_data.get("taxable_value") or 0.0)
            if taxable == 0.0 and qty > 0 and price > 0:
                taxable = round(qty * price, 2)
            elif price == 0.0 and qty > 0 and taxable > 0:
                price = round(taxable / qty, 2)

            gst_calc = calculate_gst_for_purchase(taxable, rate, is_interstate)
            total_taxable += taxable
            total_cgst += gst_calc["cgst_amount"]
            total_sgst += gst_calc["sgst_amount"]
            total_igst += gst_calc["igst_amount"]

            item_hsn = (item_data.get("hsn_sac") or "").strip() or None
            if item_hsn and item_hsn not in hsn_list:
                hsn_list.append(item_hsn)

            cat_id = item_data.get("catalog_item_id")
            db.add(
                PurchaseItem(
                    purchase_id=purchase_id,
                    catalog_item_id=cat_id,
                    item_name=(item_data.get("item_name") or "Item").strip(),
                    hsn_sac=item_hsn,
                    quantity=qty,
                    unit=(item_data.get("unit") or "PCS").strip() or "PCS",
                    purchase_price=price,
                    gst_rate=rate,
                    taxable_value=round(taxable, 2),
                    cgst_amount=gst_calc["cgst_amount"],
                    sgst_amount=gst_calc["sgst_amount"],
                    igst_amount=gst_calc["igst_amount"],
                    total_amount=round(taxable + gst_calc["total_tax"], 2),
                )
            )
            _adjust_catalog_stock(db, cat_id, qty)

        purchase_data["taxable_value"] = round(total_taxable, 2)
        purchase_data["cgst_amount"] = round(total_cgst, 2)
        purchase_data["sgst_amount"] = round(total_sgst, 2)
        purchase_data["igst_amount"] = round(total_igst, 2)
        purchase_data["total_amount"] = round(total_taxable + total_cgst + total_sgst + total_igst, 2)
        if not (purchase_data.get("hsn_sac") or "").strip() and hsn_list:
            purchase_data["hsn_sac"] = ", ".join(hsn_list)[:50]
        if len(purchase_data["items"]) == 1:
            purchase_data["gst_rate"] = float(purchase_data["items"][0].get("gst_rate") or 18.0)

    for field, value in purchase_data.items():
        if field in VALID_PURCHASE_COLUMNS:
            setattr(purchase, field, value)

    db.commit()
    db.refresh(purchase)
    return serialize_purchase(purchase)


@router.delete("/{purchase_id}", status_code=204)
def delete_purchase(purchase_id: int, db: Session = Depends(get_db)):
    """Delete a purchase and reverse catalog stock added by it."""
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")

    for item in purchase.items or []:
        _adjust_catalog_stock(db, item.catalog_item_id, -float(item.quantity or 0.0))

    db.delete(purchase)
    db.commit()
    return


@router.get("/{purchase_id}", response_model=dict)
def get_purchase(purchase_id: int, db: Session = Depends(get_db)):
    """Get a specific purchase."""
    purchase = db.query(Purchase).options(joinedload(Purchase.items)).filter(Purchase.id == purchase_id).first()
    if not purchase:
        raise HTTPException(status_code=404, detail="Purchase not found")
    return serialize_purchase(purchase)