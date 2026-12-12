import hashlib
import hmac
import re
import secrets
from typing import Any, Dict

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import AppSecurity

router = APIRouter()

RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def _hash_secret(secret: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 120_000)
    return f"{salt.hex()}${dk.hex()}"


def _verify_secret(secret: str, stored_hash: str) -> bool:
    if not secret or not stored_hash or "$" not in stored_hash:
        return False
    try:
        salt_hex, hash_hex = stored_hash.split("$", 1)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
        dk = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(dk, expected)
    except Exception:
        return False


def _normalize_recovery_key(value: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", (value or "").upper())


def _normalize_answer(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def _generate_recovery_key() -> str:
    groups = [
        "".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(4))
        for _ in range(3)
    ]
    return f"SC-{'-'.join(groups)}"


def _get_or_create_security(db: Session) -> AppSecurity:
    sec = db.query(AppSecurity).filter(AppSecurity.id == 1).first()
    if not sec:
        sec = AppSecurity(id=1, lock_enabled=False, admin_name="Admin", staff_enabled=False, staff_name="Counter Staff")
        db.add(sec)
        db.commit()
        db.refresh(sec)
    return sec


def _serialize_status(sec: AppSecurity) -> Dict[str, Any]:
    return {
        "lock_enabled": bool(sec.lock_enabled),
        "admin_name": sec.admin_name or "Admin",
        "has_admin_password": bool(sec.admin_password_hash),
        "staff_enabled": bool(sec.staff_enabled),
        "staff_name": sec.staff_name or "Counter Staff",
        "has_staff_pin": bool(sec.staff_pin_hash),
        "has_recovery_key": bool(sec.recovery_key_hash),
        "security_question": sec.security_question or "",
        "has_security_question": bool(sec.security_question and sec.security_answer_hash),
        "auto_lock_minutes": int(sec.auto_lock_minutes or 0),
    }


@router.get("/status")
def get_auth_status(db: Session = Depends(get_db)):
    """Get public app lock and role configuration (never exposes hashes)."""
    sec = _get_or_create_security(db)
    return _serialize_status(sec)


@router.post("/login")
def login(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Verify Admin password or Staff Counter PIN."""
    sec = _get_or_create_security(db)
    if not sec.lock_enabled:
        return {"ok": True, "role": "admin", "display_name": sec.admin_name or "Admin"}

    password = str(payload.get("password") or "")
    if not password:
        raise HTTPException(status_code=400, detail="Enter your password or PIN")

    if sec.admin_password_hash and _verify_secret(password, sec.admin_password_hash):
        return {"ok": True, "role": "admin", "display_name": sec.admin_name or "Admin"}

    if sec.staff_enabled and sec.staff_pin_hash and _verify_secret(password, sec.staff_pin_hash):
        return {"ok": True, "role": "staff", "display_name": sec.staff_name or "Counter Staff"}

    raise HTTPException(status_code=401, detail="Incorrect password or PIN")


@router.post("/setup")
def setup_security(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Enable App Lock or update Admin password, security question, and recovery key."""
    sec = _get_or_create_security(db)

    current_password = str(payload.get("current_password") or "")
    if sec.lock_enabled and sec.admin_password_hash:
        if not _verify_secret(current_password, sec.admin_password_hash):
            raise HTTPException(status_code=401, detail="Current Admin password is incorrect")

    new_password = str(payload.get("new_password") or "")
    if new_password:
        if len(new_password) < 4:
            raise HTTPException(status_code=400, detail="Admin password must be at least 4 characters")
        if sec.staff_enabled and sec.staff_pin_hash and _verify_secret(new_password, sec.staff_pin_hash):
            raise HTTPException(status_code=400, detail="Admin password cannot match the Staff PIN")
        sec.admin_password_hash = _hash_secret(new_password)
    elif not sec.admin_password_hash:
        raise HTTPException(status_code=400, detail="Set an Admin password (at least 4 characters) to enable App Lock")

    if "admin_name" in payload and str(payload["admin_name"]).strip():
        sec.admin_name = str(payload["admin_name"]).strip()[:100]

    if "auto_lock_minutes" in payload:
        try:
            sec.auto_lock_minutes = max(0, int(payload["auto_lock_minutes"] or 0))
        except (TypeError, ValueError):
            sec.auto_lock_minutes = 0

    question = str(payload.get("security_question") or "").strip()
    answer = str(payload.get("security_answer") or "")
    if question:
        sec.security_question = question[:255]
        if answer.strip():
            sec.security_answer_hash = _hash_secret(_normalize_answer(answer))
        elif not sec.security_answer_hash:
            raise HTTPException(status_code=400, detail="Provide an answer for the security question")
    elif "security_question" in payload and not question:
        sec.security_question = None
        sec.security_answer_hash = None

    plaintext_recovery_key = None
    if not sec.recovery_key_hash or bool(payload.get("regenerate_recovery_key")):
        plaintext_recovery_key = _generate_recovery_key()
        sec.recovery_key_hash = _hash_secret(_normalize_recovery_key(plaintext_recovery_key))

    sec.lock_enabled = True
    db.commit()
    db.refresh(sec)

    resp = _serialize_status(sec)
    if plaintext_recovery_key:
        resp["recovery_key"] = plaintext_recovery_key
    return resp


@router.post("/staff")
def configure_staff(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Enable, disable, or update the Counter Staff PIN."""
    sec = _get_or_create_security(db)
    if sec.lock_enabled and sec.admin_password_hash:
        admin_pw = str(payload.get("admin_password") or "")
        if not _verify_secret(admin_pw, sec.admin_password_hash):
            raise HTTPException(status_code=401, detail="Admin password is required to update Staff access")

    staff_enabled = bool(payload.get("staff_enabled", False))
    staff_name = str(payload.get("staff_name") or sec.staff_name or "Counter Staff").strip()[:100]
    staff_pin = str(payload.get("staff_pin") or "").strip()

    if staff_enabled:
        if staff_pin:
            if len(staff_pin) < 4:
                raise HTTPException(status_code=400, detail="Staff PIN must be at least 4 characters")
            if sec.admin_password_hash and _verify_secret(staff_pin, sec.admin_password_hash):
                raise HTTPException(status_code=400, detail="Staff PIN must be different from your Admin password")
            sec.staff_pin_hash = _hash_secret(staff_pin)
        elif not sec.staff_pin_hash:
            raise HTTPException(status_code=400, detail="Enter a Staff PIN (at least 4 characters)")

    sec.staff_enabled = staff_enabled
    sec.staff_name = staff_name or "Counter Staff"
    db.commit()
    db.refresh(sec)
    return _serialize_status(sec)


@router.post("/recover")
def recover_admin_password(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Reset forgotten Admin password using offline Recovery Key or Security Question."""
    sec = _get_or_create_security(db)
    if not sec.lock_enabled:
        raise HTTPException(status_code=400, detail="App Lock is not enabled")

    method = str(payload.get("method") or "recovery_key").strip()
    secret = str(payload.get("secret") or "")
    new_password = str(payload.get("new_password") or "")

    if len(new_password) < 4:
        raise HTTPException(status_code=400, detail="New Admin password must be at least 4 characters")

    if method == "recovery_key":
        if not sec.recovery_key_hash or not _verify_secret(_normalize_recovery_key(secret), sec.recovery_key_hash):
            raise HTTPException(status_code=401, detail="Invalid Recovery Key")
    elif method == "security_question":
        if not sec.security_answer_hash or not _verify_secret(_normalize_answer(secret), sec.security_answer_hash):
            raise HTTPException(status_code=401, detail="Incorrect answer to security question")
    else:
        raise HTTPException(status_code=400, detail="Invalid recovery method")

    if sec.staff_enabled and sec.staff_pin_hash and _verify_secret(new_password, sec.staff_pin_hash):
        raise HTTPException(status_code=400, detail="New Admin password cannot match the Staff PIN")

    sec.admin_password_hash = _hash_secret(new_password)
    db.commit()
    db.refresh(sec)
    return {"ok": True, "role": "admin", "display_name": sec.admin_name or "Admin", "message": "Admin password reset successfully"}


@router.post("/disable")
def disable_lock(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Turn off App Lock (requires current Admin password)."""
    sec = _get_or_create_security(db)
    if sec.lock_enabled and sec.admin_password_hash:
        current_password = str(payload.get("current_password") or "")
        if not _verify_secret(current_password, sec.admin_password_hash):
            raise HTTPException(status_code=401, detail="Current Admin password is incorrect")

    sec.lock_enabled = False
    sec.staff_enabled = False
    db.commit()
    db.refresh(sec)
    return _serialize_status(sec)