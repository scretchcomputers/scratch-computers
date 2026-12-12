from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from database import get_db
from models import Expense
from datetime import date

router = APIRouter()

EXPENSE_CATEGORIES = [
    "Salary", "Rent", "Utilities", "Labour", "Courier", "Office Supplies",
    "Marketing", "Maintenance", "Travel", "Insurance", "Professional Fees", "Other"
]

@router.get("/categories", response_model=List[str])
def get_expense_categories():
    """Get all expense categories"""
    return EXPENSE_CATEGORIES

@router.get("", response_model=dict)
@router.get("/", response_model=dict)
def list_expenses(
    skip: int = 0,
    limit: int = 100,
    start_date: Optional[date] = Query(None),
    end_date: Optional[date] = Query(None),
    category: Optional[str] = Query(None),
    payment_mode: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """List expenses with filters"""
    query = db.query(Expense)

    if start_date:
        query = query.filter(Expense.expense_date >= start_date)
    if end_date:
        query = query.filter(Expense.expense_date <= end_date)
    if category:
        query = query.filter(Expense.category == category)
    if payment_mode:
        query = query.filter(Expense.payment_mode == payment_mode)

    expenses = query.order_by(Expense.expense_date.desc()).offset(skip).limit(limit).all()
    return {"total": len(expenses), "expenses": [e.__dict__ for e in expenses]}

@router.post("", response_model=dict)
@router.post("/", response_model=dict)
def create_expense(expense_data: dict, db: Session = Depends(get_db)):
    """Create a new expense"""
    expense_number = expense_data.get("expense_number")
    if not expense_number:
        import time
        expense_number = f"EXP-{int(time.time()) % 10000:04d}"

    expense = Expense(
        expense_number=expense_number,
        expense_date=expense_data.get("expense_date", date.today()),
        category=expense_data.get("category", "Other"),
        amount=expense_data.get("amount", 0.0),
        payment_mode=expense_data.get("payment_mode", "Bank Transfer"),
        vendor_payee=expense_data.get("vendor_payee"),
        notes=expense_data.get("notes")
    )

    db.add(expense)
    db.commit()
    db.refresh(expense)
    return expense.__dict__

@router.put("/{expense_id}", response_model=dict)
def update_expense(expense_id: int, expense_data: dict, db: Session = Depends(get_db)):
    """Update an expense"""
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    for field, value in expense_data.items():
        setattr(expense, field, value)

    db.commit()
    db.refresh(expense)
    return expense.__dict__

@router.delete("/{expense_id}", status_code=204)
def delete_expense(expense_id: int, db: Session = Depends(get_db)):
    """Delete an expense"""
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    db.delete(expense)
    db.commit()
    return

@router.get("/{expense_id}", response_model=dict)
def get_expense(expense_id: int, db: Session = Depends(get_db)):
    """Get a specific expense"""
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    return expense.__dict__