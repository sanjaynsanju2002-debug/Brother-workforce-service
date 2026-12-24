import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { apiGet } from "@/lib/api";
import { formatIndianDate } from "@/lib/calendarDate";
import { monthLabel, rupees } from "@/lib/finance";
import { OPS } from "@/lib/operations";
import { QueryStatus } from "./Common";
import { box } from "@/lib/operations";

type Reminder = { id: string; kind: string; title: string; date: string; tab: string };
type Data = { open_invoices?: {client:string; number:string; balance:string; due:string|null}[]; date: string; month: string; deployed_workers: number; deployments: number; available_workers: number; absent: number; leave: number; half_days: number; unmarked: number; draft_sheets: number; missing_documents: number; expiring_documents: number; shortages: number; receipts_month: string; outstanding: string; overdue: string; salary_payable: string; salary_paid: string; salary_balance: string; salary_excess?: string; salary_unallocated?: string; reminders: Reminder[] };
export default function BusinessOverview({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const query = useQuery({ queryKey: ["ops", "overview"], queryFn: () => apiGet<Data>(`${OPS}/overview`), refetchInterval: 60_000 });
  const [all, setAll] = useState(false); const d = query.data;
  const [windowFilter,setWindowFilter] = useState("All");
  const [term,setTerm] = useState("");
  const reminders = (d?.reminders || []).filter(r=>
    (windowFilter==="All" || (windowFilter==="Overdue" ? r.date < d!.date : windowFilter==="Today" ? r.date===d!.date : r.date>d!.date))
    && (r.title+" "+r.kind).toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()));
  const invoices=d?.open_invoices||[];
  return <section className="mb-7 space-y-5" data-testid="business-overview"><QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />{d && <>
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Your business today</h2><p className="mt-1 text-xs text-slate-500">{formatIndianDate(d.date)} · India time · Financial month {monthLabel(d.month)}</p></div><Button variant="outline" size="sm" onClick={() => query.refetch()}>Refresh figures</Button></div>
    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-900 p-3 text-white md:grid-cols-4">
      {[
        ["Draft sheets",d.draft_sheets,"attendance"],
        ["Past due dates",d.reminders.filter(r=>r.date<d.date).length,"reminders"],
        ["Overdue invoices",invoices.filter(i=>i.due && i.due<d.date).length,"cash-planning"],
        ["Due today",d.reminders.filter(r=>r.date===d.date).length,"reminders"]
      ].map(([label,count,tab])=><button key={label} className="rounded-lg p-3 text-left hover:bg-slate-700" onClick={()=>{
        if(tab!=="reminders")return onNavigate(String(tab));
        setTerm("");setAll(false);setWindowFilter(label==="Due today"?"Today":"Overdue");
        document.getElementById("due-items")?.scrollIntoView({block:"center"});
      }}><span className="block text-xs text-slate-200">{label}</span><strong className="text-xl">{count}</strong></button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{[
      { label: "Deployed / available people", value: `${d.deployed_workers} / ${d.available_workers}`, note: `${d.deployments} active company deployments`, tab: "workforce" },
      { label: "Unmarked attendance", value: String(d.unmarked), note: `${d.absent} absent · ${d.leave} on leave · ${d.half_days} half days`, tab: "attendance" },
      { label: "Workers needed", value: String(d.shortages), note: "Open staffing targets minus active deployments", tab: "requirements" },
      { label: "Client receipts this month", value: rupees(d.receipts_month), note: "Itemised receipts by payment date; earlier Paid statuses have no date", tab: "invoices" },
      { label: "Client balance / overdue", value: rupees(d.outstanding), note: `${rupees(d.overdue)} past invoice due date · all service months`, tab: "invoices" },
      { label: "Salary balance this month", value: rupees(d.salary_balance), note: `${rupees(d.salary_paid)} paid / ${rupees(d.salary_payable)} net payable · agency payroll`, tab: "salary-payments" },
    ].map((m) => <button type="button" key={m.label} onClick={() => onNavigate(m.tab)} className="min-w-0 rounded-xl border bg-white p-4 text-left transition-colors hover:border-orange-300 focus-visible:outline-2 focus-visible:outline-orange-600"><p className="text-xs text-slate-500">{m.label}</p><p className="mt-2 break-words text-xl font-semibold text-[#0F2444]">{m.value}</p><p className="mt-2 text-xs leading-relaxed text-slate-500">{m.note}</p></button>)}</div>
    {(Number(d.salary_excess) > 0 || Number(d.salary_unallocated) > 0) &&
      <button type="button" onClick={() => onNavigate("salary-payments")} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-left text-sm text-amber-950">
        Review before paying · {rupees(d.salary_excess || "0")} overpaid · {rupees(d.salary_unallocated || "0")} unlinked
      </button>}
    {(d.missing_documents > 0 || d.expiring_documents > 0) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-orange-200 bg-orange-50 p-4 text-sm text-orange-900"><p>{d.missing_documents} missing documents · {d.expiring_documents} expired or expiring within 30 days.</p><Button size="sm" variant="outline" onClick={() => onNavigate("documents")}>Review documents</Button></div>}
    {!!invoices.length && <details className={box}>
      <summary className="cursor-pointer font-semibold">Outstanding invoices ({invoices.length})</summary>
      {invoices.map((inv,i)=><button key={i} onClick={()=>onNavigate("invoices")} className="flex w-full flex-wrap justify-between gap-2 border-b py-3 text-left text-sm">
        <span>{inv.client} · {inv.number}</span>
        <span className={inv.due && inv.due<d.date?"text-red-700":""}>{inv.due?formatIndianDate(inv.due):"No due date"} · {rupees(inv.balance)}</span>
      </button>)}
      <Button className="mt-4" variant="outline" onClick={()=>onNavigate("cash-planning")}>Review ageing and cash needs</Button>
    </details>}
    <div id="due-items" className={box+" space-y-4"}>
      <h3 className="font-semibold">Follow-ups &amp; document dates ({reminders.length})</h3>
      <div className="flex flex-wrap gap-2">
        {["All","Overdue","Today","Upcoming"].map(label=><Button key={label} size="sm" variant={windowFilter===label?"default":"outline"} aria-pressed={windowFilter===label} onClick={()=>{setWindowFilter(label);setAll(false);}}>{label}</Button>)}
        <input aria-label="Search follow-ups" type="search" placeholder="Search name or task" className="min-w-0 flex-1 rounded-md border px-3 py-2 text-sm" value={term} onChange={e=>{setTerm(e.target.value);setAll(false);}}/>
      </div>
      {!reminders.length && <p role="status" className="text-sm text-slate-600">No matching follow-ups or document dates.</p>}
      {(all?reminders:reminders.slice(0,8)).map(r=><button key={r.tab+r.id} className="flex w-full flex-wrap justify-between gap-2 border-b pb-3 text-left text-sm" onClick={()=>onNavigate(r.tab)}>
        <span><span className="block text-xs text-slate-500">{r.kind}</span>{r.title}</span>
        <span className={r.date<d.date?"text-red-700":""}>{formatIndianDate(r.date)}</span>
      </button>)}
      {reminders.length>8 && <Button variant="outline" onClick={()=>setAll(!all)}>{all?"Show fewer":"Show all "+reminders.length}</Button>}
    </div>
  </>}</section>;
}
