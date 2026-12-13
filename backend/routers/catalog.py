import csv
import io
import os
import re
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from config import get_runtime_dir
from database import get_db
from models import CatalogItem, InvoiceItem, ProductBundle, ProductBundleItem, PurchaseItem

router = APIRouter()

DEFAULT_HSN_MAP = {
    "monitors": "85285200",
    "monitor": "85285200",
    "motherboards": "84733020",
    "motherboard": "84733020",
    "processor": "84733010",
    "cpu": "84733010",
    "ram": "84733099",
    "graphics card": "84733099",
    "gpu": "84733099",
    "cpu coolers": "84733099",
    "cpu cooler": "84733099",
    "power supplies": "85044090",
    "power supply": "85044090",
    "power supply unit": "85044090",
    "psu": "85044090",
    "ssd": "84717090",
    "hard drive": "84717020",
    "hdd": "84717020",
    "storage": "84717090",
}


def _normalize_warranty_unit(value: Any) -> str:
    cleaned = str(value or "months").strip().lower()
    return "years" if cleaned in ("year", "years", "yr", "yrs", "y") else "months"


def _parse_bool(value: Any, default: bool = False) -> bool:
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    s = str(value).strip().lower()
    if s in ("1", "true", "yes", "y", "incl", "inclusive"):
        return True
    if s in ("0", "false", "no", "n", "excl", "exclusive"):
        return False
    return default


def serialize_catalog_item(item: CatalogItem) -> dict:
    """Serialize catalog item model."""
    return {
        "id": item.id,
        "name": item.name,
        "sku": item.sku,
        "hsn_sac": item.hsn_sac,
        "unit": item.unit,
        "purchase_price": float(item.purchase_price or 0.0),
        "selling_price": float(item.selling_price or 0.0),
        "purchase_gst_inclusive": bool(getattr(item, "purchase_gst_inclusive", False)),
        "selling_gst_inclusive": bool(getattr(item, "selling_gst_inclusive", False)),
        "gst_rate": float(item.gst_rate if item.gst_rate is not None else 18.0),
        "warranty_months": int(getattr(item, "warranty_months", 0) or 0),
        "warranty_unit": _normalize_warranty_unit(getattr(item, "warranty_unit", "months")),
        "stock_qty": float(item.stock_qty or 0.0),
        "low_stock_threshold": float(item.low_stock_threshold if item.low_stock_threshold is not None else 5.0),
        "is_active": item.is_active,
        "description": item.description,
    }


def serialize_bundle(bundle: ProductBundle) -> dict:
    """Serialize PC Build Bundle with live catalog item pricing & stock."""
    items_out = []
    total_selling = 0.0
    total_purchase = 0.0
    all_in_stock = True
    shortage_count = 0

    for bi in bundle.items or []:
        ci = bi.catalog_item
        if not ci or not ci.is_active:
            continue
        qty = float(bi.quantity or 1.0)
        selling = float(ci.selling_price or 0.0)
        purchase = float(ci.purchase_price or 0.0)
        stock = float(ci.stock_qty or 0.0)
        if stock < qty:
            all_in_stock = False
            shortage_count += 1
        total_selling += qty * selling
        total_purchase += qty * purchase
        items_out.append({
            "id": bi.id,
            "catalog_item_id": ci.id,
            "quantity": qty,
            "item_name": ci.name,
            "sku": ci.sku or "",
            "hsn_sac": ci.hsn_sac or "",
            "unit": ci.unit or "PCS",
            "purchase_price": purchase,
            "selling_price": selling,
            "purchase_gst_inclusive": bool(getattr(ci, "purchase_gst_inclusive", False)),
            "selling_gst_inclusive": bool(getattr(ci, "selling_gst_inclusive", False)),
            "gst_rate": float(ci.gst_rate if ci.gst_rate is not None else 18.0),
            "warranty_months": int(getattr(ci, "warranty_months", 0) or 0),
            "warranty_unit": _normalize_warranty_unit(getattr(ci, "warranty_unit", "months")),
            "stock_qty": stock,
        })
    return {
        "id": bundle.id,
        "name": bundle.name,
        "description": bundle.description or "",
        "items": items_out,
        "total_selling_price": round(total_selling, 2),
        "total_purchase_price": round(total_purchase, 2),
        "estimated_profit": round(total_selling - total_purchase, 2),
        "all_in_stock": all_in_stock and len(items_out) > 0,
        "shortage_count": shortage_count,
    }


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    s = str(value).strip()
    if s.lower() == "nan":
        return ""
    s = (
        s.replace("\u201d", '"')
        .replace("\u201c", '"')
        .replace("\u2019", "'")
        .replace("\u2013", "-")
        .replace("\u2014", "-")
    )
    return re.sub(r"\s+", " ", s).strip()


def _parse_float(value: Any, default: float = 0.0) -> float:
    if value is None or value == "":
        return default
    if isinstance(value, (int, float)):
        return float(value)
    cleaned = re.sub(r"[,\u20b9\s]", "", str(value))
    try:
        return float(cleaned)
    except ValueError:
        return default


def _parse_int(value: Any, default: int = 0) -> int:
    return int(round(_parse_float(value, float(default))))


def _infer_hsn(sheet_name: str, category: str, storage_type: str = "") -> str:
    st = storage_type.strip().lower()
    if st in ("hard drive", "hdd"):
        return "84717020"
    if st == "ssd":
        return "84717090"
    for candidate in (category.strip().lower(), sheet_name.strip().lower()):
        if candidate in DEFAULT_HSN_MAP:
            return DEFAULT_HSN_MAP[candidate]
    return "84733099"


def _extract_rows_from_records(records: List[Dict[str, Any]], sheet_name: str = "") -> List[Dict[str, Any]]:
    extracted: List[Dict[str, Any]] = []
    for raw in records:
        norm = {str(k).strip().lower(): v for k, v in raw.items() if k is not None}

        def pick(candidates: List[str]) -> Any:
            for c in candidates:
                if c in norm and norm[c] not in (None, ""):
                    return norm[c]
            for c in candidates:
                for k, v in norm.items():
                    if c in k and v not in (None, ""):
                        return v
            return None

        name = _clean_text(pick(["model / product name", "product name", "item name", "name", "model"]))
        if not name:
            continue

        sku = _clean_text(pick(["sku", "storage id", "component id", "part no", "id"])) or None
        category = _clean_text(pick(["category", "storage type"])) or sheet_name
        storage_type = _clean_text(pick(["storage type"]))
        brand = _clean_text(pick(["brand"]))
        if brand.lower() == "unspecified":
            brand = ""

        hsn_sac = _clean_text(pick(["hsn_sac", "hsn/sac", "hsn code", "hsn"]))
        if not hsn_sac:
            hsn_sac = _infer_hsn(sheet_name, category, storage_type)

        unit = (_clean_text(pick(["unit", "uqc"])) or "PCS").upper()[:20]
        purchase_price = max(0.0, _parse_float(pick(["purchase_price", "purchase price", "cost price", "cost"]), 0.0))
        selling_price = max(0.0, _parse_float(pick(["selling_price", "selling price", "sale price", "rate", "mrp", "price"]), 0.0))
        purchase_gst_inclusive = _parse_bool(pick(["purchase_gst_inclusive", "purchase gst incl", "cost gst incl"]), False)
        selling_gst_inclusive = _parse_bool(pick(["selling_gst_inclusive", "selling gst incl", "sale gst incl", "gst inclusive"]), False)
        gst_rate = _parse_float(pick(["gst_rate", "gst %", "gst%", "gst", "tax rate"]), 18.0)
        warranty_months = max(0, _parse_int(pick(["warranty_months", "warranty (months)", "warranty"]), 0))
        warranty_unit = _normalize_warranty_unit(pick(["warranty_unit", "warranty unit"]))
        stock_qty = max(0.0, _parse_float(pick(["stock_qty", "stock qty", "stock", "qty", "quantity"]), 0.0))
        low_stock_threshold = max(0.0, _parse_float(pick(["low_stock_threshold", "low stock", "reorder"]), 5.0))

        explicit_desc = _clean_text(pick(["description", "specs"]))
        if explicit_desc:
            description = explicit_desc
        else:
            specs = _clean_text(
                pick(["source specifications", "key specs / form factor", "key specs / vram", "warranty information"])
            )
            parts = [
                f"Category: {category}" if category else "",
                f"Brand: {brand}" if brand else "",
                specs,
            ]
            description = " | ".join([p for p in parts if p]) or None

        extracted.append({
            "name": name[:255],
            "sku": sku[:100] if sku else None,
            "hsn_sac": hsn_sac[:50] if hsn_sac else None,
            "unit": unit,
            "purchase_price": purchase_price,
            "selling_price": selling_price,
            "purchase_gst_inclusive": purchase_gst_inclusive,
            "selling_gst_inclusive": selling_gst_inclusive,
            "gst_rate": gst_rate,
            "warranty_months": warranty_months,
            "warranty_unit": warranty_unit,
            "stock_qty": stock_qty,
            "low_stock_threshold": low_stock_threshold,
            "description": description,
        })
    return extracted


@router.get("", response_model=dict)
@router.get("/", response_model=dict)
def list_catalog(
    skip: int = 0,
    limit: int = 5000,
    search: Optional[str] = Query(None, description="Search by name, SKU, HSN, or description"),
    low_stock: bool = Query(False, description="Show only low stock items"),
    db: Session = Depends(get_db),
):
    """List catalog items with optional search and low stock filter."""
    query = db.query(CatalogItem).filter(CatalogItem.is_active == True)

    if search:
        search_term = f"%{search}%"
        query = query.filter(
            or_(
                CatalogItem.name.ilike(search_term),
                CatalogItem.sku.ilike(search_term),
                CatalogItem.hsn_sac.ilike(search_term),
                CatalogItem.description.ilike(search_term),
            )
        )

    if low_stock:
        query = query.filter(CatalogItem.stock_qty <= CatalogItem.low_stock_threshold)

    items = query.order_by(CatalogItem.name).offset(skip).limit(limit).all()
    return {"total": len(items), "items": [serialize_catalog_item(i) for i in items]}


@router.get("/export", response_class=FileResponse)
def export_catalog(
    format: str = Query("xlsx", description="xlsx or csv"),
    db: Session = Depends(get_db),
):
    """Export all active catalog items to Excel (.xlsx) or CSV."""
    items = (
        db.query(CatalogItem)
        .filter(CatalogItem.is_active == True)
        .order_by(CatalogItem.sku.asc(), CatalogItem.name.asc())
        .all()
    )
    reports_dir = get_runtime_dir("reports")
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    headers = [
        "sku", "name", "hsn_sac", "unit", "purchase_price", "purchase_gst_inclusive",
        "selling_price", "selling_gst_inclusive", "gst_rate", "warranty_months",
        "warranty_unit", "stock_qty", "low_stock_threshold", "description",
    ]

    if format.lower() == "csv":
        filepath = os.path.join(reports_dir, f"products_export_{ts}.csv")
        with open(filepath, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            writer.writerow(headers)
            for item in items:
                writer.writerow([
                    item.sku or "",
                    item.name,
                    item.hsn_sac or "",
                    item.unit or "PCS",
                    float(item.purchase_price or 0.0),
                    bool(getattr(item, "purchase_gst_inclusive", False)),
                    float(item.selling_price or 0.0),
                    bool(getattr(item, "selling_gst_inclusive", False)),
                    float(item.gst_rate if item.gst_rate is not None else 18.0),
                    int(getattr(item, "warranty_months", 0) or 0),
                    _normalize_warranty_unit(getattr(item, "warranty_unit", "months")),
                    float(item.stock_qty or 0.0),
                    float(item.low_stock_threshold if item.low_stock_threshold is not None else 5.0),
                    item.description or "",
                ])
        return FileResponse(filepath, media_type="text/csv", filename=f"Scratch_Products_{ts}.csv")

    wb = Workbook()
    ws = wb.active
    ws.title = "Products"
    fill = PatternFill(start_color="1E40AF", end_color="1E40AF", fill_type="solid")
    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = fill
        cell.alignment = Alignment(horizontal="center")

    for row_idx, item in enumerate(items, 2):
        ws.cell(row=row_idx, column=1, value=item.sku or "")
        ws.cell(row=row_idx, column=2, value=item.name)
        ws.cell(row=row_idx, column=3, value=item.hsn_sac or "")
        ws.cell(row=row_idx, column=4, value=item.unit or "PCS")
        ws.cell(row=row_idx, column=5, value=float(item.purchase_price or 0.0))
        ws.cell(row=row_idx, column=6, value="Yes" if getattr(item, "purchase_gst_inclusive", False) else "No")
        ws.cell(row=row_idx, column=7, value=float(item.selling_price or 0.0))
        ws.cell(row=row_idx, column=8, value="Yes" if getattr(item, "selling_gst_inclusive", False) else "No")
        ws.cell(row=row_idx, column=9, value=float(item.gst_rate if item.gst_rate is not None else 18.0))
        ws.cell(row=row_idx, column=10, value=int(getattr(item, "warranty_months", 0) or 0))
        ws.cell(row=row_idx, column=11, value=_normalize_warranty_unit(getattr(item, "warranty_unit", "months")))
        ws.cell(row=row_idx, column=12, value=float(item.stock_qty or 0.0))
        ws.cell(row=row_idx, column=13, value=float(item.low_stock_threshold if item.low_stock_threshold is not None else 5.0))
        ws.cell(row=row_idx, column=14, value=item.description or "")

    ws.freeze_panes = "A2"
    widths = [14, 52, 14, 8, 15, 20, 15, 20, 10, 16, 14, 11, 18, 42]
    for idx, w in enumerate(widths, 1):
        ws.column_dimensions[ws.cell(row=1, column=idx).column_letter].width = w

    filepath = os.path.join(reports_dir, f"products_export_{ts}.xlsx")
    wb.save(filepath)
    return FileResponse(
        filepath,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename=f"Scratch_Products_{ts}.xlsx",
    )


@router.get("/import-template", response_class=FileResponse)
def download_import_template():
    """Download a sample Excel template for bulk product import."""
    reports_dir = get_runtime_dir("reports")
    filepath = os.path.join(reports_dir, "product_import_template.xlsx")
    wb = Workbook()
    ws = wb.active
    ws.title = "Products_Import"

    headers = [
        "sku", "name", "hsn_sac", "unit", "purchase_price", "purchase_gst_inclusive",
        "selling_price", "selling_gst_inclusive", "gst_rate", "warranty_months",
        "warranty_unit", "stock_qty", "low_stock_threshold", "description",
    ]
    fill = PatternFill(start_color="1E40AF", end_color="1E40AF", fill_type="solid")
    for col_idx, h in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=h)
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = fill
        cell.alignment = Alignment(horizontal="center")

    sample = [
        "GPU-001", "MSI GeForce RTX 4060 Ventus 2X 8GB", "84733099", "PCS",
        24500, "No", 28500, "Yes", 18, 36, "years", 5, 2, "8GB GDDR6",
    ]
    for col_idx, val in enumerate(sample, 1):
        ws.cell(row=2, column=col_idx, value=val)

    widths = [14, 48, 14, 8, 15, 20, 15, 20, 10, 16, 14, 11, 18, 42]
    for idx, w in enumerate(widths, 1):
        ws.column_dimensions[ws.cell(row=1, column=idx).column_letter].width = w

    wb.save(filepath)
    return FileResponse(
        filepath,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="Scratch_Product_Import_Template.xlsx",
    )


@router.post("/import", response_model=dict)
async def import_catalog(
    file: UploadFile = File(...),
    update_existing: bool = Form(True),
    db: Session = Depends(get_db),
):
    """Bulk import products from .xlsx (single or multi-sheet hardware workbook) or .csv."""
    content = await file.read()
    filename = (file.filename or "").lower()

    parsed_rows: List[Dict[str, Any]] = []
    try:
        if filename.endswith(".csv"):
            text_stream = io.StringIO(content.decode("utf-8-sig", errors="replace"))
            records = list(csv.DictReader(text_stream))
            parsed_rows = _extract_rows_from_records(records)
        elif filename.endswith(".xlsx"):
            wb = load_workbook(io.BytesIO(content), data_only=True, read_only=True)
            for sheet_name in wb.sheetnames:
                if sheet_name.strip().lower() in ("read me", "readme", "instructions"):
                    continue
                ws = wb[sheet_name]
                all_rows = list(ws.iter_rows(values_only=True))
                if len(all_rows) < 2:
                    continue
                headers = [str(h or "").strip() for h in all_rows[0]]
                if not any("name" in h.lower() or "model" in h.lower() for h in headers):
                    continue
                records = [dict(zip(headers, r)) for r in all_rows[1:] if any(r)]
                parsed_rows.extend(_extract_rows_from_records(records, sheet_name=sheet_name))
            wb.close()
        else:
            raise HTTPException(status_code=400, detail="Unsupported file type. Upload an .xlsx or .csv file.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to read uploaded file: {exc}")

    if not parsed_rows:
        raise HTTPException(status_code=400, detail="No valid product rows found in the uploaded file.")

    existing_items = db.query(CatalogItem).all()
    by_sku: Dict[str, CatalogItem] = {
        (it.sku or "").strip().upper(): it
        for it in existing_items
        if (it.sku or "").strip()
    }
    by_name: Dict[str, CatalogItem] = {
        (it.name or "").strip().lower(): it
        for it in existing_items
        if (it.name or "").strip()
    }

    created = 0
    updated = 0
    skipped = 0

    for row in parsed_rows:
        sku_key = (row["sku"] or "").strip().upper()
        name_key = row["name"].strip().lower()
        match = by_sku.get(sku_key) if sku_key else None
        if not match and not sku_key:
            match = by_name.get(name_key)

        if match:
            if not update_existing:
                skipped += 1
                continue
            match.name = row["name"]
            match.is_active = True
            if row["sku"]:
                match.sku = row["sku"]
            if row["hsn_sac"]:
                match.hsn_sac = row["hsn_sac"]
            if row["unit"]:
                match.unit = row["unit"]
            if row["purchase_price"] > 0:
                match.purchase_price = row["purchase_price"]
            if row["selling_price"] > 0:
                match.selling_price = row["selling_price"]
            match.purchase_gst_inclusive = row["purchase_gst_inclusive"]
            match.selling_gst_inclusive = row["selling_gst_inclusive"]
            if row["gst_rate"] >= 0:
                match.gst_rate = row["gst_rate"]
            if row["warranty_months"] > 0:
                match.warranty_months = row["warranty_months"]
                match.warranty_unit = row["warranty_unit"]
            if row["stock_qty"] > 0:
                match.stock_qty = row["stock_qty"]
            if row["description"]:
                match.description = row["description"]
            updated += 1
        else:
            new_item = CatalogItem(
                name=row["name"],
                sku=row["sku"],
                hsn_sac=row["hsn_sac"],
                unit=row["unit"],
                purchase_price=row["purchase_price"],
                selling_price=row["selling_price"],
                purchase_gst_inclusive=row["purchase_gst_inclusive"],
                selling_gst_inclusive=row["selling_gst_inclusive"],
                gst_rate=row["gst_rate"],
                warranty_months=row["warranty_months"],
                warranty_unit=row["warranty_unit"],
                stock_qty=row["stock_qty"],
                low_stock_threshold=row["low_stock_threshold"],
                is_active=True,
                description=row["description"],
            )
            db.add(new_item)
            if sku_key:
                by_sku[sku_key] = new_item
            by_name[name_key] = new_item
            created += 1

    db.commit()
    return {
        "total_processed": len(parsed_rows),
        "created": created,
        "updated": updated,
        "skipped": skipped,
    }


@router.post("/bulk-update", response_model=dict)
def bulk_update_catalog(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Bulk update GST, HSN, Warranty, Markup %, GST-Inclusive flags, Inline Edits, or Soft-Delete."""
    action = str(payload.get("action") or "update").strip().lower()

    if action == "inline_batch":
        updates = payload.get("updates") or []
        if not updates:
            raise HTTPException(status_code=400, detail="No product updates supplied")
        updated_count = 0
        for row in updates:
            item_id = int(row.get("id") or 0)
            item = db.query(CatalogItem).filter(CatalogItem.id == item_id, CatalogItem.is_active == True).first()
            if not item:
                continue
            if "purchase_price" in row:
                item.purchase_price = max(0.0, float(row["purchase_price"] or 0.0))
            if "selling_price" in row:
                item.selling_price = max(0.0, float(row["selling_price"] or 0.0))
            if "purchase_gst_inclusive" in row:
                item.purchase_gst_inclusive = bool(row["purchase_gst_inclusive"])
            if "selling_gst_inclusive" in row:
                item.selling_gst_inclusive = bool(row["selling_gst_inclusive"])
            if "stock_qty" in row:
                item.stock_qty = max(0.0, float(row["stock_qty"] or 0.0))
            if "warranty_months" in row:
                item.warranty_months = max(0, int(row["warranty_months"] or 0))
            if "warranty_unit" in row:
                item.warranty_unit = _normalize_warranty_unit(row["warranty_unit"])
            if "gst_rate" in row:
                item.gst_rate = max(0.0, float(row["gst_rate"] or 0.0))
            updated_count += 1
        db.commit()
        return {"updated": updated_count, "deleted": 0}

    ids = [int(i) for i in (payload.get("ids") or []) if int(i) > 0]
    if not ids:
        raise HTTPException(status_code=400, detail="Select at least one product")

    items = db.query(CatalogItem).filter(CatalogItem.id.in_(ids), CatalogItem.is_active == True).all()
    if not items:
        raise HTTPException(status_code=404, detail="No matching active products found")

    if action == "delete":
        db.query(InvoiceItem).filter(InvoiceItem.catalog_item_id.in_(ids)).update(
            {"catalog_item_id": None}, synchronize_session=False
        )
        db.query(PurchaseItem).filter(PurchaseItem.catalog_item_id.in_(ids)).update(
            {"catalog_item_id": None}, synchronize_session=False
        )
        for item in items:
            item.is_active = False
        db.commit()
        return {"updated": 0, "deleted": len(items)}

    markup_pct = payload.get("markup_pct")
    gst_rate = payload.get("gst_rate")
    warranty_months = payload.get("warranty_months")
    warranty_unit = payload.get("warranty_unit")
    hsn_sac = payload.get("hsn_sac")
    low_stock_threshold = payload.get("low_stock_threshold")
    purchase_gst_inclusive = payload.get("purchase_gst_inclusive")
    selling_gst_inclusive = payload.get("selling_gst_inclusive")

    updated_count = 0
    for item in items:
        if markup_pct not in (None, "") and float(item.purchase_price or 0.0) > 0:
            pct = float(markup_pct)
            item.selling_price = round(float(item.purchase_price) * (1.0 + pct / 100.0), 2)
        if gst_rate not in (None, ""):
            item.gst_rate = max(0.0, float(gst_rate))
        if warranty_months not in (None, ""):
            item.warranty_months = max(0, int(warranty_months))
        if warranty_unit not in (None, ""):
            item.warranty_unit = _normalize_warranty_unit(warranty_unit)
        if hsn_sac is not None and str(hsn_sac).strip():
            item.hsn_sac = str(hsn_sac).strip()[:50]
        if low_stock_threshold not in (None, ""):
            item.low_stock_threshold = max(0.0, float(low_stock_threshold))
        if purchase_gst_inclusive is not None:
            item.purchase_gst_inclusive = bool(purchase_gst_inclusive)
        if selling_gst_inclusive is not None:
            item.selling_gst_inclusive = bool(selling_gst_inclusive)
        updated_count += 1

    db.commit()
    return {"updated": updated_count, "deleted": 0}


@router.post("", response_model=dict)
@router.post("/", response_model=dict)
def create_catalog_item(item_data: dict, db: Session = Depends(get_db)):
    """Create a new catalog item."""
    name = (item_data.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name is required")

    sku = (item_data.get("sku") or "").strip() or None
    if sku:
        existing = db.query(CatalogItem).filter(CatalogItem.sku == sku, CatalogItem.is_active == True).first()
        if existing:
            raise HTTPException(status_code=400, detail=f"SKU '{sku}' already exists")

    item = CatalogItem(
        name=name,
        sku=sku,
        hsn_sac=(item_data.get("hsn_sac") or "").strip() or None,
        unit=item_data.get("unit", "PCS") or "PCS",
        purchase_price=float(item_data.get("purchase_price", 0.0) or 0.0),
        selling_price=float(item_data.get("selling_price", 0.0) or 0.0),
        purchase_gst_inclusive=bool(item_data.get("purchase_gst_inclusive", False)),
        selling_gst_inclusive=bool(item_data.get("selling_gst_inclusive", False)),
        gst_rate=float(item_data.get("gst_rate", 18.0) if item_data.get("gst_rate") is not None else 18.0),
        warranty_months=max(0, int(item_data.get("warranty_months", 0) or 0)),
        warranty_unit=_normalize_warranty_unit(item_data.get("warranty_unit")),
        stock_qty=float(item_data.get("stock_qty", 0.0) or 0.0),
        low_stock_threshold=float(item_data.get("low_stock_threshold", 5.0) if item_data.get("low_stock_threshold") is not None else 5.0),
        is_active=item_data.get("is_active", True),
        description=item_data.get("description"),
    )

    db.add(item)
    db.commit()
    db.refresh(item)
    return serialize_catalog_item(item)


# --- PC Build Bundles Routes ---

@router.get("/bundles", response_model=dict)
def list_bundles(db: Session = Depends(get_db)):
    """List all saved PC Build Bundles / Presets."""
    bundles = (
        db.query(ProductBundle)
        .options(joinedload(ProductBundle.items).joinedload(ProductBundleItem.catalog_item))
        .filter(ProductBundle.is_active == True)
        .order_by(ProductBundle.name.asc())
        .all()
    )
    return {"bundles": [serialize_bundle(b) for b in bundles]}


@router.post("/bundles", response_model=dict)
def create_bundle(payload: dict, db: Session = Depends(get_db)):
    """Create a reusable PC Build Bundle / Preset."""
    name = (payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Bundle name is required")

    items_payload = payload.get("items") or []
    if not items_payload:
        raise HTTPException(status_code=400, detail="Select at least one product for the bundle")

    existing = db.query(ProductBundle).filter(ProductBundle.name == name).first()
    if existing:
        if not existing.is_active:
            existing.is_active = True
            existing.description = (payload.get("description") or "").strip() or None
            db.query(ProductBundleItem).filter(ProductBundleItem.bundle_id == existing.id).delete()
            bundle = existing
        else:
            raise HTTPException(status_code=400, detail=f"Bundle '{name}' already exists")
    else:
        bundle = ProductBundle(
            name=name,
            description=(payload.get("description") or "").strip() or None,
            is_active=True,
        )
        db.add(bundle)
        db.flush()

    for row in items_payload:
        cid = int(row.get("catalog_item_id") or 0)
        qty = float(row.get("quantity") or 1.0)
        if cid > 0 and qty > 0:
            db.add(ProductBundleItem(bundle_id=bundle.id, catalog_item_id=cid, quantity=qty))

    db.commit()
    loaded = (
        db.query(ProductBundle)
        .options(joinedload(ProductBundle.items).joinedload(ProductBundleItem.catalog_item))
        .filter(ProductBundle.id == bundle.id)
        .first()
    )
    return serialize_bundle(loaded)


@router.put("/bundles/{bundle_id}", response_model=dict)
def update_bundle(bundle_id: int, payload: dict, db: Session = Depends(get_db)):
    """Update a saved PC Build Bundle."""
    bundle = db.query(ProductBundle).filter(ProductBundle.id == bundle_id).first()
    if not bundle:
        raise HTTPException(status_code=404, detail="Bundle not found")

    if "name" in payload and str(payload["name"]).strip():
        bundle.name = str(payload["name"]).strip()
    if "description" in payload:
        bundle.description = (payload.get("description") or "").strip() or None

    if "items" in payload:
        items_payload = payload.get("items") or []
        if not items_payload:
            raise HTTPException(status_code=400, detail="Bundle must contain at least one product")
        db.query(ProductBundleItem).filter(ProductBundleItem.bundle_id == bundle.id).delete()
        for row in items_payload:
            cid = int(row.get("catalog_item_id") or 0)
            qty = float(row.get("quantity") or 1.0)
            if cid > 0 and qty > 0:
                db.add(ProductBundleItem(bundle_id=bundle.id, catalog_item_id=cid, quantity=qty))

    db.commit()
    loaded = (
        db.query(ProductBundle)
        .options(joinedload(ProductBundle.items).joinedload(ProductBundleItem.catalog_item))
        .filter(ProductBundle.id == bundle.id)
        .first()
    )
    return serialize_bundle(loaded)


@router.delete("/bundles/{bundle_id}", status_code=204)
def delete_bundle(bundle_id: int, db: Session = Depends(get_db)):
    """Delete a saved PC Build Bundle."""
    bundle = db.query(ProductBundle).filter(ProductBundle.id == bundle_id).first()
    if not bundle:
        raise HTTPException(status_code=404, detail="Bundle not found")
    db.delete(bundle)
    db.commit()
    return


# --- Individual Catalog Item Routes ---

@router.post("/{item_id}/restock", response_model=dict)
def restock_catalog_item(item_id: int, payload: dict, db: Session = Depends(get_db)):
    """Quickly add stock quantity and optionally update purchase/selling price."""
    item = db.query(CatalogItem).filter(CatalogItem.id == item_id, CatalogItem.is_active == True).first()
    if not item:
        raise HTTPException(status_code=404, detail="Catalog item not found")

    qty_added = float(payload.get("qty_added") or payload.get("quantity") or 0.0)
    if qty_added <= 0:
        raise HTTPException(status_code=400, detail="Added quantity must be greater than 0")

    item.stock_qty = round(float(item.stock_qty or 0.0) + qty_added, 4)

    if payload.get("new_purchase_price") not in (None, ""):
        item.purchase_price = max(0.0, float(payload["new_purchase_price"]))
    if payload.get("new_selling_price") not in (None, ""):
        item.selling_price = max(0.0, float(payload["new_selling_price"]))

    db.commit()
    db.refresh(item)
    return serialize_catalog_item(item)


@router.put("/{item_id}", response_model=dict)
def update_catalog_item(item_id: int, item_data: dict, db: Session = Depends(get_db)):
    """Update a catalog item."""
    item = db.query(CatalogItem).filter(CatalogItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Catalog item not found")

    if "sku" in item_data:
        sku = (item_data.get("sku") or "").strip() or None
        item_data["sku"] = sku
        if sku:
            existing = db.query(CatalogItem).filter(
                CatalogItem.sku == sku,
                CatalogItem.id != item_id,
                CatalogItem.is_active == True,
            ).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"SKU '{sku}' already exists")

    if item_data.get("is_active") is False:
        db.query(InvoiceItem).filter(InvoiceItem.catalog_item_id == item_id).update({"catalog_item_id": None})
        db.query(PurchaseItem).filter(PurchaseItem.catalog_item_id == item_id).update({"catalog_item_id": None})

    update_fields = [
        "name", "sku", "hsn_sac", "unit", "purchase_price", "selling_price",
        "purchase_gst_inclusive", "selling_gst_inclusive",
        "gst_rate", "warranty_months", "warranty_unit",
        "stock_qty", "low_stock_threshold", "is_active", "description",
    ]

    for field in update_fields:
        if field in item_data:
            value = item_data[field]
            if field in ("purchase_price", "selling_price", "gst_rate", "stock_qty", "low_stock_threshold"):
                value = float(value or 0.0)
            elif field == "warranty_months":
                value = max(0, int(value or 0))
            elif field == "warranty_unit":
                value = _normalize_warranty_unit(value)
            elif field in ("purchase_gst_inclusive", "selling_gst_inclusive"):
                value = bool(value)
            setattr(item, field, value)

    db.commit()
    db.refresh(item)
    return serialize_catalog_item(item)


@router.delete("/{item_id}", status_code=204)
def delete_catalog_item(item_id: int, db: Session = Depends(get_db)):
    """Soft delete a catalog item."""
    item = db.query(CatalogItem).filter(CatalogItem.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Catalog item not found")

    item.is_active = False
    db.query(InvoiceItem).filter(InvoiceItem.catalog_item_id == item_id).update({"catalog_item_id": None})
    db.query(PurchaseItem).filter(PurchaseItem.catalog_item_id == item_id).update({"catalog_item_id": None})

    db.commit()
    return


@router.get("/{item_id}", response_model=dict)
def get_catalog_item(item_id: int, db: Session = Depends(get_db)):
    """Get a specific catalog item."""
    item = db.query(CatalogItem).filter(CatalogItem.id == item_id, CatalogItem.is_active == True).first()
    if not item:
        raise HTTPException(status_code=404, detail="Catalog item not found")
    return serialize_catalog_item(item)