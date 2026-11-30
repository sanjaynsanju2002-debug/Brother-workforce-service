import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { apiGet, apiPost } from "@/lib/api";
import { formatIndianDate } from "@/lib/calendarDate";
import { indiaToday, rupees } from "@/lib/finance";
import { operationError } from "@/lib/operations";
import { Field, Problem, QueryStatus } from "../operations/Common";

type Entry = { id: string; deposit_date: string; amount: string; bank_name: string; source_name?: string; reference: string; notes: string; status: "Active" | "Voided"; revision: number; void_reason?: string };
type Register = { items: Entry[]; month_total: string; all_time_total: string; total: number; page: number; page_size: number };
export default function OwnerCapital({ month, onPendingChange }: { month: string; onPendingChange?: (state: { dirty: boolean; busy: boolean }) => void }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [depositDate, setDepositDate] = useState(indiaToday());
  const [amount, setAmount] = useState("");
  const [bank, setBank] = useState("");
  const [sourceName, setSourceName] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [voiding, setVoiding] = useState<Entry | null>(null);
  const [reason, setReason] = useState("");
  const query = useQuery({ queryKey: ["owner-capital", month, page], queryFn: () => apiGet<Register>(`/admin/capital?month=${month}&page=${page}`), enabled: open });
  const save = useMutation({ mutationFn: () => apiPost<Entry>("/admin/capital", { request_id: requestId, deposit_date: depositDate, amount, bank_name: bank, source_name: sourceName, reference, notes }), onSuccess: (entry) => {
    setAmount(""); setSourceName(""); setReference(""); setNotes(""); setRequestId(crypto.randomUUID()); setProblem("");
    setMessage(`Recorded ${rupees(entry.amount)} as owner's capital deposited to ${entry.bank_name} on ${formatIndianDate(entry.deposit_date)}. Profit & Loss is unchanged.${entry.deposit_date.slice(0, 7) !== month ? " Select its deposit month above to view this entry." : ""}`);
    setPage(1); void query.refetch();
  }, onError: error => setProblem(operationError(error)) });
  const cancel = useMutation({ mutationFn: () => apiPost<Entry>(`/admin/capital/${voiding!.id}/void`, { revision: voiding!.revision, reason }), onSuccess: () => { setVoiding(null); setReason(""); setProblem(""); setMessage("Capital entry voided. Its history is retained and it is excluded from capital totals. No bank transfer was made."); void query.refetch(); }, onError: error => setProblem(operationError(error)) });
  const busy = save.isPending || cancel.isPending;
  const dirty = !!amount || !!sourceName || !!reference || !!notes || !!(voiding && reason);
  const listener = useRef(onPendingChange);
  useEffect(() => { listener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { listener.current?.({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => {
    const preventLoss = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", preventLoss);
    return () => window.removeEventListener("beforeunload", preventLoss);
  }, [dirty, busy]);
  useEffect(() => () => listener.current?.({ dirty: false, busy: false }), []);
  return <details className="rounded-xl border bg-white p-5" onToggle={event => setOpen(event.currentTarget.open)} data-testid="owner-capital-register">
    <summary className="cursor-pointer font-semibold">Owner’s capital &amp; bank deposits</summary>
    <div className="mt-4 space-y-5">
      <p className="text-sm text-slate-600">Record money the owner has already deposited into the business bank account. Accounting entry: Bank Dr / Owner’s capital Cr. Capital increases equity and is excluded from revenue and profit.</p>
      <QueryStatus pending={open && query.isPending} error={query.error} retry={() => query.refetch()} />
      {query.data && <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">Capital recorded for this month</p><p className="mt-1 text-xl font-bold" data-testid="capital-month-total">{rupees(query.data.month_total)}</p></div><div className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">Total recorded capital contributions</p><p className="mt-1 text-xl font-bold">{rupees(query.data.all_time_total)}</p><p className="mt-1 text-xs text-slate-500">Capital deposits only. This is not your current bank balance.</p></div></div>}
      <Problem text={problem} />{message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!busy) { setMessage(""); setProblem(""); save.mutate(); } }}>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <Field label="Deposit date"><DateInput aria-label="Capital deposit date" required value={depositDate} max={indiaToday()} onValueChange={value => value ? setDepositDate(value) : false} /></Field>
          <Field label="Amount (₹)"><Input aria-label="Capital deposit amount" type="number" min="0.01" max="100000000000000" step="0.01" required value={amount} onChange={event => setAmount(event.target.value)} /></Field>
          <Field label="Received into bank / cash"><Input aria-label="Capital bank nickname" required maxLength={80} placeholder="Bank nickname, or Cash — no account number needed" value={bank} onChange={event => setBank(event.target.value)} /></Field>
          <Field label="Contributor / source (optional)"><Input aria-label="Capital contributor" maxLength={150} placeholder="Name of the person providing the capital" value={sourceName} onChange={event => setSourceName(event.target.value)} /></Field>
          <Field label="Deposit reference (optional)"><Input aria-label="Capital deposit reference" maxLength={100} value={reference} onChange={event => setReference(event.target.value)} /></Field>
          <div className="sm:col-span-2"><Field label="Notes (optional)"><Input aria-label="Capital deposit notes" maxLength={300} value={notes} onChange={event => setNotes(event.target.value)} /></Field></div>
          <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" disabled={!amount || !bank.trim() || !depositDate}>{save.isPending ? "Recording…" : "Record capital deposit"}</Button><Button type="button" variant="outline" onClick={() => { if (!dirty || window.confirm("Clear the unsaved deposit form? Check the register before recording another deposit.")) { setAmount(""); setSourceName(""); setReference(""); setNotes(""); setRequestId(crypto.randomUUID()); setProblem(""); setMessage(""); } }}>Clear deposit form</Button><Button type="button" variant="outline" onClick={() => { void query.refetch(); }}>Reload capital entries</Button></div>
        </fieldset>
      </form>
      {query.data && <div className="overflow-x-auto"><table className="w-full min-w-[660px] text-left text-sm"><caption className="sr-only">Owner capital deposits for the selected month</caption><thead><tr className="border-b text-xs text-slate-500">{["Date", "Source", "Bank / cash", "Amount", "Reference / notes", "Status"].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{query.data.items.map(entry => <tr key={entry.id} className="border-b align-top"><td className="p-3">{formatIndianDate(entry.deposit_date)}</td><td className="p-3">{entry.source_name || "Not recorded"}</td><td className="p-3">{entry.bank_name}</td><td className={`p-3 tabular-nums ${entry.status === "Voided" ? "line-through text-slate-500" : "font-semibold"}`}>{rupees(entry.amount)}</td><td className="max-w-xs break-words p-3">{entry.reference || "—"}{entry.notes && <p className="mt-1 text-xs text-slate-500">{entry.notes}</p>}</td><td className="p-3">{entry.status === "Voided" ? <><span>Voided</span><p className="mt-1 text-xs text-slate-500">{entry.void_reason}</p></> : <Button variant="outline" disabled={busy} onClick={() => { setVoiding(entry); setReason(""); setProblem(""); }}>Void entry</Button>}</td></tr>)}</tbody></table>{!query.data.items.length && <p className="p-4 text-sm text-slate-500">No capital deposits recorded for this month.</p>}<div className="mt-3 flex items-center justify-between gap-3"><Button variant="outline" disabled={busy || page === 1} onClick={() => setPage(value => value - 1)}>Previous capital entries</Button><span className="text-xs text-slate-500">{query.data.total} entries · Page {page}</span><Button variant="outline" disabled={busy || page * query.data.page_size >= query.data.total} onClick={() => setPage(value => value + 1)}>Next capital entries</Button></div></div>}
      {voiding && <form className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4" onSubmit={event => { event.preventDefault(); if (!busy && window.confirm("Void this capital record? This corrects the register only and does not move money at your bank.")) cancel.mutate(); }}><p className="text-sm">Void {rupees(voiding.amount)} deposited on {formatIndianDate(voiding.deposit_date)} to {voiding.bank_name}. To correct its details, void it and record the correct deposit.</p><Input aria-label="Reason for voiding capital entry" required minLength={10} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} /><div className="flex gap-2"><Button type="submit" disabled={busy || reason.trim().length < 10}>Confirm void</Button><Button type="button" variant="outline" disabled={busy} onClick={() => setVoiding(null)}>Cancel void</Button></div></form>}
    </div>
  </details>;
}
