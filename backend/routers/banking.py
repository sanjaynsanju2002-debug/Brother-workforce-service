"""Owner-only bank statement preview, deliberate matching and reviewed monthly closing."""
from datetime import datetime, timezone
from uuid import UUID
from fastapi.responses import JSONResponse
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from pymongo.errors import DuplicateKeyError
from lib.auth import require_owner
from lib.accounting_chart import BANK_POSTING_CODES
from lib.bank_accounting import ACCOUNT_POSTING
from lib.db import db
from lib.ledger import today
from lib.months import MONTH_PATTERN
from lib.bank_ledger import book_sources, digest
from lib.bank_csv import parse_csv
from lib.bank_reconciliation import reconciliation, period_id, month_end
from models.banking import BankInput, Category, CREDITS, SignedMoney
from routers.operations import write_record

class BankJSONResponse(JSONResponse):
    def render(self, content):
        def exact(value):
            if isinstance(value, list): return [exact(item) for item in value]
            if isinstance(value, dict): return {key: str(item) if key.endswith('_paise') and item is not None else exact(item) for key, item in value.items()}
            return value
        return super().render(exact(content))

router = APIRouter(prefix='/admin/banking', dependencies=[Depends(require_owner)], default_response_class=BankJSONResponse)

async def account_for(account_id):
    account = await db.bank_accounts.find_one({'id': str(account_id)}, {'_id': 0})
    if not account: raise HTTPException(404, 'Bank account not found')
    return account

@router.get('/accounts')
async def accounts():
    accounts = await db.bank_accounts.find({}, {'_id': 0}).sort('name', 1).to_list(None)
    for account in accounts:
        latest = await db.bank_statement_rows.find(
            {'account_id': account['id']}, {'_id': 0, 'month': 1},
        ).sort('month', -1).limit(1).to_list(1)
        account['latest_statement_month'] = latest[0]['month'] if latest else None
    return accounts

@router.post('/accounts')
async def add_account(payload: BankInput):
    record_id = str(payload.request_id)
    values = dict(name=payload.name, name_key=payload.name.casefold(), opening_date=payload.opening_date.isoformat(), opening_balance_paise=int(payload.opening_balance * 100))
    existing = await db.bank_accounts.find_one({'id': record_id}, {'_id': 0})
    if existing:
        if all(existing[k] == v for k, v in values.items()): return existing
        raise HTTPException(409, 'Account request already used with different details')
    if await db.bank_accounts.find_one({'name_key': values['name_key']}): raise HTTPException(409, 'Use a unique bank nickname')
    return await write_record('bank_accounts', record_id, values, None)

class ImportInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    account_id: UUID
    month: str = Field(pattern=MONTH_PATTERN)
    csv_text: str = Field(min_length=1, max_length=1024*1024)
    selected_ids: list[str] | None = Field(default=None, max_length=2000)

async def parsed(payload):
    account = await account_for(payload.account_id)
    rows = parse_csv(payload.csv_text, account, payload.month)
    existing = await db.bank_statement_rows.find({'account_id': account['id']}, {'id': 1, 'status': 1}).to_list(None)
    existing = {r['id']: r['status'] for r in existing}
    return [{**r, 'already_imported': r['id'] in existing, 'existing_status': existing.get(r['id'])} for r in rows]

@router.post('/statement/preview')
async def preview(payload: ImportInput):
    return {'items': await parsed(payload)}

@router.post('/statement/import')
async def import_statement(payload: ImportInput):
    rows = await parsed(payload)
    selected = set(payload.selected_ids) if payload.selected_ids is not None else {r['id'] for r in rows}
    if not selected or not selected <= {r['id'] for r in rows}: raise HTTPException(422, 'Select valid statement rows to import')
    imported = skipped = 0
    for row in rows:
        if row['id'] not in selected: continue
        if row['already_imported']: skipped += 1; continue
        doc = {k: v for k, v in row.items() if k not in {'csv_line', 'already_imported', 'existing_status'}}
        try:
            await db.bank_statement_rows.insert_one({'_id': row['id'], **doc, 'status': 'Active', 'status_reason': '', 'revision': 1, 'created_at': datetime.now(timezone.utc).isoformat()})
            imported += 1
        except DuplicateKeyError: skipped += 1
    return {'imported': imported, 'skipped': skipped}

@router.get('/reconciliation')
async def report(account_id: UUID, month: str = Query(pattern=MONTH_PATTERN)):
    account = await account_for(account_id)
    if month < account['opening_date'][:7]: raise HTTPException(422, 'Choose a month on or after account opening')
    return await reconciliation(db, account, month)

class LinkInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    account_id: UUID
    source_ref: str = Field(min_length=1, max_length=200)
    source_signature: str = Field(pattern=r'^[a-f0-9]{64}$')
    statement_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{64}$')
    revision: int | None = Field(default=None, ge=1)

async def claim_statement(row_id, source_ref):
    # Serialize adjustment creation and matching across collections on the bank row.
    result = await db.bank_statement_rows.update_one({'id': row_id, 'status': 'Active',
        'reserved_source': {'$in': [None, source_ref]}},
        {'$set': {'reserved_source': source_ref}, '$inc': {'revision': 1}})
    if not result.matched_count: raise HTTPException(409, 'This statement row is reserved for another book entry. Reload its matches and adjustments.')

@router.post('/links')
async def link(payload: LinkInput, request: Request):
    account = await account_for(payload.account_id)
    source = next((s for s in await book_sources(db, today()) if s['source_ref'] == payload.source_ref), None)
    if not source or source['signature'] != payload.source_signature: raise HTTPException(409, 'Book entry changed. Reload before matching.')
    if source.get('posted_account_code') is not None:
        raise HTTPException(409, 'This posting is already linked to its original bank row')
    if source['transaction_date'] < account['opening_date'] or source['fixed_account_id'] and source['fixed_account_id'] != account['id']:
        raise HTTPException(422, 'Book entry belongs to another bank or predates opening')
    record_id = digest(payload.source_ref)
    existing = await db.bank_links.find_one({'id': record_id}, {'_id': 0})
    if existing and existing['account_id'] != account['id']: raise HTTPException(409, 'Unassign this book entry from its current bank first')
    if existing and existing.get('statement_id') and existing['statement_id'] != payload.statement_id: raise HTTPException(409, 'Unmatch this book entry first')
    if payload.statement_id:
        row = await db.bank_statement_rows.find_one({'id': payload.statement_id, 'account_id': account['id'], 'status': 'Active'})
        if not row or row['amount_paise'] != source['amount_paise'] or source['transaction_date'] > month_end(row['month']):
            raise HTTPException(422, 'Match the exact signed amount within the bank closing period')
        prior = await db.bank_links.find_one({'statement_id': row['id']})
        if prior and prior['source_ref'] != payload.source_ref: raise HTTPException(409, 'Statement row is already matched')
        adjustment = await db.bank_entries.find_one({'statement_id': row['id'], 'status': 'Active'})
        if adjustment and payload.source_ref != 'bank:' + adjustment['id']: raise HTTPException(409, 'Void the bank adjustment before matching an existing book payment')
        if source['origin_statement_id'] and source['origin_statement_id'] != row['id']: raise HTTPException(422, 'Adjustment must match its original statement row')
    values = dict(account_id=account['id'], source_ref=payload.source_ref, transaction_date=source['transaction_date'], source_signature=source['signature'], by=request.state.admin['name'])
    if payload.statement_id: values['statement_id'] = payload.statement_id
    if existing and all(existing.get(k) == v for k, v in values.items()) and existing.get('statement_id') == payload.statement_id:
        return existing
    if payload.statement_id: await claim_statement(payload.statement_id, payload.source_ref)
    return await write_record('bank_links', record_id, values, payload.revision)

@router.delete('/links/{link_id}')
async def unlink(link_id: str, revision: int = Query(ge=1)):
    old = await db.bank_links.find_one({'id': link_id})
    result = await db.bank_links.delete_one({'id': link_id, 'revision': revision})
    if not result.deleted_count: raise HTTPException(409, 'Match changed. Reload before removing it.')
    if old and old.get('statement_id') and not await db.bank_entries.find_one({'statement_id': old['statement_id'], 'status': 'Active'}):
        await db.bank_statement_rows.update_one({'id': old['statement_id'], 'reserved_source': old['source_ref']}, {'$unset': {'reserved_source': ''}, '$inc': {'revision': 1}})
    return {'ok': True}

class StatusInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    revision: int = Field(ge=1)
    status: str = Field(pattern=r'^(Active|Voided)$')
    reason: str = Field(min_length=3, max_length=300)

@router.post('/statement-rows/{row_id}/status')
async def row_status(row_id: str, payload: StatusInput):
    row = await db.bank_statement_rows.find_one({'id': row_id}, {'_id': 0})
    if not row: raise HTTPException(404, 'Statement row not found')
    if await db.bank_links.find_one({'statement_id': row_id}) or await db.bank_entries.find_one({'statement_id': row_id, 'status': 'Active'}):
        raise HTTPException(409, 'Remove the match and void any adjustment before changing the statement row')
    result = await write_record('bank_statement_rows', row_id, {**row, 'status': payload.status, 'status_reason': payload.reason}, payload.revision)
    await db.bank_statement_rows.update_one({'id': row_id, 'revision': result['revision']}, {'$unset': {'reserved_source': ''}})
    return result

class EntryInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    statement_id: str = Field(pattern=r'^[a-f0-9]{64}$')
    category: Category
    account_code: int | None = Field(default=None, strict=True)
    notes: str = Field(default='', max_length=500)
    revision: int | None = Field(default=None, ge=1)

    @model_validator(mode='after')
    def validate_account(self):
        if self.category == ACCOUNT_POSTING:
            if self.account_code not in BANK_POSTING_CODES:
                raise ValueError('Choose a valid account code for the other side of the bank transaction')
        elif self.account_code is not None:
            raise ValueError('An account code requires a chart-of-accounts posting')
        return self

@router.post('/entries')
async def entry(payload: EntryInput, request: Request):
    row = await db.bank_statement_rows.find_one({'id': payload.statement_id, 'status': 'Active'}, {'_id': 0})
    if not row: raise HTTPException(404, 'Active statement row not found')
    record_id = 'adjustment-' + row['id']
    existing = await db.bank_entries.find_one({'id': record_id}, {'_id': 0})
    if existing and existing['status'] == 'Active':
        if (existing['category'], existing.get('account_code'), existing['notes']) == (payload.category, payload.account_code, payload.notes):
            return existing
        raise HTTPException(409, 'Void the existing adjustment before changing its category')
    if existing and existing['revision'] != payload.revision:
        raise HTTPException(409, 'Confirm the current voided adjustment revision before recording its correction')
    if await db.bank_links.find_one({'statement_id': row['id']}): raise HTTPException(409, 'This transaction is already matched to the books')
    if row['transaction_date'] > today():
        raise HTTPException(422, 'Post transactions dated today or earlier')
    if payload.category != ACCOUNT_POSTING and (row['amount_paise'] > 0) != (payload.category in CREDITS):
        raise HTTPException(422, 'Category must match the bank transaction direction')
    account = await account_for(row['account_id'])
    await claim_statement(row['id'], 'bank:' + record_id)
    request.state.audit_subject = 'Bank posting ' + row['id']
    return await write_record('bank_entries', record_id, {k: v for k, v in {**row, 'account_name': account['name'], 'statement_id': row['id'],
        'category': payload.category, 'account_code': payload.account_code, 'notes': payload.notes, 'created_by': request.state.admin['name'],
        'corrections': [*existing.get('corrections', []), {k: v for k, v in existing.items() if k not in {'corrections'}}] if existing else []}.items() if k not in {'id', 'revision', 'created_at', 'updated_at'}}, payload.revision if existing else None)

@router.post('/entries/{entry_id}/void')
async def void_entry(entry_id: str, payload: StatusInput, request: Request):
    entry = await db.bank_entries.find_one({'id': entry_id}, {'_id': 0})
    if not entry: raise HTTPException(404, 'Bank adjustment not found')
    if payload.status != 'Voided': raise HTTPException(422, 'Adjustments can only be voided')
    if entry['status'] == 'Voided':
        return entry
    if await db.bank_links.find_one({'source_ref': 'bank:' + entry_id}): raise HTTPException(409, 'Unmatch this adjustment first')
    row = await db.bank_statement_rows.find_one({'id': entry['statement_id']})
    request.state.audit_subject = 'Bank posting ' + entry['statement_id']
    result = await write_record('bank_entries', entry_id, {**entry, 'status': 'Voided', 'status_reason': payload.reason}, payload.revision)
    if row:
        await db.bank_statement_rows.update_one({
            'id': row['id'], 'revision': row['revision'], 'reserved_source': 'bank:' + entry_id,
        }, {'$unset': {'reserved_source': ''}, '$inc': {'revision': 1}})
    return result

class PeriodInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    account_id: UUID
    month: str = Field(pattern=MONTH_PATTERN)
    revision: int | None = Field(default=None, ge=1)
    source_fingerprint: str = Field(pattern=r'^[a-f0-9]{64}$')
    statement_opening: SignedMoney
    statement_closing: SignedMoney
    reviewed: bool = False
    notes: str = Field(default='', max_length=1000)

@router.put('/reconciliation')
async def save_period(payload: PeriodInput, request: Request):
    account = await account_for(payload.account_id)
    if payload.month < account['opening_date'][:7]: raise HTTPException(422, 'Period predates account opening')
    opening, closing = int(payload.statement_opening * 100), int(payload.statement_closing * 100)
    report = await reconciliation(db, account, payload.month, opening, closing)
    if report['source_fingerprint'] != payload.source_fingerprint: raise HTTPException(409, 'Bank or book records changed. Reload and review again.')
    if payload.reviewed and not report['eligible']: raise HTTPException(422, 'Complete the month, match every bank row and reconcile all differences before marking reviewed')
    request.state.audit_subject = f"Bank reconciliation · {payload.month}"
    return await write_record('bank_periods', period_id(account['id'], payload.month), dict(account_id=account['id'], month=payload.month,
        statement_opening_paise=opening, statement_closing_paise=closing, source_fingerprint=report['source_fingerprint'],
        reviewed=payload.reviewed, notes=payload.notes, reviewed_by=request.state.admin['name'] if payload.reviewed else None), payload.revision)
