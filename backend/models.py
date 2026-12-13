import datetime
from sqlalchemy import (
    Column, Integer, String, Float, Text, Boolean, Date, DateTime, ForeignKey
)
from sqlalchemy.orm import relationship
from database import Base


class Customer(Base):
    __tablename__ = "customers"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False, index=True)
    mobile = Column(String(20), nullable=False, index=True)
    alt_phone = Column(String(20), nullable=True)
    email = Column(String(255), nullable=True, index=True)
    pan = Column(String(20), nullable=True)
    gstin = Column(String(20), nullable=True, index=True)
    address = Column(Text, nullable=True)
    state = Column(String(100), nullable=False, default="")
    city = Column(String(100), nullable=False, default="")
    pincode = Column(String(10), nullable=True)
    country = Column(String(50), nullable=False, default="India")

    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    invoices = relationship("Invoice", back_populates="customer")


class CatalogItem(Base):
    __tablename__ = "catalog_items"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False, index=True)
    sku = Column(String(100), nullable=True, index=True)
    hsn_sac = Column(String(50), nullable=True)
    unit = Column(String(50), nullable=False, default="PCS")
    purchase_price = Column(Float, nullable=False, default=0.0)
    selling_price = Column(Float, nullable=False, default=0.0)
    purchase_gst_inclusive = Column(Boolean, nullable=False, default=False)
    selling_gst_inclusive = Column(Boolean, nullable=False, default=False)
    gst_rate = Column(Float, nullable=False, default=18.0)
    warranty_months = Column(Integer, nullable=False, default=0)
    warranty_unit = Column(String(10), nullable=False, default="months")
    stock_qty = Column(Float, nullable=False, default=0.0)
    low_stock_threshold = Column(Float, nullable=False, default=5.0)
    is_active = Column(Boolean, nullable=False, default=True)
    description = Column(Text, nullable=True)

    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    invoice_items = relationship("InvoiceItem", backref="catalog_item")
    purchase_items = relationship("PurchaseItem", back_populates="catalog_item")


class ProductBundle(Base):
    __tablename__ = "product_bundles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False, unique=True, index=True)
    description = Column(Text, nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    items = relationship("ProductBundleItem", back_populates="bundle", cascade="all, delete-orphan")


class ProductBundleItem(Base):
    __tablename__ = "product_bundle_items"

    id = Column(Integer, primary_key=True, index=True)
    bundle_id = Column(Integer, ForeignKey("product_bundles.id", ondelete="CASCADE"), nullable=False)
    catalog_item_id = Column(Integer, ForeignKey("catalog_items.id", ondelete="CASCADE"), nullable=False)
    quantity = Column(Float, nullable=False, default=1.0)

    bundle = relationship("ProductBundle", back_populates="items")
    catalog_item = relationship("CatalogItem")


class Invoice(Base):
    __tablename__ = "invoices"

    id = Column(Integer, primary_key=True, index=True)
    doc_type = Column(String(20), nullable=False, default="INVOICE", index=True)
    invoice_number = Column(String(50), unique=True, nullable=False, index=True)
    invoice_date = Column(Date, nullable=False, default=datetime.date.today)
    due_date = Column(Date, nullable=True)

    status = Column(String(50), nullable=False, default="Draft", index=True)
    cancellation_reason = Column(Text, nullable=True)

    customer_id = Column(Integer, ForeignKey("customers.id"), nullable=True)
    customer_name = Column(String(255), nullable=False)
    customer_mobile = Column(String(20), nullable=True)
    customer_email = Column(String(255), nullable=True)
    customer_gstin = Column(String(20), nullable=True)
    customer_address = Column(Text, nullable=True)
    customer_state = Column(String(100), nullable=False)
    customer_city = Column(String(100), nullable=True)
    customer_pincode = Column(String(10), nullable=True)

    place_of_supply = Column(String(100), nullable=False)
    is_interstate = Column(Boolean, nullable=False, default=False)
    pricing_mode = Column(String(20), nullable=False, default="exclusive")

    discount_type = Column(String(20), nullable=False, default="flat")
    discount_value = Column(Float, nullable=False, default=0.0)
    discount_amount = Column(Float, nullable=False, default=0.0)

    labour_charges = Column(Float, nullable=False, default=0.0)
    courier_charges = Column(Float, nullable=False, default=0.0)
    extra_expenses = Column(Float, nullable=False, default=0.0)

    subtotal_selling = Column(Float, nullable=False, default=0.0)
    subtotal_purchase = Column(Float, nullable=False, default=0.0)

    total_cgst = Column(Float, nullable=False, default=0.0)
    total_sgst = Column(Float, nullable=False, default=0.0)
    total_igst = Column(Float, nullable=False, default=0.0)
    total_tax = Column(Float, nullable=False, default=0.0)

    round_off = Column(Float, nullable=False, default=0.0)
    grand_total = Column(Float, nullable=False, default=0.0)

    total_purchase_cost = Column(Float, nullable=False, default=0.0)
    gross_profit = Column(Float, nullable=False, default=0.0)
    net_profit = Column(Float, nullable=False, default=0.0)
    profit_margin_pct = Column(Float, nullable=False, default=0.0)

    paid_amount = Column(Float, nullable=False, default=0.0)
    outstanding_amount = Column(Float, nullable=False, default=0.0)

    notes = Column(Text, nullable=True)
    terms_and_conditions = Column(Text, nullable=True)

    created_at = Column(DateTime, default=datetime.datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)

    reverse_charge = Column(Boolean, nullable=False, default=False)
    stock_deducted = Column(Boolean, nullable=False, default=False)
    razorpay_qr_id = Column(String(100), nullable=True)
    razorpay_qr_url = Column(Text, nullable=True)
    razorpay_payment_link_id = Column(String(100), nullable=True)
    razorpay_payment_link_url = Column(Text, nullable=True)

    customer = relationship("Customer", back_populates="invoices")
    items = relationship("InvoiceItem", back_populates="invoice", cascade="all, delete-orphan")
    payments = relationship("InvoicePayment", back_populates="invoice", cascade="all, delete-orphan")


class InvoiceItem(Base):
    __tablename__ = "invoice_items"

    id = Column(Integer, primary_key=True, index=True)
    invoice_id = Column(Integer, ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False)
    catalog_item_id = Column(Integer, ForeignKey("catalog_items.id"), nullable=True)

    item_name = Column(String(255), nullable=False)
    hsn_sac = Column(String(50), nullable=True)
    serial_number = Column(String(255), nullable=True)
    warranty_months = Column(Integer, nullable=False, default=0)
    warranty_unit = Column(String(10), nullable=False, default="months")
    quantity = Column(Float, nullable=False, default=1.0)
    unit = Column(String(50), nullable=False, default="PCS")

    purchase_price = Column(Float, nullable=False, default=0.0)
    selling_price = Column(Float, nullable=False, default=0.0)
    purchase_gst_inclusive = Column(Boolean, nullable=False, default=False)
    selling_gst_inclusive = Column(Boolean, nullable=False, default=False)
    gst_rate = Column(Float, nullable=False, default=18.0)

    amount = Column(Float, nullable=False, default=0.0)

    cgst_rate = Column(Float, nullable=False, default=0.0)
    cgst_amount = Column(Float, nullable=False, default=0.0)
    sgst_rate = Column(Float, nullable=False, default=0.0)
    sgst_amount = Column(Float, nullable=False, default=0.0)
    igst_rate = Column(Float, nullable=False, default=0.0)
    igst_amount = Column(Float, nullable=False, default=0.0)
    total_tax = Column(Float, nullable=False, default=0.0)

    total_amount = Column(Float, nullable=False, default=0.0)
    item_purchase_cost = Column(Float, nullable=False, default=0.0)
    item_profit = Column(Float, nullable=False, default=0.0)

    supply_nature = Column(String(20), nullable=False, default="Taxable")

    invoice = relationship("Invoice", back_populates="items")


class InvoicePayment(Base):
    __tablename__ = "invoice_payments"

    id = Column(Integer, primary_key=True, index=True)
    invoice_id = Column(Integer, ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False)
    payment_date = Column(Date, nullable=False, default=datetime.date.today)
    amount = Column(Float, nullable=False)
    payment_mode = Column(String(50), nullable=False, default="Bank Transfer")
    reference_number = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    invoice = relationship("Invoice", back_populates="payments")


class Purchase(Base):
    __tablename__ = "purchases"

    id = Column(Integer, primary_key=True, index=True)
    purchase_number = Column(String(50), unique=True, nullable=False, index=True)
    vendor_name = Column(String(255), nullable=False)
    vendor_gstin = Column(String(20), nullable=True)
    vendor_state = Column(String(100), nullable=True)
    vendor_city = Column(String(100), nullable=True)
    purchase_date = Column(Date, nullable=False, default=datetime.date.today)
    vendor_invoice_date = Column(Date, nullable=True)
    invoice_ref_number = Column(String(100), nullable=True)
    category = Column(String(100), nullable=False, default="Raw Materials")
    hsn_sac = Column(String(50), nullable=True)

    taxable_value = Column(Float, nullable=False, default=0.0)
    gst_rate = Column(Float, nullable=False, default=18.0)
    cgst_amount = Column(Float, nullable=False, default=0.0)
    sgst_amount = Column(Float, nullable=False, default=0.0)
    igst_amount = Column(Float, nullable=False, default=0.0)
    is_interstate = Column(Boolean, nullable=False, default=False)
    place_of_supply = Column(String(100), nullable=True)

    itc_eligible = Column(Boolean, nullable=False, default=True)
    itc_type = Column(String(20), nullable=False, default="Eligible")

    total_amount = Column(Float, nullable=False, default=0.0)
    payment_status = Column(String(50), nullable=False, default="Paid")
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    items = relationship("PurchaseItem", back_populates="purchase", cascade="all, delete-orphan")


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    expense_number = Column(String(50), unique=True, nullable=False, index=True)
    expense_date = Column(Date, nullable=False, default=datetime.date.today)
    category = Column(String(100), nullable=False, default="Other")
    amount = Column(Float, nullable=False, default=0.0)
    payment_mode = Column(String(50), nullable=False, default="Bank Transfer")
    vendor_payee = Column(String(255), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class BusinessSettings(Base):
    __tablename__ = "business_settings"

    id = Column(Integer, primary_key=True, default=1)
    business_name = Column(String(255), nullable=False, default="")
    tagline = Column(String(255), nullable=True, default="")
    logo_url = Column(Text, nullable=True, default="")
    logo_data_uri = Column(Text, nullable=True, default="")
    address = Column(Text, nullable=False, default="")
    city = Column(String(100), nullable=False, default="")
    state = Column(String(100), nullable=False, default="")
    pincode = Column(String(10), nullable=False, default="")
    country = Column(String(50), nullable=False, default="India")
    phone = Column(String(20), nullable=False, default="")
    alt_phone = Column(String(20), nullable=True, default="")
    email = Column(String(255), nullable=False, default="")
    gstin = Column(String(20), nullable=False, default="")
    pan = Column(String(20), nullable=False, default="")

    bank_name = Column(String(255), nullable=False, default="")
    bank_account_name = Column(String(255), nullable=False, default="")
    bank_account_number = Column(String(100), nullable=False, default="")
    bank_ifsc = Column(String(20), nullable=False, default="")
    bank_account_type = Column(String(50), nullable=False, default="Current")
    bank_branch = Column(String(255), nullable=False, default="")
    upi_id = Column(String(100), nullable=True, default="")

    smtp_email = Column(String(255), nullable=True, default="")
    smtp_app_password = Column(String(255), nullable=True, default="")
    smtp_sender_name = Column(String(255), nullable=True, default="")
    razorpay_key_id = Column(String(100), nullable=True, default="")
    razorpay_key_secret = Column(String(255), nullable=True, default="")

    default_gst_rate = Column(Float, nullable=False, default=18.0)
    default_purchase_gst_inclusive = Column(Boolean, nullable=False, default=False)
    default_selling_gst_inclusive = Column(Boolean, nullable=False, default=False)
    default_state = Column(String(100), nullable=False, default="")
    state_code = Column(String(2), nullable=False, default="")
    invoice_prefix = Column(String(20), nullable=False, default="INV-")
    next_invoice_number = Column(Integer, nullable=False, default=1001)
    quotation_prefix = Column(String(20), nullable=False, default="QT-")
    next_quotation_number = Column(Integer, nullable=False, default=1001)
    invoice_terms = Column(Text, nullable=False, default="")
    pdf_theme_color = Column(String(20), nullable=False, default="#1E40AF")
    pdf_color_mode = Column(String(20), nullable=False, default="color")
    pdf_show_logo = Column(Boolean, nullable=False, default=True)
    currency_symbol = Column(String(10), nullable=False, default="₹")
    date_format = Column(String(20), nullable=False, default="DD/MM/YYYY")

    auto_backup_enabled = Column(Boolean, nullable=False, default=True)
    auto_backup_frequency = Column(String(20), nullable=False, default="daily")
    custom_backup_location = Column(Text, nullable=True, default="")


class BackupLog(Base):
    __tablename__ = "backup_logs"

    id = Column(Integer, primary_key=True, index=True)
    backup_filename = Column(String(255), nullable=False)
    backup_path = Column(Text, nullable=False)
    file_size_bytes = Column(Integer, nullable=False, default=0)
    backup_type = Column(String(50), nullable=False, default="manual")
    status = Column(String(50), nullable=False, default="success")
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.datetime.utcnow)


class CreditDebitNote(Base):
    __tablename__ = "credit_debit_notes"

    id = Column(Integer, primary_key=True, index=True)
    note_number = Column(String(50), unique=True, nullable=False, index=True)
    note_type = Column(String(1), nullable=False)
    note_date = Column(Date, nullable=False, default=datetime.date.today)
    invoice_id = Column(Integer, ForeignKey("invoices.id"), nullable=True)
    invoice_number = Column(String(50), nullable=True)
    customer_name = Column(String(255), nullable=False)
    customer_gstin = Column(String(20), nullable=True)
    place_of_supply = Column(String(100), nullable=True)
    is_interstate = Column(Boolean, nullable=False, default=False)
    taxable_value = Column(Float, nullable=False, default=0.0)
    gst_rate = Column(Float, nullable=False, default=18.0)
    cgst_amount = Column(Float, nullable=False, default=0.0)
    sgst_amount = Column(Float, nullable=False, default=0.0)
    igst_amount = Column(Float, nullable=False, default=0.0)
    total_amount = Column(Float, nullable=False, default=0.0)
    reason = Column(Text, nullable=True)
    status = Column(String(50), nullable=False, default="Issued")
    created_at = Column(DateTime, default=datetime.datetime.utcnow)

    invoice = relationship("Invoice", backref="credit_debit_notes")


class PurchaseItem(Base):
    __tablename__ = "purchase_items"

    id = Column(Integer, primary_key=True, index=True)
    purchase_id = Column(Integer, ForeignKey("purchases.id", ondelete="CASCADE"), nullable=False)
    catalog_item_id = Column(Integer, ForeignKey("catalog_items.id"), nullable=True)

    item_name = Column(String(255), nullable=False)
    hsn_sac = Column(String(50), nullable=True)
    quantity = Column(Float, nullable=False, default=1.0)
    unit = Column(String(50), nullable=False, default="PCS")

    purchase_price = Column(Float, nullable=False, default=0.0)
    gst_rate = Column(Float, nullable=False, default=18.0)

    taxable_value = Column(Float, nullable=False, default=0.0)
    cgst_amount = Column(Float, nullable=False, default=0.0)
    sgst_amount = Column(Float, nullable=False, default=0.0)
    igst_amount = Column(Float, nullable=False, default=0.0)
    total_amount = Column(Float, nullable=False, default=0.0)

    purchase = relationship("Purchase", back_populates="items")
    catalog_item = relationship("CatalogItem", back_populates="purchase_items", foreign_keys=[catalog_item_id])


class Gstr2bImsAction(Base):
    __tablename__ = "gstr2b_ims_actions"

    id = Column(Integer, primary_key=True, index=True)
    fp = Column(String(10), nullable=False)
    supplier_gstin = Column(String(20), nullable=False)
    invoice_number = Column(String(100), nullable=False)
    ims_status = Column(String(20), nullable=False, default="Pending")
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)


class AppSecurity(Base):
    __tablename__ = "app_security"

    id = Column(Integer, primary_key=True, default=1)
    lock_enabled = Column(Boolean, nullable=False, default=False)
    admin_name = Column(String(100), nullable=False, default="Admin")
    admin_password_hash = Column(String(255), nullable=True)
    staff_enabled = Column(Boolean, nullable=False, default=False)
    staff_name = Column(String(100), nullable=False, default="Counter Staff")
    staff_pin_hash = Column(String(255), nullable=True)
    recovery_key_hash = Column(String(255), nullable=True)
    security_question = Column(String(255), nullable=True)
    security_answer_hash = Column(String(255), nullable=True)
    auto_lock_minutes = Column(Integer, nullable=False, default=0)
    updated_at = Column(DateTime, default=datetime.datetime.utcnow, onupdate=datetime.datetime.utcnow)