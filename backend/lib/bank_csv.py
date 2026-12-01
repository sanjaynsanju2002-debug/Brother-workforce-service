"""Strict, bounded CSV preview. Imports never create income or expenses."""
import csv
import io
import re
from datetime import datetime
from decimal import Decimal
from fastapi import HTTPException
from lib.ledger import today
from lib.bank_ledger import digest

ALIASES = {
    'date': {'date', 'transactiondate', 'txndate', 'trandate', 'valuedate'},
    'description': {'description', 'particulars', 'narration', 'transactionparticulars', 'remarks'},
    'debit': {'debit', 'debitamount', 'withdrawal', 'withdrawals', 'withdrawalamount', 'withdrawalamt', 'dramount'},
    'credit': {'credit', 'creditamount', 'deposit', 'deposits', 'depositamount', 'depositamt', 'cramount'},
    'amount': {'amount', 'signedamount'},
    'reference': {'reference', 'referenceno', 'refno', 'transactionid', 'utr', 'chequenumber', 'chequeno', 'chqno'},
}


def paise(text, signed=False):
    value = re.sub(r'INR|₹|,', '', text.strip(), flags=re.I).strip()
    if value in {'', '-'}:
        return 0
    if not re.fullmatch(r'[+-]?\d+(?:\.\d{1,2})?' if signed else r'\d+(?:\.\d{1,2})?', value):
        raise ValueError('Amounts must use at most two decimal places')
    number = Decimal(value)
    if abs(number) > 100_000_000_000_000:
        raise ValueError('Amount is too large')
    return int(number * 100)


def parse_csv(text, account, month):
    if len(text.encode('utf-8')) > 1024 * 1024:
        raise HTTPException(413, 'Statement must be 1 MB or smaller')
    try:
        sample = text.lstrip('\ufeff')
        try: dialect = csv.Sniffer().sniff(sample[:8192], delimiters=',;\t')
        except csv.Error: dialect = csv.excel
        records = list(csv.reader(io.StringIO(sample), dialect))
        header = None
        for index, row in enumerate(records[:20]):
            mapping = {}
            for column, label in enumerate(row):
                key = re.sub(r'[^a-z0-9]', '', label.casefold())
                for name, aliases in ALIASES.items():
                    if key in aliases:
                        if name in mapping: raise ValueError('Duplicate statement columns')
                        mapping[name] = column
            if {'date', 'description'} <= mapping.keys() and ('amount' in mapping or {'debit', 'credit'} <= mapping.keys()):
                header = index, mapping
                break
        if header is None:
            raise ValueError('Include Date, Description, Debit and Credit columns, or a Signed Amount column')
        rows, seen = [], set()
        for index, raw in enumerate(records[header[0]+1:], start=header[0]+2):
            if not any(c.strip() for c in raw): continue
            if len(rows) >= 2000: raise ValueError('Import at most 2000 rows at a time')
            def cell(name):
                col = header[1].get(name)
                if col is None: return ''
                if col >= len(raw): raise ValueError('Incomplete CSV row')
                return raw[col].strip()
            day = None
            for fmt in ('%Y-%m-%d', '%d/%m/%Y', '%d-%m-%Y', '%d-%b-%Y', '%d %b %Y'):
                try: day = datetime.strptime(cell('date'), fmt).date().isoformat(); break
                except ValueError: pass
            if not day or day[:7] != month or day < account['opening_date'] or day > today():
                raise ValueError('Transaction date must be in the selected month, on/after account opening and no later than today')
            if {'debit', 'credit'} <= header[1].keys():
                debit, credit = paise(cell('debit')), paise(cell('credit'))
                if debit and credit: raise ValueError('A row cannot contain both a debit and credit')
                value = credit - debit
            else:
                value = paise(cell('amount'), signed=True)
            desc, ref = cell('description'), cell('reference')
            if not value or not desc or len(desc) > 500 or len(ref) > 150:
                raise ValueError('Enter a nonzero amount, description up to 500 characters and reference up to 150')
            record_id = digest([account['id'], day, value, desc, ref])
            if record_id in seen: raise ValueError('Identical transactions need distinct Reference values; check duplicate rows')
            seen.add(record_id)
            rows.append(dict(id=record_id, account_id=account['id'], month=month, transaction_date=day,
                             description=desc, reference=ref, amount_paise=value, csv_line=index))
        if not rows: raise ValueError('Statement has no transaction rows')
        return rows
    except (ValueError, csv.Error) as exc:
        raise HTTPException(422, f"CSV line {locals().get('index', 1)}: {exc}") from exc
