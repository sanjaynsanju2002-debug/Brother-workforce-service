import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CheckCircle2, ClipboardList, FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { Field, Heading, Problem, QueryStatus } from "@/components/operations/Common";
import { apiGet, apiPut } from "@/lib/api";
import { getCompanies, operationError, selectClass } from "@/lib/operations";
import { indiaToday, monthLabel, previousMonth, rupees } from "@/lib/finance";
import type { InvoiceDraftSeed } from "@/components/site/Invoices";
import type { InvoiceBillingMode } from "@/lib/invoice";

const ROOT = "/admin/workflows";
type Pending = { dirty: boolean; busy: boolean };
type Navigation = { onNavigate: (tab: string, action?: string) => void; onPendingChange?: (state: Pending) => void };
const box = "rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
export function usePending(dirty: boolean, busy: boolean, listener?: (state: Pending) => void) {
  const ref = useRef(listener); ref.current = listener;
  useEffect(() => { ref.current?.({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => () => ref.current?.({ dirty: false, busy: false }), []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);
}

type Task = { id: string; title: string; due_date: string; responsible: string; notes: string; status: "Open" | "Done"; revision: number | null };
type DailyData = { date: string; generated: { id: string; title: string; detail: string; date: string; tab: string }[]; tasks: Task[] };
const blankTask = (): Task => ({ id: crypto.randomUUID(), title: "", due_date: indiaToday(), responsible: "Owner", notes: "", status: "Open", revision: null });
const morningActions: Record<string, string> = {
  "new-applications": "Open new applications",
  "pending-enquiries": "Open pending enquiries",
  "enquiry-callbacks": "Open due follow-ups",
  attendance: "Open attendance",
};

export function DailyWork({ onNavigate, onPendingChange }: Navigation) {
  const qc = useQueryClient();
  const [form, setForm] = useState(blankTask);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState("");
  const [showDone, setShowDone] = useState(false);
  const query = useQuery({ queryKey: ["workflows", "daily"], queryFn: () => apiGet<DailyData>(ROOT + "/daily") });
  const save = useMutation({ mutationFn: (task: Task) => { const { id, title, due_date, responsible, notes, status, revision } = task; return apiPut<Task>(`${ROOT}/tasks/${id}`, { title, due_date, responsible, notes, status, revision }); },
    onSuccess: () => { setProblem(""); setForm(blankTask()); setDirty(false); void qc.invalidateQueries({ queryKey: ["workflows", "daily"] }); }, onError: error => setProblem(operationError(error)) });
  usePending(dirty, save.isPending, onPendingChange);
  const edit = (change: Partial<Task>) => { setForm(old => ({ ...old, ...change })); setDirty(true); };
  return <section className="space-y-5" data-testid="daily-work-panel">
    <Heading title="Today’s work" text="Review live business actions and keep your own follow-up list. Opening an action does not change its source record."><Button variant="outline" onClick={() => void query.refetch()}>Refresh actions</Button></Heading>
    <QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
    {query.data && !query.isError && <div className="grid gap-3 md:grid-cols-2" aria-label="Live business actions">
      {query.data.generated.map(item => <article key={item.id} className={box}><div className="flex items-start gap-3"><ClipboardList className="mt-1 size-5 shrink-0 text-orange-700" aria-hidden="true" /><div className="min-w-0"><h2 className="font-semibold">{item.title}</h2><p className="mt-1 text-sm text-slate-600">{item.detail}</p>{!morningActions[item.id] && <p className="mt-1 text-sm text-slate-500">Due / event date: {item.date}</p>}<Button variant="outline" className="mt-3" onClick={() => onNavigate(item.tab, item.id)}>{morningActions[item.id] ?? (item.detail === "Client payment" ? "Open invoice" : "Open related records")}</Button></div></div></article>)}
      {!query.data.generated.length && <p className={box}>No live actions are flagged. You can still add a follow-up below.</p>}
    </div>}
    <form className={`${box} space-y-4`} onSubmit={event => { event.preventDefault(); save.mutate(form); }}><h2 className="text-lg font-semibold">{form.revision ? "Edit follow-up" : "Add a follow-up"}</h2>
      <Problem text={problem} /><fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
        <Field label="Task"><Input required maxLength={150} aria-label="Task title" value={form.title} onChange={e => edit({ title: e.target.value })} /></Field>
        <Field label="Due date"><DateInput required aria-label="Task due date" value={form.due_date} onValueChange={v => edit({ due_date: v })} /></Field>
        <Field label="Responsible person"><Input required maxLength={80} aria-label="Task responsible person" value={form.responsible} onChange={e => edit({ responsible: e.target.value })} /></Field>
        <Field label="Status"><select aria-label="Task status" className={selectClass} value={form.status} onChange={e => edit({ status: e.target.value as Task["status"] })}><option>Open</option><option>Done</option></select></Field>
        <div className="sm:col-span-2"><Field label="Notes"><Textarea maxLength={1000} aria-label="Task notes" value={form.notes} onChange={e => edit({ notes: e.target.value })} /></Field></div>
        <div className="flex gap-3"><Button type="submit">{save.isPending ? "Saving…" : "Save follow-up"}</Button>{dirty && <Button type="button" variant="outline" onClick={() => { if (window.confirm("Discard this unsaved follow-up?")) { setForm(blankTask()); setDirty(false); setProblem(""); } }}>Cancel</Button>}</div>
      </fieldset><p className="text-sm text-slate-500">Owner tracking only. Naming a responsible person does not send a notification or grant account access. Completing a follow-up does not approve attendance or record a payment.</p>
    </form>
    <div className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Your follow-ups</h2><Button variant="outline" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide completed" : "Show completed"}</Button></div>
      {query.data?.tasks.filter(task => showDone || task.status === "Open").map(task => <article key={task.id} className={`${box} flex flex-wrap items-start justify-between gap-3`}><div className="min-w-0"><h3 className="font-semibold">{task.status === "Done" && <CheckCircle2 className="mr-2 inline size-4 text-green-700" />}{task.title}</h3><p className={`mt-1 text-sm ${task.status === "Open" && task.due_date < indiaToday() ? "text-red-700" : "text-slate-600"}`}>{task.responsible} · {task.due_date} · {task.status}</p><p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{task.notes}</p></div><Button disabled={save.isPending} variant="outline" onClick={() => { if (!dirty || window.confirm("Discard the current follow-up edits?")) { setForm(task); setDirty(false); setProblem(""); } }}>Review / update</Button></article>)}
    </div>
  </section>;
}

type ReviewRecord = { revision: number; notes: string; reviewed_by: string; updated_at: string };
type ReviewStep = { id: string; title: string; tab: string; detail: string; reviewed: boolean; record: ReviewRecord | null };
type ReviewData = { month: string; fingerprint: string; period_ended: boolean; completed: boolean; steps: ReviewStep[] };
export function MonthlyReview({ onNavigate, onPendingChange }: Navigation) {
  const [month, setMonth] = useState(previousMonth(indiaToday()));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const query = useQuery({ queryKey: ["workflows", "review", month], queryFn: () => apiGet<ReviewData>(`${ROOT}/month-review?month=${month}`) });
  const save = useMutation({ mutationFn: (step: ReviewStep) => apiPut(`${ROOT}/month-review/${month}/${step.id}`, { fingerprint: query.data!.fingerprint, notes: notes[step.id]?.trim(), revision: step.record?.revision ?? null }),
    onSuccess: (_, step) => { setNotes(old => { const next = { ...old }; delete next[step.id]; return next; }); setProblem(""); void query.refetch(); }, onError: error => setProblem(operationError(error)) });
  const dirty = Object.values(notes).some(Boolean);
  usePending(dirty, save.isPending, onPendingChange);
  return <section className="space-y-5" data-testid="monthly-review-panel">
    <Heading title="Monthly review" text="Work through attendance, payroll, billing and financial records in one checklist. Each confirmation is tied to the source records shown here."><CalendarCheck className="size-7 text-orange-700" /></Heading>
    <div className={`${box} flex flex-wrap items-end gap-4`}><Field label="Review month"><DateInput type="month" required aria-label="Review month" value={month} disabled={save.isPending} onValueChange={v => { if (!v) return; if (!dirty || window.confirm("Discard unsaved review notes before changing month?")) { setMonth(v); setNotes({}); setProblem(""); } }} /></Field><Button variant="outline" disabled={save.isPending || query.isFetching} onClick={() => void query.refetch()}>Refresh evidence</Button></div>
    <Problem text={problem} /><QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
    {query.data && !query.isError && <><div className={`${box} border-orange-200 bg-orange-50`}><p className="font-semibold">{monthLabel(month)} · {query.data.steps.filter(s => s.reviewed).length} of {query.data.steps.length} steps reviewed</p><p className="mt-2 text-sm">{query.data.completed ? "Month review completed for the current source records." : !query.data.period_ended ? "This month has not ended. You can review current records; the checklist cannot be completed yet." : "Review each area and record findings or any unresolved items."}</p><p className="mt-2 text-sm text-slate-600">This records your review; it does not lock the books, certify accuracy or settle balances. Changes to source records require a fresh review. Use the linked editors to resolve discrepancies.</p></div>
      {query.data.steps.map(step => <article key={step.id} className={`${box} space-y-3`}><div className="flex flex-wrap items-start justify-between gap-3"><h2 className="text-lg font-semibold">{step.title}</h2><span className={`rounded-full px-3 py-1 text-sm ${step.reviewed ? "bg-green-50 text-green-900" : "bg-orange-50 text-orange-900"}`}>{step.reviewed ? "Reviewed" : step.record ? "Records changed · review again" : "Needs review"}</span></div><p className="text-sm leading-relaxed text-slate-600">{step.detail}</p>
        {step.record && <p className="text-sm text-slate-500">Previous review by {step.record.reviewed_by}: {step.record.notes}</p>}
        <Field label="Review findings / unresolved items"><Textarea aria-label={`${step.title} notes`} maxLength={1000} disabled={save.isPending} value={notes[step.id] ?? ""} onChange={e => setNotes(old => ({ ...old, [step.id]: e.target.value }))} placeholder="Record what you checked and any outstanding differences." /></Field>
        <div className="flex flex-wrap gap-3">{step.id === "reports" ? <>
          <Button variant="outline" onClick={() => onNavigate("profit-loss")}>Open Profit &amp; Loss</Button>
          <Button variant="outline" onClick={() => onNavigate("balance-sheet")}>Open Balance Sheet</Button>
        </> : <Button variant="outline" onClick={() => onNavigate(step.tab)}>Open related records</Button>}<Button disabled={save.isPending || query.isFetching || (notes[step.id]?.trim().length ?? 0) < 5} onClick={() => save.mutate(step)}>Confirm reviewed</Button></div>
      </article>)}
    </>}
  </section>;
}

type QuoteLine = { description: string; unit: string; quantity: string; rate: string };
type QuoteForm = { company_id: string; title: string; status: string; quote_date: string; valid_until: string; contract_start: string | null; contract_end: string | null; payment_days: number; billing_mode: InvoiceBillingMode; lines: QuoteLine[]; service_percentage: string; esi_percentage: string; pf_percentage: string; cgst_percentage: string; sgst_percentage: string; terms: string; revision: number | null };
type Quote = QuoteForm & { id: string; number: string; company_name: string; updated_at: string; created_at: string };
const blankQuote = (): QuoteForm => ({ company_id: "", title: "Workforce services quotation", status: "Draft", quote_date: indiaToday(), valid_until: indiaToday(), contract_start: null, contract_end: null, payment_days: 30, billing_mode: "managed_services", lines: [{ description: "", unit: "Person / month", quantity: "1", rate: "" }], service_percentage: "0", esi_percentage: "0", pf_percentage: "0", cgst_percentage: "0", sgst_percentage: "0", terms: "", revision: null });
export function Quotations({ onInvoiceDraft, onPendingChange }: { onInvoiceDraft: (seed: InvoiceDraftSeed) => void; onPendingChange?: (state: Pending) => void }) {
  const [form, setForm] = useState(blankQuote);
  const [id, setId] = useState<string>(() => crypto.randomUUID());
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState("");
  const [month, setMonth] = useState(previousMonth(indiaToday()));
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies });
  const query = useQuery({ queryKey: ["workflows", "quotations"], queryFn: () => apiGet<Quote[]>(ROOT + "/quotations") });
  const reset = () => { setForm(blankQuote()); setId(crypto.randomUUID()); setDirty(false); setProblem(""); };
  const save = useMutation({ mutationFn: () => apiPut<Quote>(`${ROOT}/quotations/${id}`, form), onSuccess: data => { const { id: savedId, number: _n, company_name: _c, created_at: _a, updated_at: _b, ...input } = data; setId(savedId); setForm(input); setDirty(false); setProblem(""); void query.refetch(); }, onError: error => setProblem(operationError(error)) });
  const prepare = useMutation({ mutationFn: (quote: Quote) => apiGet<InvoiceDraftSeed>(`${ROOT}/quotations/${quote.id}/invoice-draft?month=${month}`), onSuccess: seed => { setProblem(""); onInvoiceDraft(seed); }, onError: error => setProblem(operationError(error)) });
  const busy = save.isPending || prepare.isPending;
  usePending(dirty, busy, onPendingChange);
  const edit = (change: Partial<QuoteForm>) => { setForm(old => ({ ...old, ...change, status: old.status === "Approved" && !("status" in change) ? "Draft" : change.status ?? old.status })); setDirty(true); };
  return <section className="space-y-5" data-testid="quotations-panel"><Heading title="Quotations & commercial terms" text="Record client pricing, service dates and payment terms. Approved terms can prepare an invoice for your review; no invoice is saved or message sent automatically."><Button disabled={busy} variant="outline" onClick={() => { if (!dirty || window.confirm("Discard unsaved quotation changes?")) reset(); }}><Plus className="size-4" />New quotation</Button></Heading>
    <form className={`${box} space-y-4`} onSubmit={event => { event.preventDefault(); if (form.status === "Approved" && !window.confirm("Record these quotation terms as approved for reuse? This records your decision only; it does not send an offer or prove client acceptance.")) return; save.mutate(); }}><Problem text={problem} />
      <fieldset disabled={busy} className="space-y-4"><div className="grid gap-4 sm:grid-cols-2"><Field label="Company"><select required aria-label="Quotation company" className={selectClass} value={form.company_id} onChange={e => edit({ company_id: e.target.value })}><option value="">Select company</option>{companies.data?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field label="Quotation title"><Input required maxLength={150} aria-label="Quotation title" value={form.title} onChange={e => edit({ title: e.target.value })} /></Field>
        <Field label="Issue date"><DateInput required aria-label="Quotation date" value={form.quote_date} onValueChange={v => edit({ quote_date: v })} /></Field><Field label="Valid until"><DateInput required aria-label="Quotation valid until" value={form.valid_until} min={form.quote_date} onValueChange={v => edit({ valid_until: v })} /></Field>
        <Field label="Service starts (optional)"><DateInput aria-label="Quotation service start" value={form.contract_start ?? ""} onValueChange={v => edit({ contract_start: v || null })} /></Field><Field label="Service ends (optional)"><DateInput aria-label="Quotation service end" value={form.contract_end ?? ""} min={form.contract_start ?? undefined} onValueChange={v => edit({ contract_end: v || null })} /></Field>
        <Field label="Payment due after invoice (days)"><Input required type="number" min={0} max={365} step={1} aria-label="Quotation payment days" value={form.payment_days} onChange={e => edit({ payment_days: Number(e.target.value) })} /></Field><Field label="Recorded status"><select aria-label="Quotation status" className={selectClass} value={form.status} onChange={e => edit({ status: e.target.value })}>{["Draft", "Sent", "Approved", "Declined"].map(s => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Billing model"><select aria-label="Quotation billing model" className={selectClass} value={form.billing_mode} onChange={e => edit({ billing_mode: e.target.value as InvoiceBillingMode })}><option value="managed_services">Managed services · wages and charges</option><option value="services_only">Services only · service charges</option></select></Field></div>
        <QueryStatus pending={companies.isPending} error={companies.error} retry={() => companies.refetch()} />
        <h2 className="text-lg font-semibold">Estimated quantities and agreed rates</h2>{form.lines.map((line, index) => <div key={index} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 xl:grid-cols-5"><div className="xl:col-span-2"><Field label="Role / service"><Input required maxLength={300} aria-label={`Quotation item ${index + 1} description`} value={line.description} onChange={e => edit({ lines: form.lines.map((r, i) => i === index ? { ...r, description: e.target.value } : r) })} /></Field></div><Field label="Unit"><select aria-label={`Quotation item ${index + 1} unit`} className={selectClass} value={line.unit} onChange={e => edit({ lines: form.lines.map((r, i) => i === index ? { ...r, unit: e.target.value } : r) })}>{["Person / month", "Person / day", "Hour", "Fixed amount"].map(u => <option key={u}>{u}</option>)}</select></Field><Field label="Quantity"><Input required type="number" step="0.01" min="0.01" max="1000000" aria-label={`Quotation item ${index + 1} quantity`} value={line.quantity} onChange={e => edit({ lines: form.lines.map((r, i) => i === index ? { ...r, quantity: e.target.value } : r) })} /></Field><Field label="Rate (₹)"><Input required type="number" step="0.01" min="0.01" max="1000000000" aria-label={`Quotation item ${index + 1} rate`} value={line.rate} onChange={e => edit({ lines: form.lines.map((r, i) => i === index ? { ...r, rate: e.target.value } : r) })} /></Field>{form.lines.length > 1 && <Button type="button" variant="outline" onClick={() => edit({ lines: form.lines.filter((_, i) => i !== index) })}>Remove item {index + 1}</Button>}</div>)}
        <Button type="button" variant="outline" disabled={form.lines.length >= 30} onClick={() => edit({ lines: [...form.lines, { description: "", unit: "Person / month", quantity: "1", rate: "" }] })}>Add pricing item</Button>
        <div className="grid gap-3 sm:grid-cols-3">{([["service_percentage", "Service charge (%)"], ["esi_percentage", "ESI charge (%)"], ["pf_percentage", "PF charge (%)"], ["cgst_percentage", "CGST (%)"], ["sgst_percentage", "SGST (%)"]] as const).map(([key, label]) => <Field key={key} label={label}><Input required type="number" min={0} max={100} step="0.01" aria-label={`Quotation ${label}`} value={form[key]} onChange={e => edit({ [key]: e.target.value })} /></Field>)}</div>
        <p className="text-sm text-slate-500">Enter the rates and charge basis agreed with the client. Services-only billing uses the line amounts as a service-charge reference and excludes wage reimbursement, ESI and PF from the receivable. Editing approved pricing returns it to Draft.</p>
        <Field label="Commercial terms / approval reference"><Textarea maxLength={1000} aria-label="Quotation terms" value={form.terms} onChange={e => edit({ terms: e.target.value })} placeholder="Billing basis, partial periods, approval reference and other agreed terms." /></Field>
        <Button type="submit" disabled={companies.isError || companies.isPending}>{save.isPending ? "Saving…" : "Save quotation"}</Button>
      </fieldset><p className="text-sm text-slate-500">“Sent” and “Approved” record actions handled outside the website. Attach signed agreements through Documents & Reminders. This screen does not create a signed contract.</p>
    </form>
    <div className={`${box} space-y-3`}><h2 className="text-lg font-semibold">Saved quotations</h2><Field label="Service month for invoice draft"><DateInput required type="month" aria-label="Quotation invoice service month" value={month} disabled={busy} onValueChange={v => { if (v) setMonth(v); }} /></Field><QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
      {query.data?.map(q => <article key={q.id} className="space-y-3 rounded-lg border border-slate-200 p-4"><h3 className="font-semibold">{q.company_name} · {q.title}</h3><p className="break-all text-sm text-slate-500">{q.number}</p><p className="text-sm">{q.status} · Valid until {q.valid_until} · {q.lines.length} pricing items</p><p className="text-sm text-slate-600">{q.lines.map(l => `${l.description}: ${l.quantity} × ${rupees(l.rate)} / ${l.unit}`).join("; ")}</p><div className="flex flex-wrap gap-3"><Button variant="outline" disabled={busy} onClick={() => { if (!dirty || window.confirm("Discard unsaved quotation changes?")) { const { id: nextId, number: _n, company_name: _c, created_at: _a, updated_at: _b, ...input } = q; setId(nextId); setForm(input); setDirty(false); setProblem(""); } }}>Review / edit</Button><a className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold" href={`/api${ROOT}/quotations/${q.id}/download/pdf`} target="_blank" rel="noopener noreferrer"><FileText className="size-4" />Download quotation</a><Button disabled={busy || q.status !== "Approved" || q.valid_until < indiaToday()} onClick={() => { if ((!dirty || window.confirm("Discard unsaved quotation changes before opening the invoice draft?"))) { setDirty(false); prepare.mutate(q); } }}>Prepare invoice draft</Button></div></article>)}
      {query.data?.length === 0 && <p className="text-sm text-slate-500">No quotations saved yet.</p>}
    </div>
  </section>;
}
