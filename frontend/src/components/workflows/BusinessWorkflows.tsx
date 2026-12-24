import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, CheckCircle2, ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { Field, Heading, Problem, QueryStatus } from "@/components/operations/Common";
import { apiGet, apiPut } from "@/lib/api";
import { operationError, selectClass } from "@/lib/operations";
import { indiaToday, monthLabel, previousMonth, rupees } from "@/lib/finance";

const ROOT = "/admin/workflows";
export type Pending = { dirty: boolean; busy: boolean };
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

function downloadDaily(data: DailyData) {
  const open = data.tasks.filter(task=>task.status==="Open");
  const lines = ["BWS daily management report · "+data.date, "Confidential · for internal review",
    "", "Live actions ("+data.generated.length+")",
    ...data.generated.map(item=>[item.date,item.title,item.detail].join(" · ")),
    "", "Open tasks ("+open.length+")",
    ...open.map(task=>[task.due_date,task.title,task.responsible].join(" · "))];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([lines.join("\n")],{type:"text/plain;charset=utf-8"}));
  link.download = "BWS-daily-"+data.date+".txt";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}

type Snapshot = {date:string;captured_at:string;deployed_workers:number;unmarked:number;shortages:number;missing_documents:number;outstanding:string;overdue:string;salary_balance:string};
function MorningReports(){
  const [open,setOpen]=useState(false);
  const report=useQuery({queryKey:["morning-reports"],enabled:open,
    queryFn:()=>apiGet<Snapshot[]>(ROOT+"/morning-reports")});
  return <details className={box} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Daily snapshots · last 31 reports</summary>
    <p className="my-2 text-sm">First available check from 8 AM India time. Figures reflect capture time. Review current balances before following up.</p>
    {report.isError && <p role="alert">Snapshots could not load.</p>}
    {report.data?.length===0 && <p>Waiting for the first snapshot.</p>}
    {report.data?.map(row=><article key={row.date} className="border-t py-3 text-sm">
      <strong>{new Date(row.captured_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST</strong>
      <p>{row.deployed_workers} deployed · {row.unmarked} unmarked · {row.shortages} short · {row.missing_documents} missing documents</p>
      <p>Outstanding {rupees(row.outstanding)} · Overdue {rupees(row.overdue)} · Salary due {rupees(row.salary_balance)}</p>
    </article>)}
  </details>;
}

function DueReminder({id}:{id:string}){
  const draft=useMutation({mutationFn:()=>apiGet<{text:string}>("/admin/cash-planning/reminder-draft/"+encodeURIComponent(id))});
  return <div className="mt-2">
    <Button disabled={draft.isPending} variant="outline" onClick={()=>draft.mutate()}>Check balance and draft reminder</Button>
    {draft.isError && <p role="alert">Check this invoice and its remaining balance.</p>}
    {draft.isSuccess && <><p>Review the amount and recipient before sharing. Nothing sent.</p>
      <Textarea aria-label="Payment reminder" readOnly rows={7} value={draft.data.text} onFocus={e=>e.target.select()}/></>}
  </div>;
}

function downloadContributions(month:string, values:Record<string,string>){
  const rows=["BWS monthly review · "+month,"Internal worksheet · INR","Agency payroll excludes client payroll. Verify invoice filing dates, tax credits and rates separately.","",
    ...Object.entries(values).map(([name,value])=>name.replaceAll("_"," ")+"  "+value)];
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([rows.join("\n")],{type:"text/plain;charset=utf-8"}));
  link.download="BWS-contributions-"+month+".txt";
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}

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
    <MorningReports/>
    {query.data && !query.isError && <Button variant="outline" disabled={query.isFetching}
      onClick={()=>query.data && downloadDaily(query.data)}>Download daily report · {query.data.date}</Button>}
    {query.data && !query.isError && <div className="grid gap-3 md:grid-cols-2" aria-label="Live business actions">
      {query.data.generated.map(item => <article key={item.id} className={box}><div className="flex items-start gap-3"><ClipboardList className="mt-1 size-5 shrink-0 text-orange-700" aria-hidden="true" /><div className="min-w-0"><h2 className="font-semibold">{item.title}</h2><p className="mt-1 text-sm text-slate-600">{item.detail}</p>{!morningActions[item.id] && <p className="mt-1 text-sm text-slate-500">Due / event date: {item.date}</p>}<Button variant="outline" className="mt-3" onClick={() => onNavigate(item.tab, item.id)}>{morningActions[item.id] ?? (item.detail === "Client payment" ? "Open invoice" : "Open related records")}</Button>{item.id.startsWith("Client payment:") && <DueReminder id={item.id.slice("Client payment:".length)}/>}</div></div></article>)}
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
type ReviewData = { register_checks?:{checked:number;exceptions:number}; closed?:boolean; contributions?:Record<string,string>; month: string; fingerprint: string; period_ended: boolean; completed: boolean; steps: ReviewStep[] };
export function MonthlyReview({ onNavigate, onPendingChange }: Navigation) {
  const [month, setMonth] = useState(previousMonth(indiaToday()));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const query = useQuery({ queryKey: ["workflows", "review", month], queryFn: () => apiGet<ReviewData>(`${ROOT}/month-review?month=${month}`) });
  const close=useMutation({mutationFn:(review:ReviewData)=>apiPut(ROOT+"/financial-close?"+new URLSearchParams({month:review.month,lock:String(!review.closed),fingerprint:review.fingerprint}),{}),
    onSuccess:()=>{setProblem("");void query.refetch()},onError:e=>setProblem(operationError(e))});
  const save = useMutation({ mutationFn: (step: ReviewStep) => apiPut(`${ROOT}/month-review/${month}/${step.id}`, { fingerprint: query.data!.fingerprint, notes: notes[step.id]?.trim(), revision: step.record?.revision ?? null }),
    onSuccess: (_, step) => { setNotes(old => { const next = { ...old }; delete next[step.id]; return next; }); setProblem(""); void query.refetch(); }, onError: error => setProblem(operationError(error)) });
  const dirty = Object.values(notes).some(Boolean);
  usePending(dirty, save.isPending, onPendingChange);
  return <section className="space-y-5" data-testid="monthly-review-panel">
    <Heading title="Monthly review" text="Work through attendance, payroll, billing and financial records in one checklist. Each confirmation is tied to the source records shown here."><CalendarCheck className="size-7 text-orange-700" /></Heading>
    <div className={`${box} flex flex-wrap items-end gap-4`}><Field label="Review month"><DateInput type="month" required aria-label="Review month" value={month} disabled={save.isPending} onValueChange={v => { if (!v) return; if (!dirty || window.confirm("Discard unsaved review notes before changing month?")) { setMonth(v); setNotes({}); setProblem(""); } }} /></Field><Button variant="outline" disabled={save.isPending || query.isFetching} onClick={() => void query.refetch()}>Refresh evidence</Button></div>
    <Problem text={problem} /><QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
    {query.data && !query.isError && <><div className={`${box} border-orange-200 bg-orange-50`}><p className="font-semibold">{monthLabel(month)} · {query.data.steps.filter(s => s.reviewed).length} of {query.data.steps.length} steps reviewed</p><p className="mt-2 text-sm">{query.data.completed ? "Month review completed for the current source records." : !query.data.period_ended ? "This month has not ended. You can review current records; the checklist cannot be completed yet." : "Review each area and record findings or any unresolved items."}</p><p className="mt-2 text-sm text-slate-600">This records your review; it does not lock the books, certify accuracy or settle balances. Changes to source records require a fresh review. Use the linked editors to resolve discrepancies.</p></div>
      {query.data.contributions && <section className={box+" space-y-4"}>
        <h2 className="font-semibold">Agency payroll and service-month tax summary</h2>
        {query.data.register_checks && <p role="status">Register checks including client payroll · {query.data.register_checks.checked} reviewed, {query.data.register_checks.exceptions} with missing data or mismatched totals. Compare wages, employee deductions, employer contributions and net pay with the saved lines before closing.</p>}
        <p className="text-sm text-slate-600">Saved registers and dated service months only. Verify rates, eligibility, credits and filing periods with your accountant before filing.</p>
        <dl className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">{Object.entries(query.data.contributions).map(([key,value])=><div key={key} className="rounded-lg bg-slate-50 p-3"><dt className="text-xs uppercase">{key.replaceAll("_"," ")}</dt><dd className="font-semibold">{rupees(value)}</dd></div>)}</dl>
        <Button variant="outline" onClick={()=>query.data?.contributions && downloadContributions(query.data.month,query.data.contributions)}>Download accountant worksheet</Button>
        <p>Payroll, invoice and expense records · {query.data.closed?"Closed":"Open"}</p>
        <p className="text-sm">Close an ended month after review to prevent editing these records. Receipts and payments can still be recorded. Close bank and attendance separately.</p>
        <Button disabled={close.isPending||query.isFetching||dirty||(!query.data.completed&&!query.data.closed)} onClick={()=>{const r=query.data!;if(confirm((r.closed?"Reopen ":"Close ")+monthLabel(r.month)+" for edits?"))close.mutate(r);}}>{query.data.closed?"Reopen financial records":"Close financial records"}</Button>
      </section>}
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
