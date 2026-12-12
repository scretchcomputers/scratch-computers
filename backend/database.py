from sqlalchemy import create_engine, text
from sqlalchemy.orm import declarative_base, sessionmaker
from config import get_database_url

Base = declarative_base()


def create_db_engine():
    db_url = get_database_url()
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
                pool_recycle=3600,
            )
        with engine.connect():
            pass
        return engine
    except Exception as e:
        print(f"[Database Warning] Failed to connect to {db_url}: {e}. Falling back to SQLite.")
        fallback_url = "sqlite:///./scretch_tech.db"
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


def init_db():
    """Initialize database and run non-destructive SQLite column migrations."""
    import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    migrate_catalog_items_table()
    migrate_purchases_itc_type()
    migrate_purchase_items_table()
    migrate_business_settings_table()
    migrate_purchase_table()
    migrate_credit_debit_note_table()
    migrate_invoice_items_table()
    migrate_invoices_reverse_charge()
    migrate_invoice_items_supply_nature()
    migrate_gstr2b_ims_actions_table()
    migrate_app_security_table()
    migrate_v2_hardware_features()
    migrate_v3_payment_and_email()


def column_exists(table_name: str, column_name: str, db) -> bool:
    """Check if a column exists in a SQLite table."""
    try:
        result = db.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
        column_names = [row[1] for row in result] if result else []
        return column_name in column_names
    except Exception:
        return False


def migrate_business_settings_table():
    """Add new columns to business_settings table if missing."""
    db = SessionLocal()
    try:
        new_columns = [
            ("state_code", "VARCHAR(2) NOT NULL DEFAULT ''"),
            ("upi_id", "VARCHAR(100) DEFAULT ''"),
            ("quotation_prefix", "VARCHAR(20) NOT NULL DEFAULT 'QT-'"),
            ("next_quotation_number", "INTEGER NOT NULL DEFAULT 1001"),
            ("smtp_email", "VARCHAR(255) DEFAULT ''"),
            ("smtp_app_password", "VARCHAR(255) DEFAULT ''"),
            ("smtp_sender_name", "VARCHAR(255) DEFAULT ''"),
            ("razorpay_key_id", "VARCHAR(100) DEFAULT ''"),
            ("razorpay_key_secret", "VARCHAR(255) DEFAULT ''"),
        ]
        for col_name, col_type in new_columns:
            if not column_exists("business_settings", col_name, db):
                db.execute(text(f"ALTER TABLE business_settings ADD COLUMN {col_name} {col_type}"))
                print(f"[Migration] Added column {col_name} to business_settings table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] business_settings: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_purchase_table():
    """Add new GST/ITC columns to purchases table if missing."""
    db = SessionLocal()
    try:
        new_columns = [
            ("vendor_invoice_date", "DATE"),
            ("vendor_state", "VARCHAR(100)"),
            ("vendor_city", "VARCHAR(100)"),
            ("hsn_sac", "VARCHAR(50)"),
            ("taxable_value", "REAL NOT NULL DEFAULT 0.0"),
            ("gst_rate", "REAL NOT NULL DEFAULT 18.0"),
            ("cgst_amount", "REAL NOT NULL DEFAULT 0.0"),
            ("sgst_amount", "REAL NOT NULL DEFAULT 0.0"),
            ("igst_amount", "REAL NOT NULL DEFAULT 0.0"),
            ("is_interstate", "BOOLEAN NOT NULL DEFAULT 0"),
            ("place_of_supply", "VARCHAR(100)"),
            ("itc_eligible", "BOOLEAN NOT NULL DEFAULT 1"),
        ]

        for col_name, col_type in new_columns:
            if not column_exists("purchases", col_name, db):
                try:
                    db.execute(text(f"ALTER TABLE purchases ADD COLUMN {col_name} {col_type}"))
                    print(f"[Migration] Added column {col_name} to purchases table")
                except Exception as e:
                    print(f"[Migration Warning] Could not add column {col_name}: {e}")

        db.commit()
    except Exception as e:
        print(f"[Migration Error] purchases: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_credit_debit_note_table():
    """Create or fix credit_debit_notes table if needed."""
    db = SessionLocal()
    try:
        result = db.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='credit_debit_notes'")
        )
        if not result.fetchone():
            db.execute(text("""
                CREATE TABLE credit_debit_notes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    note_number TEXT UNIQUE NOT NULL,
                    note_type TEXT NOT NULL,
                    note_date DATE DEFAULT CURRENT_DATE,
                    invoice_id INTEGER,
                    invoice_number TEXT,
                    customer_name TEXT NOT NULL,
                    customer_gstin TEXT,
                    place_of_supply TEXT,
                    is_interstate BOOLEAN DEFAULT 0,
                    taxable_value REAL DEFAULT 0.0,
                    gst_rate REAL DEFAULT 18.0,
                    cgst_amount REAL DEFAULT 0.0,
                    sgst_amount REAL DEFAULT 0.0,
                    igst_amount REAL DEFAULT 0.0,
                    total_amount REAL DEFAULT 0.0,
                    reason TEXT,
                    status TEXT DEFAULT 'Issued',
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            """))
            print("[Migration] Created credit_debit_notes table")
            db.commit()
        elif not column_exists("credit_debit_notes", "cgst_amount", db):
            db.execute(text("ALTER TABLE credit_debit_notes ADD COLUMN cgst_amount REAL DEFAULT 0.0"))
            db.commit()
    except Exception as e:
        print(f"[Migration Error] credit_debit_notes: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_catalog_items_table():
    """Add new columns to catalog_items table if missing."""
    db = SessionLocal()
    try:
        new_columns = [
            ("sku", "VARCHAR(100)"),
            ("stock_qty", "REAL NOT NULL DEFAULT 0.0"),
            ("low_stock_threshold", "REAL NOT NULL DEFAULT 5.0"),
            ("is_active", "BOOLEAN NOT NULL DEFAULT 1"),
            ("warranty_months", "INTEGER NOT NULL DEFAULT 0"),
        ]
        for col_name, col_type in new_columns:
            if not column_exists("catalog_items", col_name, db):
                try:
                    db.execute(text(f"ALTER TABLE catalog_items ADD COLUMN {col_name} {col_type}"))
                    print(f"[Migration] Added column {col_name} to catalog_items table")
                except Exception as e:
                    print(f"[Migration Warning] Could not add column {col_name}: {e}")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] catalog_items: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_purchases_itc_type():
    """Add itc_type column to purchases table if missing."""
    db = SessionLocal()
    try:
        if not column_exists("purchases", "itc_type", db):
            db.execute(text("ALTER TABLE purchases ADD COLUMN itc_type VARCHAR(20) NOT NULL DEFAULT 'Eligible'"))
            print("[Migration] Added column itc_type to purchases table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] purchases_itc_type: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_purchase_items_table():
    """Create purchase_items table if it doesn't exist."""
    db = SessionLocal()
    try:
        result = db.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='purchase_items'")
        )
        if not result.fetchone():
            db.execute(text("""
                CREATE TABLE purchase_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    purchase_id INTEGER NOT NULL,
                    catalog_item_id INTEGER,
                    item_name TEXT NOT NULL,
                    hsn_sac VARCHAR(50),
                    quantity REAL NOT NULL DEFAULT 1.0,
                    unit VARCHAR(50) NOT NULL DEFAULT 'PCS',
                    purchase_price REAL NOT NULL DEFAULT 0.0,
                    gst_rate REAL NOT NULL DEFAULT 18.0,
                    taxable_value REAL NOT NULL DEFAULT 0.0,
                    cgst_amount REAL NOT NULL DEFAULT 0.0,
                    sgst_amount REAL NOT NULL DEFAULT 0.0,
                    igst_amount REAL NOT NULL DEFAULT 0.0,
                    total_amount REAL NOT NULL DEFAULT 0.0,
                    FOREIGN KEY (purchase_id) REFERENCES purchases(id) ON DELETE CASCADE,
                    FOREIGN KEY (catalog_item_id) REFERENCES catalog_items(id)
                )
            """))
            print("[Migration] Created purchase_items table")
            db.commit()
    except Exception as e:
        print(f"[Migration Error] purchase_items: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_invoice_items_table():
    """Add catalog_item_id column to invoice_items table if missing."""
    db = SessionLocal()
    try:
        if not column_exists("invoice_items", "catalog_item_id", db):
            db.execute(text("ALTER TABLE invoice_items ADD COLUMN catalog_item_id INTEGER"))
            print("[Migration] Added column catalog_item_id to invoice_items table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] invoice_items: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_invoices_reverse_charge():
    """Add reverse_charge and stock_deducted columns to invoices table if missing."""
    db = SessionLocal()
    try:
        new_columns = [
            ("reverse_charge", "BOOLEAN NOT NULL DEFAULT 0"),
            ("stock_deducted", "BOOLEAN NOT NULL DEFAULT 0"),
        ]
        for col_name, col_type in new_columns:
            if not column_exists("invoices", col_name, db):
                db.execute(text(f"ALTER TABLE invoices ADD COLUMN {col_name} {col_type}"))
                print(f"[Migration] Added column {col_name} to invoices table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] invoices_reverse_charge: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_invoice_items_supply_nature():
    """Add supply_nature column to invoice_items table if missing."""
    db = SessionLocal()
    try:
        if not column_exists("invoice_items", "supply_nature", db):
            db.execute(text("ALTER TABLE invoice_items ADD COLUMN supply_nature VARCHAR(20) NOT NULL DEFAULT 'Taxable'"))
            print("[Migration] Added column supply_nature to invoice_items table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] invoice_items_supply_nature: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_gstr2b_ims_actions_table():
    """Create gstr2b_ims_actions table if it doesn't exist."""
    db = SessionLocal()
    try:
        db.execute(text("""
            CREATE TABLE IF NOT EXISTS gstr2b_ims_actions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                fp VARCHAR(10) NOT NULL,
                supplier_gstin VARCHAR(20) NOT NULL,
                invoice_number VARCHAR(100) NOT NULL,
                ims_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """))
        db.commit()
    except Exception as e:
        print(f"[Migration Error] gstr2b_ims_actions: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_app_security_table():
    """Create app_security table if it doesn't exist."""
    db = SessionLocal()
    try:
        db.execute(text("""
            CREATE TABLE IF NOT EXISTS app_security (
                id INTEGER PRIMARY KEY DEFAULT 1,
                lock_enabled BOOLEAN NOT NULL DEFAULT 0,
                admin_name VARCHAR(100) NOT NULL DEFAULT 'Admin',
                admin_password_hash VARCHAR(255),
                staff_enabled BOOLEAN NOT NULL DEFAULT 0,
                staff_name VARCHAR(100) NOT NULL DEFAULT 'Counter Staff',
                staff_pin_hash VARCHAR(255),
                recovery_key_hash VARCHAR(255),
                security_question VARCHAR(255),
                security_answer_hash VARCHAR(255),
                auto_lock_minutes INTEGER NOT NULL DEFAULT 0,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """))
        db.commit()
    except Exception as e:
        print(f"[Migration Error] app_security: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_v2_hardware_features():
    """Add doc_type, serial_number, warranty_months, and bundle tables if missing."""
    db = SessionLocal()
    try:
        if not column_exists("invoices", "doc_type", db):
            db.execute(text("ALTER TABLE invoices ADD COLUMN doc_type VARCHAR(20) NOT NULL DEFAULT 'INVOICE'"))
            print("[Migration] Added doc_type to invoices table")

        if not column_exists("invoice_items", "serial_number", db):
            db.execute(text("ALTER TABLE invoice_items ADD COLUMN serial_number VARCHAR(255)"))
            print("[Migration] Added serial_number to invoice_items table")

        if not column_exists("invoice_items", "warranty_months", db):
            db.execute(text("ALTER TABLE invoice_items ADD COLUMN warranty_months INTEGER NOT NULL DEFAULT 0"))
            print("[Migration] Added warranty_months to invoice_items table")

        db.execute(text("""
            CREATE TABLE IF NOT EXISTS product_bundles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name VARCHAR(255) UNIQUE NOT NULL,
                description TEXT,
                is_active BOOLEAN NOT NULL DEFAULT 1,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        """))
        db.execute(text("""
            CREATE TABLE IF NOT EXISTS product_bundle_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bundle_id INTEGER NOT NULL,
                catalog_item_id INTEGER NOT NULL,
                quantity REAL NOT NULL DEFAULT 1.0,
                FOREIGN KEY (bundle_id) REFERENCES product_bundles(id) ON DELETE CASCADE,
                FOREIGN KEY (catalog_item_id) REFERENCES catalog_items(id) ON DELETE CASCADE
            )
        """))
        db.commit()
    except Exception as e:
        print(f"[Migration Error] v2_hardware_features: {e}")
        db.rollback()
    finally:
        db.close()


def migrate_v3_payment_and_email():
    """Add Razorpay QR tracking columns to invoices if missing."""
    db = SessionLocal()
    try:
        if not column_exists("invoices", "razorpay_qr_id", db):
            db.execute(text("ALTER TABLE invoices ADD COLUMN razorpay_qr_id VARCHAR(100)"))
            print("[Migration] Added razorpay_qr_id to invoices table")
        if not column_exists("invoices", "razorpay_qr_url", db):
            db.execute(text("ALTER TABLE invoices ADD COLUMN razorpay_qr_url TEXT"))
            print("[Migration] Added razorpay_qr_url to invoices table")
        db.commit()
    except Exception as e:
        print(f"[Migration Error] v3_payment_and_email: {e}")
        db.rollback()
    finally:
        db.close()