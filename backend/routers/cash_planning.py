"""Owner cash scenarios. All writes stay in planning collections; no ledger postings."""
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException
from lib.auth import require_owner
from lib.db import db
from lib.ledger import amount, money, received, salary_position, today
from models.cash_planning import CashScenarioInput, CashScenario, CashEventInput, CashEvent
from routers import operations

router = APIRouter(prefix="/admin/cash-planning", dependencies=[Depends(require_owner)])
SCENARIO_ID = "owner-cash-plan"


async def sources():
    items = []
    for inv in await db.invoices.find({}, {"_id": 0}).to_list(None):
        balance = max(Decimal("0"), amount(inv["totals"]["total"]) - received(inv))
        if balance:
            items.append({"source": "Invoice", "id": inv["id"], "label": f'{inv["client_name"]} · {inv["invoice_number"]}', "direction": "In", "amount": money(balance), "due_date": inv.get("due_date")})
    for pay in await db.payroll.find({"cost_responsibility": {"$ne": "Client"}}, {"_id": 0}).to_list(None):
        wages = salary_position([pay])
        balance = amount(wages["salary_due"])
        flag = " (review payment differences)" if amount(wages["salary_unallocated"]) or amount(wages["salary_excess"]) else ""
        if balance:
            items.append({"source": "Payroll", "id": pay["id"], "label": f'{pay["company_name"]} · {pay["month"]} salaries{flag}', "direction": "Out", "amount": money(balance), "due_date": None})
    expenses = await db.expenses.find({"payments_tracked": True}, {"_id": 0, "bill_data": 0}).to_list(None)
    for expense in expenses:
        if expense.get("source") in {"Payroll", "Bank"} or expense.get("cost_type") == "Payroll":
            continue
        paid = sum((amount(p["amount"]) for p in expense.get("payments", []) if not p.get("voided_at")), Decimal("0"))
        balance = max(Decimal("0"), amount(expense.get("amount_paise", 0)) / 100 - paid)
        if balance:
            items.append({"source": "Expense", "id": expense["id"], "label": expense["description"], "direction": "Out", "amount": money(balance), "due_date": expense.get("due_date")})
    return items


@router.put("/scenario", response_model=CashScenario)
async def save_scenario(payload: CashScenarioInput):
    if payload.start_date.isoformat() != today():
        raise HTTPException(422, "Rebase the opening available cash to today before forecasting")
    return await operations.write_record("cash_scenarios", SCENARIO_ID, payload.model_dump(mode="json", exclude={"revision"}), payload.revision)


@router.put("/events/{event_id}", response_model=CashEvent)
async def save_event(event_id: UUID, payload: CashEventInput):
    old = await db.cash_events.find_one({"id": str(event_id)})
    source_ref = None if payload.source == "Manual" else f"{payload.source}:{payload.source_id}"
    if old and (old.get("source_ref") != source_ref):
        raise HTTPException(422, "Keep this entry linked to its original source; cancel it before creating a different plan")
    if source_ref:
        other = await db.cash_events.find_one({"source_ref": source_ref})
        if other and other["id"] != str(event_id):
            raise HTTPException(409, "This source already has a planning entry. Edit or reopen that entry instead of counting it twice.")
        eligible = next((s for s in await sources() if s["source"] == payload.source and s["id"] == payload.source_id), None)
        if not eligible and (not old or payload.status == "Open"):
            raise HTTPException(422, "This source has no current eligible unpaid balance. Refresh or cancel its existing planning entry.")
    return await operations.write_record("cash_events", str(event_id), {**payload.model_dump(mode="json", exclude={"revision"}), "source_ref": source_ref}, payload.revision)


def build_forecast(scenario, events, current_sources, as_of):
    by_ref = {f'{s["source"]}:{s["id"]}': s for s in current_sources}
    entries = []
    for event in events:
        current = by_ref.get(event.get("source_ref")) if event["source"] != "Manual" else None
        value = amount(event["amount"]) if event["source"] == "Manual" else amount(current["amount"]) if current else Decimal("0")
        entries.append({**event, "effective_amount": money(value), "source_available": event["source"] == "Manual" or current is not None})
    if not scenario or scenario["start_date"] != as_of:
        return {"events": entries, "forecast": None, "needs_rebase": bool(scenario), "overdue": [], "unscheduled_sources": len(current_sources)}
    start, end = scenario["start_date"], scenario["end_date"]
    active = [e for e in entries if e["status"] == "Open" and amount(e["effective_amount"]) > 0]
    overdue = [e for e in active if e["expected_date"] < start]
    running = amount(scenario["opening_cash"])
    days = []
    day = date.fromisoformat(start)
    shortfall_date = start if running < 0 else None
    while day.isoformat() <= end:
        d = day.isoformat()
        incoming = sum((amount(e["effective_amount"]) for e in active if e["expected_date"] == d and e["direction"] == "In"), Decimal("0"))
        outgoing = sum((amount(e["effective_amount"]) for e in active if e["expected_date"] == d and e["direction"] == "Out"), Decimal("0"))
        running += incoming - outgoing
        if running < 0 and shortfall_date is None:
            shortfall_date = d
        days.append({"date": d, "in": money(incoming), "out": money(outgoing), "balance": money(running)})
        day += timedelta(days=1)
    scheduled = {e.get("source_ref") for e in active if start <= e["expected_date"] <= end}
    return {"events": entries, "forecast": {"days": days, "closing_cash": money(running), "shortfall_date": shortfall_date,
        "minimum_cash": money(min([amount(scenario["opening_cash"]), *(amount(d["balance"]) for d in days)]))}, "needs_rebase": False,
        "overdue": overdue, "unscheduled_sources": sum(f'{s["source"]}:{s["id"]}' not in scheduled for s in current_sources)}


@router.get("")
async def report():
    scenario = await db.cash_scenarios.find_one({"id": SCENARIO_ID}, {"_id": 0})
    events = await db.cash_events.find({}, {"_id": 0}).sort("expected_date", 1).to_list(2000)
    current = await sources()
    return {"today": today(), "scenario": scenario, "sources": current, **build_forecast(scenario, events, current, today())}


@router.get("/reminder-draft/{invoice_id}")
async def reminder_draft(invoice_id: UUID):
    inv = await db.invoices.find_one({"id": str(invoice_id)}, {"_id": 0})
    if not inv:
        raise HTTPException(404, "Invoice not found")
    balance = max(Decimal("0"), amount(inv["totals"]["total"]) - received(inv))
    if not balance:
        raise HTTPException(422, "This invoice has no outstanding balance")
    return {"text": f'Hello {inv["client_name"]},\n\nWe are following up on invoice {inv["invoice_number"]}. Our records currently show an outstanding balance of INR {money(balance)}. Please confirm your expected payment date. If payment has already been made, please share the reference so we can reconcile it.\n\nThank you,\nBrothers Workforce Solutions', "balance": money(balance)}
