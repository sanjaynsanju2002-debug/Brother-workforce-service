import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";

type Metrics = {
  coverage: { since: string; today: string; initial: number; retained: number; current: number; excluded: number };
  stages: Record<string, number>;
};

export default function WorkforceMetrics() {
  const query = useQuery({ queryKey: ["workforce-metrics"], queryFn: () => apiGet<Metrics>("/admin/workforce-metrics") });
  if (query.isError) return <p role="alert">Workforce metrics unavailable. <button className="underline" onClick={()=>query.refetch()}>Retry</button></p>;
  if (!query.data) return <p role="status">Loading workforce metrics…</p>;
  const { coverage: c, stages } = query.data;
  const cases = Object.values(stages).reduce((total, count)=>total+count, 0);
  return <section className="my-4 grid gap-5 rounded-xl border bg-white p-5 md:grid-cols-2">
    <div>
      <h3 className="font-semibold">Worker retention · 90 days</h3>
      <p className="my-2 text-2xl font-semibold">{c.initial ? (100*c.retained/c.initial).toFixed(1)+"%" : "No baseline"}</p>
      <p>{c.retained} of {c.initial} workers assigned on {c.since} are active on {c.today}. Current linked workforce · {c.current}.</p>
      <p className="mt-3 text-sm text-slate-600">Counts each linked worker once across sites. A gap between dates is possible. Excluded {c.excluded} assignments with missing links, incomplete dates or inconsistent status.</p>
    </div>
    <div>
      <h3 className="font-semibold">Recruitment · {cases} cases</h3>
      <p className="mb-3 text-sm text-slate-600">Current stage of each saved case. A candidate may have several cases.</p>
      {Object.entries(stages).map(([name,count])=><div key={name} className="grid grid-cols-[8rem_1fr_auto] items-center gap-2 text-sm">
        <span>{name}</span><progress aria-label={name} className="w-full accent-teal-700" value={count} max={cases||1}/><strong>{count}</strong>
      </div>)}
    </div>
  </section>;
}
