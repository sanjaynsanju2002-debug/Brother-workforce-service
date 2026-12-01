"""Canonical bank movements projected from existing records, without duplicate postings."""
import hashlib
import json
from decimal import Decimal
from lib.ledger import amount, money
from lib.expense_payments import expense_balance


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str, separators=(',', ':')).encode()).hexdigest()


def source_row(ref, day, paise, description, method, reference='', account_id=None, statement_id=None):
    row = dict(source_ref=ref, transaction_date=day, amount_paise=paise, description=description,
               method=method, reference=reference, fixed_account_id=account_id, origin_statement_id=statement_id)
    return {**row, 'signature': digest(row)}


async def book_sources(db, as_of):
    rows = []
    for collection, field, direction in [('invoices', 'payments', 1), ('payroll', 'salary_payments', -1), ('expenses', 'payments', -1)]:
        async for doc in db[collection].find({}, {'_id': 0, 'bill_data': 0}):
            if collection == 'payroll' and doc.get('cost_responsibility') == 'Client':
                continue
            if collection == 'expenses' and not doc.get('payments_tracked'):
                continue
            for p in doc.get(field, []):
                if p.get('voided_at') or p.get('method') == 'Cash' or p['payment_date'] > as_of:
                    continue
                description = (f"Receipt · {doc.get('invoice_number', '')} · {doc.get('client_name', '')}" if collection == 'invoices' else
                               f"Salary · {doc.get('company_name', '')} · {p.get('assignment_id', '')}" if collection == 'payroll' else
                               f"Expense · {doc.get('description', '')} · {doc.get('vendor_name', '')}")
                rows.append(source_row(f"{collection}:{doc['id']}:{p['id']}", p['payment_date'], int(amount(p['amount']) * 100) * direction,
                                       description, p.get('method', 'Bank'), p.get('reference', '')))
    async for c in db.capital_contributions.find({'status': 'Active', 'deposit_date': {'$lte': as_of}}, {'_id': 0}):
        if c.get('bank_name', '').casefold() != 'cash':
            rows.append(source_row('capital:' + c['id'], c['deposit_date'], int(amount(c['amount']) * 100),
                                   f"Capital · {c.get('source_name', '')} · {c.get('bank_name', '')}", 'Bank'))
    async for b in db.bank_entries.find({'status': 'Active', 'transaction_date': {'$lte': as_of}}, {'_id': 0}):
        rows.append(source_row('bank:' + b['id'], b['transaction_date'], b['amount_paise'], b['description'], 'Bank',
                               b.get('reference', ''), b['account_id'], b['statement_id']))
    return sorted(rows, key=lambda r: (r['transaction_date'], r['source_ref']))


async def supplier_dues(db, month, as_of):
    rows = await db.expenses.find({'month': {'$lte': month}, 'cost_type': {'$ne': 'Payroll'}}, {'_id': 0, 'bill_data': 0}).to_list(None)
    return {'amount': money(sum((expense_balance(r, as_of) for r in rows if r.get('payments_tracked')), Decimal('0'))),
            'legacy_count': sum(not r.get('payments_tracked') for r in rows)}
