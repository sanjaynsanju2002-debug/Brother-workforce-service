import MonthSummary, { type Cycle } from "./MonthSummary";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiPost } from "@/lib/api";
import { indiaToday } from "@/lib/finance";
import { OPS } from "@/lib/operations";

type Hit = { kind: string; id: string; label: string; detail: string };
type Profile = { name: string; sections: Record<string, string[]> };

export default function Directory({active, open}: {active: string; open: (tab: string, cycle: Cycle) => void}) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<Hit[]>();
  const [selected, setSelected] = useState<Hit>();
  const [month, setMonth] = useState(indiaToday().slice(0, 7));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const profile = useQuery({
    queryKey: ["directory", selected?.kind, selected?.id, month],
    enabled: !!selected && !!month, gcTime: 0, retry: false,
    queryFn: () => apiGet<Profile>(`${OPS}/directory/${selected!.kind}/${encodeURIComponent(selected!.id)}?month=${month}`),
  });
  return <details className="mt-3 rounded-lg bg-slate-50 p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Find a company, employee or candidate</summary>
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={async e => {
      e.preventDefault();
      if (pending || term.trim().length < 2) return;
      setSelected(undefined); setPending(true); setError(false); setResults(undefined);
      try { setResults(await apiPost<Hit[]>(OPS + "/directory/search", {query: term.trim()})); }
      catch { setError(true); } finally { setPending(false); }
    }}>
      <input type="search" disabled={pending} value={term} placeholder="Name, employee ID or mobile" aria-label="Directory search"
        minLength={2} maxLength={80} required className="min-h-11 min-w-0 flex-1 rounded border bg-white px-3"
        onChange={e => { setTerm(e.target.value); setResults(undefined); setSelected(undefined); }} />
      <button disabled={pending} className="rounded bg-[#0F2444] px-4 text-white">{pending ? "Searching…" : "Search"}</button>
    </form>
    {error && <p role="alert">Search unavailable. Please retry.</p>}
    {results?.length === 0 && <p role="status">No matches found.</p>}
    {results && !selected && results.length > 0 && <div className="max-h-64 overflow-auto">
      <p className="py-2 text-xs">Up to 12 results per category. Refine your search for more.</p>
      {results.map(item => <button type="button" className="block min-h-11 w-full border-t text-left hover:underline"
        key={item.kind + item.id} onClick={() => setSelected(item)}>{item.label} · {item.kind} {item.detail}</button>)}
    </div>}
    {selected && <div className="mt-3 space-y-3">
      <button className="underline" type="button" onClick={() => setSelected(undefined)}>Back to results</button>
      <h2 className="text-lg font-semibold">{profile.data?.name || selected.label}</h2>
      <label>Attendance and salary month <input type="month" className="min-h-11 rounded border bg-white px-2" value={month} onChange={e => setMonth(e.target.value)} /></label>
      {month && selected.kind === "company" && <MonthSummary company={selected.id} month={month} open={open} active={active} />}
      {!month ? <p>Select a month.</p> : profile.isPending ? <p role="status">Loading profile…</p> : profile.isError ?
        <button type="button" onClick={() => profile.refetch()}>Could not load profile. Retry</button> :
        Object.keys(profile.data.sections).length === 0 ? <p>No linked records available.</p> :
        Object.entries(profile.data.sections).map(([heading, lines]) => <details key={heading} className="rounded border bg-white p-3">
          <summary className="cursor-pointer font-semibold">{heading} ({lines.length})</summary>
          <ul className="max-h-80 divide-y overflow-auto">{lines.map((line, index) => <li key={index} className="py-2">{line}</li>)}</ul>
        </details>)}
    </div>}
  </details>;
}
