"""Account-specific reconciliation, including outstanding book payments and stale matches."""
import calendar
from decimal import Decimal
from lib.bank_ledger import book_sources, digest
from lib.bank_accounting import ACCOUNT_POSTING
from lib.ledger import money, today


def month_end(month):
    y, m = map(int, month.split('-'))
    return f'{month}-{calendar.monthrange(y, m)[1]:02d}'


def period_id(account_id, month):
    return digest([account_id, month])


async def reconciliation(db, account, month, opening=None, closing=None):
    end = month_end(month)
    start = max(month + '-01', account['opening_date'])
    sources = await book_sources(db, end)
    source_map = {s['source_ref']: s for s in sources}
    links = await db.bank_links.find({}, {'_id': 0}).to_list(None)
    link_map = {link['source_ref']: link for link in links}
    statements = await db.bank_statement_rows.find({'account_id': account['id']}, {'_id': 0}).to_list(None)
    stmt_map = {r['id']: r for r in statements}
    rows = [r for r in statements if r['month'] == month and r['status'] == 'Active']
    saved = await db.bank_periods.find_one({'id': period_id(account['id'], month)}, {'_id': 0})
    if opening is None and saved: opening = saved['statement_opening_paise']
    if closing is None and saved: closing = saved['statement_closing_paise']
    assigned, unassigned, invalid = [], [], []
    for source in sources:
        link = link_map.get(source['source_ref'])
        account_id = source['fixed_account_id'] or (link or {}).get('account_id')
        if account_id == account['id'] and source['transaction_date'] >= account['opening_date']:
            posted = source.get('posted_account_code') is not None
            statement = stmt_map.get(source['origin_statement_id'] if posted else (link or {}).get('statement_id'))
            valid = not link or (link['source_signature'] == source['signature'] and link['account_id'] == account_id and
                    (not link.get('statement_id') or statement and statement['status'] == 'Active' and statement['amount_paise'] == source['amount_paise']))
            if not valid:
                invalid.append({'source_ref': source['source_ref'], 'reason': 'Book entry changed or its bank match is invalid', 'link': link})
            cleared = valid and statement and statement['status'] == 'Active' and statement['amount_paise'] == source['amount_paise']
            assigned.append({**source, 'link': link, 'cleared_date': statement['transaction_date'] if cleared else None})
        elif not account_id and source['transaction_date'] >= account['opening_date']:
            unassigned.append({**source, 'link': None})
    for link in links:
        if link['account_id'] == account['id'] and link['transaction_date'] <= end and link['source_ref'] not in source_map:
            invalid.append({'source_ref': link['source_ref'], 'reason': 'Source payment was voided or removed', 'link': link})
    by_statement = {l['statement_id']: l for l in links if l.get('statement_id')}
    candidates = assigned + unassigned
    adjustments = await db.bank_entries.find({'account_id': account['id'], 'month': month}, {'_id': 0}).to_list(None)
    posted_rows = {entry['statement_id']: entry for entry in adjustments
                   if entry['status'] == 'Active' and entry['category'] == ACCOUNT_POSTING}
    for row in rows:
        link = by_statement.get(row['id'])
        source = source_map.get((link or {}).get('source_ref'))
        row['match'] = link
        row['matched_description'] = source['description'] if source else None
        row['match_valid'] = bool(link and source and link['account_id'] == account['id'] and source['signature'] == link['source_signature'] and
                                  source['amount_paise'] == row['amount_paise'] and source['transaction_date'] >= account['opening_date'] and
                                  (not source['fixed_account_id'] or source['fixed_account_id'] == account['id']) and
                                  (not source['origin_statement_id'] or source['origin_statement_id'] == row['id']))
        entry = posted_rows.get(row['id'])
        if entry and entry['amount_paise'] == row['amount_paise']:
            row['posted_account_code'] = entry['account_code']
            row['match_valid'] = True
        row['suggestions'] = [s for s in candidates if s.get('posted_account_code') is None and not (s.get('link') or {}).get('statement_id') and s['amount_paise'] == row['amount_paise'] and
                              (not s['origin_statement_id'] or s['origin_statement_id'] == row['id'])]
    base = account['opening_balance_paise']
    book_open = base + sum(s['amount_paise'] for s in assigned if s['transaction_date'] < start)
    book_close = base + sum(s['amount_paise'] for s in assigned)
    pending_open = sum(s['amount_paise'] for s in assigned if s['transaction_date'] < start and (not s['cleared_date'] or s['cleared_date'] >= start))
    pending_close = sum(s['amount_paise'] for s in assigned if not s['cleared_date'] or s['cleared_date'] > end)
    movement = sum(r['amount_paise'] for r in rows)
    relevant_links = []
    for link in links:
        if link['transaction_date'] > end: continue
        effective = {k: v for k, v in link.items() if k not in {'revision', 'updated_at', 'by'}}
        stmt = stmt_map.get(link.get('statement_id')) if link['account_id'] == account['id'] else None
        if stmt and stmt['transaction_date'] > end:
            effective = {k: v for k, v in effective.items() if k not in {'statement_id', 'revision', 'updated_at'}}
        relevant_links.append(effective)
    fingerprint = digest({'account': account, 'sources': sources, 'links': sorted(relevant_links, key=lambda r: r['id']),
                          'rows': sorted([{k: v for k, v in r.items() if k not in {'match', 'match_valid', 'suggestions', 'matched_description', 'posted_account_code'}} for r in rows], key=lambda r: r['id'])})
    totals = dict(book_opening_paise=book_open, book_closing_paise=book_close, statement_movement_paise=movement,
                  uncleared_opening_paise=pending_open, uncleared_closing_paise=pending_close,
                  statement_opening_paise=opening, statement_closing_paise=closing,
                  statement_difference_paise=None if opening is None or closing is None else opening + movement - closing,
                  opening_difference_paise=None if opening is None else book_open - opening - pending_open,
                  difference_paise=None if closing is None else book_close - closing - pending_close)
    eligible = end <= today() and opening is not None and closing is not None and not invalid and not unassigned and all(r['match_valid'] for r in rows) and all(totals[k] == 0 for k in ('statement_difference_paise', 'opening_difference_paise', 'difference_paise'))
    stale = bool(saved and saved['source_fingerprint'] != fingerprint)
    return {'account': account, 'month': month, 'saved': saved, 'source_fingerprint': fingerprint, 'sources_changed': stale,
            'status': 'Reconciled' if saved and saved['reviewed'] and eligible and not stale else 'Review needed' if stale else 'Draft',
            'eligible': eligible, 'totals': totals, 'statement_rows': sorted(rows, key=lambda r: (r['transaction_date'], r['id'])),
            'book_items': assigned, 'unassigned_items': unassigned, 'invalid_links': invalid, 'adjustments': adjustments,
            'voided_rows': [r for r in statements if r['month'] == month and r['status'] == 'Voided']}


async def reconciled_bank_balances(db, month):
    accounts = await db.bank_accounts.find({'opening_date': {'$lte': month_end(month)}}, {'_id': 0}).to_list(None)
    reports = [await reconciliation(db, a, month) for a in sorted(accounts, key=lambda a: a['id'])]
    return {'available': bool(reports) and all(r['status'] == 'Reconciled' for r in reports), 'account_count': len(reports),
            'reconciled_count': sum(r['status'] == 'Reconciled' for r in reports),
            'bank_assets': money(Decimal(sum(max(0, r['totals']['book_closing_paise']) for r in reports)) / 100),
            'overdrafts': money(Decimal(sum(max(0, -r['totals']['book_closing_paise']) for r in reports)) / 100),
            'fingerprint': digest([(r['account']['id'], r['status'], r['source_fingerprint'], r['saved']) for r in reports])}
