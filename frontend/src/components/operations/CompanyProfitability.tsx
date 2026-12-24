import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DateInput } from "@/components/ui/date-input";
import { apiGet } from "@/lib/api";
import { indiaToday, monthLabel, previousMonth, rupees } from "@/lib/finance";
import { OPS } from "@/lib/operations";
import { Field, Heading, QueryStatus } from "./Common";
import { box } from "@/lib/operations";

type Row = { company_id: string | null; company_name: string; archived: boolean; revenue: string; service_charge_income: string; payroll_cost: string; operating_expenses: string; salary_cash_expenses: string; profit: string; payroll_registers: number; invoice_count: number };
export default function CompanyProfitability({initialMonth}: {initialMonth?: string}) {
  const [month, setMonth] = useState(initialMonth ?? indiaToday().slice(0, 7));
  const [order, setOrder] = useState("original");
  const [compare, setCompare] = useState(false);
  const query = useProfitability(month);
  return <section className="space-y-5" data-testid="company-profitability-panel"><Heading title="Company Profitability" text="Compare invoice revenue before GST with agency payroll including employer ESI/PF contributions and operating expenses for each company. Revenue follows the service month; expenses follow their service month. Bank interest is included under unassigned company income."><Field label="Month"><DateInput aria-label="Company profitability month" type="month" required value={month} onValueChange={(v) => v ? setMonth(v) : false} /></Field></Heading>
    <QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
    {query.data && <>{Number(query.data.unassigned_month_revenue) > 0 && <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{rupees(query.data.unassigned_month_revenue)} of invoice revenue has no service month. Set those invoice months to include it in this report.</p>}
      <label className="flex items-center gap-3 text-sm">Sort companies
        <select className="min-h-11 rounded-lg border px-3" value={order} onChange={event => setOrder(event.target.value)}>
          <option value="original">Default order</option><option value="high">Highest profit</option><option value="low">Lowest profit</option>
        </select>
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={compare} onChange={event => setCompare(event.target.checked)} />
        Compare company profits with {monthLabel(previousMonth(month))}
      </label>
      {compare && <ProfitComparison month={month} items={query.data.items} />}
      <div className={`${box} overflow-x-auto`}>{!query.data.items.length ? <p className="text-sm text-slate-500">No invoices, payroll or expenses for this month.</p> : <table className="w-full min-w-[860px] text-left text-sm"><thead className="border-b text-xs text-slate-500"><tr>{["Company", "Invoice revenue", "Service-charge income", "Agency payroll", "Operating expenses", "Profit / loss"].map((h) => <th key={h} className="p-3">{h}</th>)}</tr></thead><tbody>{[...query.data.items].sort((a,b) => order === "original" ? 0 : (Number(a.profit) - Number(b.profit)) * (order === "high" ? -1 : 1)).map((r) => <tr key={r.company_id ?? "unassigned"} className="border-b align-top"><th scope="row" className="max-w-56 p-3 font-medium"><span className="break-words">{r.company_name}</span>{r.archived && <span className="mt-1 block text-xs text-slate-500">Archived</span>}{r.invoice_count > 0 && r.payroll_registers === 0 && <span className="mt-1 block text-xs font-normal text-amber-800">No saved payroll; review whether salary cost is missing.</span>}</th><td className="p-3 tabular-nums">{rupees(r.revenue)}</td><td className="p-3 tabular-nums" data-testid={`company-service-charge-${r.company_id ?? "unassigned"}`}>{rupees(r.service_charge_income || "0")}</td><td className="p-3 tabular-nums">{rupees(r.payroll_cost)}</td><td className="p-3 tabular-nums">{rupees(r.operating_expenses)}</td><td className={`p-3 font-semibold tabular-nums ${Number(r.profit) < 0 ? "text-red-700" : "text-emerald-800"}`}>{rupees(r.profit)}</td></tr>)}</tbody></table>}</div>
      <div className="space-y-2 text-sm leading-relaxed text-slate-600"><p>Service-charge income comes directly from saved invoices for this service month and updates when an invoice is changed or deleted. It is included once in invoice revenue, before GST; net profit also accounts for payroll and operating costs.</p><p>In Payroll, choose who pays salaries: Agency or Client. Client-paid salary registers are reference records and do not reduce agency profit. Services-only invoices include the service charge as revenue.</p><p>Tag costs with a company in Expenses. Costs without a company appear under Unassigned company; review them before assessing individual company margins.</p><p>This report and Profit &amp; Loss use the same calculation. Agency payroll includes gross wages and employer ESI/PF contributions. Payroll-tagged cash expenses are excluded from both reports to avoid double counting. Review and correctly classify older salary expenses.</p></div>
      {query.data.items.some((r) => Number(r.salary_cash_expenses) > 0) && <div className={`${box} space-y-2`}><h2 className="font-semibold">Salary cash expenses excluded from this report</h2>{query.data.items.filter((r) => Number(r.salary_cash_expenses) > 0).map((r) => <p key={r.company_id ?? "unassigned"} className="text-sm">{r.company_name}: {rupees(r.salary_cash_expenses)}</p>)}</div>}
    </>}
  </section>;
}


function useProfitability(month: string) {
  return useQuery({ queryKey: ["ops", "profitability", month], queryFn: () => apiGet<{ items: Row[]; unassigned_month_revenue: string }>(`${OPS}/profitability?month=${month}`) });
}

type ComparisonRow = Pick<Row, "company_id" | "company_name" | "profit" | "invoice_count" | "payroll_registers">;

export function ProfitComparison({month, items}: {month: string; items: ComparisonRow[]}) {
  const prior = previousMonth(month);
  const query = useProfitability(prior);
  if (!query.data || query.error) {
    return <QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />;
  }
  const previous = new Map(query.data.items.map(row => [row.company_id, row]));
  const current = new Map(items.map(row => [row.company_id, row]));
  const ids = Array.from(new Set([...current.keys(), ...previous.keys()]));
  const missingPayroll = (row?: ComparisonRow) => row && row.invoice_count > 0 && row.payroll_registers === 0;
  return <div className={`${box} overflow-x-auto`}>
    <table className="w-full text-left text-sm">
      <caption className="pb-3 text-left font-semibold">Monthly profit or loss</caption>
      <thead><tr>{["Company", monthLabel(prior), monthLabel(month), "Change"].map(title =>
        <th className="p-2" key={title}>{title}</th>)}</tr></thead>
      <tbody>{ids.map(id => {
        const before = previous.get(id);
        const after = current.get(id);
        const change = before && after ? Number(after.profit) - Number(before.profit) : null;
        return <tr key={id ?? "unassigned"} className="border-t tabular-nums">
          <th scope="row" className="p-2 font-medium">{after?.company_name ?? before?.company_name}
            {(missingPayroll(before) || missingPayroll(after)) &&
              <span className="block text-xs text-amber-800">Check missing payroll before comparing.</span>}
          </th>
          <td className="p-2">{before ? rupees(before.profit) : "No records"}</td>
          <td className="p-2">{after ? rupees(after.profit) : "No records"}</td>
          <td className="p-2">{change === null ? "—" : (change > 0 ? "+" : "") + rupees(String(change))}</td>
        </tr>;
      })}</tbody>
    </table>
    {!ids.length && <p>No records in either month.</p>}
  </div>;
}
