from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker
from config import get_database_url, is_vercel_env

Base = declarative_base()
LAST_DB_ERROR: str | None = None


def create_db_engine():
    global LAST_DB_ERROR
    db_url = get_database_url()
    is_postgres_url = db_url.startswith(("postgres://", "postgresql://"))

    try:
        if db_url.startswith("sqlite"):
            engine = create_engine(
                db_url,
                connect_args={"check_same_thread": False},
            )
        else:
            engine = create_engine(
                db_url,
                pool_pre_ping=True,
                pool_recycle=300,
                pool_size=5,
                max_overflow=10,
            )
        with engine.connect():
            pass
        LAST_DB_ERROR = None
        return engine
    except Exception as e:
        LAST_DB_ERROR = str(e)
        print(f"[Database Error] Failed to connect to {db_url}: {e}")
        if is_vercel_env() and is_postgres_url:
            raise RuntimeError(f"PostgreSQL connection failed on Vercel: {e}") from e
        print("[Database Warning] Falling back to SQLite.")
        fallback_url = "sqlite:////tmp/scretch_tech.db" if is_vercel_env() else "sqlite:///./scretch_tech.db"
        return create_engine(
            fallback_url,
            connect_args={"check_same_thread": False},
        )


engine = create_db_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _is_sqlite() -> bool:
    return engine.url.get_backend_name() == "sqlite"


def _bool_col(default: bool = False) -> str:
    if _is_sqlite():
        return f"BOOLEAN NOT NULL DEFAULT {1 if default else 0}"
    return f"BOOLEAN NOT NULL DEFAULT {'TRUE' if default else 'FALSE'}"


def column_exists(table_name: str, column_name: str, db=None) -> bool:
    """Check if a column exists in SQLite or PostgreSQL using SQLAlchemy inspector."""
    try:
        insp = inspect(engine)
        cols = [c["name"] for c in insp.get_columns(table_name)]
        return column_name in cols
    except Exception:
        return False


def _add_columns_safe(table_name: str, columns: list) -> None:
    db = SessionLocal()
    try:
        for col_name, col_type in columns:
            if not column_exists(table_name, col_name, db):
                try:
                    db.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_type}"))
                    db.commit()
                    print(f"[Migration] Added {table_name}.{col_name}")
                except Exception as exc:
                    db.rollback()
                    print(f"[Migration Warning] {table_name}.{col_name}: {exc}")
    finally:
        db.close()


def init_db():
    """Initialize database tables (SQLite & PostgreSQL) and run non-destructive column migrations."""
    import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    migrate_catalog_items_table()
    migrate_purchases_itc_type()
    migrate_business_settings_table()
    migrate_purchase_table()
    migrate_invoice_items_table()
    migrate_invoices_reverse_charge()
    migrate_invoice_items_supply_nature()
    migrate_v2_hardware_features()
    migrate_v3_payment_and_email()
    migrate_v4_invoice_gst_pdf_features()


def migrate_business_settings_table():
    _add_columns_safe("business_settings", [
        ("state_code", "VARCHAR(2) NOT NULL DEFAULT ''"),
        ("upi_id", "VARCHAR(100) DEFAULT ''"),
        ("quotation_prefix", "VARCHAR(20) NOT NULL DEFAULT 'QT-'"),
        ("next_quotation_number", "INTEGER NOT NULL DEFAULT 1001"),
        ("smtp_email", "VARCHAR(255) DEFAULT ''"),
        ("smtp_app_password", "VARCHAR(255) DEFAULT ''"),
        ("smtp_sender_name", "VARCHAR(255) DEFAULT ''"),
        ("razorpay_key_id", "VARCHAR(100) DEFAULT ''"),
        ("razorpay_key_secret", "VARCHAR(255) DEFAULT ''"),
    ])


def migrate_purchase_table():
    _add_columns_safe("purchases", [
        ("vendor_invoice_date", "DATE"),
        ("vendor_state", "VARCHAR(100)"),
        ("vendor_city", "VARCHAR(100)"),
        ("hsn_sac", "VARCHAR(50)"),
        ("taxable_value", "REAL NOT NULL DEFAULT 0.0"),
        ("gst_rate", "REAL NOT NULL DEFAULT 18.0"),
        ("cgst_amount", "REAL NOT NULL DEFAULT 0.0"),
        ("sgst_amount", "REAL NOT NULL DEFAULT 0.0"),
        ("igst_amount", "REAL NOT NULL DEFAULT 0.0"),
        ("is_interstate", _bool_col(False)),
        ("place_of_supply", "VARCHAR(100)"),
        ("itc_eligible", _bool_col(True)),
    ])


def migrate_catalog_items_table():
    _add_columns_safe("catalog_items", [
        ("sku", "VARCHAR(100)"),
        ("stock_qty", "REAL NOT NULL DEFAULT 0.0"),
        ("low_stock_threshold", "REAL NOT NULL DEFAULT 5.0"),
        ("is_active", _bool_col(True)),
        ("warranty_months", "INTEGER NOT NULL DEFAULT 0"),
    ])


def migrate_purchases_itc_type():
    _add_columns_safe("purchases", [
        ("itc_type", "VARCHAR(20) NOT NULL DEFAULT 'Eligible'"),
    ])


def migrate_invoice_items_table():
    _add_columns_safe("invoice_items", [
        ("catalog_item_id", "INTEGER"),
    ])


def migrate_invoices_reverse_charge():
    _add_columns_safe("invoices", [
        ("reverse_charge", _bool_col(False)),
        ("stock_deducted", _bool_col(False)),
    ])


def migrate_invoice_items_supply_nature():
    _add_columns_safe("invoice_items", [
        ("supply_nature", "VARCHAR(20) NOT NULL DEFAULT 'Taxable'"),
    ])


def migrate_v2_hardware_features():
    _add_columns_safe("invoices", [
        ("doc_type", "VARCHAR(20) NOT NULL DEFAULT 'INVOICE'"),
    ])
    _add_columns_safe("invoice_items", [
        ("serial_number", "VARCHAR(255)"),
        ("warranty_months", "INTEGER NOT NULL DEFAULT 0"),
    ])


def migrate_v3_payment_and_email():
    _add_columns_safe("invoices", [
        ("razorpay_qr_id", "VARCHAR(100)"),
        ("razorpay_qr_url", "TEXT"),
    ])


def migrate_v4_invoice_gst_pdf_features():
    """Add B&W/Color PDF, logo toggle, DB logo URI, warranty units, GST-inclusive flags & payment links."""
    _add_columns_safe("business_settings", [
        ("logo_data_uri", "TEXT DEFAULT ''"),
        ("pdf_color_mode", "VARCHAR(20) NOT NULL DEFAULT 'color'"),
        ("pdf_show_logo", _bool_col(True)),
        ("default_purchase_gst_inclusive", _bool_col(False)),
        ("default_selling_gst_inclusive", _bool_col(False)),
    ])
    _add_columns_safe("catalog_items", [
        ("purchase_gst_inclusive", _bool_col(False)),
        ("selling_gst_inclusive", _bool_col(False)),
        ("warranty_unit", "VARCHAR(10) NOT NULL DEFAULT 'months'"),
    ])
    _add_columns_safe("invoice_items", [
        ("warranty_unit", "VARCHAR(10) NOT NULL DEFAULT 'months'"),
        ("purchase_gst_inclusive", _bool_col(False)),
        ("selling_gst_inclusive", _bool_col(False)),
    ])
    _add_columns_safe("invoices", [
        ("razorpay_payment_link_id", "VARCHAR(100)"),
        ("razorpay_payment_link_url", "TEXT"),
    ])