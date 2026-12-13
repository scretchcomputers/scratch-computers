from contextlib import asynccontextmanager
import datetime
import multiprocessing
import os
import sqlite3
import sys
import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from config import get_detected_db_env_keys, get_runtime_dir, is_vercel_env, settings
from database import LAST_DB_ERROR, SessionLocal, engine, init_db
from models import AppSecurity, BackupLog, BusinessSettings
from routers import (
    auth,
    catalog,
    customers,
    expenses,
    gst,
    invoices,
    purchases,
    reports,
    settings as settings_router,
)

# Ensure writable runtime directories exist (uses /tmp on Vercel, local dirs on Windows)
REPORTS_DIR = get_runtime_dir("reports")
BACKUPS_DIR = get_runtime_dir("backups")
UPLOADS_DIR = get_runtime_dir("uploads")

# Initialize database tables and run column migrations on startup
init_db()


def run_auto_backup_if_due() -> None:
    """Snapshot SQLite DB automatically on startup (desktop SQLite only)."""
    if is_vercel_env() or engine.url.get_backend_name() != "sqlite":
        return
    db_path = engine.url.database
    if not db_path or db_path == ":memory:" or not os.path.exists(db_path):
        return

    db = SessionLocal()
    try:
        bs = db.query(BusinessSettings).first()
        if bs and not bs.auto_backup_enabled:
            return

        freq = ((bs.auto_backup_frequency if bs else "daily") or "daily").lower()
        interval_days = {"daily": 1, "weekly": 7, "monthly": 30}.get(freq, 1)

        latest = (
            db.query(BackupLog)
            .filter(BackupLog.backup_type == "auto", BackupLog.status == "success")
            .order_by(BackupLog.created_at.desc(), BackupLog.id.desc())
            .first()
        )
        if latest and latest.created_at:
            elapsed = datetime.datetime.utcnow() - latest.created_at
            if elapsed.total_seconds() < interval_days * 86400:
                return

        backup_dir = (
            bs.custom_backup_location.strip()
            if (bs and bs.custom_backup_location and bs.custom_backup_location.strip())
            else os.path.abspath(settings.BACKUP_DIR or BACKUPS_DIR)
        )
        os.makedirs(backup_dir, exist_ok=True)

        filename = f"scretch_tech_auto_{datetime.datetime.now().strftime('%Y%m%d_%H%M%S')}.db"
        backup_path = os.path.join(backup_dir, filename)

        src = sqlite3.connect(os.path.abspath(db_path))
        dst = sqlite3.connect(backup_path)
        try:
            src.backup(dst)
        finally:
            dst.close()
            src.close()

        size_bytes = os.path.getsize(backup_path)
        db.add(
            BackupLog(
                backup_filename=filename,
                backup_path=backup_path,
                file_size_bytes=size_bytes,
                backup_type="auto",
                status="success",
            )
        )
        db.commit()

        auto_files = sorted(
            [
                os.path.join(backup_dir, f)
                for f in os.listdir(backup_dir)
                if f.startswith("scretch_tech_auto_") and f.endswith(".db")
            ]
        )
        for old_file in auto_files[:-15]:
            try:
                os.remove(old_file)
            except OSError:
                pass
        print(f"[AutoBackup] Created {filename} ({size_bytes} bytes)")
    except Exception as exc:
        print(f"[AutoBackup Warning] {exc}")
        db.rollback()
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    print(f"[Startup] {settings.APP_NAME} API Server starting...")
    print(f"[Startup] Database backend: {engine.url.get_backend_name()}")
    print(f"[Startup] Cloud/Vercel mode: {is_vercel_env()}")
    run_auto_backup_if_due()
    yield
    print("[Shutdown] Server shutting down gracefully...")


app = FastAPI(
    title="Scratch Computers API",
    version="1.1.0",
    description="Built For Budget Gamers - Business Management System",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def enforce_app_lock_middleware(request: Request, call_next):
    path = request.url.path
    if (
        request.method == "OPTIONS"
        or not path.startswith("/api/v1/")
        or path.startswith("/api/v1/auth/")
        or path == "/api/v1/health"
    ):
        return await call_next(request)

    db = SessionLocal()
    try:
        sec = db.query(AppSecurity).filter(AppSecurity.id == 1).first()
        if sec and sec.lock_enabled:
            token = request.headers.get("X-Session-Token") or request.query_params.get("token")
            role = auth.verify_session_token(sec, token)
            if not role:
                return JSONResponse(status_code=401, content={"detail": "Application is locked. Please log in."})
            # Restrict sensitive admin-only endpoints when logged in with Counter Staff PIN
            if role == "staff" and (
                path.startswith("/api/v1/settings/database")
                or path.startswith("/api/v1/settings/cloud")
                or (path == "/api/v1/settings" and request.method in ("PUT", "POST", "DELETE"))
            ):
                return JSONResponse(status_code=403, content={"detail": "Admin privileges required."})
    finally:
        db.close()

    return await call_next(request)


if os.path.isdir(UPLOADS_DIR):
    app.mount("/uploads", StaticFiles(directory=UPLOADS_DIR), name="uploads")

# Include routers
app.include_router(auth.router, prefix="/api/v1/auth", tags=["Auth"])
app.include_router(customers.router, prefix="/api/v1/customers", tags=["Customers"])
app.include_router(invoices.router, prefix="/api/v1/invoices", tags=["Invoices"])
app.include_router(purchases.router, prefix="/api/v1/purchases", tags=["Purchases"])
app.include_router(expenses.router, prefix="/api/v1/expenses", tags=["Expenses"])
app.include_router(settings_router.router, prefix="/api/v1/settings", tags=["Settings"])
app.include_router(reports.router, prefix="/api/v1/reports", tags=["Reports"])
app.include_router(gst.router, prefix="/api/v1/gst", tags=["GST Reports"])
app.include_router(catalog.router, prefix="/api/v1/catalog", tags=["Catalog"])


@app.get("/api/v1/health", tags=["Health"])
def health_check():
    return {
        "status": "healthy",
        "app_name": settings.APP_NAME,
        "db_engine": engine.url.get_backend_name(),
        "db_env_keys": get_detected_db_env_keys(),
        "db_error": LAST_DB_ERROR,
        "cloud_mode": is_vercel_env(),
        "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }


if __name__ == "__main__":
    multiprocessing.freeze_support()
    is_frozen = getattr(sys, "frozen", False)
    listen_port = int(os.environ.get("BACKEND_PORT") or os.environ.get("PORT") or 8000)

    if is_frozen:
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=listen_port,
            reload=False,
            log_level="info",
        )
    else:
        uvicorn.run(
            "main:app",
            host="127.0.0.1",
            port=listen_port,
            reload=settings.DEBUG,
            log_level="info",
        )