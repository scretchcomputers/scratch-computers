import hashlib
import hmac
import re
import secrets
import smtplib
import time
from email.message import EmailMessage
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import AppSecurity, BusinessSettings

router = APIRouter()

RECOVERY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
OTP_TTL_SECONDS = 600  # 10 minutes
SESSION_TTL_SECONDS = 86400 * 7  # 7 days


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


def _signing_key(sec: AppSecurity) -> bytes:
    seed = f"{sec.admin_password_hash or ''}|{sec.staff_pin_hash or ''}|{sec.recovery_key_hash or 'scretch'}"
    return hashlib.sha256(seed.encode("utf-8")).digest()


def issue_session_token(sec: AppSecurity, role: str) -> str:
    exp = int(time.time()) + SESSION_TTL_SECONDS
    payload = f"{role}:{exp}"
    sig = hmac.new(_signing_key(sec), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{role}.{exp}.{sig}"


def verify_session_token(sec: AppSecurity, token: Optional[str]) -> Optional[str]:
    """Returns 'admin' or 'staff' if valid and unexpired, else None."""
    if not token or "." not in token:
        return None
    parts = token.strip().split(".")
    if len(parts) != 3:
        return None
    role, exp_str, sig = parts
    if role not in ("admin", "staff"):
        return None
    if role == "staff" and not sec.staff_enabled:
        return None
    try:
        exp = int(exp_str)
    except ValueError:
        return None
    if exp < int(time.time()):
        return None
    expected_sig = hmac.new(_signing_key(sec), f"{role}:{exp}".encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected_sig):
        return None
    return role


def _mask_email(email: str) -> str:
    if "@" not in email:
        return email
    local, domain = email.split("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "*"
    else:
        masked_local = local[:2] + "*" * min(6, len(local) - 2)
    return f"{masked_local}@{domain}"


def _get_recovery_email(db: Session) -> str:
    bs = db.query(BusinessSettings).first()
    if not bs:
        return ""
    return (bs.smtp_email or bs.email or "").strip()


def _has_smtp_configured(db: Session) -> bool:
    bs = db.query(BusinessSettings).first()
    return bool(bs and (bs.smtp_email or "").strip() and (bs.smtp_app_password or "").strip() and _get_recovery_email(db))


def _serialize_status(sec: AppSecurity, db: Session, token: Optional[str] = None) -> Dict[str, Any]:
    recovery_email = _get_recovery_email(db)
    has_email_otp = _has_smtp_configured(db)
    verified_role = verify_session_token(sec, token) if sec.lock_enabled else "admin"
    return {
        "lock_enabled": bool(sec.lock_enabled),
        "authenticated": bool(verified_role),
        "session_role": verified_role,
        "admin_name": sec.admin_name or "Admin",
        "has_admin_password": bool(sec.admin_password_hash),
        "staff_enabled": bool(sec.staff_enabled),
        "staff_name": sec.staff_name or "Counter Staff",
        "has_staff_pin": bool(sec.staff_pin_hash),
        "has_recovery_key": bool(sec.recovery_key_hash),
        "security_question": sec.security_question or "",
        "has_security_question": bool(sec.security_question and sec.security_answer_hash),
        "has_email_otp": has_email_otp,
        "masked_recovery_email": _mask_email(recovery_email) if has_email_otp else "",
        "auto_lock_minutes": int(sec.auto_lock_minutes or 0),
    }


def _sign_otp(sec: AppSecurity, otp: str, exp: int) -> str:
    msg = f"otp:{otp}:{exp}".encode("utf-8")
    return hmac.new(_signing_key(sec), msg, hashlib.sha256).hexdigest()


@router.get("/status")
def get_auth_status(
    x_session_token: Optional[str] = Header(None, alias="X-Session-Token"),
    db: Session = Depends(get_db),
):
    """Get public app lock and role configuration (never exposes hashes)."""
    sec = _get_or_create_security(db)
    return _serialize_status(sec, db, x_session_token)


@router.post("/login")
def login(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Verify Admin password or Staff Counter PIN and return a signed session token."""
    sec = _get_or_create_security(db)
    if not sec.lock_enabled:
        return {
            "ok": True,
            "role": "admin",
            "display_name": sec.admin_name or "Admin",
            "session_token": "",
        }

    password = str(payload.get("password") or "")
    if not password:
        raise HTTPException(status_code=400, detail="Enter your password or PIN")

    if sec.admin_password_hash and _verify_secret(password, sec.admin_password_hash):
        return {
            "ok": True,
            "role": "admin",
            "display_name": sec.admin_name or "Admin",
            "session_token": issue_session_token(sec, "admin"),
        }

    if sec.staff_enabled and sec.staff_pin_hash and _verify_secret(password, sec.staff_pin_hash):
        return {
            "ok": True,
            "role": "staff",
            "display_name": sec.staff_name or "Counter Staff",
            "session_token": issue_session_token(sec, "staff"),
        }

    raise HTTPException(status_code=401, detail="Incorrect password or PIN")


@router.post("/send-otp")
def send_recovery_otp(db: Session = Depends(get_db)):
    """Send a 6-digit password reset OTP to the configured Admin Gmail address."""
    sec = _get_or_create_security(db)
    if not sec.lock_enabled:
        raise HTTPException(status_code=400, detail="App Lock is not enabled")

    bs = db.query(BusinessSettings).first()
    smtp_email = (bs.smtp_email or "").strip() if bs else ""
    smtp_pass = (bs.smtp_app_password or "").strip() if bs else ""
    to_email = _get_recovery_email(db)

    if not smtp_email or not smtp_pass or not to_email:
        raise HTTPException(
            status_code=400,
            detail="Gmail SMTP is not configured yet. Use your Recovery Key or Security Question, then configure Gmail in Settings.",
        )

    otp = f"{secrets.randbelow(900000) + 100000}"
    exp = int(time.time()) + OTP_TTL_SECONDS
    challenge = f"{exp}.{_sign_otp(sec, otp, exp)}"

    shop_name = (bs.business_name or "Scratch Computers").strip() if bs else "Scratch Computers"
    msg = EmailMessage()
    msg["Subject"] = f"{otp} is your {shop_name} Admin Password Reset OTP"
    msg["From"] = f"{shop_name} <{smtp_email}>"
    msg["To"] = to_email
    msg.set_content(
        f"Hello {sec.admin_name or 'Admin'},\n\n"
        f"Your 6-digit One-Time Password (OTP) to reset your {shop_name} Admin password is:\n\n"
        f"    {otp}\n\n"
        f"This OTP expires in 10 minutes. If you did not request a password reset, ignore this email.\n"
    )

    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as server:
            server.login(smtp_email, smtp_pass)
            server.send_message(msg)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to send OTP email: {exc}")

    return {
        "ok": True,
        "challenge": challenge,
        "masked_email": _mask_email(to_email),
        "message": f"6-digit OTP sent to {_mask_email(to_email)}",
    }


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

    token = issue_session_token(sec, "admin")
    resp = _serialize_status(sec, db, token)
    resp["session_token"] = token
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

    token = issue_session_token(sec, "admin") if sec.lock_enabled else ""
    resp = _serialize_status(sec, db, token)
    resp["session_token"] = token
    return resp


@router.post("/recover")
def recover_admin_password(payload: Dict[str, Any] = Body(...), db: Session = Depends(get_db)):
    """Reset forgotten Admin password using Email OTP, Recovery Key, or Security Question."""
    sec = _get_or_create_security(db)
    if not sec.lock_enabled:
        raise HTTPException(status_code=400, detail="App Lock is not enabled")

    method = str(payload.get("method") or "recovery_key").strip()
    secret = str(payload.get("secret") or "").strip()
    challenge = str(payload.get("challenge") or "").strip()
    new_password = str(payload.get("new_password") or "")

    if len(new_password) < 4:
        raise HTTPException(status_code=400, detail="New Admin password must be at least 4 characters")

    if method == "email_otp":
        if "." not in challenge or not secret:
            raise HTTPException(status_code=400, detail="Request an Email OTP first and enter the 6-digit code")
        exp_str, sig = challenge.split(".", 1)
        try:
            exp = int(exp_str)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid OTP challenge")
        if exp < int(time.time()):
            raise HTTPException(status_code=401, detail="OTP has expired. Click Send OTP again.")
        expected_sig = _sign_otp(sec, re.sub(r"\D", "", secret), exp)
        if not hmac.compare_digest(sig, expected_sig):
            raise HTTPException(status_code=401, detail="Incorrect 6-digit Email OTP")
    elif method == "recovery_key":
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

    token = issue_session_token(sec, "admin")
    return {
        "ok": True,
        "role": "admin",
        "display_name": sec.admin_name or "Admin",
        "session_token": token,
        "message": "Admin password reset successfully",
    }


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
    return _serialize_status(sec, db, None)