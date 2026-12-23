import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { indiaToday, rupees } from "@/lib/finance";
import { OPS } from "@/lib/operations";

const questions = [
  ["How many workers are absent today?", "attendance"],
  ["Which client payments are pending?", "invoices"],
  ["How much salary is due?", "salary-payments"],
  ["Which documents are expiring?", "documents"],
  ["Which vacancies are open?", "jobs"],
  ["Which company has the highest profit?", "company-profitability"],
  ["What needs follow-up today?", "daily-work"],
] as const;
type Snapshot = { date: string; month: string; absent: number; unmarked: number; outstanding: string; overdue: string;
  salary_balance: string; expiring_documents: number; reminders: {date:string; title:string; tab:string}[] };

async function answer(index: number) {
  const month = indiaToday().slice(0, 7);
  if (index === 4) {
    const jobs = await apiGet<{title:string;location:string;openings:number}[]>("/jobs");
    return jobs.length ? jobs.map(j => `${j.title} · ${j.location} · ${j.openings} openings`) : ["No published openings."];
  }
  if (index === 5) {
    const report = await apiGet<{items:{company_name:string;company_id:string|null;profit:string}[];missing_payroll_companies:number}>(OPS + "/profitability?month=" + month);
    const ranked = report.items.filter(r => r.company_id).sort((a,b) => Number(b.profit) - Number(a.profit));
    return [ranked.length ? `${month} · Highest reported result · ${ranked[0].company_name} · ${rupees(ranked[0].profit)}` : "No company results available.",
      ...(report.missing_payroll_companies ? ["Some payroll registers are missing. Results may change."] : [])];
  }
  if (index === 1) {
    const report = await apiGet<{items:{company_name:string;unpaid:string}[]}>(OPS + "/profitability?month=" + month);
    const balances = report.items.filter(r => Number(r.unpaid) > 0);
    const overview = await apiGet<Snapshot>(OPS + "/overview");
    return [`All months · ${rupees(overview.outstanding)} outstanding · ${rupees(overview.overdue)} overdue`,
      ...balances.map(r => `${month} · ${r.company_name} · ${rupees(r.unpaid)}`)];
  }
  const s = await apiGet<Snapshot>(OPS + "/overview");
  if (index === 0) return [`${s.date} · ${s.absent} marked absent · ${s.unmarked} unmarked. Open attendance for names.`];
  if (index === 2) return [`${s.month} · ${rupees(s.salary_balance)} outstanding on saved agency payroll.`];
  const reminders = s.reminders.filter(r => index === 3 ? r.tab === "documents" && r.date >= s.date : r.date <= s.date);
  return [index === 3 ? `${s.expiring_documents} expiring or expired. Upcoming document reminders below.` :
    `${reminders.length} reminders due or overdue. Open today’s work for manual tasks.`, ...reminders.map(r => r.date + " · " + r.title)];
}

export default function BusinessAnswers({navigate}:{navigate:(tab:string)=>void}) {
  const [selected, setSelected] = useState(-1);
  const query = useQuery({queryKey:["arna-answer",selected],enabled:selected >= 0,queryFn:()=>answer(selected),gcTime:0,retry:false});
  return <details className="rounded-lg border bg-white p-3 text-sm text-slate-900">
    <summary className="cursor-pointer font-semibold">Ask about the business</summary>
    <div className="mt-2 grid gap-1">{questions.map(([label],i) =>
      <button key={label} type="button" className="rounded p-2 text-left hover:bg-slate-100 aria-pressed:bg-orange-50"
        aria-pressed={selected === i} onClick={() => selected === i ? void query.refetch() : setSelected(i)}>{label}</button>)}</div>
    {selected >= 0 && <div role="status" className="mt-3 rounded bg-slate-50 p-3">
      {query.isFetching ? "Checking records…" : query.isError ? "Could not load records. Select the question to retry." :
        <ul className="max-h-52 space-y-2 overflow-auto">{query.data?.map((text,i) => <li key={i}>{text}</li>)}</ul>}
      <button type="button" className="mt-2 font-semibold underline" onClick={()=>navigate(questions[selected][1])}>Open related section</button>
    </div>}
  </details>;
}
