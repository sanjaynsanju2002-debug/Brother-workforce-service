import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { indiaToday, monthLabel } from "@/lib/finance";
import { bankMoney, decimalPaise, type BankAccount, type BankAdjustment, type BankReport, type BookItem, type StatementRow } from "@/lib/banking";
import { operationError, selectClass } from "@/lib/operations";
import { Field, Heading, Problem, QueryStatus } from "../operations/Common";
import BankTransactionReview from "./BankTransactionReview";

type Pending = { dirty: boolean; busy: boolean };
export default function Banking({ onPendingChange }: { onPendingChange?: (state: Pending) => void }) {
  const [accountId, setAccountId] = useState("");
  const [month, setMonth] = useState("");
  const [editorPending, setEditorPending] = useState<Pending>({ dirty: false, busy: false });
  const [accountPending, setAccountPending] = useState<Pending>({ dirty: false, busy: false });
  const pending = { dirty: editorPending.dirty || accountPending.dirty, busy: editorPending.busy || accountPending.busy };
  const outerListener = useRef(onPendingChange);
  useEffect(() => { outerListener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { outerListener.current?.({ dirty: pending.dirty, busy: pending.busy }); }, [pending.dirty, pending.busy]);
  useEffect(() => () => outerListener.current?.({ dirty: false, busy: false }), []);
  const accounts = useQuery({ queryKey: ["banking", "accounts"], queryFn: () => apiGet<BankAccount[]>("/admin/banking/accounts"), refetchOnWindowFocus: false, refetchOnReconnect: false });
  const selected = accountId || accounts.data?.[0]?.id || "";
  const bank = accounts.data?.find(account => account.id === selected);
  const firstMonth = bank?.opening_date.slice(0, 7) ?? "";
  const currentMonth = indiaToday().slice(0, 7);
  const requestedMonth = month || bank?.latest_statement_month || currentMonth;
  const selectedMonth = requestedMonth < firstMonth ? firstMonth : requestedMonth > currentMonth ? currentMonth : requestedMonth;
  const chooseBank = (id: string) => { setAccountId(id); setMonth(""); };
  const report = useQuery({ queryKey: ["banking", selected, selectedMonth], queryFn: () => apiGet<BankReport>(`/admin/banking/reconciliation?account_id=${selected}&month=${selectedMonth}`), enabled: !!selected, refetchOnWindowFocus: false, refetchOnReconnect: false });
  const qc = useQueryClient();
  const refresh = () => { for (const key of ["banking", "admin-expenses", "admin-profit-loss", "ops", "balance-sheet", "accounting"]) void qc.invalidateQueries({ queryKey: [key] }); };
  const canLeave = () => !pending.busy && (!pending.dirty || window.confirm("Discard unsaved bank reconciliation details?"));
  return <section className="space-y-5" data-testid="banking-panel"><Heading title="Bank transactions" text="Upload a statement, review each transaction, and reconcile the bank account." />
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Bank account"><select aria-label="Bank account" className={selectClass} value={selected} disabled={pending.busy}
        onChange={event => { if (canLeave()) chooseBank(event.target.value); }}>
        <option value="" disabled>Select a bank</option>{accounts.data?.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select></Field>
      <Field label="Statement month"><DateInput type="month" aria-label="Bank statement month" value={selectedMonth} min={firstMonth || undefined}
        max={currentMonth} disabled={pending.busy} onValueChange={value => { if (!value || !canLeave()) return false; setMonth(value); }} /></Field>
    </div>
    <QueryStatus pending={accounts.isPending || !!selected && report.isPending} error={accounts.error || report.error} retry={() => { if (canLeave()) { void accounts.refetch(); void report.refetch(); } }} />
    <BankAccountForm onPendingChange={setAccountPending} disabled={editorPending.dirty || editorPending.busy} refresh={refresh} choose={chooseBank} />
    {!accounts.isPending && !accounts.data?.length && <p className="rounded-xl border bg-white p-5">Add the bank nickname and its verified opening balance to begin. Use the balance immediately before the first transaction you will track.</p>}
    {report.data && <BankEditor key={`${selected}:${selectedMonth}`} report={report.data} refresh={refresh} onPendingChange={setEditorPending} externalDisabled={accountPending.dirty || accountPending.busy || report.isFetching} />}
    {report.isFetching && report.data && <p role="status">Refreshing bank and book records…</p>}
  </section>;
}
function BankAccountForm({ disabled, refresh, choose, onPendingChange }: { disabled: boolean; refresh: () => void; choose: (id: string) => void; onPendingChange: (state: Pending) => void }) {
  const [form, setForm] = useState({ name: "", opening_date: "", opening_balance: "" });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const id = useRef(crypto.randomUUID());
  const dirty = !!(form.name || form.opening_date || form.opening_balance);
  useEffect(() => { onPendingChange({ dirty, busy }); }, [dirty, busy, onPendingChange]);
  useEffect(() => { const block = (e: BeforeUnloadEvent) => { if (dirty || busy) { e.preventDefault(); e.returnValue = ""; } }; window.addEventListener("beforeunload", block); return () => window.removeEventListener("beforeunload", block); }, [dirty, busy]);
  return <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Add a bank account</summary><p className="mt-3 text-sm text-slate-600">Enter a nickname only. Opening balance is the bank book balance immediately before your first tracked transaction. Include outstanding payments in that balance; use a negative amount for an overdraft. Check this carefully: opening details are fixed after saving.</p><Problem text={error} /><form className="mt-4 grid gap-3 sm:grid-cols-3" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(""); try { const a = await apiPost<BankAccount>("/admin/banking/accounts", { ...form, request_id: id.current }); setForm({ name: "", opening_date: "", opening_balance: "" }); id.current = crypto.randomUUID(); choose(a.id); refresh(); } catch (err) { setError(operationError(err)); } finally { setBusy(false); } }}><fieldset disabled={disabled || busy} className="contents"><Field label="Bank nickname"><Input required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field><Field label="First tracked transaction date"><DateInput required value={form.opening_date} max={indiaToday()} onValueChange={v => setForm({ ...form, opening_date: v })} /></Field><Field label="Opening book balance (₹)"><Input type="number" required step="0.01" value={form.opening_balance} onChange={e => setForm({ ...form, opening_balance: e.target.value })} /></Field><Button type="submit">{busy ? "Saving…" : "Save bank account"}</Button></fieldset></form></details>;
}
function BankEditor({ report, refresh, onPendingChange, externalDisabled }: { report: BankReport; refresh: () => void; onPendingChange: (state: Pending) => void; externalDisabled: boolean }) {
  const [csv, setCsv] = useState(""); const [preview, setPreview] = useState<StatementRow[] | null>(null); const [selected, setSelected] = useState<string[]>([]);
  const [opening, setOpening] = useState(decimalPaise(report.saved?.statement_opening_paise)); const [closing, setClosing] = useState(decimalPaise(report.saved?.statement_closing_paise)); const [notes, setNotes] = useState(report.saved?.notes ?? "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [success, setSuccess] = useState(""); const [reviewDirty, setReviewDirty] = useState(false);
  useEffect(() => {
    if (reviewDirty) return;
    setOpening(decimalPaise(report.saved?.statement_opening_paise));
    setClosing(decimalPaise(report.saved?.statement_closing_paise));
    setNotes(report.saved?.notes ?? "");
  }, [report.saved, reviewDirty]);
  const listener = useRef(onPendingChange); const dirty = !!csv || reviewDirty;
  useEffect(() => { listener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { listener.current({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => () => listener.current({ dirty: false, busy: false }), []);
  useEffect(() => { const block = (e: BeforeUnloadEvent) => { if (dirty || busy) { e.preventDefault(); e.returnValue = ""; } }; window.addEventListener("beforeunload", block); return () => window.removeEventListener("beforeunload", block); }, [dirty, busy]);
  const run = async (operation: () => Promise<unknown>, mutate = true) => { if (busy || externalDisabled) return; setBusy(true); setError(""); setSuccess(""); try { await operation(); if (mutate) { setReviewDirty(false); setCsv(""); setPreview(null); setSelected([]); refresh(); } } catch (err) { setError(operationError(err)); } finally { setBusy(false); } };
  const link = (item: BookItem, statementId?: string) => run(() => apiPost("/admin/banking/links", { account_id: report.account.id, source_ref: item.source_ref, source_signature: item.signature, statement_id: statementId ?? null, revision: item.link?.revision ?? null }));
  const unlink = (item: { id: string; revision: number }) => run(() => apiDelete(`/admin/banking/links/${item.id}?revision=${item.revision}`));
  const mutateDisabled = busy || dirty || externalDisabled;
  const status = (row: StatementRow, next: string) => { const reason = window.prompt(`${next === "Voided" ? "Exclude" : "Reinstate"} bank row — reason (at least 3 characters)`); if (reason?.trim() && reason.trim().length >= 3) void run(() => apiPost(`/admin/banking/statement-rows/${row.id}/status`, { revision: row.revision, status: next, reason: reason.trim() })); };
  const undo = (entry: BankAdjustment) => {
    const reason = window.prompt("Reason for undoing this bank entry");
    if ((reason?.trim().length ?? 0) >= 3)
      void run(() => apiPost(`/admin/banking/entries/${entry.id}/void`, { status: "Voided", reason: reason!.trim(), revision: entry.revision }));
  };
  const post = (row: StatementRow, category: string, code: number | null, notes: string) => void run(() =>
    apiPost("/admin/banking/entries", { statement_id: row.id, category, account_code: code, notes,
      revision: report.adjustments.find(entry => entry.statement_id === row.id && entry.status === "Voided")?.revision ?? null }));
  const save = (reviewed: boolean) => run(() => apiPut("/admin/banking/reconciliation", { account_id: report.account.id, month: report.month, revision: report.saved?.revision ?? null, source_fingerprint: report.source_fingerprint, statement_opening: opening, statement_closing: closing, notes, reviewed }));
  const reload = () => {
    if (dirty && !window.confirm("Discard unsaved bank details and reload?")) return;
    setCsv(""); setPreview(null); setSelected([]); setReviewDirty(false);
    refresh();
  };
  return <div className="space-y-5"><div className="flex flex-wrap justify-between gap-3 rounded-xl bg-[#0F2444] p-5 text-white"><div><h2 className="font-semibold">{report.account.name} · {monthLabel(report.month)}</h2><p className="text-sm text-slate-300">{report.status} · Opening book balance {bankMoney(report.account.opening_balance_paise)} from {report.account.opening_date}</p></div><Button variant="outline" className="bg-transparent text-white hover:bg-white/10" disabled={busy} onClick={reload}>Reload records</Button></div>
    <Problem text={error} />{success && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
    {report.sources_changed && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">Bank or book records changed since the last review. Check matches and balances again.</p>}
    <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Upload bank statement CSV</summary><p className="mt-3 text-sm text-slate-600">Use Date, Description, Debit, Credit and optional Reference columns, or Date, Description, Signed Amount (+ money in / − money out). Dates can be DD/MM/YYYY or YYYY-MM-DD. Maximum 1 MB / 2,000 rows. Exact previously imported rows are skipped; identical genuine transactions need different references.</p><fieldset disabled={busy || reviewDirty || externalDisabled} className="mt-4 space-y-3"><Input aria-label="Bank statement CSV file" type="file" accept=".csv,text/csv" onChange={async e => { const file = e.target.files?.[0]; if (!file) return; if (file.size > 1024*1024) { setError("CSV must be 1 MB or smaller"); return; } setCsv(await file.text()); setPreview(null); }} /><Textarea aria-label="Bank statement CSV" rows={5} value={csv} maxLength={1024*1024} placeholder={'Date,Description,Debit,Credit,Reference\n'} onChange={e => { setCsv(e.target.value); setPreview(null); }} /><div className="flex gap-3"><Button disabled={!csv || busy} onClick={() => void run(async () => { const p = await apiPost<{ items: StatementRow[] }>("/admin/banking/statement/preview", { account_id: report.account.id, month: report.month, csv_text: csv }); setPreview(p.items); setSelected(p.items.filter(r => !r.already_imported).map(r => r.id)); }, false)}>Preview CSV</Button><Button variant="outline" disabled={busy || !csv} onClick={() => { setCsv(""); setPreview(null); }}>Clear preview</Button></div>{preview && <><div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th>Select</th><th>Date / description / reference</th><th>Amount</th><th>Status</th></tr></thead><tbody>{preview.map(r => <tr key={r.id} className="border-t"><td><input aria-label={`Import ${r.description} ${r.reference}`} type="checkbox" disabled={r.already_imported} checked={selected.includes(r.id)} onChange={e => setSelected(v => e.target.checked ? [...v, r.id] : v.filter(id => id !== r.id))} /></td><td className="p-2">{r.transaction_date} · {r.description} · {r.reference}</td><td>{bankMoney(r.amount_paise)}</td><td>{r.already_imported ? `Already imported · ${r.existing_status}` : "New"}</td></tr>)}</tbody></table></div><Button disabled={!selected.length || busy} onClick={() => void run(async () => { const result = await apiPost<{ imported: number; skipped: number }>("/admin/banking/statement/import", { account_id: report.account.id, month: report.month, csv_text: csv, selected_ids: selected }); setSuccess(`${result.imported} rows imported; ${result.skipped} skipped.`); })}>Import {selected.length} selected rows</Button></>}</fieldset></details>
    {dirty && <p className="text-sm text-amber-800">Finish the import or save reconciliation details before posting transactions.</p>}
    <BankTransactionReview report={report} disabled={mutateDisabled} onMatch={(row, item) => void link(item, row.id)}
      onUnmatch={row => row.match && void unlink(row.match)} onPost={post} onUndo={undo} onStatus={status} />
    <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Assign book movements and check uncleared payments</summary><p className="my-3 text-sm text-slate-600">Assign each bank / UPI payment to its actual bank, including payments that have not cleared the statement. Cash payments are excluded. Legacy paid balances without dated payment history need separate review; no payment dates are assumed. Earlier movements are included from the opening date.</p>{report.invalid_links.map(issue => <div key={issue.source_ref} role="alert" className="my-2 flex flex-wrap justify-between gap-3 rounded-lg bg-amber-50 p-3 text-sm"><span>{issue.reason} · {issue.source_ref}</span><Button size="sm" variant="outline" disabled={mutateDisabled} onClick={() => void unlink(issue.link)}>Remove stale assignment</Button></div>)}
      <h3 className="mt-4 font-semibold">Assigned to {report.account.name}</h3>{report.book_items.map(item => <div key={item.source_ref} className="flex flex-wrap justify-between gap-3 border-b py-3 text-sm"><span>{item.transaction_date} · {item.description} · {item.reference} · <strong>{bankMoney(item.amount_paise)}</strong><span className="block text-xs text-slate-500">{item.link?.statement_id || item.cleared_date ? "Cleared on statement" : "Uncleared book movement"}</span></span>{item.link && <Button size="sm" variant="outline" disabled={mutateDisabled} onClick={() => void unlink(item.link!)}>Unmatch / unassign</Button>}</div>)}
      <h3 className="mt-5 font-semibold">Unassigned book movements</h3>{report.unassigned_items.map(item => <div key={item.source_ref} className="flex flex-wrap justify-between gap-3 border-b py-3 text-sm"><span>{item.transaction_date} · {item.description} · {item.reference} · <strong>{bankMoney(item.amount_paise)}</strong></span><Button variant="outline" size="sm" disabled={mutateDisabled} onClick={() => void link(item)}>Assign to this bank</Button></div>)}{!report.unassigned_items.length && <p className="mt-2 text-sm text-slate-500">No unassigned recorded bank movements.</p>}
    </details>
    {!!report.adjustments.length && <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Bank posting and adjustment history</summary>{report.adjustments.map(a => <div key={a.id} className="flex flex-wrap justify-between gap-3 border-b py-3 text-sm"><span>{a.account_code ?? a.category} · {a.description} · {bankMoney(a.amount_paise)} · {a.status}</span>{a.status === "Active" && <Button variant="outline" size="sm" disabled={mutateDisabled} onClick={() => undo(a)}>Undo entry</Button>}</div>)}</details>}
    <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Review the monthly closing</h3><p className="mt-2 text-sm text-slate-600">Enter opening and closing balances from the bank statement. Save a draft to calculate differences, then mark reviewed when every bank row is matched and all differences are zero. Bank book closing equals statement closing plus signed uncleared movements.</p><form className="mt-4 space-y-4" onSubmit={e => { e.preventDefault(); void save(false); }}><fieldset disabled={busy || !!csv || externalDisabled} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2"><Field label="Statement opening balance (₹)"><Input aria-label="Statement opening balance" type="number" step="0.01" required value={opening} onChange={e => { setOpening(e.target.value); setReviewDirty(true); }} /></Field><Field label="Statement closing balance (₹)"><Input aria-label="Statement closing balance" type="number" step="0.01" required value={closing} onChange={e => { setClosing(e.target.value); setReviewDirty(true); }} /></Field></div><Field label="Review notes"><Textarea maxLength={1000} value={notes} onChange={e => { setNotes(e.target.value); setReviewDirty(true); }} /></Field><dl className="grid gap-3 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-2">{[["Book opening", "book_opening_paise"], ["Book closing", "book_closing_paise"], ["Statement net movement", "statement_movement_paise"], ["Uncleared at closing (+ receipts / − payments)", "uncleared_closing_paise"], ["Statement arithmetic difference", "statement_difference_paise"], ["Adjusted opening difference", "opening_difference_paise"], ["Adjusted closing difference", "difference_paise"]].map(([label, key]) => <div key={key}><dt className="text-slate-500">{label}</dt><dd className="font-semibold">{bankMoney(report.totals[key])}</dd></div>)}</dl><div className="flex flex-wrap gap-3"><Button type="submit" disabled={busy || !opening || !closing}>Save reconciliation draft</Button><Button type="button" disabled={busy || reviewDirty || !report.eligible} onClick={() => void save(true)}>Mark reconciled</Button></div>{!report.eligible && <p className="text-xs text-amber-800">Reconciliation requires a completed month, valid matches for every statement row, no stale assignments, every bank movement assigned and zero statement / adjusted book differences.</p>}</fieldset></form></div>
  </div>;
}
