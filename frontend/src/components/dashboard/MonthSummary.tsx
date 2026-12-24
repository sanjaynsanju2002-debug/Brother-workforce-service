import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { rupees } from "@/lib/finance";
import { OPS } from "@/lib/operations";

export type Cycle = { company: string; month: string; verification?: boolean };
type Summary = { approved: number; saved: number; checks: string[]; registers: number; invoices: string[];
  client_credit: string; salary_excess: string; salary_unallocated: string;
  billed: string; received: string; outstanding: string; payable: string; paid: string; salary_due: string };

export default function MonthSummary({company, month, active, open}: Cycle & {
  active: string; open: (tab: string, cycle: Cycle) => void;
}) {
  const query = useQuery({
    queryKey: ["company-summary", company, month], gcTime: 0,
    queryFn: () => apiGet<Summary>(OPS + "/month-summary?" + new URLSearchParams({company_id: company, month})),
  });
  if (query.isPending) return <p role="status">Checking company records…</p>;
  if (query.isError) return <button type="button" onClick={() => query.refetch()}>Monthly checks unavailable. Retry</button>;
  const d = query.data;
  return <section className="space-y-3 rounded-lg border bg-white p-4">
    <div className="flex flex-wrap justify-between gap-2">
      <h3 className="font-semibold">Service month · {month}</h3>
      <button type="button" className="underline" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh</button>
    </div>
    <p>{d.approved} of {d.saved} saved attendance days approved · {d.registers} payroll registers</p>
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {[
        ["Agency net pay", d.payable], ["Salary paid", d.paid], ["Salary balance", d.salary_due],
        ["Billed incl. tax", d.billed], ["Received", d.received], ["Client balance", d.outstanding],
      ].map(([label,value]) => <div key={label}><dt className="text-xs text-slate-600">{label}</dt>
        <dd className="font-semibold tabular-nums">{rupees(value)}</dd></div>)}
    </dl>
    {Number(d.client_credit) > 0 && <p>Invoice credits recorded separately · {rupees(d.client_credit)}</p>}
    {Number(d.salary_excess) > 0 && <p>Salary overpayments recorded separately · {rupees(d.salary_excess)}</p>}
    {Number(d.salary_unallocated) > 0 && <p>Salary payments awaiting reconciliation · {rupees(d.salary_unallocated)}</p>}
    <p className="text-xs">Balances include all recorded payments against this service month, even those paid later.</p>
    {!!d.invoices.length && <p>Invoices · {d.invoices.join(", ")}</p>}
    <ul className="list-disc space-y-1 pl-5">{d.checks.map(note => <li key={note}>{note}</li>)}</ul>
    <div className="flex flex-wrap gap-2">
      {[
        ["workforce-operations", "Client verification"], ["workforce-operations", "Payroll and invoice drafts"],
        ["salary-payments", "Salary register"], ["company-profitability", "Monthly profitability"],
      ].filter(([tab]) => tab !== active).map(([tab,label]) =>
        <button key={label} type="button" className="min-h-11 rounded border px-3 hover:underline"
          onClick={() => open(tab, {company, month, verification: label === "Client verification"})}>{label}</button>)}
    </div>
  </section>;
}
