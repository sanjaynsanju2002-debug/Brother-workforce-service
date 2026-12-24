import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { ApiError, apiDelete, apiGet } from "@/lib/api";
import { formatIndianDate, parseCalendarValue } from "@/lib/calendarDate";
import { indiaToday, monthDate, monthLabel, rupees, type Expense, type ExpensePage } from "@/lib/finance";

import { getCompanies } from "@/lib/operations";

import { selectClass } from "@/lib/operations";

import ExpensePayments from "./ExpensePayments";

const MAX_BILL_BYTES = 5 * 1024 * 1024;
const blank = (month: string) => ({ expense_date: monthDate(month), description: "", amount: "", company_id: "", cost_type: "Operating", statutory_type: "Other", service_month: month, vendor_name: "", due_date: "", settlement: "paid", payment_date: indiaToday(), payment_method: "Bank", payment_reference: "" });
const message = (error: unknown) => {
  const detail = error instanceof ApiError ? (error.body as { detail?: unknown })?.detail : null;
  return typeof detail === "string" ? detail : "Could not save the expense. Please try again.";
};

export default function Expenses({ onPendingChange }: { onPendingChange?: (state: { dirty: boolean; busy: boolean }) => void }) {
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentId, setPaymentId] = useState("");
  const [month, setMonth] = useState(indiaToday().slice(0, 7));
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(() => blank(month));
  const [editing, setEditing] = useState<Expense | null>(null);
  const [bill, setBill] = useState<File | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const fileInput = useRef<HTMLInputElement>(null);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const qc = useQueryClient();
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies });
  const records = useQuery({ queryKey: ["admin-expenses", month, page], queryFn: () => apiGet<ExpensePage>(`/admin/expenses?month=${month}&page=${page}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["admin-expenses"] });
    void qc.invalidateQueries({ queryKey: ["admin-profit-loss"] });
    void qc.invalidateQueries({ queryKey: ["ops"] });
    void qc.invalidateQueries({ queryKey: ["banking"] });
    void qc.invalidateQueries({ queryKey: ["balance-sheet"] });
    void qc.invalidateQueries({ queryKey: ["accounting"] });
  };
  const reset = (nextMonth = month) => {
    setForm(blank(nextMonth)); setEditing(null); setBill(null);
    requestId.current = crypto.randomUUID();
    if (fileInput.current) fileInput.current.value = "";
  };
  const save = useMutation({
    mutationFn: async () => {
      const body = new FormData();
      Object.entries(form).forEach(([key, value]) => {
        if ((editing?.payments_tracked || !form.settlement) && ["settlement", "payment_date", "payment_method", "payment_reference"].includes(key)) return;
        body.set(key, value);
      });
      if (bill) body.set("file", bill);
      if (editing) body.set("revision", String(editing.revision));
      else body.set("request_id", requestId.current);
      const response = await fetch(editing ? `/api/admin/expenses/${editing.id}` : "/api/admin/expenses", { method: editing ? "PUT" : "POST", body });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new ApiError(response.status, result);
      return result as Expense;
    },
    onSuccess: (expense) => {
      const savedMonth = expense.month || expense.expense_date.slice(0, 7);
      toast.success(editing ? "Expense updated" : "Expense saved");
      setMonth(savedMonth); reset(savedMonth); setPage(1); refresh();
    },
    onError: (error) => { toast.error(message(error)); if (error instanceof ApiError && error.status === 409) refresh(); },
  });
  const remove = useMutation({
    mutationFn: (expense: Expense) => apiDelete(`/admin/expenses/${expense.id}?revision=${expense.revision}`),
    onSuccess: (_, expense) => { if (editing?.id === expense.id) reset(); toast.success("Expense moved to the recycle bin"); setPage(1); refresh(); },
    onError: (error) => { toast.error(message(error)); refresh(); },
  });
  const busy = save.isPending || remove.isPending || paymentBusy;
  const hasUnsavedChanges = editing || form.description || form.amount || bill ||
    form.expense_date !== monthDate(month) || form.company_id || form.cost_type !== "Operating" || form.statutory_type !== "Other" || form.service_month !== month || form.vendor_name || form.due_date || form.settlement !== "paid" || form.payment_reference || form.payment_date !== indiaToday() || form.payment_method !== "Bank";
  const pendingListener = useRef(onPendingChange);
  useEffect(() => { pendingListener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { pendingListener.current?.({ dirty: !!hasUnsavedChanges || !!paymentId, busy }); }, [hasUnsavedChanges, paymentId, busy]);
  useEffect(() => () => pendingListener.current?.({ dirty: false, busy: false }), []);
  useEffect(() => { const block = (event: BeforeUnloadEvent) => { if (hasUnsavedChanges || paymentId || busy) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", block); return () => window.removeEventListener("beforeunload", block); }, [hasUnsavedChanges, paymentId, busy]);
  const activePayment = records.data?.items.find(e => e.id === paymentId);

  return (
    <section className="space-y-6 text-[#0F2444]" data-testid="expenses-panel">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Business Expenses</h1><p className="mt-1 text-sm text-slate-600">Save operating expenses and bills here. They flow into Profit &amp; Loss and the Balance Sheet by service month.</p></div>
        <div><Label htmlFor="expenses-month" className="mb-2 block">Month</Label><DateInput id="expenses-month" type="month" value={month} disabled={busy} onValueChange={(next) => {
          if (!next) return false;
          if ((hasUnsavedChanges || paymentId) && !window.confirm("Discard unsaved expense or payment details and change month?")) return false;
          setMonth(next); setPage(1); reset(next); setPaymentId("");
        }} data-testid="expenses-month" /></div>
      </div>

      <div className="rounded-xl bg-[#0F2444] p-6 text-white"><p className="text-sm text-slate-200">Total business costs · {monthLabel(month)}</p><p className="mt-2 break-words text-3xl font-bold" data-testid="expenses-total">{records.isPending ? "Loading…" : records.isError ? "Unavailable" : rupees(records.data?.total_amount ?? "0")}</p>{records.data && <p className="mt-2 text-sm text-slate-300">{records.data.total} entr{records.data.total === 1 ? "y" : "ies"} · Agency payroll {rupees(records.data.payroll_amount ?? "0")} · Operating {rupees(records.data.operating_amount ?? records.data.total_amount)}</p>}</div>

      <div className="rounded-xl border bg-white p-4"><p className="font-semibold">Unpaid operating bills: {rupees(records.data?.unpaid_amount ?? "0")} · {records.data?.unpaid_count ?? 0} bills</p><p className="text-sm text-slate-600">{records.data?.overdue_count ?? 0} overdue in this service month. Costs are recognised in the service month, whether paid or unpaid.</p>{!!records.data?.legacy_count && <p className="mt-2 text-sm text-amber-800">{records.data.legacy_count} older expenses have no payment history and retain their existing paid treatment. Edit each one to review it as paid or unpaid.</p>}</div>
      {activePayment && <ExpensePayments key={activePayment.id} expense={activePayment} onBusyChange={setPaymentBusy} refresh={refresh} close={() => setPaymentId("")} />}
      <p className="rounded-xl border bg-slate-50 p-4 text-sm text-slate-600">Payroll entries use the payroll month and include gross wages plus employer ESI/PF. Edit them in Payroll; changes update here automatically. Manual payroll cash entries ({rupees(records.data?.salary_cash_amount ?? "0")}) are shown for reference and excluded from total business costs and profit to avoid counting salaries twice.</p>

      <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
        <h2 ref={formHeading} tabIndex={-1} className="text-lg font-semibold">{editing ? "Edit expense" : "Add an expense"}</h2>
        <form className="mt-5 grid gap-4 sm:grid-cols-2" onSubmit={(e) => {
          e.preventDefault();
          if (!parseCalendarValue(form.expense_date, "date")) { toast.error("Choose a valid expense date"); return; }
          save.mutate();
        }}>
          <div>
            <Label htmlFor="expense-date" className="mb-2 block">Date *</Label>
            <DateInput id="expense-date" required value={form.expense_date} disabled={busy} aria-describedby="expense-date-help"
              onValueChange={(date) => setForm({ ...form, expense_date: date })} data-testid="expense-date" />
            <p id="expense-date-help" className="text-xs text-slate-500">Bill date can differ from the service month and payment date.</p>
          </div>
          <div><Label className="mb-2 block" htmlFor="expense-service-month">Service month *</Label><DateInput id="expense-service-month" type="month" required value={form.service_month} disabled={busy} onValueChange={value => setForm({ ...form, service_month: value })} /><p className="text-xs text-slate-500">The month this cost belongs to in Profit &amp; Loss.</p></div>
          <div><Label className="mb-2 block" htmlFor="expense-vendor">Vendor / payee</Label><Input id="expense-vendor" maxLength={150} value={form.vendor_name} disabled={busy} onChange={e => setForm({ ...form, vendor_name: e.target.value })} /></div>
          <div><Label className="mb-2 block" htmlFor="expense-due">Due date</Label><DateInput id="expense-due" value={form.due_date} disabled={busy} onValueChange={value => setForm({ ...form, due_date: value })} /></div>
          {(!editing || !editing.payments_tracked) && <><div><Label className="mb-2 block" htmlFor="expense-settlement">Payment status</Label><select id="expense-settlement" className={selectClass} value={form.settlement} disabled={busy} onChange={e => setForm({ ...form, settlement: e.target.value })}>{editing && <option value="">Keep existing legacy paid treatment</option>}<option value="paid">Paid in full</option><option value="unpaid">Unpaid — record payments later</option></select></div>{form.settlement === "paid" && <><div><Label className="mb-2 block">Payment date</Label><DateInput required value={form.payment_date} max={indiaToday()} disabled={busy} onValueChange={value => setForm({ ...form, payment_date: value })} /></div><div><Label className="mb-2 block" htmlFor="expense-method">Payment method</Label><select id="expense-method" className={selectClass} value={form.payment_method} disabled={busy} onChange={e => setForm({ ...form, payment_method: e.target.value })}>{["Bank", "UPI", "Cash", "Other"].map(m => <option key={m}>{m}</option>)}</select></div><div><Label className="mb-2 block" htmlFor="expense-reference">Payment reference</Label><Input id="expense-reference" maxLength={150} value={form.payment_reference} disabled={busy} onChange={e => setForm({ ...form, payment_reference: e.target.value })} /></div></>}</>}
          <div><Label htmlFor="expense-amount" className="mb-2 block">Amount (₹) *</Label><Input id="expense-amount" type="number" inputMode="decimal" min="0.01" max="9999999999.99" step="0.01" placeholder="0.00" required value={form.amount} disabled={busy} onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="expense-amount" /></div>
          <div><Label htmlFor="expense-company" className="mb-2 block">Company (optional)</Label><select id="expense-company" className={selectClass} value={form.company_id} disabled={busy} onChange={(e) => setForm({ ...form, company_id: e.target.value })}><option value="">Unassigned / general overhead</option>{editing?.company_id && !companies.data?.some((c) => c.id === editing.company_id) && <option value={editing.company_id}>{editing.company_name || "Saved company"} (archived)</option>}{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><Label htmlFor="expense-cost-type" className="mb-2 block">Cost type</Label><select id="expense-cost-type" className={selectClass} value={form.cost_type} disabled={busy} onChange={(e) => setForm({ ...form, cost_type: e.target.value, statutory_type: e.target.value === "Payroll" ? "Other" : form.statutory_type })}><option value="Operating">Operating expense</option><option value="Payroll">Payroll / salary cash expense</option></select><p className="mt-1 text-xs text-slate-500">Company Profitability uses saved payroll wages. Saved payroll is added automatically. Use this tag only for salary cash records; they are excluded from total business costs and profit.</p></div>
          {form.cost_type === "Operating" && <div><Label htmlFor="expense-statutory-type" className="mb-2 block">Expense category</Label><select id="expense-statutory-type" className={selectClass} value={form.statutory_type} disabled={busy} onChange={e => setForm({ ...form, statutory_type: e.target.value })}>
            <option value="Other">General expense</option><option value="GST">GST payment</option><option value="ESIC">ESIC payment</option>
          </select></div>}
          <div><Label htmlFor="expense-description" className="mb-2 block">Description *</Label><Input id="expense-description" placeholder="e.g. Office rent or travel" required maxLength={200} value={form.description} disabled={busy} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="expense-description" /></div>
          <div className="min-w-0"><Label htmlFor="expense-choose-bill" className="mb-2 block">{editing?.bill_filename ? "Replace bill (optional)" : "Bill (optional)"}</Label><input ref={fileInput} id="expense-bill" type="file" hidden accept=".pdf,.jpg,.jpeg,.png" disabled={busy} onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            if (file && (file.size === 0 || file.size > MAX_BILL_BYTES || !/\.(pdf|png|jpe?g)$/i.test(file.name))) { toast.error("Choose a PDF, JPG or PNG bill up to 5 MB"); e.target.value = ""; setBill(null); return; }
            setBill(file);
          }} data-testid="expense-bill" /><div className="flex min-w-0 flex-wrap items-center gap-3"><Button id="expense-choose-bill" type="button" disabled={busy} className="bg-[#C2410C] text-white hover:bg-[#9A3412]" aria-label="Choose file for expense bill" aria-describedby="expense-bill-help" onClick={() => fileInput.current?.click()} data-testid="expense-choose-bill"><Upload className="h-4 w-4" />Choose file</Button><span className="min-w-0 break-all text-sm text-slate-600" aria-live="polite">{bill?.name ?? "No file chosen"}</span></div><p id="expense-bill-help" className="mt-2 text-xs text-slate-500">PDF, JPG or PNG · up to 5 MB.{editing?.bill_filename && ` Current bill: ${editing.bill_filename}`}</p></div>
          <div className="flex flex-wrap gap-3 sm:col-span-2"><Button type="submit" disabled={busy} className="bg-[#C2410C] text-white hover:bg-[#9A3412]" data-testid="expense-save">{save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}{editing ? "Save changes" : "Save expense"}</Button>{editing && <Button type="button" variant="outline" disabled={busy} onClick={() => reset()}>Cancel edit</Button>}</div>
        </form>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b px-5 py-4 text-lg font-semibold">Expenses for {monthLabel(month)}</h2>
        {records.isPending ? <p className="p-6" role="status">Loading expenses…</p> : records.isError ? <div className="p-6" role="alert"><p>Expenses could not be loaded.</p><Button variant="outline" className="mt-3" onClick={() => records.refetch()}>Try again</Button></div> : records.data?.items.length === 0 ? <p className="p-6 text-slate-600">No expenses recorded for this month. Add the first one above.</p> : <>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm" data-testid="expenses-table"><thead className="bg-slate-50 text-slate-600"><tr><th scope="col" className="px-5 py-3">Date</th><th scope="col" className="px-5 py-3">Description</th><th scope="col" className="px-5 py-3 text-right">Amount</th><th scope="col" className="px-5 py-3">Bill</th><th scope="col" className="px-5 py-3">Actions</th></tr></thead><tbody>{records.data?.items.map((expense) => <tr key={expense.id} className="border-t align-top"><td className="whitespace-nowrap px-5 py-4">{formatIndianDate(expense.expense_date)}</td><td className="min-w-40 max-w-xs break-words px-5 py-4">{expense.description}<span className="block text-xs text-slate-500">{expense.vendor_name} · {expense.payment_status}{expense.due_date ? ` · Due ${expense.due_date}` : ""}{expense.payments_tracked && expense.source !== "Bank" ? ` · Owed ${rupees(expense.balance_due ?? "0")}` : ""}</span>{expense.statutory_type && <span className="block text-xs text-slate-600">{expense.statutory_type} payment</span>}{expense.source === "Payroll" ? <span className="mt-1 block text-xs font-semibold text-[#C2410C]">Automatic payroll cost · {expense.company_name}</span> : expense.cost_type === "Payroll" ? <span className="mt-1 block text-xs text-slate-500">Salary cash record · excluded from total business costs</span> : null}</td><td className="whitespace-nowrap px-5 py-4 text-right font-semibold">{rupees(expense.amount)}</td><td className="px-5 py-4">{expense.bill_filename ? <a href={`/api/admin/expenses/${expense.id}/bill`} download className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold text-[#C2410C] underline" aria-label={`Download bill for ${expense.description}`}><Download className="h-4 w-4" />Download</a> : <span className="text-slate-500">No bill</span>}</td><td className="px-5 py-4"><div className="flex gap-2">{expense.source === "Bank" ? <span className="text-xs text-slate-500">Bank adjustment · owner manages in Bank Reconciliation</span> : expense.source === "Payroll" ? <a href="/admin?tab=payroll" className="whitespace-nowrap font-semibold text-[#C2410C] underline">Manage in Payroll</a> : <>{expense.payments_tracked && <Button variant="outline" size="sm" disabled={busy} onClick={() => { if (paymentId && paymentId !== expense.id && !window.confirm("Discard unsaved payment details?")) return; setPaymentId(expense.id); }}>Payments</Button>}<Button variant="outline" size="icon" disabled={busy} aria-label={`Edit ${expense.description}`} onClick={() => {
            if (hasUnsavedChanges && !window.confirm("Discard the unsaved expense and edit this one?")) return;
            setEditing(expense); setForm({ ...blank(month), service_month: expense.month || expense.expense_date.slice(0, 7), vendor_name: expense.vendor_name || "", due_date: expense.due_date || "", settlement: "", expense_date: expense.expense_date, description: expense.description, amount: expense.amount, company_id: expense.company_id || "", cost_type: expense.cost_type || "Operating", statutory_type: expense.statutory_type ?? "Other" }); setBill(null); if (fileInput.current) fileInput.current.value = ""; formHeading.current?.focus(); formHeading.current?.scrollIntoView({ block: "center", behavior: "smooth" });
          }}><Pencil className="h-4 w-4" /></Button><Button variant="outline" size="icon" disabled={busy} aria-label={`Delete ${expense.description}`} onClick={() => { if (window.confirm(`Move “${expense.description}” (${rupees(expense.amount)}) and its attached bill to the 30-day recycle bin?`)) remove.mutate(expense); }}><Trash2 className="h-4 w-4 text-red-600" /></Button></>}</div></td></tr>)}</tbody></table></div>
          {records.data && records.data.total > records.data.page_size && <div className="flex items-center justify-between gap-3 border-t p-4"><Button variant="outline" disabled={page === 1 || busy} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-sm text-slate-600">Page {page} of {Math.ceil(records.data.total / records.data.page_size)}</span><Button variant="outline" disabled={page * records.data.page_size >= records.data.total || busy} onClick={() => setPage(page + 1)}>Next</Button></div>}
        </>}
      </div>
    </section>
  );
}
