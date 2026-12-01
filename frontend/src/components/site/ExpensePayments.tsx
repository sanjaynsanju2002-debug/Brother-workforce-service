import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { apiPost } from "@/lib/api";
import { indiaToday, rupees, type Expense } from "@/lib/finance";
import { operationError, selectClass } from "@/lib/operations";
import { Field, Problem } from "../operations/Common";

export default function ExpensePayments({ expense, refresh, close, onBusyChange }: { expense: Expense; refresh: () => void; close: () => void; onBusyChange: (busy: boolean) => void }) {
  const [form, setForm] = useState({ amount: "", payment_date: indiaToday(), method: "Bank", reference: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  const requestId = useRef(crypto.randomUUID());
  const dirty = !!(form.amount || form.reference || form.notes);
  const post = async (path: string, body: unknown) => {
    setBusy(true); setError("");
    try { await apiPost(path, body); setForm(values => ({ ...values, amount: "", reference: "", notes: "" })); requestId.current = crypto.randomUUID(); refresh(); }
    catch (e) { setError(operationError(e)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-4 rounded-xl border border-orange-200 bg-orange-50/40 p-5">
    <div className="flex justify-between gap-3"><div><h2 className="font-semibold">Payments · {expense.description}</h2><p className="text-sm">Paid {rupees(expense.paid_amount ?? "0")} · Balance {rupees(expense.balance_due ?? "0")}</p></div><Button variant="outline" disabled={busy} onClick={() => { if (!dirty || window.confirm("Discard unsaved payment details?")) close(); }}>Close payments</Button></div>
    <Problem text={error} />
    {!!Number(expense.balance_due) && <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={e => { e.preventDefault(); void post(`/admin/expenses/${expense.id}/payments`, { ...form, revision: expense.revision, request_id: requestId.current }); }}><fieldset disabled={busy} className="contents">
      <Field label="Payment amount (₹)"><Input aria-label="Expense payment amount" required type="number" min="0.01" step="0.01" max={expense.balance_due} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></Field>
      <Field label="Payment date"><DateInput required value={form.payment_date} max={indiaToday()} onValueChange={value => setForm({ ...form, payment_date: value })} /></Field>
      <Field label="Payment method"><select className={selectClass} value={form.method} onChange={e => setForm({ ...form, method: e.target.value })}>{["Bank", "UPI", "Cash", "Other"].map(m => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Reference"><Input maxLength={150} value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} /></Field><Field label="Notes"><Input maxLength={500} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></Field>
      <Button type="submit" className="self-end" disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button>
    </fieldset></form>}
    <ul className="divide-y text-sm">{expense.payments?.map(p => <li key={p.id} className="flex flex-wrap justify-between gap-3 py-3"><span>{p.payment_date} · {rupees(p.amount)} · {p.method} · {p.reference}{p.voided_at && <strong className="ml-2 text-red-700">Voided · {p.void_reason}</strong>}</span>{!p.voided_at && <Button variant="outline" size="sm" disabled={busy || dirty} onClick={() => { const reason = window.prompt("Reason for voiding this payment (at least 3 characters)"); if (reason?.trim() && reason.trim().length >= 3) void post(`/admin/expenses/${expense.id}/payments/${p.id}/void`, { revision: expense.revision, reason: reason.trim() }); }}>Void payment</Button>}</li>)}</ul>
    <p className="text-xs text-slate-500">Payments reduce the balance owed. The cost stays in its service month. Voided payments remain in the history.</p>
  </div>;
}
