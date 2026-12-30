"""Canonical bank movements projected from existing records, without duplicate postings."""
import hashlib
import json
from lib.ledger import amount


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str, separators=(',', ':')).encode()).hexdigest()


def source_row(ref, day, paise, description, method, reference='', account_id=None, statement_id=None):
    row = dict(source_ref=ref, transaction_date=day, amount_paise=paise, description=description,
               method=method, reference=reference, fixed_account_id=account_id, origin_statement_id=statement_id)
    return {**row, 'signature': digest(row)}


def capital_bank_source(capital):
    return source_row(
        'capital:' + capital['id'], capital['deposit_date'], int(amount(capital['amount']) * 100),
        f"Capital · {capital.get('source_name', '')} · {capital.get('bank_name', '')}", 'Bank',
    )


def bank_entry_source(entry):
    row = source_row(
        'bank:' + entry['id'], entry['transaction_date'], entry['amount_paise'], entry['description'],
        'Bank', entry.get('reference', ''), entry['account_id'], entry['statement_id'],
    )
    if entry.get('account_code') is not None:
        row['posted_account_code'] = entry['account_code']
        row['signature'] = digest(row)
    return row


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
            rows.append(capital_bank_source(c))
    async for b in db.bank_entries.find({'status': 'Active', 'transaction_date': {'$lte': as_of}}, {'_id': 0}):
        rows.append(bank_entry_source(b))
    return sorted(rows, key=lambda r: (r['transaction_date'], r['source_ref']))
