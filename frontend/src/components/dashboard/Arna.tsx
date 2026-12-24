import BusinessAnswers from "./BusinessAnswers";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bot, CalendarDays, ClipboardCheck, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Field, QueryStatus } from "@/components/operations/Common";
import Attendance from "@/components/operations/Attendance";
import Payroll from "@/components/site/Payroll";
import { apiGet } from "@/lib/api";
import { indiaToday, monthLabel, rupees } from "@/lib/finance";
import { monthDates } from "@/lib/attendanceWorkspace";
import { getCompanies, OPS, selectClass, type AttendanceSummary } from "@/lib/operations";
import type { PayrollDraft } from "@/lib/payroll";

type Pending = { dirty: boolean; busy: boolean };
const tasks = [
  { id: "attendance", title: "Record leave & attendance", text: "Catch up on several days, enter leave and review the month before saving.", icon: CalendarDays },
  { id: "payroll", title: "Prepare payroll", text: "Import approved attendance, review pay and confirm before saving.", icon: WalletCards },
  { id: "summary", title: "Check this month", text: "See approved days, drafts awaiting approval and saved payroll totals.", icon: ClipboardCheck },
] as const;
type Task = typeof tasks[number]["id"];

/** Guided workflows use the same authenticated routes and calculations as the main editors. */
export default function Arna({ onPendingChange, chat = false, onWorkspaceChange, onNavigate }: { onPendingChange?: (state: Pending) => void; chat?: boolean; onWorkspaceChange?: (started: boolean) => void; onNavigate?: (tab: string) => void }) {
  const [task, setTask] = useState<Task | null>(null);
  const [company, setCompany] = useState("");
  const [month, setMonth] = useState(indiaToday().slice(0, 7));
  const [started, setStarted] = useState(false);
  const [pending, setPending] = useState<Pending>({ dirty: false, busy: false });
  const listener = useRef(onPendingChange);
  listener.current = onPendingChange;
  const workspace = useRef<HTMLDivElement>(null);
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies });
  useEffect(() => () => listener.current?.({ dirty: false, busy: false }), []);
  useEffect(() => { if (task) workspace.current?.focus({ preventScroll: true }); }, [task, started]);
  useEffect(() => { onWorkspaceChange?.(started); }, [started, onWorkspaceChange]);
  const reportPending = useCallback((value: Pending) => { setPending(value); listener.current?.(value); }, []);
  const canLeave = () => !pending.busy && (!pending.dirty || window.confirm("Discard unsaved changes before changing Arna's task?"));
  const changeTask = (next: Task | null) => {
    if (!canLeave()) return;
    reportPending({ dirty: false, busy: false }); setTask(next); setStarted(false);
  };
  const currentTask = tasks.find(item => item.id === task);
  return <section className="space-y-5" aria-label="Arna admin assistant" data-testid="arna-panel">
    {chat ? <div className="max-w-[95%] rounded-2xl rounded-bl-sm border border-slate-200 bg-white px-4 py-3 text-sm leading-relaxed text-slate-700 shadow-sm">
      <p>Hi! I’m Arna, your admin assistant. What would you like to do today?</p>
      <p className="mt-2 text-slate-500">Choose a task below. I’ll guide you through it, and you review before saving.</p>
    </div> : <div className="overflow-hidden rounded-2xl border border-slate-200 bg-[#0F2444] p-6 text-white sm:p-8">
      <div className="flex items-center gap-4"><span className="flex size-14 shrink-0 items-center justify-center rounded-2xl bg-orange-600 shadow-lg"><Bot className="size-8" aria-hidden="true" /></span><div><p className="text-xs font-semibold uppercase tracking-widest text-orange-200">Your admin assistant</p><h1 className="mt-1 text-3xl font-bold">Arna</h1></div></div>
      <p className="mt-5 max-w-2xl text-sm leading-relaxed text-slate-200">Hello! Choose a task and I’ll guide you through it, one step at a time. You review attendance and calculated payroll before confirming changes.</p>
      <p className="mt-4 inline-flex rounded-full border border-slate-500 bg-white/10 px-3 py-1 text-xs">Guided mode · No AI API required</p>
    </div>}
    {!task && onNavigate && <BusinessAnswers navigate={onNavigate} />}
    {!task && onNavigate && <div className="flex flex-wrap gap-2" aria-label="Arna business workflows">
      {[["daily-work", "Today’s work"], ["monthly-review", "Review a month"], ["quotations", "Quotations & terms"], ["cash-planning", "Cash planning"], ["employee-services", "Employee services"]].map(([tab, label]) => <Button key={tab} variant="outline" onClick={() => onNavigate(tab)}>{label}</Button>)}
    </div>}
    {!task ? <div className={chat ? "grid gap-3" : "grid gap-4 md:grid-cols-3"} aria-label="Arna tasks">
      {tasks.map(({ id, title, text, icon: Icon }) => <button key={id} type="button" onClick={() => changeTask(id)} className="group rounded-xl border border-slate-200 bg-white p-4 text-left text-[#0F2444] shadow-sm transition hover:border-orange-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600">
        <Icon className="size-6 text-orange-700" aria-hidden="true" /><h2 className="mt-2 text-base font-semibold">{title}</h2><p className="mt-2 text-sm leading-relaxed text-slate-600">{text}</p><span className="mt-3 inline-flex text-sm font-semibold text-orange-700">Get started</span>
      </button>)}
    </div> : <div ref={workspace} tabIndex={-1} className="space-y-5 outline-none">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold text-[#0F2444]">{currentTask?.title}</h2><Button type="button" variant="outline" disabled={pending.busy} onClick={() => changeTask(null)}><ArrowLeft className="size-4" />Change task</Button></div>
      {!started ? <form className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" onSubmit={event => { event.preventDefault(); if (company && monthDates(month).length && companies.data?.some(item => item.id === company)) setStarted(true); }}>
        <p className="text-sm text-slate-600">First, choose the company and month. Nothing is saved when you open a task.</p>
        <div className="grid gap-4 sm:grid-cols-2"><Field label="Company"><select required aria-label="Arna company" value={company} className={selectClass} onChange={event => setCompany(event.target.value)}><option value="">Select company</option>{companies.data?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></Field><Field label="Month"><DateInput required type="month" aria-label="Arna month" value={month} onValueChange={setMonth} /></Field></div>
        <QueryStatus pending={companies.isPending} error={companies.error} retry={() => companies.refetch()} />
        {companies.data?.length === 0 && <p className="text-sm text-slate-600">Add a company in Company Workforce to get started.</p>}
        <Button type="submit" disabled={!company || !monthDates(month).length || companies.isError || companies.isPending}>Open task</Button>
      </form> : <>
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-950">
          <p className="font-semibold">{companies.data?.find(item => item.id === company)?.name} · {monthLabel(month)}</p>
          <p className="mt-2 leading-relaxed">{task === "attendance" ? "Select the dates you need. Apply leave first, then prepare remaining unmarked staff as present. Review the sheet and choose Save & approve for payroll when everything is correct." : task === "payroll" ? "Click Import payroll-ready attendance. Review the covered dates, salary rates, deductions and totals, then Save payroll. Saving updates Expenses and Profit & Loss; it does not transfer money." : "This is a read-only summary of saved records. Draft attendance is excluded from payroll until approved. Saved payroll must be re-imported and saved after attendance corrections."}</p>
          <Button type="button" variant="link" className="mt-2 h-auto px-0 text-orange-900" disabled={pending.busy} onClick={() => { if (canLeave()) { reportPending({ dirty: false, busy: false }); setStarted(false); } }}>Change company or month</Button>
        </div>
        {task === "attendance" && <Attendance initialCompanyId={company} initialMonth={month} guided onPendingChange={reportPending} />}
        {task === "payroll" && <Payroll initialCompanyId={company} initialMonth={month} guided onPendingChange={reportPending} />}
        {task === "summary" && <MonthSummary company={company} month={month} />}
        <div className="flex flex-wrap gap-3">{task !== "attendance" && <Button variant="outline" disabled={pending.busy} onClick={() => { if (canLeave()) { reportPending({ dirty: false, busy: false }); setTask("attendance"); } }}>Review attendance</Button>}{task === "attendance" && <Button variant="outline" disabled={pending.busy} onClick={() => { if (canLeave()) { reportPending({ dirty: false, busy: false }); setTask("payroll"); } }}>Continue to payroll</Button>}</div>
      </>}
    </div>}
    <p className="text-xs leading-relaxed text-slate-500">Arna follows guided steps rather than free-form AI conversations. Your records stay within your website’s existing services. Available to the owner account.</p>
  </section>;
}

function MonthSummary({ company, month }: { company: string; month: string }) {
  const attendance = useQuery({ queryKey: ["ops", "arna-summary", company, month], queryFn: () => apiGet<AttendanceSummary>(`${OPS}/attendance-summary?company_id=${encodeURIComponent(company)}&month=${month}`) });
  const payroll = useQuery({ queryKey: ["payroll-draft", company, month], queryFn: () => apiGet<PayrollDraft>(`/admin/payroll/draft?company_id=${encodeURIComponent(company)}&month=${month}`) });
  const saved = payroll.data?.payroll;
  const linked = saved?.attendance_refs;
  const currentRefs = attendance.data && Object.fromEntries(attendance.data.sheets.map(day => [day.id, day.revision]));
  const stale = linked && Object.keys(linked).length > 0 && currentRefs && (Object.keys(linked).length !== Object.keys(currentRefs).length || Object.entries(linked).some(([id, revision]) => currentRefs[id] !== revision));
  return <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5" aria-label="Arna monthly summary">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Saved month summary</h3><Button variant="outline" disabled={attendance.isFetching || payroll.isFetching} onClick={() => { void attendance.refetch(); void payroll.refetch(); }}>Refresh summary</Button></div>
    <QueryStatus pending={attendance.isPending || payroll.isPending} error={attendance.error || payroll.error} retry={() => { void attendance.refetch(); void payroll.refetch(); }} />
    {attendance.data && !attendance.isError && <>
      <div className="grid gap-3 sm:grid-cols-3"><Stat label="Approved attendance days" value={String(attendance.data.approved_days)} /><Stat label="Draft days awaiting approval" value={String(attendance.data.draft_days ?? 0)} /><Stat label="Employees in approved attendance" value={String(attendance.data.lines.length)} /></div>
      {!!attendance.data.draft_days && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{attendance.data.draft_days} saved days are still drafts. Review and approve them before importing payroll.</p>}
      {stale && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Approved attendance has changed since payroll was linked. Re-import attendance, review and save payroll again.</p>}
      {saved && !stale && !Object.keys(linked ?? {}).length && <p className="text-sm text-slate-600">Saved payroll uses manual attendance. Import approved attendance to link it to the tracker.</p>}
      <details className="rounded-lg border border-slate-200 p-3 text-sm"><summary className="cursor-pointer font-medium">Review approved attendance totals</summary><p className="mt-2 text-xs text-slate-500">Payable days include paid leave, holidays and weekly offs. Payroll applies each employee’s saved calculation rules.</p><div className="mt-3 overflow-x-auto"><table className="w-full text-left"><thead><tr><th className="p-2">Employee</th><th className="p-2">Payable days</th><th className="p-2">Overtime hours</th></tr></thead><tbody>{attendance.data.lines.map(line => <tr key={line.assignment_id} className="border-t"><th className="p-2 font-medium">{line.full_name}</th><td className="p-2">{line.worked_days}</td><td className="p-2">{line.overtime_hours}</td></tr>)}</tbody></table>{!attendance.data.lines.length && <p className="py-3 text-slate-600">No approved attendance for this month.</p>}</div></details>
    </>}
    {payroll.data && !payroll.isError && (saved ? <div><p className="mb-3 text-sm font-medium">Saved payroll · {saved.totals.employee_count} employees</p><div className="grid gap-3 sm:grid-cols-2"><Stat label="Gross wages" value={rupees(saved.totals.gross_wages)} /><Stat label="Net payroll payable" value={rupees(saved.totals.payable)} /></div><p className="mt-3 text-xs text-slate-500">Net payroll payable is the register total before recorded salary payments. Check Salary Payments for the remaining balance.</p></div> : <p className="text-sm text-slate-600">No payroll has been saved for this company and month.</p>)}
  </div>;
}
function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl bg-slate-50 p-4"><p className="text-xs text-slate-600">{label}</p><p className="mt-2 text-2xl font-semibold text-[#0F2444]">{value}</p></div>;
}
