import type { Cycle } from "./MonthSummary";
import Directory from "./Directory";
import { useState } from "react";
import { adminGroups, allowedTab, groupTabs } from "@/lib/adminNavigation";

const modules = adminGroups.flatMap(groupTabs);
const workflows: [string, string[]][] = [
  ["Daily shortcuts", ["daily-work", "overview", "workers", "requests", "attendance", "invoices"]],
  ["Recruitment", ["workers", "talents", "shortlists", "recruitment", "workforce"]],
  ["Hiring requests", ["requests", "requirements", "jobs", "shortlists", "quotations"]],
  ["Employee records", ["clients", "workforce", "documents", "employee-services", "workforce-operations"]],
  ["Attendance", ["attendance-access", "attendance", "payroll"]],
  ["Pay cycle", ["attendance", "payroll", "salary-payments", "expenses"]],
  ["Billing", ["clients", "quotations", "invoices", "banking", "cash-planning"]],
  ["Reports", ["monthly-review", "company-profitability", "profit-loss", "balance-sheet", "accounting"]],
];

export function TaskLinks({ role, active, navigate, openCycle }: {
  openCycle?: (tab: string, cycle: Cycle) => void;
  role?: string;
  active: string;
  navigate: (key: string) => void;
}) {
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const data = JSON.parse(localStorage.getItem("bws:section-pins") || "[]");
      return Array.isArray(data) ? data.filter(item => typeof item === "string") : [];
    } catch { return []; }
  });
  const [query, setQuery] = useState("");
  const available = modules.filter(([key]) => allowedTab(role, key));
  if (available.length < 2) return null;
  const term = query.trim().toLowerCase();
  const matches = available.filter(([key, label]) => (label + " " + key).toLowerCase().includes(term));
  return <div className="mb-5 rounded-xl border border-slate-200 bg-white p-3 text-slate-900">
    <input type="search" aria-label="Find a dashboard section" placeholder="Find a dashboard section"
      value={query} onChange={event => setQuery(event.target.value)}
      className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" />
    {term ? <div className="mt-2 flex flex-wrap gap-2">
      {!matches.length && <p role="status">No matching sections. Try a shorter name.</p>}
      {matches.map(([key, label]) => <button key={key} type="button" className="min-h-11 rounded-lg bg-slate-100 px-3 text-sm hover:underline"
        onClick={() => { setQuery(""); navigate(key); }}>{label}</button>)}
    </div> : workflows.map(([title, keys]) => {
      if (!keys.includes(active)) return null;
      const links = keys.filter(key => available.some(([id]) => id === key));
      if (links.length < 2) return null;
      return <nav key={title} aria-label={title} className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</span>
        {links.map(key => <button key={key} type="button" disabled={key === active}
          aria-current={key === active ? "page" : undefined}
          onClick={() => navigate(key)}
          className="min-h-11 rounded-lg bg-slate-100 px-3 text-sm enabled:hover:underline disabled:bg-[#0F2444] disabled:text-white">
          {available.find(([id]) => id === key)?.[1]}
        </button>)}
      </nav>;
    })}
    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
      <button type="button" className="min-h-10 underline" onClick={() => {
        const next = pins.includes(active) ? pins.filter(key => key !== active) : [...pins, active];
        setPins(next);
        try { localStorage.setItem("bws:section-pins", JSON.stringify(next)); } catch { /* In-memory only. */ }
      }}>{pins.includes(active) ? "Unpin this section" : "Pin this section"}</button>
      {available.filter(([key]) => pins.includes(key) && key !== active).map(([key,label]) =>
        <button type="button" className="rounded border px-3 py-2" key={key} onClick={() => navigate(key)}>{label}</button>)}
    </div>
    {role === "owner" && <Directory active={active} open={openCycle ?? navigate} />}
  </div>;
}
