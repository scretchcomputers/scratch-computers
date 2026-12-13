import base64
import json
import os
import shutil
import smtplib
import sqlite3
import ssl
import string
import subprocess
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from email.message import EmailMessage
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from config import get_runtime_dir, is_vercel_env
from database import Base, engine, get_db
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
    ProductBundle,
    ProductBundleItem,
    Purchase,
)

router = APIRouter()

APP_VERSION = "1.1.0"
SECRET_FIELDS = ("smtp_app_password", "razorpay_key_secret")

BUILTIN_RELEASES: List[Dict[str, Any]] = [
    {
        "version": "1.1.0",
        "tag_name": "v1.1.0",
        "name": "Scratch Computers v1.1.0 — Invoice PDF, GST-Inclusive & Vercel Cloud",
        "published_at": "2026-12-13",
        "is_current": True,
        "highlights": [
            "Color vs. Black & White Invoice PDF export (auto-converts logo to crisp grayscale) + Show/Hide Logo toggle",
            "Warranty unit selector (Months / Years) on products, invoices, and printed PDFs",
            "Per-item & default GST-Inclusive vs. GST-Exclusive toggles for both Purchase Price and Selling Price",
            "Separated Rate, Taxable Amount, GST (% & Amount), and Total Amount columns on invoices and PDFs",
            "NPCI ₹2,000 gallery QR limit protection with 1-click Razorpay Payment Links for emailed bills",
            "Dual-mode Desktop (SQLite) + Vercel Cloud (PostgreSQL) deployment with database-stored business logo",
        ],
    },
    {
        "version": "1.0.0",
        "tag_name": "v1.0.0",
        "name": "Scratch Computers v1.0.0 — Initial Release",
        "published_at": "2026-12-12",
        "is_current": False,
        "highlights": [
            "GST-compliant Tax Invoices, Quotations/Estimates, Credit/Debit Notes & 80mm Thermal Receipts",
            "GSTR-1 JSON, GSTR-3B Rule 88A ITC Set-Off, GSTR-2B Reconciliation & Monthly CA ZIP Bundle",
            "Separate Payment QR Popup (Shop UPI QR + optional Razorpay Dynamic QR) & Gmail App Password PDF delivery",
            "PC Hardware Catalog with Bulk Excel/CSV Import, Fast Price Grid, Barcode Labels & PC Build Bundles",
            "8 Switchable UI Themes (4 Light + 4 Dark), Admin/Staff Lock Screen & Google Drive Cloud Backup Sync",
        ],
    },
]


def _get_sqlite_db_path() -> Optional[str]:
    if engine.url.get_backend_name() != "sqlite":
        return None
    db_path = engine.url.database
    if not db_path or db_path == ":memory:":
        return None
    return os.path.abspath(db_path)


def _get_data_dir() -> str:
    if is_vercel_env():
        return get_runtime_dir("data")
    db_path = _get_sqlite_db_path()
    if db_path:
        return os.path.dirname(db_path)
    return os.path.abspath(".")


def _get_extra_config_path() -> str:
    return os.path.join(_get_data_dir(), "app_cloud_update_config.json")


def _load_extra_config() -> Dict[str, Any]:
    defaults: Dict[str, Any] = {
        "github_repo": "scretchcomputers/scratch-computers",
        "cloud_sync_enabled": True,
        "custom_cloud_dir": "",
        "last_checked_at": None,
    }
    cfg_path = _get_extra_config_path()
    if os.path.exists(cfg_path):
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                defaults.update(loaded)
        except Exception:
            pass
    return defaults


def _save_extra_config(updates: Dict[str, Any]) -> Dict[str, Any]:
    cfg = _load_extra_config()
    cfg.update(updates)
    cfg_path = _get_extra_config_path()
    os.makedirs(os.path.dirname(cfg_path), exist_ok=True)
    with open(cfg_path, "w", encoding="utf-8") as f:
        json.dump(cfg, f, indent=2)
    return cfg


def _detect_google_drive_folder() -> Optional[str]:
    """Detect Google Drive for Desktop ('My Drive') on Windows if installed."""
    if is_vercel_env() or os.name != "nt":
        return None

    cfg = _load_extra_config()
    custom_dir = (cfg.get("custom_cloud_dir") or "").strip()
    if custom_dir:
        os.makedirs(custom_dir, exist_ok=True)
        return custom_dir

    candidates: List[str] = []
    for letter in string.ascii_uppercase[3:]:
        my_drive = f"{letter}:\\My Drive"
        if os.path.isdir(my_drive):
            candidates.append(my_drive)

    user_profile = os.environ.get("USERPROFILE", "")
    if user_profile:
        for sub in ("Google Drive\\My Drive", "Google Drive"):
            p = os.path.join(user_profile, sub)
            if os.path.isdir(p):
                candidates.append(p)

    if candidates:
        target = os.path.join(candidates[0], "Scratch Computers Backups")
        os.makedirs(target, exist_ok=True)
        return target
    return None


def _mirror_backup_to_cloud(backup_path: str) -> Optional[str]:
    """Copy a backup snapshot to Google Drive folder if enabled and detected."""
    cfg = _load_extra_config()
    if not cfg.get("cloud_sync_enabled", True):
        return None
    cloud_dir = _detect_google_drive_folder()
    if not cloud_dir or not os.path.exists(backup_path):
        return None

    dest_path = os.path.join(cloud_dir, os.path.basename(backup_path))
    shutil.copy2(backup_path, dest_path)

    cloud_files = sorted(
        [
            os.path.join(cloud_dir, f)
            for f in os.listdir(cloud_dir)
            if f.startswith("scretch_tech_") and f.endswith(".db")
        ]
    )
    for old_file in cloud_files[:-20]:
        try:
            os.remove(old_file)
        except OSError:
            pass
    return dest_path


def _parse_version_tuple(ver: str) -> tuple:
    cleaned = str(ver or "0.0.0").strip().lstrip("vV").split("-")[0]
    parts = []
    for p in cleaned.split("."):
        digits = "".join(ch for ch in p if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def serialize_settings(settings_obj: BusinessSettings) -> dict:
    data = {
        key: value
        for key, value in settings_obj.__dict__.items()
        if not key.startswith("_")
    }
    for col in BusinessSettings.__table__.columns:
        if col.name not in data:
            default_val = None
            if col.default is not None and not callable(col.default.arg):
                default_val = col.default.arg
            data[col.name] = default_val

    data["has_smtp_password"] = bool((data.get("smtp_app_password") or "").strip())
    data["has_razorpay_secret"] = bool((data.get("razorpay_key_secret") or "").strip())
    data["smtp_app_password"] = ""
    data["razorpay_key_secret"] = ""
    data["cloud_mode"] = is_vercel_env()
    data["db_engine"] = engine.url.get_backend_name()

    # On Vercel/Cloud, serve logo directly from DB Data URI so images persist across deployments
    if data.get("logo_data_uri") and (is_vercel_env() or not data.get("logo_url")):
        data["logo_url"] = data["logo_data_uri"]
    return data


def serialize_model(obj) -> dict:
    return {k: v for k, v in obj.__dict__.items() if not k.startswith("_")}


def _get_backup_dir(db: Session) -> str:
    if is_vercel_env():
        return get_runtime_dir("backups")
    settings = db.query(BusinessSettings).first()
    if settings and settings.custom_backup_location:
        custom_dir = settings.custom_backup_location.strip()
        if custom_dir:
            os.makedirs(custom_dir, exist_ok=True)
            return custom_dir
    default_dir = os.path.abspath("./backups")
    os.makedirs(default_dir, exist_ok=True)
    return default_dir


def _create_sqlite_backup_file(target_dir: str, prefix: str = "backup") -> str:
    db_path = _get_sqlite_db_path()
    if not db_path or not os.path.exists(db_path):
        raise HTTPException(status_code=400, detail="SQLite database file not found (cloud PostgreSQL handles backups automatically)")

    os.makedirs(target_dir, exist_ok=True)
    filename = f"scretch_tech_{prefix}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.db"
    backup_path = os.path.join(target_dir, filename)

    src_conn = sqlite3.connect(db_path)
    dst_conn = sqlite3.connect(backup_path)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    return backup_path


def _restore_sqlite_from_path(source_file: str, db: Session) -> str:
    db_path = _get_sqlite_db_path()
    if not db_path:
        raise HTTPException(status_code=400, detail="Restore is only supported for local SQLite databases")
    if not os.path.exists(source_file) or os.path.getsize(source_file) < 100:
        raise HTTPException(status_code=400, detail="Backup file is missing or invalid")

    with open(source_file, "rb") as f:
        header = f.read(16)
    if header != b"SQLite format 3\x00":
        raise HTTPException(status_code=400, detail="Invalid SQLite database file")

    check_conn = sqlite3.connect(source_file)
    try:
        integrity = check_conn.execute("PRAGMA integrity_check").fetchone()
        if not integrity or integrity[0] != "ok":
            raise HTTPException(status_code=400, detail="Backup file failed SQLite integrity check")
    finally:
        check_conn.close()

    backup_dir = _get_backup_dir(db)
    safety_backup = _create_sqlite_backup_file(backup_dir, prefix="pre_restore")

    db.close()
    engine.dispose()

    src_conn = sqlite3.connect(source_file)
    dst_conn = sqlite3.connect(db_path)
    try:
        src_conn.backup(dst_conn)
    finally:
        dst_conn.close()
        src_conn.close()

    Base.metadata.create_all(bind=engine)
    return safety_backup


@router.get("", response_model=dict)
@router.get("/", response_model=dict)
def get_settings(db: Session = Depends(get_db)):
    """Get business settings (secrets masked, blank identity fields on fresh install)."""
    settings = db.query(BusinessSettings).first()
    if not settings:
        return serialize_settings(BusinessSettings())
    return serialize_settings(settings)


@router.put("", response_model=dict)
@router.put("/", response_model=dict)
def update_settings(settings_data: dict, db: Session = Depends(get_db)):
    """Update business settings (preserves stored secrets when blank)."""
    settings = db.query(BusinessSettings).first()
    if not settings:
        settings = BusinessSettings()
        db.add(settings)

    if settings_data.get("clear_smtp_password"):
        settings.smtp_app_password = ""
    if settings_data.get("clear_razorpay_secret"):
        settings.razorpay_key_secret = ""
    if settings_data.get("clear_logo"):
        settings.logo_url = ""
        settings.logo_data_uri = ""

    skip_fields = {
        "id",
        "has_smtp_password",
        "has_razorpay_secret",
        "clear_smtp_password",
        "clear_razorpay_secret",
        "clear_logo",
        "cloud_mode",
        "db_engine",
    }

    for field, value in settings_data.items():
        if field.startswith("_") or field in skip_fields:
            continue
        if not hasattr(settings, field):
            continue
        if field in SECRET_FIELDS:
            cleaned = str(value or "").strip()
            if field == "smtp_app_password":
                cleaned = cleaned.replace(" ", "")
            if cleaned:
                setattr(settings, field, cleaned)
            continue
        if field == "pdf_color_mode":
            mode = str(value or "color").strip().lower()
            setattr(settings, field, "bw" if mode in ("bw", "b&w", "black_white") else "color")
            continue
        if field in ("pdf_show_logo", "default_purchase_gst_inclusive", "default_selling_gst_inclusive", "auto_backup_enabled"):
            setattr(settings, field, bool(value))
            continue
        setattr(settings, field, value)

    gstin_val = (settings.gstin or "").strip().upper()
    if len(gstin_val) >= 2 and gstin_val[:2].isdigit():
        settings.gstin = gstin_val
        settings.state_code = gstin_val[:2]

    db.commit()
    db.refresh(settings)
    return serialize_settings(settings)


@router.post("/test-email", response_model=dict)
def send_test_email(payload: dict, db: Session = Depends(get_db)):
    """Verify Gmail + Google App Password saved in Settings by sending a test email."""
    settings = db.query(BusinessSettings).first()
    smtp_email = (payload.get("smtp_email") or (settings.smtp_email if settings else "") or "").strip()
    raw_pw = (payload.get("smtp_app_password") or "").strip().replace(" ", "")
    smtp_pw = raw_pw or ((settings.smtp_app_password if settings else "") or "").strip().replace(" ", "")
    sender_name = (
        payload.get("smtp_sender_name")
        or (settings.smtp_sender_name if settings else "")
        or (settings.business_name if settings else "")
        or "Scratch Computers"
    ).strip()
    to_email = (payload.get("to_email") or smtp_email).strip()

    if not smtp_email or not smtp_pw:
        raise HTTPException(
            status_code=400,
            detail="Enter your Gmail address and 16-character Google App Password in Settings first.",
        )

    msg = EmailMessage()
    msg["Subject"] = f"Test Email from {sender_name}"
    msg["From"] = f"{sender_name} <{smtp_email}>"
    msg["To"] = to_email
    msg.set_content(
        f"Hello,\n\nYour Gmail App Password integration in {sender_name} is configured and working properly.\n\nRegards,\n{sender_name}"
    )

    try:
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=context, timeout=20) as server:
            server.login(smtp_email, smtp_pw)
            server.send_message(msg)
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(
            status_code=400,
            detail="Gmail authentication failed. Verify 2-Step Verification is enabled and use the 16-character App Password.",
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"SMTP connection error: {exc}")

    return {"message": f"Test email sent successfully to {to_email}"}


@router.post("/logo-upload", response_model=dict)
async def upload_logo(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Upload business logo and persist as Base64 Data URI in DB (works on both Windows Desktop & Vercel)."""
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded logo file is empty")
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Logo file must be under 2 MB")

    ext = os.path.splitext(file.filename or "")[1].lower() or ".png"
    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".gif": "image/gif",
    }
    mime_type = file.content_type if (file.content_type and file.content_type.startswith("image/")) else mime_map.get(ext, "image/png")
    b64_data = base64.b64encode(raw_bytes).decode("ascii")
    data_uri = f"data:{mime_type};base64,{b64_data}"

    filename = f"logo_{uuid.uuid4().hex}{ext}"
    if not is_vercel_env():
        upload_dir = get_runtime_dir("uploads")
        filepath = os.path.join(upload_dir, filename)
        with open(filepath, "wb") as f:
            f.write(raw_bytes)

    settings = db.query(BusinessSettings).first()
    if not settings:
        settings = BusinessSettings()
        db.add(settings)

    settings.logo_data_uri = data_uri
    settings.logo_url = data_uri if is_vercel_env() else f"/uploads/{filename}"
    db.commit()
    db.refresh(settings)

    return {
        "logo_url": settings.logo_url,
        "logo_data_uri": settings.logo_data_uri,
        "filename": filename,
    }


# --- Google Drive (15 GB Free) Cloud Sync Endpoints ---

@router.get("/cloud/status", response_model=dict)
def get_cloud_sync_status():
    """Detect Google Drive for Desktop folder and list cloud database snapshots."""
    cfg = _load_extra_config()
    cloud_dir = _detect_google_drive_folder()
    snapshots: List[Dict[str, Any]] = []

    if cloud_dir and os.path.isdir(cloud_dir):
        files = sorted(
            [f for f in os.listdir(cloud_dir) if f.endswith(".db")],
            reverse=True,
        )
        for fname in files[:15]:
            fpath = os.path.join(cloud_dir, fname)
            try:
                st = os.stat(fpath)
                snapshots.append({
                    "filename": fname,
                    "path": fpath,
                    "size_bytes": st.st_size,
                    "modified_at": datetime.fromtimestamp(st.st_mtime).isoformat(),
                })
            except OSError:
                pass

    return {
        "cloud_mode": is_vercel_env(),
        "db_engine": engine.url.get_backend_name(),
        "detected": bool(cloud_dir),
        "cloud_folder": cloud_dir or "",
        "cloud_sync_enabled": bool(cfg.get("cloud_sync_enabled", True)),
        "custom_cloud_dir": cfg.get("custom_cloud_dir", ""),
        "snapshots": snapshots,
    }


@router.put("/cloud/config", response_model=dict)
def update_cloud_sync_config(payload: dict):
    """Save Google Drive auto-sync preference or custom Drive folder path."""
    updates: Dict[str, Any] = {}
    if "cloud_sync_enabled" in payload:
        updates["cloud_sync_enabled"] = bool(payload["cloud_sync_enabled"])
    if "custom_cloud_dir" in payload:
        updates["custom_cloud_dir"] = str(payload["custom_cloud_dir"] or "").strip()
    _save_extra_config(updates)
    return get_cloud_sync_status()


@router.post("/cloud/backup", response_model=dict)
def backup_to_google_drive(db: Session = Depends(get_db)):
    """Create an atomic SQLite snapshot and upload/copy it directly to Google Drive."""
    cloud_dir = _detect_google_drive_folder()
    if not cloud_dir:
        raise HTTPException(
            status_code=400,
            detail="Google Drive folder not found. Install Google Drive for Desktop (or enter your Drive sync folder path).",
        )

    backup_dir = _get_backup_dir(db)
    local_backup = _create_sqlite_backup_file(backup_dir, prefix="gdrive")
    cloud_path = os.path.join(cloud_dir, os.path.basename(local_backup))
    shutil.copy2(local_backup, cloud_path)
    size_bytes = os.path.getsize(cloud_path)

    db.add(
        BackupLog(
            backup_filename=os.path.basename(cloud_path),
            backup_path=cloud_path,
            file_size_bytes=size_bytes,
            backup_type="google_drive",
            status="success",
        )
    )
    db.commit()

    return {
        "message": f"Synced snapshot ({os.path.basename(cloud_path)}) to Google Drive!",
        "cloud_path": cloud_path,
        "size_bytes": size_bytes,
    }


@router.post("/cloud/restore-latest", response_model=dict)
def restore_from_google_drive(payload: Optional[dict] = None, db: Session = Depends(get_db)):
    """Restore the latest (or selected) database snapshot from Google Drive."""
    cloud_dir = _detect_google_drive_folder()
    if not cloud_dir or not os.path.isdir(cloud_dir):
        raise HTTPException(status_code=400, detail="Google Drive folder not found on this PC.")

    requested_file = ((payload or {}).get("filename") or "").strip()
    if requested_file:
        target = os.path.join(cloud_dir, os.path.basename(requested_file))
    else:
        db_files = sorted([f for f in os.listdir(cloud_dir) if f.endswith(".db")], reverse=True)
        if not db_files:
            raise HTTPException(status_code=404, detail="No database snapshots found in your Google Drive folder yet.")
        target = os.path.join(cloud_dir, db_files[0])

    safety_backup = _restore_sqlite_from_path(target, db)
    return {
        "message": f"Restored database from Google Drive ({os.path.basename(target)})",
        "safety_backup": safety_backup,
    }


# --- App Updates & Release Notes Endpoints (Free GitHub Releases) ---

@router.get("/updates/check", response_model=dict)
def check_for_updates(github_repo: Optional[str] = None):
    """Check GitHub Releases for newer versions and return formatted changelog notes."""
    cfg = _load_extra_config()
    if github_repo is not None:
        cleaned_repo = github_repo.strip().replace("https://github.com/", "").strip("/")
        cfg = _save_extra_config({"github_repo": cleaned_repo})

    repo = (cfg.get("github_repo") or "").strip()
    remote_releases: List[Dict[str, Any]] = []
    remote_error: Optional[str] = None

    if repo and "/" in repo:
        api_url = f"https://api.github.com/repos/{repo}/releases?per_page=10"
        req = urllib.request.Request(
            api_url,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": "Scratch-Computers-Updater/1.1",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw_list = json.loads(resp.read().decode("utf-8"))
            for rel in raw_list if isinstance(raw_list, list) else []:
                if rel.get("draft"):
                    continue
                tag = str(rel.get("tag_name") or "").strip()
                ver = tag.lstrip("vV")
                assets = rel.get("assets") or []
                exe_asset = next(
                    (a for a in assets if str(a.get("name", "")).lower().endswith(".exe")),
                    None,
                )
                body_lines = [
                    line.lstrip("-*• ").strip()
                    for line in str(rel.get("body") or "").splitlines()
                    if line.strip()
                ]
                remote_releases.append({
                    "version": ver,
                    "tag_name": tag,
                    "name": rel.get("name") or f"Release {tag}",
                    "published_at": str(rel.get("published_at") or "")[:10],
                    "is_current": _parse_version_tuple(ver) == _parse_version_tuple(APP_VERSION),
                    "highlights": body_lines or ["Bug fixes and performance improvements."],
                    "download_url": exe_asset.get("browser_download_url") if exe_asset else rel.get("html_url"),
                    "asset_name": exe_asset.get("name") if exe_asset else None,
                    "asset_size_bytes": exe_asset.get("size") if exe_asset else 0,
                    "html_url": rel.get("html_url"),
                })
            _save_extra_config({"last_checked_at": datetime.now().isoformat()})
        except urllib.error.HTTPError as err:
            remote_error = f"GitHub returned HTTP {err.code}. Ensure the repository '{repo}' is public and has published releases."
        except Exception as exc:
            remote_error = f"Could not reach GitHub Releases: {exc}"

    all_releases = remote_releases if remote_releases else BUILTIN_RELEASES
    latest = all_releases[0]
    update_available = _parse_version_tuple(latest["version"]) > _parse_version_tuple(APP_VERSION)

    return {
        "current_version": APP_VERSION,
        "cloud_mode": is_vercel_env(),
        "github_repo": repo,
        "last_checked_at": _load_extra_config().get("last_checked_at"),
        "update_available": update_available,
        "latest_release": latest,
        "releases": all_releases,
        "remote_error": remote_error,
    }


@router.post("/updates/install", response_model=dict)
def download_and_launch_update(payload: dict):
    """Download the latest Windows Setup .exe from GitHub Releases and launch the installer."""
    if is_vercel_env():
        raise HTTPException(status_code=400, detail="Cloud web deployments update automatically on Vercel.")

    download_url = (payload.get("download_url") or "").strip()
    asset_name = (payload.get("asset_name") or "Scratch_Computers_Update_Setup.exe").strip()
    if not download_url.startswith("https://") or not asset_name.lower().endswith(".exe"):
        raise HTTPException(status_code=400, detail="Valid HTTPS .exe release asset URL is required.")

    updates_dir = os.path.join(_get_data_dir(), "updates")
    os.makedirs(updates_dir, exist_ok=True)
    safe_name = os.path.basename(asset_name)
    installer_path = os.path.join(updates_dir, safe_name)

    req = urllib.request.Request(
        download_url,
        headers={"User-Agent": "Scratch-Computers-Updater/1.1"},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, open(installer_path, "wb") as out:
            shutil.copyfileobj(resp, out)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Failed to download update installer: {exc}")

    try:
        subprocess.Popen([installer_path], shell=False)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Downloaded to {installer_path}, but failed to launch: {exc}")

    return {
        "message": f"Downloaded {safe_name} and launched the installer! Follow the setup wizard to finish upgrading.",
        "installer_path": installer_path,
    }


@router.get("/database/stats", response_model=dict)
def get_database_stats(db: Session = Depends(get_db)):
    """Get table counts, database file size, and recent backups."""
    db_path = _get_sqlite_db_path()
    file_size_bytes = os.path.getsize(db_path) if db_path and os.path.exists(db_path) else 0

    recent_backups = (
        db.query(BackupLog)
        .order_by(BackupLog.created_at.desc(), BackupLog.id.desc())
        .limit(10)
        .all()
    )

    return {
        "engine": engine.url.get_backend_name(),
        "cloud_mode": is_vercel_env(),
        "database_path": db_path or "Managed Cloud PostgreSQL",
        "file_size_bytes": file_size_bytes,
        "counts": {
            "customers": db.query(Customer).count(),
            "catalog_items": db.query(CatalogItem).count(),
            "invoices": db.query(Invoice).count(),
            "invoice_items": db.query(InvoiceItem).count(),
            "invoice_payments": db.query(InvoicePayment).count(),
            "purchases": db.query(Purchase).count(),
            "expenses": db.query(Expense).count(),
            "backup_logs": db.query(BackupLog).count(),
        },
        "recent_backups": [serialize_model(b) for b in recent_backups],
    }


@router.post("/database/backup", response_model=dict)
def create_manual_backup(db: Session = Depends(get_db)):
    """Create a manual SQLite database backup, mirror to Google Drive if active, and log it."""
    backup_dir = _get_backup_dir(db)
    try:
        backup_path = _create_sqlite_backup_file(backup_dir, prefix="manual")
        cloud_copy = _mirror_backup_to_cloud(backup_path)
        size_bytes = os.path.getsize(backup_path)
        log = BackupLog(
            backup_filename=os.path.basename(backup_path),
            backup_path=cloud_copy or backup_path,
            file_size_bytes=size_bytes,
            backup_type="manual+cloud" if cloud_copy else "manual",
            status="success",
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return serialize_model(log)
    except HTTPException:
        raise
    except Exception as exc:
        log = BackupLog(
            backup_filename="failed_backup.db",
            backup_path=backup_dir,
            file_size_bytes=0,
            backup_type="manual",
            status="failed",
            error_message=str(exc),
        )
        db.add(log)
        db.commit()
        raise HTTPException(status_code=500, detail=f"Backup failed: {exc}")


@router.get("/database/download", response_class=FileResponse)
def download_database_backup(db: Session = Depends(get_db)):
    """Create a snapshot of the SQLite database and download it."""
    temp_dir = get_runtime_dir("backups")
    snapshot_path = _create_sqlite_backup_file(temp_dir, prefix="download")
    return FileResponse(
        snapshot_path,
        media_type="application/octet-stream",
        filename=os.path.basename(snapshot_path),
    )


@router.post("/database/restore", response_model=dict)
async def restore_database(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Restore SQLite database from an uploaded .db backup file."""
    content = await file.read()
    backup_dir = _get_backup_dir(db)
    temp_upload = os.path.join(backup_dir, f"upload_restore_{uuid.uuid4().hex}.db")
    try:
        with open(temp_upload, "wb") as f:
            f.write(content)
        safety_backup = _restore_sqlite_from_path(temp_upload, db)
    finally:
        if os.path.exists(temp_upload):
            os.remove(temp_upload)

    return {
        "message": "Database restored successfully",
        "safety_backup": safety_backup,
    }


@router.post("/database/reset", response_model=dict)
def reset_database(payload: dict, db: Session = Depends(get_db)):
    """Reset selected data or factory reset the database."""
    mode = payload.get("mode", "")
    confirm_text = (payload.get("confirm_text") or "").strip()
    auto_backup = bool(payload.get("auto_backup", True))

    if mode not in ("transactions", "all_data", "factory"):
        raise HTTPException(status_code=400, detail="Invalid reset mode")

    if confirm_text != "RESET":
        raise HTTPException(status_code=400, detail="Confirmation text must be exactly 'RESET'")

    safety_backup_path = None
    if auto_backup and _get_sqlite_db_path():
        backup_dir = _get_backup_dir(db)
        safety_backup_path = _create_sqlite_backup_file(backup_dir, prefix=f"pre_reset_{mode}")

    try:
        cleared_tables = []

        db.query(CreditDebitNote).delete(synchronize_session=False)
        db.query(InvoicePayment).delete(synchronize_session=False)
        db.query(InvoiceItem).delete(synchronize_session=False)
        db.query(Invoice).delete(synchronize_session=False)
        db.query(Purchase).delete(synchronize_session=False)
        db.query(Expense).delete(synchronize_session=False)
        cleared_tables.extend([
            "credit_debit_notes", "invoice_payments", "invoice_items",
            "invoices", "purchases", "expenses",
        ])

        if mode in ("all_data", "factory"):
            db.query(ProductBundleItem).delete(synchronize_session=False)
            db.query(ProductBundle).delete(synchronize_session=False)
            db.query(CatalogItem).delete(synchronize_session=False)
            db.query(Customer).delete(synchronize_session=False)
            db.query(BackupLog).delete(synchronize_session=False)
            cleared_tables.extend([
                "product_bundle_items", "product_bundles",
                "catalog_items", "customers", "backup_logs",
            ])

        if mode == "factory":
            db.query(BusinessSettings).delete(synchronize_session=False)
            db.expire_all()
            db.flush()
            db.add(BusinessSettings(currency_symbol="₹"))
            cleared_tables.append("business_settings")
        else:
            settings = db.query(BusinessSettings).first()
            if settings:
                settings.next_invoice_number = 1001
                settings.next_quotation_number = 1001

        if engine.url.get_backend_name() == "sqlite":
            has_seq = db.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'")
            ).fetchone()
            if has_seq:
                for table_name in cleared_tables:
                    db.execute(text("DELETE FROM sqlite_sequence WHERE name = :t"), {"t": table_name})

        db.commit()
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Database reset failed: {exc}")

    return {
        "message": f"Database reset ({mode}) completed successfully",
        "cleared_tables": cleared_tables,
        "safety_backup": safety_backup_path,
    }