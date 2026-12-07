import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { apiGet } from "@/lib/api";
import { formatIndianDate, parseCalendarValue } from "@/lib/calendarDate";
import { indiaToday, rupees, type ProfitLoss as ProfitLossData } from "@/lib/finance";
import { profitModes, profitPeriod, type ProfitMode, type ReportRange } from "@/lib/profitPeriods";
import BalanceStatement from "./BalanceStatement";
import OwnerCapital from "./OwnerCapital";

export default function ProfitLoss({ canManageCapital = false, onPendingChange }: { canManageCapital?: boolean; onPendingChange?: (state: { dirty: boolean; busy: boolean }) => void } = {}) {
  const today = indiaToday();
  const [capitalPending, setCapitalPending] = useState({ dirty: false, busy: false });
  const [month, setMonth] = useState(today.slice(0, 7));
  const [mode, setMode] = useState<ProfitMode>("Monthly");
  const [custom, setCustom] = useState<ReportRange>({ start: today.slice(0, 7) + "-01", end: today });
  const range = mode === "Custom" ? custom : profitPeriod(mode, month, today);
  const selectedMonth = mode === "Monthly" ? month : range.end.slice(0, 7);
  const validRange = !!parseCalendarValue(range.start, "date") && !!parseCalendarValue(range.end, "date") &&
    range.start <= range.end && range.start >= "1000-01-01" && range.end <= today;
  const enabled = mode === "Monthly" || validRange;
  const query = mode === "Monthly" ? `month=${month}` : `start_date=${range.start}&end_date=${range.end}`;
  const report = useQuery({
    queryKey: mode === "Monthly" ? ["admin-profit-loss", month] : ["admin-profit-loss", range.start, range.end],
    queryFn: () => apiGet<ProfitLossData>(`/admin/profit-loss?${query}`),
    enabled,
  });
  const canSwitch = () => !capitalPending.busy &&
    (!capitalPending.dirty || window.confirm("Discard the unsaved capital entry before changing the report period?"));
  const updateCustom = (key: keyof ReportRange, value: string) => {
    if (!canSwitch()) return false;
    setCustom(previous => ({ ...previous, [key]: value }));
  };

  const data = enabled ? report.data : undefined;
  const periodLabel = `${formatIndianDate(range.start)} – ${formatIndianDate(range.end)}`;
  const line = (label: string, value: string | undefined, testId?: string, total?: boolean) =>
    ({ label, amount: rupees(value ?? "0.00"), testId, total });

  return (
    <section data-testid="profit-loss-panel" className="space-y-5 text-[#0F2444]">
      <div className="space-y-4 rounded-xl border bg-white p-4 sm:p-5">
        <h1 className="text-2xl font-bold">Profit &amp; Loss</h1>
        <div role="group" aria-label="Report period" className="flex flex-wrap gap-2">
          {profitModes.map(value => <Button key={value} type="button" variant={mode === value ? "default" : "outline"}
            disabled={capitalPending.busy} aria-pressed={mode === value}
            onClick={() => { if (mode !== value && canSwitch()) setMode(value); }}>{value}</Button>)}
        </div>
        {mode === "Custom" ? <div className="grid max-w-lg gap-3 sm:grid-cols-2">
          <div><Label htmlFor="profit-loss-from" className="mb-2 block">From date</Label>
            <DateInput id="profit-loss-from" value={custom.start} max={today} disabled={capitalPending.busy}
              onValueChange={value => updateCustom("start", value)} />
          </div>
          <div><Label htmlFor="profit-loss-to" className="mb-2 block">To date</Label>
            <DateInput id="profit-loss-to" value={custom.end} max={today} disabled={capitalPending.busy}
              onValueChange={value => updateCustom("end", value)} />
          </div>
        </div> : <div className="max-w-xs">
          <Label htmlFor="profit-loss-month" className="mb-2 block">{mode === "Monthly" ? "Month" : mode === "Quarterly" ? "Month within the quarter" : "Month within the financial year"}</Label>
          <DateInput id="profit-loss-month" type="month" value={month} max={today.slice(0, 7)} disabled={capitalPending.busy}
            onValueChange={value => { if (!parseCalendarValue(value, "month") || value < "1000-01" || value > today.slice(0, 7) || !canSwitch()) return false; setMonth(value); }}
            data-testid="profit-loss-month" />
          {mode !== "Monthly" && <p className="text-xs text-slate-500">Financial year runs April to March. Open quarters and years show figures through today.</p>}
        </div>}
        {enabled && <p className="text-sm font-semibold">{periodLabel}</p>}
      </div>
      {!enabled ? <p role="status">Choose a valid start and end date through today.</p> : report.isPending ? <p role="status">Loading report figures…</p> : report.isError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-white p-6"><p>Report figures could not be loaded.</p>
          <Button className="mt-3" variant="outline" onClick={() => void report.refetch()}>Try again</Button>
        </div>
      ) : data && <>
        {data.unassigned_invoice_count > 0 && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {data.unassigned_invoice_count} older invoice{data.unassigned_invoice_count === 1 ? " needs" : "s need"} a service month
          ({rupees(data.unassigned_invoice_revenue)} before GST, across all months). Set the service month in Invoices to include them.
        </p>}
        {data.missing_payroll_companies > 0 && <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          {data.missing_payroll_companies} billed companies have a service month without payroll in this report. Check whether salaries were client-paid or still need to be recorded.
        </p>}
        <BalanceStatement title="Profit & Loss Account" asOf={range.end} periodLabel={periodLabel}
          status="Amounts before GST" busy={report.isFetching} refresh={() => void report.refetch()}
          sections={[
            { id: "income", label: "Business income", children: [
              line("Invoice income before GST", data.invoice_revenue ?? data.revenue),
              line("Bank interest and other income", data.other_income),
              line("Total income", data.revenue, "profit-loss-revenue", true),
            ] },
            { id: "expenses", label: "Business expenses", children: [
              line("Agency payroll and employer ESI/PF", data.payroll_cost),
              line("Operating expenses and bank charges", data.operating_expenses),
              line("Total expenses", data.expenses, "profit-loss-expenses", true),
            ] },
            { id: "service-margin", label: "Service-charge breakdown", children: [
              line("Service-charge income included in invoices", data.service_charge_income, "profit-loss-service-charges"),
              line("Less: payroll cost above the billed recovery", Number(data.payroll_shortfall) > 0 ? `-${data.payroll_shortfall}` : "0.00"),
              line("Service charges after payroll shortfall", data.service_charges_after_shortfall, undefined, true),
              line("Salary payments recorded on included payroll", data.salary_payments_recorded),
            ] },
          ]}
          totals={[line(Number(data.profit_loss) < 0 ? "Net loss" : "Net profit", data.profit_loss, "profit-loss-result", true)]} />
        <p className="text-sm text-slate-600">Service charges and payroll costs are counted once in net profit. The shortfall compares each company’s payroll cost with billed recovery before fees and GST for the same service month. Salary payments appear for reference.</p>
        <details className="rounded-xl border bg-white p-5" data-testid="profit-loss-service-charge-breakdown">
          <summary className="cursor-pointer font-semibold">Service charges from saved invoices ({data.service_charge_entries?.length ?? 0})</summary>
          {data.service_charge_entries?.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[540px] text-left text-sm"><thead><tr className="border-b text-xs text-slate-500">
            {["Invoice", "Company", "Invoice date", "Service charge"].map(label => <th key={label} scope="col" className="p-3">{label}</th>)}
          </tr></thead><tbody>{data.service_charge_entries.map(entry => <tr key={entry.invoice_id} className="border-b">
            <th scope="row" className="p-3 font-medium">{entry.invoice_number}</th><td className="p-3">{entry.company_name}</td><td className="p-3">{formatIndianDate(entry.invoice_date)}</td><td className="p-3 tabular-nums">{rupees(entry.amount)}</td>
          </tr>)}</tbody></table></div> : <p className="mt-4 text-sm text-slate-500">No service charges are recorded for this period.</p>}
        </details>
        <div className="rounded-xl border bg-white p-5">
          <h2 className="font-semibold">Unpaid invoices for this report period</h2>
          <p className="mt-2 text-xl font-bold" data-testid="profit-loss-unpaid">{rupees(data.unpaid_invoice_amount)}</p>
          <p className="text-sm text-slate-600">{data.unpaid_invoice_count} unpaid invoice{data.unpaid_invoice_count === 1 ? "" : "s"} · Current remaining balances, including GST.</p>
        </div>
        {mode !== "Monthly" && <p className="text-sm text-slate-600">Date ranges use service dates for invoices and expenses. Monthly payroll falls on the last day of its service month.</p>}
        {canManageCapital && <OwnerCapital key={selectedMonth} month={selectedMonth} onPendingChange={state => { setCapitalPending(state); onPendingChange?.(state); }} />}
      </>}
    </section>
  );
}
