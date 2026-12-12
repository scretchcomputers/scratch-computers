from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy import or_
from sqlalchemy.orm import joinedload

from database import SessionLocal
from models import BusinessSettings, CreditDebitNote, Invoice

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

STATE_ALIASES: Dict[str, str] = {v.lower(): k for k, v in GST_STATE_CODES.items()}
STATE_ALIASES.update({
    "jammu & kashmir": "01",
    "nct of delhi": "07",
    "orissa": "21",
    "dadra and nagar haveli": "26",
    "pondicherry": "34",
    "andaman & nicobar islands": "35",
    "andhra pradesh": "37",
})

UQC_MAPPING = {
    "PCS": "PCS",
    "PC": "PCS",
    "NOS": "NOS",
    "NO": "NOS",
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


def get_pos_code(buyer_gstin: Optional[str], state_name: Optional[str], default_state: str = "Maharashtra") -> str:
    """Get 2-digit GST POS code from buyer GSTIN or state name."""
    gstin = (buyer_gstin or "").strip().upper()
    if len(gstin) >= 2 and gstin[:2] in GST_STATE_CODES:
        return gstin[:2]
    for candidate in (state_name, default_state):
        key = (candidate or "").strip().lower()
        if key in STATE_ALIASES:
            return STATE_ALIASES[key]
    return "27"


def _item_supply_nature(item: Any) -> str:
    nature = (getattr(item, "supply_nature", None) or "Taxable").strip()
    return nature if nature in ("Taxable", "Nil_Rated", "Exempt", "Non_GST") else "Taxable"


def generate_gstr1_json(start_date: Optional[date], end_date: Optional[date], db=None) -> Dict[str, Any]:
    """Generate GSTR-1 portal-compatible offline JSON (excludes Quotations)."""
    owns_db = db is None
    if owns_db:
        db = SessionLocal()

    try:
        settings = db.query(BusinessSettings).first()
        seller_gstin = (settings.gstin or "").strip().upper() if settings else ""
        default_state = (settings.default_state or settings.state or "Maharashtra") if settings else "Maharashtra"
        fp = end_date.strftime("%m%Y") if end_date else datetime.now().strftime("%m%Y")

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
        all_invoices = inv_query.order_by(Invoice.invoice_date.asc(), Invoice.id.asc()).all()

        note_query = db.query(CreditDebitNote).options(joinedload(CreditDebitNote.invoice))
        if start_date:
            note_query = note_query.filter(CreditDebitNote.note_date >= start_date)
        if end_date:
            note_query = note_query.filter(CreditDebitNote.note_date <= end_date)
        all_notes = note_query.order_by(CreditDebitNote.note_date.asc(), CreditDebitNote.id.asc()).all()

        active_invoices = [i for i in all_invoices if i.status != "Cancelled"]
        active_notes = [n for n in all_notes if n.status != "Cancelled"]

        # --- Table 8 (Nil Rated, Exempted & Non-GST Supplies) ---
        nil_buckets: Dict[str, Dict[str, float]] = {
            "INTRB2B": {"nil_amt": 0.0, "expt_amt": 0.0, "ngsup_amt": 0.0},
            "INTRAB2B": {"nil_amt": 0.0, "expt_amt": 0.0, "ngsup_amt": 0.0},
            "INTRB2C": {"nil_amt": 0.0, "expt_amt": 0.0, "ngsup_amt": 0.0},
            "INTRAB2C": {"nil_amt": 0.0, "expt_amt": 0.0, "ngsup_amt": 0.0},
        }
        has_nil_entries = False

        for inv in active_invoices:
            is_reg = bool((inv.customer_gstin or "").strip())
            is_inter = bool(inv.is_interstate)
            if is_reg and is_inter:
                sply_ty = "INTRB2B"
            elif is_reg and not is_inter:
                sply_ty = "INTRAB2B"
            elif not is_reg and is_inter:
                sply_ty = "INTRB2C"
            else:
                sply_ty = "INTRAB2C"

            for item in inv.items or []:
                nature = _item_supply_nature(item)
                if nature == "Taxable":
                    continue
                amt = float(item.amount or 0.0)
                if amt <= 0:
                    continue
                has_nil_entries = True
                if nature == "Nil_Rated":
                    nil_buckets[sply_ty]["nil_amt"] += amt
                elif nature == "Exempt":
                    nil_buckets[sply_ty]["expt_amt"] += amt
                elif nature == "Non_GST":
                    nil_buckets[sply_ty]["ngsup_amt"] += amt

        nil_inv_records: List[Dict[str, Any]] = []
        if has_nil_entries:
            for sply_ty in ("INTRB2B", "INTRAB2B", "INTRB2C", "INTRAB2C"):
                vals = nil_buckets[sply_ty]
                if vals["nil_amt"] > 0 or vals["expt_amt"] > 0 or vals["ngsup_amt"] > 0:
                    nil_inv_records.append({
                        "sply_ty": sply_ty,
                        "nil_amt": round(vals["nil_amt"], 2),
                        "expt_amt": round(vals["expt_amt"], 2),
                        "ngsup_amt": round(vals["ngsup_amt"], 2),
                    })

        # --- B2B (Table 4) grouped by recipient CTIN ---
        b2b_grouped: Dict[str, List[Dict[str, Any]]] = {}
        for inv in active_invoices:
            ctin = (inv.customer_gstin or "").strip().upper()
            if not ctin:
                continue

            taxable_items = [it for it in (inv.items or []) if _item_supply_nature(it) == "Taxable"]
            if not taxable_items:
                continue

            pos_code = get_pos_code(ctin, inv.place_of_supply or inv.customer_state, default_state)
            items_by_rate: Dict[float, List[Any]] = {}
            for item in taxable_items:
                rate = float(item.gst_rate or 0.0)
                items_by_rate.setdefault(rate, []).append(item)

            itms = []
            for idx, (rate, items) in enumerate(sorted(items_by_rate.items()), start=1):
                itms.append({
                    "num": idx,
                    "itm_det": {
                        "rt": rate,
                        "txval": round(sum(float(i.amount or 0.0) for i in items), 2),
                        "iamt": round(sum(float(i.igst_amount or 0.0) for i in items), 2) if inv.is_interstate else 0.0,
                        "camt": round(sum(float(i.cgst_amount or 0.0) for i in items), 2) if not inv.is_interstate else 0.0,
                        "samt": round(sum(float(i.sgst_amount or 0.0) for i in items), 2) if not inv.is_interstate else 0.0,
                        "csamt": 0.0,
                    },
                })

            b2b_grouped.setdefault(ctin, []).append({
                "inum": inv.invoice_number,
                "idt": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
                "val": round(float(inv.grand_total or 0.0), 2),
                "pos": pos_code,
                "rchrg": "Y" if getattr(inv, "reverse_charge", False) else "N",
                "inv_typ": "R",
                "itms": itms,
            })

        b2b_records = [{"ctin": ctin, "inv": invs} for ctin, invs in sorted(b2b_grouped.items())]

        # --- B2CL (Table 5): Unregistered, Interstate, > Rs. 1,00,000, grouped by POS ---
        b2cl_grouped: Dict[str, List[Dict[str, Any]]] = {}
        for inv in active_invoices:
            if (inv.customer_gstin or "").strip():
                continue
            if not (inv.is_interstate and float(inv.grand_total or 0.0) > 100000):
                continue

            taxable_items = [it for it in (inv.items or []) if _item_supply_nature(it) == "Taxable"]
            if not taxable_items:
                continue

            pos_code = get_pos_code("", inv.place_of_supply or inv.customer_state, default_state)
            items_by_rate: Dict[float, List[Any]] = {}
            for item in taxable_items:
                rate = float(item.gst_rate or 0.0)
                items_by_rate.setdefault(rate, []).append(item)

            itms = []
            for idx, (rate, items) in enumerate(sorted(items_by_rate.items()), start=1):
                itms.append({
                    "num": idx,
                    "itm_det": {
                        "rt": rate,
                        "txval": round(sum(float(i.amount or 0.0) for i in items), 2),
                        "iamt": round(sum(float(i.igst_amount or 0.0) for i in items), 2),
                        "csamt": 0.0,
                    },
                })

            b2cl_grouped.setdefault(pos_code, []).append({
                "inum": inv.invoice_number,
                "idt": inv.invoice_date.strftime("%d-%m-%Y") if inv.invoice_date else "",
                "val": round(float(inv.grand_total or 0.0), 2),
                "itms": itms,
            })

        b2cl_records = [{"pos": pos, "inv": invs} for pos, invs in sorted(b2cl_grouped.items())]

        # --- B2CS (Table 7): Other Unregistered Taxable Supplies ---
        b2cs_map: Dict[Tuple[str, str, float], Dict[str, float]] = {}
        for inv in active_invoices:
            if (inv.customer_gstin or "").strip():
                continue
            if inv.is_interstate and float(inv.grand_total or 0.0) > 100000:
                continue

            sply_ty = "INTER" if inv.is_interstate else "INTRA"
            pos_code = get_pos_code("", inv.place_of_supply or inv.customer_state, default_state)
            for item in inv.items or []:
                if _item_supply_nature(item) != "Taxable":
                    continue
                rate = float(item.gst_rate or 0.0)
                key = (sply_ty, pos_code, rate)
                bucket = b2cs_map.setdefault(key, {"txval": 0.0, "iamt": 0.0, "camt": 0.0, "samt": 0.0})
                bucket["txval"] += float(item.amount or 0.0)
                if inv.is_interstate:
                    bucket["iamt"] += float(item.igst_amount or 0.0)
                else:
                    bucket["camt"] += float(item.cgst_amount or 0.0)
                    bucket["samt"] += float(item.sgst_amount or 0.0)

        for note in active_notes:
            if (note.customer_gstin or "").strip():
                continue
            if note.is_interstate and note.invoice and float(note.invoice.grand_total or 0.0) > 100000:
                continue

            sign = -1.0 if note.note_type == "C" else 1.0
            sply_ty = "INTER" if note.is_interstate else "INTRA"
            pos_code = get_pos_code("", note.place_of_supply, default_state)
            rate = float(note.gst_rate or 0.0)
            key = (sply_ty, pos_code, rate)
            bucket = b2cs_map.setdefault(key, {"txval": 0.0, "iamt": 0.0, "camt": 0.0, "samt": 0.0})
            bucket["txval"] += sign * float(note.taxable_value or 0.0)
            bucket["iamt"] += sign * float(note.igst_amount or 0.0)
            bucket["camt"] += sign * float(note.cgst_amount or 0.0)
            bucket["samt"] += sign * float(note.sgst_amount or 0.0)

        b2cs_records = []
        for (sply_ty, pos_code, rate), vals in sorted(b2cs_map.items()):
            b2cs_records.append({
                "sply_ty": sply_ty,
                "typ": "OE",
                "pos": pos_code,
                "rt": rate,
                "txval": round(vals["txval"], 2),
                "iamt": round(vals["iamt"], 2),
                "camt": round(vals["camt"], 2),
                "samt": round(vals["samt"], 2),
                "csamt": 0.0,
            })

        # --- CDNR (Table 9B Registered) & CDNUR (Table 9B Unregistered B2CL) ---
        cdnr_grouped: Dict[str, List[Dict[str, Any]]] = {}
        cdnur_records: List[Dict[str, Any]] = []
        for note in active_notes:
            ctin = (note.customer_gstin or "").strip().upper()
            pos_code = get_pos_code(ctin, note.place_of_supply, default_state)
            rate = float(note.gst_rate or 0.0)
            note_det = {
                "ntty": note.note_type,
                "nt_num": note.note_number,
                "nt_dt": note.note_date.strftime("%d-%m-%Y") if note.note_date else "",
                "val": round(float(note.total_amount or 0.0), 2),
                "itms": [{
                    "num": 1,
                    "itm_det": {
                        "rt": rate,
                        "txval": round(float(note.taxable_value or 0.0), 2),
                        "iamt": round(float(note.igst_amount or 0.0), 2),
                        "camt": round(float(note.cgst_amount or 0.0), 2),
                        "samt": round(float(note.sgst_amount or 0.0), 2),
                        "csamt": 0.0,
                    },
                }],
            }
            if ctin:
                note_det["pos"] = pos_code
                note_det["rchrg"] = "Y" if (note.invoice and getattr(note.invoice, "reverse_charge", False)) else "N"
                note_det["inv_typ"] = "R"
                cdnr_grouped.setdefault(ctin, []).append(note_det)
            elif note.is_interstate and note.invoice and float(note.invoice.grand_total or 0.0) > 100000:
                note_det["typ"] = "B2CL"
                note_det["pos"] = pos_code
                cdnur_records.append(note_det)

        cdnr_records = [{"ctin": ctin, "nt": nts} for ctin, nts in sorted(cdnr_grouped.items())]

        # --- HSN (Table 12 split B2B / B2C) ---
        hsn_b2b_map: Dict[Tuple[str, str, float], Dict[str, float]] = {}
        hsn_b2c_map: Dict[Tuple[str, str, float], Dict[str, float]] = {}

        for inv in active_invoices:
            target = hsn_b2b_map if (inv.customer_gstin and inv.customer_gstin.strip()) else hsn_b2c_map
            for item in inv.items or []:
                hsn_sc = (item.hsn_sac or "99999999").strip()
                raw_unit = (item.unit or "PCS").strip().upper()
                uqc = UQC_MAPPING.get(raw_unit, raw_unit[:3] or "OTH")
                rate = float(item.gst_rate or 0.0)
                key = (hsn_sc, uqc, rate)
                bucket = target.setdefault(key, {"qty": 0.0, "txval": 0.0, "iamt": 0.0, "camt": 0.0, "samt": 0.0})
                bucket["qty"] += float(item.quantity or 0.0)
                bucket["txval"] += float(item.amount or 0.0)
                bucket["iamt"] += float(item.igst_amount or 0.0)
                bucket["camt"] += float(item.cgst_amount or 0.0)
                bucket["samt"] += float(item.sgst_amount or 0.0)

        def _build_hsn_list(source: Dict[Tuple[str, str, float], Dict[str, float]]) -> List[Dict[str, Any]]:
            out = []
            for idx, ((hsn_sc, uqc, rate), vals) in enumerate(sorted(source.items()), start=1):
                out.append({
                    "num": idx,
                    "hsn_sc": hsn_sc,
                    "uqc": uqc,
                    "qty": round(vals["qty"], 2),
                    "rt": rate,
                    "txval": round(vals["txval"], 2),
                    "iamt": round(vals["iamt"], 2),
                    "camt": round(vals["camt"], 2),
                    "samt": round(vals["samt"], 2),
                    "csamt": 0.0,
                })
            return out

        hsn_b2b_list = _build_hsn_list(hsn_b2b_map)
        hsn_b2c_list = _build_hsn_list(hsn_b2c_map)

        # --- Document Summary (Table 13) ---
        doc_det: List[Dict[str, Any]] = []
        if all_invoices:
            cancelled_inv = len([i for i in all_invoices if i.status == "Cancelled"])
            inv_nums = [i.invoice_number for i in all_invoices if i.invoice_number]
            doc_det.append({
                "doc_num": 1,
                "docs": [{
                    "num": 1,
                    "from": inv_nums[0],
                    "to": inv_nums[-1],
                    "totnum": len(all_invoices),
                    "cancel": cancelled_inv,
                    "net_issue": len(all_invoices) - cancelled_inv,
                }],
            })

        debit_notes = [n for n in all_notes if n.note_type == "D"]
        if debit_notes:
            dn_cancel = len([n for n in debit_notes if n.status == "Cancelled"])
            doc_det.append({
                "doc_num": 4,
                "docs": [{
                    "num": 1,
                    "from": debit_notes[0].note_number,
                    "to": debit_notes[-1].note_number,
                    "totnum": len(debit_notes),
                    "cancel": dn_cancel,
                    "net_issue": len(debit_notes) - dn_cancel,
                }],
            })

        credit_notes = [n for n in all_notes if n.note_type == "C"]
        if credit_notes:
            cn_cancel = len([n for n in credit_notes if n.status == "Cancelled"])
            doc_det.append({
                "doc_num": 5,
                "docs": [{
                    "num": 1,
                    "from": credit_notes[0].note_number,
                    "to": credit_notes[-1].note_number,
                    "totnum": len(credit_notes),
                    "cancel": cn_cancel,
                    "net_issue": len(credit_notes) - cn_cancel,
                }],
            })

        result: Dict[str, Any] = {
            "gstin": seller_gstin,
            "fp": fp,
            "version": "GST3.2.4",
            "hash": "hash",
        }
        if b2b_records:
            result["b2b"] = b2b_records
        if b2cl_records:
            result["b2cl"] = b2cl_records
        if b2cs_records:
            result["b2cs"] = b2cs_records
        if nil_inv_records:
            result["nil"] = {"inv": nil_inv_records}
        if cdnr_records:
            result["cdnr"] = cdnr_records
        if cdnur_records:
            result["cdnur"] = cdnur_records
        if hsn_b2b_list or hsn_b2c_list:
            hsn_obj: Dict[str, Any] = {}
            if hsn_b2b_list:
                hsn_obj["hsn_b2b"] = hsn_b2b_list
            if hsn_b2c_list:
                hsn_obj["hsn_b2c"] = hsn_b2c_list
            result["hsn"] = hsn_obj
        if doc_det:
            result["doc_issue"] = {"doc_det": doc_det}

        return result
    finally:
        if owns_db:
            db.close()