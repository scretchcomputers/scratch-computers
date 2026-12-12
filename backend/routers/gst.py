import csv
import io
import json
import os
import re
import zipfile
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from openpyxl import load_workbook
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from database import get_db
from generators.excel import generate_gst_excel, generate_reconciliation_excel
from generators.gstr1_json import generate_gstr1_json
from generators.pdf import generate_invoice_pdf
from models import (
    BusinessSettings,
    CreditDebitNote,
    Gstr2bImsAction,
    Invoice,
    Purchase,
)

router = APIRouter()

GST_STATE_CODES: Dict[str, str] = {
    "01": "Jammu and Kashmir",
    "02": "Himachal Pradesh",
    "03": "Punjab",
    "04": "Chandigarh",
    "05": "Uttarakhand",
    "06": "Haryana",
    "07": "Delhi",
    "08": "Rajasthan",
    "09": "Uttar Pradesh",
    "10": "Bihar",
    "11": "Sikkim",
    "12": "Arunachal Pradesh",
    "13": "Nagaland",
    "14": "Manipur",
    "15": "Mizoram",
    "16": "Tripura",
    "17": "Meghalaya",
    "18": "Assam",
    "19": "West Bengal",
    "20": "Jharkhand",
    "21": "Odisha",
    "22": "Chhattisgarh",
    "23": "Madhya Pradesh",
    "24": "Gujarat",
    "25": "Daman and Diu",
    "26": "Dadra and Nagar Haveli and Daman and Diu",
    "27": "Maharashtra",
    "28": "Andhra Pradesh (Old)",
    "29": "Karnataka",
    "30": "Goa",
    "31": "Lakshadweep",
    "32": "Kerala",
    "33": "Tamil Nadu",
    "34": "Puducherry",
    "35": "Andaman and Nicobar Islands",
    "36": "Telangana",
    "37": "Andhra Pradesh",
    "38": "Ladakh",
    "97": "Other Territory",
    "99": "Centre Jurisdiction",
}

STATE_ALIASES: Dict[str, str] = {
    "jammu & kashmir": "01",
    "jammu and kashmir": "01",
    "himachal pradesh": "02",
    "punjab": "03",
    "chandigarh": "04",
    "uttarakhand": "05",
    "uttaranchal": "05",
    "haryana": "06",
    "delhi": "07",
    "nct of delhi": "07",
    "new delhi": "07",
    "rajasthan": "08",
    "uttar pradesh": "09",
    "bihar": "10",
    "sikkim": "11",
    "arunachal pradesh": "12",
    "nagaland": "13",
    "manipur": "14",
    "mizoram": "15",
    "tripura": "16",
    "meghalaya": "17",
    "assam": "18",
    "west bengal": "19",
    "jharkhand": "20",
    "odisha": "21",
    "orissa": "21",
    "chhattisgarh": "22",
    "chattisgarh": "22",
    "madhya pradesh": "23",
    "gujarat": "24",
    "daman and diu": "25",
    "daman & diu": "25",
    "dadra and nagar haveli and daman and diu": "26",
    "dadra & nagar haveli and daman & diu": "26",
    "dadra and nagar haveli": "26",
    "maharashtra": "27",
    "karnataka": "29",
    "goa": "30",
    "lakshadweep": "31",
    "kerala": "32",
    "tamil nadu": "33",
    "puducherry": "34",
    "pondicherry": "34",
    "andaman and nicobar islands": "35",
    "andaman & nicobar islands": "35",
    "telangana": "36",
    "andhra pradesh": "37",
    "ladakh": "38",
    "other territory": "97",
    "centre jurisdiction": "99",
}

GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")

UQC_MAP = {
    "PCS": "PCS",
    "PC": "PCS",
    "PIECE": "PCS",
    "PIECES": "PCS",
    "NOS": "NOS",
    "NO": "NOS",
    "UNIT": "UNT",
    "UNITS": "UNT",
    "KGS": "KGS",
    "KG": "KGS",
    "GM": "GMS",
    "GMS": "GMS",
    "MTR": "MTR",
    "MT": "MTR",
    "M": "MTR",
    "LTR": "LTR",
    "LIT": "LTR",
    "LITRE": "LTR",
    "LITERS": "LTR",
    "SET": "SET",
    "SETS": "SET",
    "BOX": "BOX",
    "PKG": "PAC",
    "PAC": "PAC",
    "PAIR": "PRS",
    "PRS": "PRS",
}


def get_pos_code(
    buyer_gstin: Optional[str],
    state_name: Optional[str],
    default_state: str = "Maharashtra",
) -> Tuple[str, str]:
    """Resolve official 2-digit GST state code and state name from GSTIN or state name."""
    gstin = (buyer_gstin or "").strip().upper()
    if len(gstin) >= 2 and gstin[:2] in GST_STATE_CODES:
        code = gstin[:2]
        return code, GST_STATE_CODES[code]

    for candidate in (state_name, default_state):
        normalized = (candidate or "").strip().lower()
        if normalized in STATE_ALIASES:
            code = STATE_ALIASES[normalized]
            return code, GST_STATE_CODES[code]
        if normalized in GST_STATE_CODES:
            return normalized, GST_STATE_CODES[normalized]

    return "27", "Maharashtra"


def _item_supply_nature(item: Any) -> str:
    nature = (getattr(item, "supply_nature", None) or "Taxable").strip()
    return nature if nature in ("Taxable", "Nil_Rated", "Exempt", "Non_GST") else "Taxable"


def _only_tax_invoices():
    return or_(Invoice.doc_type == "INVOICE", Invoice.doc_type.is_(None))


def _active_invoice_query(db: Session, start_date: Optional[date], end_date: Optional[date]):
    query = (
        db.query(Invoice)
        .options(joinedload(Invoice.items))
        .filter(
            _only_tax_invoices(),
            Invoice.status.in_(["Finalized", "Paid", "Partially Paid", "Overdue"]),
        )
    )
    if start_date:
        query = query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        query = query.filter(Invoice.invoice_date <= end_date)
    return query


def _active_notes_query(db: Session, start_date: Optional[date], end_date: Optional[date]):
    query = db.query(CreditDebitNote).filter(CreditDebitNote.status != "Cancelled")
    if start_date:
        query = query.filter(CreditDebitNote.note_date >= start_date)
    if end_date:
        query = query.filter(CreditDebitNote.note_date <= end_date)
    return query


def _purchase_query(db: Session, start_date: Optional[date], end_date: Optional[date]):
    query = db.query(Purchase)
    if start_date:
        query = query.filter(Purchase.purchase_date >= start_date)
    if end_date:
        query = query.filter(Purchase.purchase_date <= end_date)
    return query


def compute_gstr3b_data(
    start_date: Optional[date],
    end_date: Optional[date],
    db: Session,
) -> Dict[str, Any]:
    """Compute GSTR-3B Table 3.1, Table 4, and official GST ITC set-off matrix."""
    settings = db.query(BusinessSettings).first()
    seller_gstin = (settings.gstin or "").strip().upper() if settings else ""

    invoices = _active_invoice_query(db, start_date, end_date).all()
    notes = _active_notes_query(db, start_date, end_date).all()
    purchases = _purchase_query(db, start_date, end_date).all()

    # Table 3.1(a) Outward taxable (forward charge) + 3.1(c) Nil/Exempt + 3.1(e) Non-GST
    out_tx = {"txval": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0}
    out_nil_expt = 0.0
    out_nongst = 0.0

    for inv in invoices:
        for item in inv.items or []:
            nature = _item_supply_nature(item)
            amt = float(item.amount or 0.0)
            if nature == "Taxable":
                if not getattr(inv, "reverse_charge", False):
                    out_tx["txval"] += amt
                    out_tx["igst"] += float(item.igst_amount or 0.0)
                    out_tx["cgst"] += float(item.cgst_amount or 0.0)
                    out_tx["sgst"] += float(item.sgst_amount or 0.0)
            elif nature in ("Nil_Rated", "Exempt"):
                out_nil_expt += amt
            elif nature == "Non_GST":
                out_nongst += amt

    for note in notes:
        sign = -1.0 if note.note_type == "C" else 1.0
        out_tx["txval"] += sign * float(note.taxable_value or 0.0)
        out_tx["igst"] += sign * float(note.igst_amount or 0.0)
        out_tx["cgst"] += sign * float(note.cgst_amount or 0.0)
        out_tx["sgst"] += sign * float(note.sgst_amount or 0.0)

    # Table 3.1(d) Inward RCM & Table 4 ITC buckets
    inward_rcm = {"txval": 0.0, "igst": 0.0, "cgst": 0.0, "sgst": 0.0}
    other_itc = {"igst": 0.0, "cgst": 0.0, "sgst": 0.0}
    rcm_itc = {"igst": 0.0, "cgst": 0.0, "sgst": 0.0}
    ineligible_itc = {"igst": 0.0, "cgst": 0.0, "sgst": 0.0}

    for p in purchases:
        itc_type = (getattr(p, "itc_type", None) or "Eligible").strip()
        p_tx = float(p.taxable_value or 0.0)
        p_igst = float(p.igst_amount or 0.0)
        p_cgst = float(p.cgst_amount or 0.0)
        p_sgst = float(p.sgst_amount or 0.0)

        if itc_type == "RCM":
            inward_rcm["txval"] += p_tx
            inward_rcm["igst"] += p_igst
            inward_rcm["cgst"] += p_cgst
            inward_rcm["sgst"] += p_sgst
            if p.itc_eligible:
                rcm_itc["igst"] += p_igst
                rcm_itc["cgst"] += p_cgst
                rcm_itc["sgst"] += p_sgst
        elif not p.itc_eligible or itc_type == "Ineligible_17_5":
            ineligible_itc["igst"] += p_igst
            ineligible_itc["cgst"] += p_cgst
            ineligible_itc["sgst"] += p_sgst
        else:
            other_itc["igst"] += p_igst
            other_itc["cgst"] += p_cgst
            other_itc["sgst"] += p_sgst

    elig_igst = round(other_itc["igst"] + rcm_itc["igst"], 2)
    elig_cgst = round(other_itc["cgst"] + rcm_itc["cgst"], 2)
    elig_sgst = round(other_itc["sgst"] + rcm_itc["sgst"], 2)

    liab_igst = max(0.0, round(out_tx["igst"], 2))
    liab_cgst = max(0.0, round(out_tx["cgst"], 2))
    liab_sgst = max(0.0, round(out_tx["sgst"], 2))

    # Official GST ITC utilization order (Rule 88A / Sec 49):
    # 1) IGST ITC -> IGST, then CGST, then SGST
    igst_used_on_igst = min(elig_igst, liab_igst)
    rem_igst_itc = round(elig_igst - igst_used_on_igst, 2)
    rem_liab_igst = round(liab_igst - igst_used_on_igst, 2)

    igst_used_on_cgst = min(rem_igst_itc, liab_cgst)
    rem_igst_itc = round(rem_igst_itc - igst_used_on_cgst, 2)
    rem_liab_cgst = round(liab_cgst - igst_used_on_cgst, 2)

    igst_used_on_sgst = min(rem_igst_itc, liab_sgst)
    rem_igst_itc = round(rem_igst_itc - igst_used_on_sgst, 2)
    rem_liab_sgst = round(liab_sgst - igst_used_on_sgst, 2)

    # 2) CGST ITC -> CGST, then IGST (cannot pay SGST)
    cgst_used_on_cgst = min(elig_cgst, rem_liab_cgst)
    rem_cgst_itc = round(elig_cgst - cgst_used_on_cgst, 2)
    rem_liab_cgst = round(rem_liab_cgst - cgst_used_on_cgst, 2)

    cgst_used_on_igst = min(rem_cgst_itc, rem_liab_igst)
    rem_cgst_itc = round(rem_cgst_itc - cgst_used_on_igst, 2)
    rem_liab_igst = round(rem_liab_igst - cgst_used_on_igst, 2)

    # 3) SGST ITC -> SGST, then IGST (cannot pay CGST)
    sgst_used_on_sgst = min(elig_sgst, rem_liab_sgst)
    rem_sgst_itc = round(elig_sgst - sgst_used_on_sgst, 2)
    rem_liab_sgst = round(rem_liab_sgst - sgst_used_on_sgst, 2)

    sgst_used_on_igst = min(rem_sgst_itc, rem_liab_igst)
    rem_sgst_itc = round(rem_sgst_itc - sgst_used_on_igst, 2)
    rem_liab_igst = round(rem_liab_igst - sgst_used_on_igst, 2)

    # RCM liability is always payable in cash under GST
    rcm_cash_igst = round(inward_rcm["igst"], 2)
    rcm_cash_cgst = round(inward_rcm["cgst"], 2)
    rcm_cash_sgst = round(inward_rcm["sgst"], 2)

    tot_cash_igst = round(rem_liab_igst + rcm_cash_igst, 2)
    tot_cash_cgst = round(rem_liab_cgst + rcm_cash_cgst, 2)
    tot_cash_sgst = round(rem_liab_sgst + rcm_cash_sgst, 2)

    return {
        "period": {
            "start": start_date.isoformat() if start_date else None,
            "end": end_date.isoformat() if end_date else None,
            "gstin": seller_gstin,
        },
        "table_3_1": {
            "outward_taxable": {
                "txval": round(out_tx["txval"], 2),
                "igst": round(out_tx["igst"], 2),
                "cgst": round(out_tx["cgst"], 2),
                "sgst": round(out_tx["sgst"], 2),
            },
            "outward_nil_exempt": round(out_nil_expt, 2),
            "inward_rcm": {
                "txval": round(inward_rcm["txval"], 2),
                "igst": rcm_cash_igst,
                "cgst": rcm_cash_cgst,
                "sgst": rcm_cash_sgst,
            },
            "non_gst": round(out_nongst, 2),
        },
        "table_4": {
            "rcm_itc": {
                "igst": round(rcm_itc["igst"], 2),
                "cgst": round(rcm_itc["cgst"], 2),
                "sgst": round(rcm_itc["sgst"], 2),
                "total": round(rcm_itc["igst"] + rcm_itc["cgst"] + rcm_itc["sgst"], 2),
            },
            "other_itc": {
                "igst": round(other_itc["igst"], 2),
                "cgst": round(other_itc["cgst"], 2),
                "sgst": round(other_itc["sgst"], 2),
                "total": round(other_itc["igst"] + other_itc["cgst"] + other_itc["sgst"], 2),
            },
            "eligible_itc": {
                "igst": elig_igst,
                "cgst": elig_cgst,
                "sgst": elig_sgst,
                "total": round(elig_igst + elig_cgst + elig_sgst, 2),
            },
            "ineligible_17_5_itc": {
                "igst": round(ineligible_itc["igst"], 2),
                "cgst": round(ineligible_itc["cgst"], 2),
                "sgst": round(ineligible_itc["sgst"], 2),
                "total": round(ineligible_itc["igst"] + ineligible_itc["cgst"] + ineligible_itc["sgst"], 2),
            },
        },
        "setoff": {
            "liability": {
                "igst": liab_igst,
                "cgst": liab_cgst,
                "sgst": liab_sgst,
                "total": round(liab_igst + liab_cgst + liab_sgst, 2),
            },
            "utilization": {
                "igst_used_on_igst": round(igst_used_on_igst, 2),
                "igst_used_on_cgst": round(igst_used_on_cgst, 2),
                "igst_used_on_sgst": round(igst_used_on_sgst, 2),
                "cgst_used_on_cgst": round(cgst_used_on_cgst, 2),
                "cgst_used_on_igst": round(cgst_used_on_igst, 2),
                "sgst_used_on_sgst": round(sgst_used_on_sgst, 2),
                "sgst_used_on_igst": round(sgst_used_on_igst, 2),
            },
            "cash_payable_forward_charge": {
                "igst": rem_liab_igst,
                "cgst": rem_liab_cgst,
                "sgst": rem_liab_sgst,
                "total": round(rem_liab_igst + rem_liab_cgst + rem_liab_sgst, 2),
            },
            "rcm_cash_payable": {
                "igst": rcm_cash_igst,
                "cgst": rcm_cash_cgst,
                "sgst": rcm_cash_sgst,
                "total": round(rcm_cash_igst + rcm_cash_cgst + rcm_cash_sgst, 2),
            },
            "total_cash_payable": {
                "igst": tot_cash_igst,
                "cgst": tot_cash_cgst,
                "sgst": tot_cash_sgst,
                "total": round(tot_cash_igst + tot_cash_cgst + tot_cash_sgst, 2),
            },
            "closing_itc_balance": {
                "igst": rem_igst_itc,
                "cgst": rem_cgst_itc,
                "sgst": rem_sgst_itc,
                "total": round(rem_igst_itc + rem_cgst_itc + rem_sgst_itc, 2),
            },
        },
    }


@router.get("/summary")
def gst_summary(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """GST Tax Summary: Outward Tax (net of Credit/Debit Notes) vs Eligible Purchase ITC vs Net Payable."""
    settings = db.query(BusinessSettings).first()
    seller_gstin = (settings.gstin or "").strip().upper() if settings else ""

    invoices = _active_invoice_query(db, start_date, end_date).all()
    notes = _active_notes_query(db, start_date, end_date).all()

    total_taxable_output = sum(float(i.subtotal_selling or 0.0) for i in invoices)
    total_cgst_output = sum(float(i.total_cgst or 0.0) for i in invoices)
    total_sgst_output = sum(float(i.total_sgst or 0.0) for i in invoices)
    total_igst_output = sum(float(i.total_igst or 0.0) for i in invoices)

    for note in notes:
        sign = -1.0 if note.note_type == "C" else 1.0
        total_taxable_output += sign * float(note.taxable_value or 0.0)
        total_cgst_output += sign * float(note.cgst_amount or 0.0)
        total_sgst_output += sign * float(note.sgst_amount or 0.0)
        total_igst_output += sign * float(note.igst_amount or 0.0)

    purchases = _purchase_query(db, start_date, end_date).all()
    eligible_purchases = [
        p for p in purchases
        if p.itc_eligible and (getattr(p, "itc_type", None) or "Eligible") != "Ineligible_17_5"
    ]
    total_cgst_input = sum(float(p.cgst_amount or 0.0) for p in eligible_purchases)
    total_sgst_input = sum(float(p.sgst_amount or 0.0) for p in eligible_purchases)
    total_igst_input = sum(float(p.igst_amount or 0.0) for p in eligible_purchases)

    net_cgst = max(0.0, total_cgst_output - total_cgst_input)
    net_sgst = max(0.0, total_sgst_output - total_sgst_input)
    net_igst = max(0.0, total_igst_output - total_igst_input)

    return {
        "period": {
            "start": start_date.isoformat() if start_date else None,
            "end": end_date.isoformat() if end_date else None,
            "gstin": seller_gstin,
        },
        "output_tax": {
            "taxable_value": round(total_taxable_output, 2),
            "cgst": round(total_cgst_output, 2),
            "sgst": round(total_sgst_output, 2),
            "igst": round(total_igst_output, 2),
            "total": round(total_cgst_output + total_sgst_output + total_igst_output, 2),
        },
        "input_itc": {
            "cgst": round(total_cgst_input, 2),
            "sgst": round(total_sgst_input, 2),
            "igst": round(total_igst_input, 2),
            "total": round(total_cgst_input + total_sgst_input + total_igst_input, 2),
        },
        "net_gst_payable": {
            "cgst": round(net_cgst, 2),
            "sgst": round(net_sgst, 2),
            "igst": round(net_igst, 2),
            "total": round(net_cgst + net_sgst + net_igst, 2),
        },
    }


@router.get("/gstr3b")
def gstr3b_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """GSTR-3B working sheet with Table 3.1, Table 4, and Rule 88A ITC set-off utilization."""
    return compute_gstr3b_data(start_date, end_date, db)


@router.get("/b2b")
def b2b_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Table 4: B2B Invoices (registered buyers with GSTIN)."""
    settings = db.query(BusinessSettings).first()
    default_state = (settings.default_state or settings.state or "Maharashtra") if settings else "Maharashtra"

    query = _active_invoice_query(db, start_date, end_date).filter(
        Invoice.customer_gstin.isnot(None),
        Invoice.customer_gstin != "",
    )
    invoices = query.order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).all()

    results = []
    for inv in invoices:
        taxable_items = [it for it in (inv.items or []) if _item_supply_nature(it) == "Taxable"]
        if not taxable_items:
            continue
        pos_code, pos_name = get_pos_code(inv.customer_gstin, inv.place_of_supply or inv.customer_state, default_state)
        results.append({
            "buyer_gstin": (inv.customer_gstin or "").strip().upper(),
            "buyer_name": inv.customer_name,
            "invoice_number": inv.invoice_number,
            "invoice_date": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
            "pos": f"{pos_code} - {pos_name}",
            "pos_code": pos_code,
            "rchrg": "Y" if getattr(inv, "reverse_charge", False) else "N",
            "taxable_value": round(sum(float(it.amount or 0.0) for it in taxable_items), 2),
            "cgst": round(float(inv.total_cgst or 0.0), 2),
            "sgst": round(float(inv.total_sgst or 0.0), 2),
            "igst": round(float(inv.total_igst or 0.0), 2),
            "invoice_value": round(float(inv.grand_total or 0.0), 2),
        })

    return {"b2b": results}


@router.get("/b2cl")
def b2cl_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Table 5: B2CL (unregistered buyers, interstate, invoice total > Rs. 1,00,000)."""
    settings = db.query(BusinessSettings).first()
    default_state = (settings.default_state or settings.state or "Maharashtra") if settings else "Maharashtra"

    query = _active_invoice_query(db, start_date, end_date).filter(
        or_(Invoice.customer_gstin.is_(None), Invoice.customer_gstin == ""),
        Invoice.is_interstate == True,
        Invoice.grand_total > 100000,
    )
    invoices = query.order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).all()

    results = []
    for inv in invoices:
        taxable_items = [it for it in (inv.items or []) if _item_supply_nature(it) == "Taxable"]
        if not taxable_items:
            continue
        pos_code, pos_name = get_pos_code("", inv.place_of_supply or inv.customer_state, default_state)
        results.append({
            "invoice_number": inv.invoice_number,
            "invoice_date": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
            "buyer_name": inv.customer_name,
            "pos": f"{pos_code} - {pos_name}",
            "pos_code": pos_code,
            "taxable_value": round(sum(float(it.amount or 0.0) for it in taxable_items), 2),
            "igst": round(float(inv.total_igst or 0.0), 2),
            "invoice_value": round(float(inv.grand_total or 0.0), 2),
        })

    return {"b2cl": results}


@router.get("/b2cs")
def b2cs_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Table 7: B2CS (intrastate B2C + interstate B2C <= Rs. 1,00,000, net of small unregistered notes)."""
    settings = db.query(BusinessSettings).first()
    default_state = (settings.default_state or settings.state or "Maharashtra") if settings else "Maharashtra"

    query = _active_invoice_query(db, start_date, end_date).filter(
        or_(Invoice.customer_gstin.is_(None), Invoice.customer_gstin == "")
    )
    invoices = query.all()

    data: Dict[Tuple[str, str, str, float], Dict[str, Any]] = {}

    for inv in invoices:
        if inv.is_interstate and float(inv.grand_total or 0.0) > 100000:
            continue

        supply_type = "INTER" if inv.is_interstate else "INTRA"
        pos_code, pos_name = get_pos_code("", inv.place_of_supply or inv.customer_state, default_state)

        for item in inv.items or []:
            if _item_supply_nature(item) != "Taxable":
                continue
            rate = float(item.gst_rate or 0.0)
            key = (supply_type, pos_code, pos_name, rate)
            if key not in data:
                data[key] = {
                    "supply_type": supply_type,
                    "pos": f"{pos_code} - {pos_name}",
                    "pos_code": pos_code,
                    "gst_rate": rate,
                    "taxable_value": 0.0,
                    "cgst": 0.0,
                    "sgst": 0.0,
                    "igst": 0.0,
                }

            data[key]["taxable_value"] += float(item.amount or 0.0)
            if inv.is_interstate:
                data[key]["igst"] += float(item.igst_amount or 0.0)
            else:
                data[key]["cgst"] += float(item.cgst_amount or 0.0)
                data[key]["sgst"] += float(item.sgst_amount or 0.0)

    notes = _active_notes_query(db, start_date, end_date).all()
    for note in notes:
        if (note.customer_gstin or "").strip():
            continue
        if note.is_interstate and note.invoice and float(note.invoice.grand_total or 0.0) > 100000:
            continue

        sign = -1.0 if note.note_type == "C" else 1.0
        supply_type = "INTER" if note.is_interstate else "INTRA"
        pos_code, pos_name = get_pos_code("", note.place_of_supply, default_state)
        rate = float(note.gst_rate or 0.0)
        key = (supply_type, pos_code, pos_name, rate)
        if key not in data:
            data[key] = {
                "supply_type": supply_type,
                "pos": f"{pos_code} - {pos_name}",
                "pos_code": pos_code,
                "gst_rate": rate,
                "taxable_value": 0.0,
                "cgst": 0.0,
                "sgst": 0.0,
                "igst": 0.0,
            }
        data[key]["taxable_value"] += sign * float(note.taxable_value or 0.0)
        data[key]["cgst"] += sign * float(note.cgst_amount or 0.0)
        data[key]["sgst"] += sign * float(note.sgst_amount or 0.0)
        data[key]["igst"] += sign * float(note.igst_amount or 0.0)

    results = []
    for _, val in sorted(data.items(), key=lambda x: (x[0][1], x[0][3])):
        results.append({
            "supply_type": val["supply_type"],
            "pos": val["pos"],
            "pos_code": val["pos_code"],
            "gst_rate": val["gst_rate"],
            "taxable_value": round(val["taxable_value"], 2),
            "cgst": round(val["cgst"], 2),
            "sgst": round(val["sgst"], 2),
            "igst": round(val["igst"], 2),
        })

    return {"b2cs": results}


@router.get("/hsn")
def hsn_report(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Table 12: HSN Summary split into B2B and B2C."""
    invoices = _active_invoice_query(db, start_date, end_date).all()

    b2b_map: Dict[Tuple[str, str, float], Dict[str, Any]] = {}
    b2c_map: Dict[Tuple[str, str, float], Dict[str, Any]] = {}

    for inv in invoices:
        target = b2b_map if (inv.customer_gstin and inv.customer_gstin.strip()) else b2c_map
        for item in inv.items or []:
            hsn = (item.hsn_sac or "99999999").strip()
            raw_unit = (item.unit or "PCS").strip().upper()
            unit = UQC_MAP.get(raw_unit, raw_unit[:3] or "OTH")
            rate = float(item.gst_rate or 0.0)
            key = (hsn, unit, rate)

            if key not in target:
                target[key] = {
                    "hsn_sac": hsn,
                    "unit": unit,
                    "gst_rate": rate,
                    "qty": 0.0,
                    "taxable_value": 0.0,
                    "cgst": 0.0,
                    "sgst": 0.0,
                    "igst": 0.0,
                }

            target[key]["qty"] += float(item.quantity or 0.0)
            target[key]["taxable_value"] += float(item.amount or 0.0)
            target[key]["cgst"] += float(item.cgst_amount or 0.0)
            target[key]["sgst"] += float(item.sgst_amount or 0.0)
            target[key]["igst"] += float(item.igst_amount or 0.0)

    def _finalize(bucket: Dict[Tuple[str, str, float], Dict[str, Any]]) -> List[Dict[str, Any]]:
        rows = []
        for _, v in sorted(bucket.items()):
            rows.append({
                "hsn_sac": v["hsn_sac"],
                "unit": v["unit"],
                "gst_rate": v["gst_rate"],
                "qty": round(v["qty"], 2),
                "taxable_value": round(v["taxable_value"], 2),
                "cgst": round(v["cgst"], 2),
                "sgst": round(v["sgst"], 2),
                "igst": round(v["igst"], 2),
            })
        return rows

    return {"hsn_b2b": _finalize(b2b_map), "hsn_b2c": _finalize(b2c_map)}


@router.get("/doc-summary")
def doc_summary(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Table 13: Document Summary for Tax Invoices and Credit/Debit Notes (excludes Quotations)."""
    inv_query = db.query(Invoice).filter(_only_tax_invoices(), Invoice.status != "Draft")
    if start_date:
        inv_query = inv_query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        inv_query = inv_query.filter(Invoice.invoice_date <= end_date)
    invoices = inv_query.order_by(Invoice.id.asc()).all()

    notes_query = db.query(CreditDebitNote)
    if start_date:
        notes_query = notes_query.filter(CreditDebitNote.note_date >= start_date)
    if end_date:
        notes_query = notes_query.filter(CreditDebitNote.note_date <= end_date)
    notes = notes_query.order_by(CreditDebitNote.id.asc()).all()

    credit_notes = [n for n in notes if n.note_type == "C"]
    debit_notes = [n for n in notes if n.note_type == "D"]

    numbers = [i.invoice_number for i in invoices if i.invoice_number]
    cancelled_invoices = [i for i in invoices if i.status == "Cancelled"]

    series = []
    if invoices:
        series.append({
            "doc_type": "Invoices for outward supply",
            "from_no": numbers[0],
            "to_no": numbers[-1],
            "total_issued": len(invoices),
            "cancelled": len(cancelled_invoices),
            "net_issued": len(invoices) - len(cancelled_invoices),
        })
    if debit_notes:
        dn_nums = [n.note_number for n in debit_notes]
        dn_cancelled = len([n for n in debit_notes if n.status == "Cancelled"])
        series.append({
            "doc_type": "Debit Note",
            "from_no": dn_nums[0],
            "to_no": dn_nums[-1],
            "total_issued": len(debit_notes),
            "cancelled": dn_cancelled,
            "net_issued": len(debit_notes) - dn_cancelled,
        })
    if credit_notes:
        cn_nums = [n.note_number for n in credit_notes]
        cn_cancelled = len([n for n in credit_notes if n.status == "Cancelled"])
        series.append({
            "doc_type": "Credit Note",
            "from_no": cn_nums[0],
            "to_no": cn_nums[-1],
            "total_issued": len(credit_notes),
            "cancelled": cn_cancelled,
            "net_issued": len(credit_notes) - cn_cancelled,
        })

    return {
        "doc_issue": {
            "min_invoice_number": numbers[0] if numbers else "",
            "max_invoice_number": numbers[-1] if numbers else "",
            "total_issued": len(invoices),
            "cancelled_count": len(cancelled_invoices),
            "net_issued": len(invoices) - len(cancelled_invoices),
        },
        "series": series,
    }


@router.get("/notes")
def list_gst_notes(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """List Credit/Debit Notes for the reporting period."""
    notes = (
        _active_notes_query(db, start_date, end_date)
        .order_by(CreditDebitNote.note_date.desc(), CreditDebitNote.id.desc())
        .all()
    )
    return {
        "notes": [
            {k: v for k, v in n.__dict__.items() if not k.startswith("_")}
            for n in notes
        ]
    }


@router.get("/validate")
def validate_gst_return(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Pre-filing validator for GSTR-1 compliance (excludes Quotations)."""
    errors: List[Dict[str, Any]] = []
    warnings: List[Dict[str, Any]] = []

    settings = db.query(BusinessSettings).first()
    seller_gstin = (settings.gstin or "").strip().upper() if settings else ""
    default_state = (settings.default_state or settings.state or "Maharashtra") if settings else "Maharashtra"

    if not GSTIN_PATTERN.match(seller_gstin):
        errors.append({
            "code": "E001",
            "message": "Seller GSTIN in Business Settings is invalid or missing (expected 15-character GSTIN)",
            "gstin": seller_gstin,
        })

    query = db.query(Invoice).options(joinedload(Invoice.items)).filter(
        _only_tax_invoices(),
        Invoice.status.in_(["Finalized", "Paid", "Partially Paid", "Overdue", "Cancelled"]),
    )
    if start_date:
        query = query.filter(Invoice.invoice_date >= start_date)
    if end_date:
        query = query.filter(Invoice.invoice_date <= end_date)

    invoices = query.all()

    for inv in invoices:
        if inv.status == "Cancelled":
            continue

        buyer_gstin = (inv.customer_gstin or "").strip().upper()
        if buyer_gstin and not GSTIN_PATTERN.match(buyer_gstin):
            errors.append({
                "code": "E002",
                "message": f"Invalid buyer GSTIN format: {buyer_gstin}",
                "invoice_number": inv.invoice_number,
                "gstin": buyer_gstin,
            })

        pos_code, _ = get_pos_code(buyer_gstin, inv.place_of_supply or inv.customer_state, default_state)
        if pos_code not in GST_STATE_CODES:
            errors.append({
                "code": "E003",
                "message": "Unmapped Place of Supply state code",
                "invoice_number": inv.invoice_number,
            })

        if inv.is_interstate and (float(inv.total_cgst or 0) > 0 or float(inv.total_sgst or 0) > 0):
            warnings.append({
                "code": "W001",
                "message": "Interstate invoice contains CGST/SGST instead of IGST only",
                "invoice_number": inv.invoice_number,
            })
        elif not inv.is_interstate and float(inv.total_igst or 0) > 0:
            warnings.append({
                "code": "W002",
                "message": "Intrastate invoice contains IGST instead of CGST/SGST",
                "invoice_number": inv.invoice_number,
            })

        if not buyer_gstin and float(inv.grand_total or 0) >= 50000:
            if not (inv.customer_address or "").strip() or not (inv.customer_state or "").strip():
                warnings.append({
                    "code": "W003",
                    "message": "Rule 46(e): B2C invoice >= Rs. 50,000 missing buyer address or state",
                    "invoice_number": inv.invoice_number,
                    "grand_total": inv.grand_total,
                })

        for item in inv.items or []:
            if not (item.hsn_sac or "").strip():
                target = errors if buyer_gstin else warnings
                target.append({
                    "code": "E005" if buyer_gstin else "W004",
                    "message": f"Missing HSN/SAC on item '{item.item_name}'" + (" (compulsory for B2B)" if buyer_gstin else ""),
                    "invoice_number": inv.invoice_number,
                })

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "summary": {
            "total_invoices": len(invoices),
            "cancelled_invoices": len([i for i in invoices if i.status == "Cancelled"]),
            "error_count": len(errors),
            "warning_count": len(warnings),
        },
    }


@router.get("/export/gstr1-json", response_class=FileResponse)
def export_gstr1_json_endpoint(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export GSTR-1 portal-ready JSON."""
    gstr1_data = generate_gstr1_json(start_date, end_date, db)
    fp = gstr1_data.get("fp") or (end_date.strftime("%m%Y") if end_date else date.today().strftime("%m%Y"))
    gstin = gstr1_data.get("gstin") or "UNREGISTERED"

    os.makedirs("reports", exist_ok=True)
    filename = f"GSTR1_{gstin}_{fp}.json"
    filepath = os.path.join("reports", filename)

    with open(filepath, "w", encoding="utf-8") as f:
        json.dump(gstr1_data, f, indent=2)

    return FileResponse(filepath, media_type="application/json", filename=filename)


@router.get("/export/excel", response_class=FileResponse)
def export_gst_excel_endpoint(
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


@router.get("/export/ca-bundle", response_class=FileResponse)
def export_ca_bundle(
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    db: Session = Depends(get_db),
):
    """Export monthly CA compliance ZIP containing GSTR-1 JSON, GST Excel, GSTR-3B JSON, and Tax Invoice PDFs."""
    gstr1_data = generate_gstr1_json(start_date, end_date, db)
    gstr3b_data = compute_gstr3b_data(start_date, end_date, db)
    excel_path = generate_gst_excel(start_date, end_date, db)

    fp = gstr1_data.get("fp") or (end_date.strftime("%m%Y") if end_date else date.today().strftime("%m%Y"))
    gstin = gstr1_data.get("gstin") or "UNREGISTERED"

    os.makedirs("reports", exist_ok=True)
    zip_filename = f"CA_Bundle_{gstin}_{fp}.zip"
    zip_path = os.path.join("reports", zip_filename)

    invoices = _active_invoice_query(db, start_date, end_date).order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).all()

    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(f"GSTR1_{gstin}_{fp}.json", json.dumps(gstr1_data, indent=2))
        zf.writestr(f"GSTR3B_Summary_{fp}.json", json.dumps(gstr3b_data, indent=2))
        if excel_path and os.path.exists(excel_path):
            zf.write(excel_path, arcname=f"GST_Report_{fp}.xlsx")

        for inv in invoices:
            try:
                pdf_path = generate_invoice_pdf(inv, inv.items or [])
                if pdf_path and os.path.exists(pdf_path):
                    safe_num = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in inv.invoice_number)
                    zf.write(pdf_path, arcname=f"Invoices/Invoice_{safe_num}.pdf")
            except Exception as exc:
                print(f"[CA Bundle Warning] Failed PDF for {inv.invoice_number}: {exc}")

    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename=zip_filename,
    )


# --- GSTR-2B Reconciliation & IMS Helpers ---

def _norm_gstin(value: Any) -> str:
    return re.sub(r"\s+", "", str(value or "").upper())


def _norm_inv(value: Any) -> str:
    cleaned = re.sub(r"[^A-Z0-9]", "", str(value or "").upper())
    return cleaned.lstrip("0") or cleaned


def _parse_num(val: Any) -> float:
    if val is None or val == "":
        return 0.0
    if isinstance(val, (int, float)):
        return float(val)
    cleaned = re.sub(r"[,\u20b9\s]", "", str(val))
    try:
        return float(cleaned)
    except ValueError:
        return 0.0


def _extract_2b_from_json(raw: Any) -> List[Dict[str, Any]]:
    docdata = raw
    if isinstance(raw, dict):
        if "data" in raw and isinstance(raw["data"], dict):
            docdata = raw["data"].get("docdata", raw["data"])
        elif "docdata" in raw and isinstance(raw["docdata"], dict):
            docdata = raw["docdata"]

    rows: List[Dict[str, Any]] = []
    if not isinstance(docdata, dict):
        return rows

    for section in ("b2b", "b2ba"):
        for supplier in docdata.get(section) or []:
            ctin = _norm_gstin(supplier.get("ctin"))
            trdnm = supplier.get("trdnm") or supplier.get("lgnm") or ""
            for inv in supplier.get("inv") or []:
                txval = _parse_num(inv.get("txval"))
                igst = _parse_num(inv.get("igst", inv.get("iamt")))
                cgst = _parse_num(inv.get("cgst", inv.get("camt")))
                sgst = _parse_num(inv.get("sgst", inv.get("samt")))

                if txval == 0.0 and (inv.get("items") or inv.get("itms")):
                    for it in inv.get("items") or inv.get("itms") or []:
                        det = it.get("itm_det", it)
                        txval += _parse_num(det.get("txval"))
                        igst += _parse_num(det.get("igst", det.get("iamt")))
                        cgst += _parse_num(det.get("cgst", det.get("camt")))
                        sgst += _parse_num(det.get("sgst", det.get("samt")))

                rows.append({
                    "supplier_gstin": ctin,
                    "supplier_name": trdnm,
                    "invoice_number": str(inv.get("inum") or ""),
                    "invoice_date": str(inv.get("dt") or inv.get("idt") or ""),
                    "taxable_value": round(txval, 2),
                    "cgst": round(cgst, 2),
                    "sgst": round(sgst, 2),
                    "igst": round(igst, 2),
                    "total_amount": round(_parse_num(inv.get("val")) or (txval + cgst + sgst + igst), 2),
                    "itc_available": str(inv.get("itcavl") or "Y").upper() != "N",
                    "doc_type": "INV",
                })

    for section in ("cdnr", "cdnra"):
        for supplier in docdata.get(section) or []:
            ctin = _norm_gstin(supplier.get("ctin"))
            trdnm = supplier.get("trdnm") or supplier.get("lgnm") or ""
            for nt in supplier.get("nt") or []:
                sign = -1.0 if str(nt.get("typ") or nt.get("ntty") or "C").upper().startswith("C") else 1.0
                txval = _parse_num(nt.get("txval")) * sign
                igst = _parse_num(nt.get("igst", nt.get("iamt"))) * sign
                cgst = _parse_num(nt.get("cgst", nt.get("camt"))) * sign
                sgst = _parse_num(nt.get("sgst", nt.get("samt"))) * sign
                rows.append({
                    "supplier_gstin": ctin,
                    "supplier_name": trdnm,
                    "invoice_number": str(nt.get("ntnum") or ""),
                    "invoice_date": str(nt.get("dt") or nt.get("ntdt") or ""),
                    "taxable_value": round(txval, 2),
                    "cgst": round(cgst, 2),
                    "sgst": round(sgst, 2),
                    "igst": round(igst, 2),
                    "total_amount": round((_parse_num(nt.get("val")) * sign) or (txval + cgst + sgst + igst), 2),
                    "itc_available": str(nt.get("itcavl") or "Y").upper() != "N",
                    "doc_type": "CDN",
                })

    return rows


def _extract_2b_from_tabular(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    def _pick(row: Dict[str, Any], candidates: List[str]) -> Any:
        lower_map = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
        for c in candidates:
            for k, v in lower_map.items():
                if c in k:
                    return v
        return None

    rows: List[Dict[str, Any]] = []
    for r in records:
        gstin = _norm_gstin(_pick(r, ["gstin of supplier", "supplier gstin", "gstin", "ctin", "party gstin"]))
        inv_no = str(_pick(r, ["invoice number", "invoice no", "inv no", "inum", "bill no", "document number"]) or "").strip()
        if not gstin and not inv_no:
            continue

        txval = _parse_num(_pick(r, ["taxable value", "taxable", "txval", "net amount"]))
        cgst = _parse_num(_pick(r, ["central tax", "cgst", "camt"]))
        sgst = _parse_num(_pick(r, ["state/ut tax", "state tax", "sgst", "samt"]))
        igst = _parse_num(_pick(r, ["integrated tax", "igst", "iamt"]))
        total = _parse_num(_pick(r, ["invoice value", "total", "val", "gross"])) or (txval + cgst + sgst + igst)
        itc_raw = str(_pick(r, ["itc availability", "itcavl", "itc eligible"]) or "Y").strip().upper()

        rows.append({
            "supplier_gstin": gstin,
            "supplier_name": str(_pick(r, ["trade/legal name", "supplier name", "vendor", "trdnm"]) or "").strip(),
            "invoice_number": inv_no,
            "invoice_date": str(_pick(r, ["invoice date", "inv date", "date", "dt"]) or "").strip(),
            "taxable_value": round(txval, 2),
            "cgst": round(cgst, 2),
            "sgst": round(sgst, 2),
            "igst": round(igst, 2),
            "total_amount": round(total, 2),
            "itc_available": not itc_raw.startswith("N"),
            "doc_type": "INV",
        })
    return rows


@router.post("/ims-action")
def set_ims_action(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Save or update IMS action (Pending / Accepted / Rejected) for a GSTR-2B invoice row."""
    fp = str(payload.get("fp") or date.today().strftime("%m%Y")).strip()
    supplier_gstin = _norm_gstin(payload.get("supplier_gstin"))
    invoice_number = str(payload.get("invoice_number") or "").strip()
    ims_status = str(payload.get("ims_status") or "Pending").strip()

    if not invoice_number:
        raise HTTPException(status_code=400, detail="invoice_number is required")
    if ims_status not in ("Pending", "Accepted", "Rejected"):
        raise HTTPException(status_code=400, detail="ims_status must be Pending, Accepted, or Rejected")

    norm_inv_num = _norm_inv(invoice_number)
    existing = (
        db.query(Gstr2bImsAction)
        .filter(
            Gstr2bImsAction.fp == fp,
            Gstr2bImsAction.supplier_gstin == supplier_gstin,
            Gstr2bImsAction.invoice_number == norm_inv_num,
        )
        .first()
    )
    if existing:
        existing.ims_status = ims_status
        record = existing
    else:
        record = Gstr2bImsAction(
            fp=fp,
            supplier_gstin=supplier_gstin,
            invoice_number=norm_inv_num,
            ims_status=ims_status,
        )
        db.add(record)

    db.commit()
    db.refresh(record)
    return {
        "fp": record.fp,
        "supplier_gstin": record.supplier_gstin,
        "invoice_number": invoice_number,
        "ims_status": record.ims_status,
    }


@router.post("/reconcile-2b")
async def reconcile_gstr2b(
    file: UploadFile = File(...),
    start_date: Optional[date] = Form(None),
    end_date: Optional[date] = Form(None),
    fp: Optional[str] = Form(None),
    tolerance: float = Form(1.0),
    db: Session = Depends(get_db),
):
    """Reconcile uploaded GSTR-2B (JSON, CSV, or XLSX) against local Purchase records."""
    content = await file.read()
    filename = (file.filename or "").lower()

    portal_rows: List[Dict[str, Any]] = []
    try:
        if filename.endswith(".json"):
            parsed = json.loads(content.decode("utf-8"))
            portal_rows = _extract_2b_from_json(parsed)
        elif filename.endswith(".csv"):
            text_stream = io.StringIO(content.decode("utf-8-sig"))
            portal_rows = _extract_2b_from_tabular(list(csv.DictReader(text_stream)))
        elif filename.endswith(".xlsx"):
            wb = load_workbook(io.BytesIO(content), data_only=True)
            sheet = wb["B2B"] if "B2B" in wb.sheetnames else wb.active
            all_vals = list(sheet.iter_rows(values_only=True))
            header_idx = 0
            for idx, row in enumerate(all_vals[:15]):
                joined = " ".join(str(c or "").lower() for c in row)
                if "gstin" in joined and ("invoice" in joined or "taxable" in joined):
                    header_idx = idx
                    break
            if all_vals:
                headers = [str(h or "").strip() for h in all_vals[header_idx]]
                records = [dict(zip(headers, r)) for r in all_vals[header_idx + 1 :] if any(r)]
                portal_rows = _extract_2b_from_tabular(records)
        else:
            raise HTTPException(status_code=400, detail="Unsupported file format. Upload GSTR-2B .json, .xlsx, or .csv")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to parse GSTR-2B file: {exc}")

    period_fp = (fp or "").strip() or (end_date or start_date or date.today()).strftime("%m%Y")
    ims_rows = db.query(Gstr2bImsAction).filter(Gstr2bImsAction.fp == period_fp).all()
    ims_map: Dict[Tuple[str, str], str] = {
        (_norm_gstin(a.supplier_gstin), _norm_inv(a.invoice_number)): a.ims_status
        for a in ims_rows
    }

    purchase_query = db.query(Purchase)
    if start_date:
        purchase_query = purchase_query.filter(func.coalesce(Purchase.vendor_invoice_date, Purchase.purchase_date) >= start_date)
    if end_date:
        purchase_query = purchase_query.filter(func.coalesce(Purchase.vendor_invoice_date, Purchase.purchase_date) <= end_date)
    purchases = purchase_query.all()

    books_by_key: Dict[Tuple[str, str], Purchase] = {}
    for p in purchases:
        key = (_norm_gstin(p.vendor_gstin), _norm_inv(p.invoice_ref_number or p.purchase_number))
        books_by_key[key] = p

    matched_keys = set()
    matched: List[Dict[str, Any]] = []
    mismatch: List[Dict[str, Any]] = []
    missing_in_books: List[Dict[str, Any]] = []

    for row in portal_rows:
        key = (row["supplier_gstin"], _norm_inv(row["invoice_number"]))
        ims_status = ims_map.get(key, "Pending")
        row["fp"] = period_fp
        row["ims_status"] = ims_status

        book = books_by_key.get(key)
        if not book:
            missing_in_books.append(row)
            continue

        matched_keys.add(key)
        book_tx = float(book.taxable_value or 0.0)
        book_cgst = float(book.cgst_amount or 0.0)
        book_sgst = float(book.sgst_amount or 0.0)
        book_igst = float(book.igst_amount or 0.0)

        diff_tx = abs(row["taxable_value"] - book_tx)
        diff_tax = max(
            abs(row["cgst"] - book_cgst),
            abs(row["sgst"] - book_sgst),
            abs(row["igst"] - book_igst),
        )

        record = {
            "fp": period_fp,
            "ims_status": ims_status,
            "supplier_gstin": row["supplier_gstin"],
            "supplier_name": row["supplier_name"] or book.vendor_name,
            "invoice_number": row["invoice_number"],
            "invoice_date": row["invoice_date"] or (
                (book.vendor_invoice_date or book.purchase_date).strftime("%d-%m-%Y")
                if (book.vendor_invoice_date or book.purchase_date)
                else ""
            ),
            "gstr2b_taxable": row["taxable_value"],
            "books_taxable": round(book_tx, 2),
            "gstr2b_tax": round(row["cgst"] + row["sgst"] + row["igst"], 2),
            "books_tax": round(book_cgst + book_sgst + book_igst, 2),
            "tax_diff": round((row["cgst"] + row["sgst"] + row["igst"]) - (book_cgst + book_sgst + book_igst), 2),
            "itc_available": row["itc_available"],
        }

        if diff_tx <= tolerance and diff_tax <= tolerance:
            matched.append(record)
        else:
            mismatch.append(record)

    missing_in_2b: List[Dict[str, Any]] = []
    for key, book in books_by_key.items():
        if key in matched_keys:
            continue
        missing_in_2b.append({
            "fp": period_fp,
            "ims_status": ims_map.get(key, "Pending"),
            "purchase_number": book.purchase_number,
            "supplier_gstin": _norm_gstin(book.vendor_gstin),
            "supplier_name": book.vendor_name,
            "invoice_number": book.invoice_ref_number or book.purchase_number,
            "invoice_date": (book.vendor_invoice_date or book.purchase_date).strftime("%d-%m-%Y")
            if (book.vendor_invoice_date or book.purchase_date)
            else "",
            "taxable_value": round(float(book.taxable_value or 0.0), 2),
            "cgst": round(float(book.cgst_amount or 0.0), 2),
            "sgst": round(float(book.sgst_amount or 0.0), 2),
            "igst": round(float(book.igst_amount or 0.0), 2),
            "total_amount": round(float(book.total_amount or 0.0), 2),
            "itc_eligible": bool(book.itc_eligible),
        })

    total_2b_itc = sum(r["cgst"] + r["sgst"] + r["igst"] for r in portal_rows if r["itc_available"])
    total_books_itc = sum(
        float(p.cgst_amount or 0) + float(p.sgst_amount or 0) + float(p.igst_amount or 0)
        for p in purchases
        if p.itc_eligible and (getattr(p, "itc_type", None) or "Eligible") != "Ineligible_17_5"
    )

    return {
        "fp": period_fp,
        "summary": {
            "total_2b_records": len(portal_rows),
            "total_books_records": len(purchases),
            "matched_count": len(matched),
            "mismatch_count": len(mismatch),
            "missing_in_books_count": len(missing_in_books),
            "missing_in_2b_count": len(missing_in_2b),
            "total_2b_itc": round(total_2b_itc, 2),
            "total_books_itc": round(total_books_itc, 2),
            "itc_difference": round(total_2b_itc - total_books_itc, 2),
        },
        "matched": matched,
        "mismatch": mismatch,
        "missing_in_books": missing_in_books,
        "missing_in_2b": missing_in_2b,
    }


@router.post("/reconcile-2b/export", response_class=FileResponse)
def export_reconcile_2b(payload: Dict[str, Any] = Body(...)):
    """Export GSTR-2B reconciliation result to a 5-sheet Excel workbook."""
    excel_path = generate_reconciliation_excel(payload)
    return FileResponse(
        excel_path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="gstr2b_reconciliation.xlsx",
    )