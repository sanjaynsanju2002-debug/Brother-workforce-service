"""Owner-initiated business month close. Later payment receipts remain allowed."""
from fastapi import HTTPException
from lib import auth


async def closed(month):
    return bool(month and (await auth.db.settings.find_one({"id":"close:"+month}) or {}).get("closed"))


async def editable(*months):
    for month in set(months):
        if await closed(month):
            raise HTTPException(409, f"{month} is closed. Ask the owner to reopen it in Monthly review.")


def contributions(payrolls,invoices):
    from lib.ledger import amount,money
    keys=["gross_wages","pf_deduction","pf_employer_contribution","esi_deduction","esi_employer_contribution","payable"]
    agency=[p for p in payrolls if p.get("cost_responsibility")!="Client"]
    def total(rows,field):
        return money(sum((amount(p["totals"].get(field,0)) for p in rows),amount(0)))
    return {**{k:total(agency,k) for k in keys},**{k:total(invoices,k) for k in ["subtotal","cgst_amount","sgst_amount","gst_amount"]}}


def register_checks(payrolls):
    """Compare saved line sums to register totals without recalculating historical rates."""
    from lib.ledger import amount
    fields = ("gross_wages", "payable", "pf_deduction", "esi_deduction",
              "pf_employer_contribution", "esi_employer_contribution")
    exceptions = 0
    for row in payrolls:
        lines = row.get("lines") or []
        totals = row.get("totals") or {}
        if not lines or any(
            totals.get(key) is None or any(line.get(key) is None for line in lines)
            or sum(amount(line[key]) for line in lines) != amount(totals[key])
            for key in fields
        ):
            exceptions += 1
    return {"checked": len(payrolls), "exceptions": exceptions}
