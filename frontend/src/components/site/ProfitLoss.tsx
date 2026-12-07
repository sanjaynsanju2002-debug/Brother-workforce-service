import OwnerCapital from "./OwnerCapital";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { apiGet } from "@/lib/api";
import { formatIndianDate } from "@/lib/calendarDate";
import { indiaToday, monthLabel, rupees, type ProfitLoss as ProfitLossData } from "@/lib/finance";

export default function ProfitLoss({ canManageCapital = false, onPendingChange }: { canManageCapital?: boolean; onPendingChange?: (state: { dirty: boolean; busy: boolean }) => void } = {}) {
  const [capitalPending, setCapitalPending] = useState({ dirty: false, busy: false });
  const [month, setMonth] = useState(indiaToday().slice(0, 7));
  const report = useQuery({ queryKey: ["admin-profit-loss", month], queryFn: () => apiGet<ProfitLossData>(`/admin/profit-loss?month=${month}`) });
  const data = report.data;
  return (
    <section data-testid="profit-loss-panel" className="space-y-6 text-[#0F2444]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-2xl font-bold">Profit &amp; Loss</h1><p className="mt-1 text-sm text-slate-600">Accrued revenue less agency payroll and operating costs, using the same calculation as Company Profitability.</p></div>
        <div><Label htmlFor="profit-loss-month" className="mb-2 block">Month</Label><DateInput id="profit-loss-month" type="month" value={month} disabled={capitalPending.busy} onValueChange={(value) => { if (!value || capitalPending.busy || capitalPending.dirty && !window.confirm("Discard the unsaved capital entry before changing month?")) return false; setMonth(value); }} data-testid="profit-loss-month" /></div>
      </div>
      {report.isPending ? <p role="status">Loading monthly figures…</p> : report.isError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-white p-6"><p>Monthly figures could not be loaded.</p><Button className="mt-3" variant="outline" onClick={() => report.refetch()}>Try again</Button></div>
      ) : data && <>
        <p className="text-sm font-semibold">{monthLabel(month)}</p>
        {data.unassigned_invoice_count > 0 && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{data.unassigned_invoice_count} older invoice{data.unassigned_invoice_count === 1 ? " needs" : "s need"} a service month ({rupees(data.unassigned_invoice_revenue)} before GST, across all months). Open these invoices in Invoices, choose their Service month and save them to include them in monthly revenue.</p>}
        {data.missing_payroll_companies > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{data.missing_payroll_companies} companies with invoices have no saved payroll this month. Check whether agency salary costs are missing.</p>}
        <div className="rounded-xl border p-4 text-sm">Agency payroll: {rupees(data.payroll_cost || "0")} · Operating costs: {rupees(data.operating_expenses || "0")} · Payroll cash entries excluded: {rupees(data.salary_cash_expenses || "0")}</div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-xl border bg-white p-6"><p className="text-sm text-slate-600">Business income</p><p className="mt-2 break-words text-2xl font-bold" data-testid="profit-loss-revenue">{rupees(data.revenue)}</p><p className="mt-2 text-xs text-slate-500">{data.invoice_count} invoice{data.invoice_count === 1 ? "" : "s"} · before GST · Bank interest {rupees(data.other_income || "0")}</p></div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-900"><p className="text-sm font-medium">Service-charge income</p><p className="mt-2 break-words text-2xl font-bold" data-testid="profit-loss-service-charges">{rupees(data.service_charge_income || "0")}</p><p className="mt-2 text-xs">Earned service charges before expenses. Included in invoice revenue, counted once.</p></div>
          <div className="rounded-xl border bg-white p-6"><p className="text-sm text-slate-600">Business expenses</p><p className="mt-2 break-words text-2xl font-bold" data-testid="profit-loss-expenses">{rupees(data.expenses)}</p><p className="mt-2 text-xs text-slate-500">Saved operating expenses, bank charges and agency payroll</p></div>
          <div className={`rounded-xl border p-6 ${Number(data.profit_loss) < 0 ? "border-red-200 bg-red-50 text-red-900" : "border-green-200 bg-green-50 text-green-900"}`}><p className="text-sm">{Number(data.profit_loss) < 0 ? "Net loss" : "Net profit"}</p><p className="mt-2 break-words text-2xl font-bold" data-testid="profit-loss-result">{rupees(data.profit_loss)}</p><p className="mt-2 text-xs">Accrued profit; not cash in the bank</p></div>
        </div>
        <details className="rounded-xl border bg-white p-5" data-testid="profit-loss-service-charge-breakdown">
          <summary className="cursor-pointer font-semibold">Service charges from saved invoices ({data.service_charge_entries?.length ?? 0})</summary>
          <p className="mt-3 text-sm text-slate-600">These amounts update automatically when an invoice is saved, edited, moved to another service month or deleted. Unsaved previews are excluded. Paid and pending invoices both count.</p>
          {data.service_charge_entries?.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead><tr className="border-b text-xs text-slate-500">{["Invoice", "Company", "Invoice date", "Service charge"].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{data.service_charge_entries.map(entry => <tr key={entry.invoice_id} className="border-b"><th scope="row" className="p-3 font-medium">{entry.invoice_number}</th><td className="p-3">{entry.company_name}</td><td className="p-3">{formatIndianDate(entry.invoice_date)}</td><td className="p-3 tabular-nums">{rupees(entry.amount)}</td></tr>)}</tbody></table></div> : <p className="mt-4 text-sm text-slate-500">No service charges are recorded for this month.</p>}
        </details>
        {data.invoice_count === 0 && Number(data.expenses) === 0 && Number(data.other_income || "0") === 0 && <p className="rounded-xl border border-dashed bg-white p-6">No invoices, agency payroll or operating expenses have been recorded for this month.</p>}
        <div className="rounded-xl border bg-white p-6">
          <h2 className="font-semibold">Unpaid invoices for this service month</h2><p className="mt-2 text-xl font-bold" data-testid="profit-loss-unpaid">{rupees(data.unpaid_invoice_amount)}</p><p className="mt-1 text-sm text-slate-600">{data.unpaid_invoice_count} unpaid invoice{data.unpaid_invoice_count === 1 ? "" : "s"} · remaining balances, including any tax.</p>
        </div>
        {canManageCapital && <OwnerCapital key={month} month={month} onPendingChange={state => { setCapitalPending(state); onPendingChange?.(state); }} />}
        <div className="space-y-2 text-sm leading-relaxed text-slate-600"><p>Service charges are automatically included from the latest saved invoice, excluding GST. October services invoiced in November count as October revenue. Revenue includes both paid and pending invoices, before GST. Expenses follow the service month you choose, whether paid or unpaid. Explicitly recorded bank charges and interest are included in their transaction month.</p><p>Saving agency-paid payroll automatically updates Expenses and this report for its payroll month. Agency payroll includes gross wages and employer ESI/PF contributions. Payroll-tagged cash expenses are excluded to avoid double-counting. Record rent, travel and other operating costs in Expenses. Review older salary expenses before trusting profit.</p></div>
      </>}
    </section>
  );
}
