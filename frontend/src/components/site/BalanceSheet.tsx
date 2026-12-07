import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import BalanceStatement, { JournalBalanceStatement, type JournalStatement, type StatementLine } from "./BalanceStatement";
import { latestFinancialYear, reportingModes, reportingPeriods, type ReportingMode } from "@/lib/balancePeriods";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPut } from "@/lib/api";
import { indiaToday, rupees } from "@/lib/finance";
import { formatIndianDate } from "@/lib/calendarDate";
import { operationError } from "@/lib/operations";
import { Field, Heading, Problem, QueryStatus } from "../operations/Common";

type Key = "bank" | "cash" | "receivables" | "fixed_assets" | "other_assets" | "loans" | "payables" | "tax_payable" | "other_liabilities" | "opening_capital" | "opening_retained_earnings" | "drawings";
type Balances = Record<Key, string | null>;
type Pending = { dirty: boolean; busy: boolean };
type Snapshot = { revision: number; balances: Balances; notes: string; reviewed: boolean; reviewed_by: string | null };
type BusinessActivity = { revenue: string; service_charge_income: string; operating_expenses: string; payroll_cost: string; payroll_shortfall: string };
type Report = { preview?: boolean; activity?: BusinessActivity; add_tracked_expense_dues?: boolean; bank_balances?: { available: boolean; account_count: number; reconciled_count: number; bank_assets: string; overdrafts: string }; supplier_dues?: { amount: string; legacy_count: number }; month: string; as_of: string; source_fingerprint: string; saved: Snapshot | null; recorded_capital: string; accumulated_profit: string; status: string; sources_changed: boolean; warnings: string[]; unassigned_invoice_count: number };
const groups: { id: "assets" | "liabilities" | "equity"; title: string; fields: [Key, string, string][] }[] = [
  { id: "assets", title: "Assets", fields: [["bank", "Bank balances", "Verified closing balances from bank statements. Exclude overdrafts; include them under loans."], ["cash", "Cash in hand", "Cash physically held at month-end."], ["receivables", "Customer receivables", "Unpaid customer balances, including applicable tax."], ["fixed_assets", "Fixed assets — net book value", "Assets after accumulated depreciation."], ["other_assets", "Other assets", "Deposits, prepaid expenses, input tax balances and other recoverable amounts."]] },
  { id: "liabilities", title: "Liabilities", fields: [["loans", "Loans and bank overdrafts", "Outstanding borrowing, including repayable funds received from individuals."], ["payables", "Salary and supplier payables", "Unpaid payroll and supplier costs at month-end."], ["tax_payable", "Taxes and statutory dues", "Outstanding GST, TDS, PF, ESI and other statutory dues."], ["other_liabilities", "Other liabilities / customer advances", "Amounts owed or received before earning the related income."]] },
  { id: "equity", title: "Owner’s equity", fields: [["opening_capital", "Capital not already in the register", "Prior capital only. Do not enter contributions already included automatically below."], ["opening_retained_earnings", "Profit / loss before saved business records", "Prior accumulated profits or losses not covered by saved invoices, payroll and expenses. A loss is negative."], ["drawings", "Cumulative owner withdrawals", "Owner drawings through this date. Keep personal withdrawals outside business expenses."]] },
];
const keys = groups.flatMap(group => group.fields.map(([key]) => key));
const startBalances = (saved: Snapshot | null) => Object.fromEntries(keys.map(key => [key, saved?.balances[key] ?? ""])) as Record<Key, string>;
// Exact paise keeps the accounting equation precise for large balances.
const paise = (value: string) => { const negative = value.startsWith("-"); const [whole, part = ""] = value.replace(/^-/, "").split("."); const result = BigInt(whole || "0") * 100n + BigInt(part.padEnd(2, "0").slice(0, 2)); return negative ? -result : result; };
const valid = (value: string) => /^-?\d+(?:\.\d{1,2})?$/.test(value);
const display = (value: bigint) => { const absolute = value < 0n ? -value : value; return `${value < 0n ? "-" : ""}₹${new Intl.NumberFormat("en-IN").format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`; };
export default function BalanceSheet({ onPendingChange }: { onPendingChange?: (state: Pending) => void }) {
  const today = indiaToday();
  const [mode, setMode] = useState<ReportingMode>("Annual");
  const [year, setYear] = useState(() => latestFinancialYear("Annual", today));
  const [selectedMonth, setSelectedMonth] = useState("");
  const [source, setSource] = useState<"closing" | "journal">("closing");
  const periods = reportingPeriods(year, mode, today);
  const period = periods.find(item => item.month === selectedMonth) ?? periods[periods.length - 1];
  const month = period.month;
  const preview = mode === "Current month";
  const reportSource = preview ? "closing" : mode === "Year to date" ? "journal" : source;
  const label = (p: typeof period) => p.prefix + " · " + formatIndianDate(p.start) + " – " + formatIndianDate(p.end);
  const [pending, setPending] = useState<Pending>({ dirty: false, busy: false });
  const canSwitch = () => !pending.busy && (!pending.dirty || window.confirm("Discard unsaved balance sheet changes before switching reports?"));
  const changeMode = (value: ReportingMode) => {
    if (mode === value || !canSwitch()) return;
    setMode(value);
    setYear(latestFinancialYear(value, today));
    setSelectedMonth("");
  };
  const query = useQuery({ queryKey: ["balance-sheet", month, preview], queryFn: () => apiGet<Report>(`/admin/balance-sheet?month=${month}${preview ? "&preview=true" : ""}`), refetchOnWindowFocus: false, refetchOnReconnect: false, enabled: reportSource === "closing" });
  const journal = useQuery({ queryKey: ["accounting", "reports", period.end], queryFn: () => apiGet<JournalStatement>(`/admin/accounting/reports?as_of=${period.end}`), enabled: reportSource === "journal" });
  return <section className="space-y-5" data-testid="balance-sheet-panel">
    <Heading title="Balance Sheet" text="The annual report opens on the last completed financial year.">
      <Button type="button" variant="outline" aria-pressed={preview} disabled={pending.busy}
        onClick={() => changeMode("Current month")}>See this month’s figures</Button>
    </Heading>
    <div className="space-y-4 rounded-xl border bg-white p-4 shadow-sm sm:p-5">
      <div role="group" aria-label="Report frequency" className="flex flex-wrap gap-2">
        {reportingModes.filter(value => value !== "Current month").map(value => <Button key={value} type="button" aria-pressed={mode === value} variant={mode === value ? "default" : "outline"} disabled={pending.busy}
          onClick={() => changeMode(value)}>{value}</Button>)}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Financial year (April–March)"><select aria-label="Financial year" className="rounded-md border p-2" value={year} disabled={pending.busy || preview}
          onChange={e => { if (canSwitch()) { setYear(Number(e.target.value)); setSelectedMonth(""); } }}>
          {Array.from({ length: latestFinancialYear(mode, today) - 1900 + 1 }, (_, index) => latestFinancialYear(mode, today) - index).map(y => <option key={y} value={y}>{y}–{y + 1}</option>)}
        </select></Field>
        <Field label="Reporting period"><select aria-label="Reporting period" className="max-w-full rounded-md border p-2" value={month} disabled={pending.busy || periods.length === 1}
          onChange={e => { if (canSwitch()) setSelectedMonth(e.target.value); }}>
          {periods.map(p => <option key={p.month} value={p.month}>{label(p)}</option>)}
        </select></Field>
        <Field label="Report source"><select aria-label="Report source" className="h-10 max-w-full rounded-md border bg-white px-2 text-sm" value={reportSource} disabled={pending.busy || preview || mode === "Year to date"}
          onChange={e => { if (canSwitch()) setSource(e.target.value === "journal" ? "journal" : "closing"); }}>
          <option value="closing">Closing balances</option><option value="journal">Posted journal</option>
        </select></Field>
        <dl className="flex gap-5 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <div><dt className="text-xs text-slate-500">From</dt><dd>{formatIndianDate(period.start)}</dd></div>
          <div><dt className="text-xs text-slate-500">As of</dt><dd>{formatIndianDate(period.end)}</dd></div>
        </dl>
      </div>
    </div>
    {reportSource === "closing" ? <>
    <QueryStatus pending={query.isPending} error={query.error} retry={() => { if (!pending.busy && (!pending.dirty || window.confirm("Discard unsaved balances and reload?"))) void query.refetch(); }} />
    {query.data && !query.isFetching && <Editor key={`${month}:${query.dataUpdatedAt}`} report={query.data} onPendingChange={state => { setPending(state); onPendingChange?.(state); }} reload={() => query.refetch()} />}
    {query.isFetching && query.data && <p role="status">Refreshing source figures…</p>}
    </> : <>
      <QueryStatus pending={journal.isPending} error={journal.error} retry={journal.refetch} />
      {journal.data && <JournalBalanceStatement report={journal.data} refresh={() => { void journal.refetch(); }} busy={journal.isFetching} />}
    </>}
  </section>;
}
function Editor({ report, onPendingChange, reload }: { report: Report; onPendingChange: (state: Pending) => void; reload: () => unknown }) {
  const [balances, setBalances] = useState(() => startBalances(report.saved));
  const [addExpenseDues, setAddExpenseDues] = useState(report.add_tracked_expense_dues ?? false);
  const [notes, setNotes] = useState(report.saved?.notes ?? "");
  const [reviewed, setReviewed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const closingEditor = useRef<HTMLDetailsElement>(null);
  const editLine = (key: Key) => {
    const editor = closingEditor.current;
    const input = editor?.querySelector<HTMLInputElement>(`#closing-balance-${key}`);
    if (!editor || !input) return;
    editor.open = true;
    const group = input.closest("details");
    if (group) group.open = true;
    input.focus();
  };
  const listener = useRef(onPendingChange);
  useEffect(() => { listener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { listener.current({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => () => listener.current({ dirty: false, busy: false }), []);
  useEffect(() => { const block = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", block); return () => window.removeEventListener("beforeunload", block); }, [dirty, busy]);
  const isEntered = (key: Key) => valid(balances[key]) && (key === "opening_retained_earnings" || !balances[key].startsWith("-"));
  const get = (key: Key) => isEntered(key) ? paise(balances[key]) : 0n;
  const recordedCapital = paise(report.recorded_capital);
  const accumulatedProfit = paise(report.accumulated_profit);
  const assets = get("bank") + get("cash") + get("receivables") + get("fixed_assets") + get("other_assets");
  const trackedExpenseDues = paise(report.supplier_dues?.amount ?? "0");
  const liabilities = get("loans") + get("payables") + get("tax_payable") + get("other_liabilities") +
    (addExpenseDues ? trackedExpenseDues : 0n);
  const equity = recordedCapital + accumulatedProfit + get("opening_capital") + get("opening_retained_earnings") - get("drawings");
  const difference = assets - liabilities - equity;
  const complete = keys.every(isEntered);
  const lines = Object.fromEntries(groups.flatMap(group => group.fields.map(([key, label]) => [
    key, { label: key === "drawings" ? "Less: cumulative owner withdrawals" : label,
      amount: isEntered(key) ? display(key === "drawings" ? -get(key) : get(key)) : undefined,
      missing: report.preview ? "Needs month-end entry" : "Enter balance",
      onEnter: report.preview || busy ? undefined : () => editLine(key) },
  ]))) as Record<Key, StatementLine>;
  const refresh = () => { if (!dirty || window.confirm("Discard unsaved balances and reload source figures?")) void reload(); };
  const edit = () => { setDirty(true); setReviewed(false); setProblem(""); };
  const save = async () => {
    if (busy) return;
    setBusy(true); setProblem("");
    try {
      await apiPut("/admin/balance-sheet", { month: report.month, revision: report.saved?.revision ?? null, source_fingerprint: report.source_fingerprint, balances: Object.fromEntries(keys.map(key => [key, balances[key] || null])), add_tracked_expense_dues: addExpenseDues, reviewed, notes });
      setDirty(false); listener.current({ dirty: false, busy: false }); void reload();
    } catch (error) { setProblem(operationError(error)); }
    finally { setBusy(false); }
  };
  const activity = report.activity;
  return <div className="space-y-5">
    {report.preview && <p className="rounded-lg bg-slate-100 p-4 text-sm text-slate-700">
      This month-end preview uses the records saved so far. Closing balances can be entered once the month ends.
    </p>}
    {report.sources_changed && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">Invoices, payroll, expenses or capital changed after this balance sheet was saved. Review closing balances against the updated figures before reconciling again.</p>}
    {report.warnings.map(warning => <p key={warning} role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>)}
    <BalanceStatement asOf={report.as_of} busy={busy} refresh={refresh}
      status={report.preview ? "Current month preview" : dirty ? "Unsaved draft" : !complete ? "Incomplete closing balances" : report.saved?.reviewed_by ? `${report.status} · Last review by ${report.saved.reviewed_by}` : report.status}
      sections={[
        { id: "assets", label: "Assets", amount: display(assets), children: [
          { id: "cash-receivables", label: "Cash and receivables", children: [lines.bank, lines.cash, lines.receivables] },
          lines.fixed_assets, lines.other_assets, { label: "Total assets", amount: display(assets), total: true },
        ] },
        { id: "liabilities", label: "Liabilities", amount: display(liabilities), children: [
          lines.loans, { id: "operating-dues", label: "Operating and statutory balances", children: [
            addExpenseDues ? { ...lines.payables, label: "Other salary and supplier payables" } : lines.payables,
            ...(addExpenseDues ? [{ label: "Unpaid business expenses from saved bills", amount: display(trackedExpenseDues) }] : []),
            lines.tax_payable, lines.other_liabilities,
          ] },
          { label: "Total liabilities", amount: display(liabilities), total: true },
        ] },
        { id: "equity", label: "Owner’s equity", amount: display(equity), children: [
          { label: "Recorded capital contributions", amount: display(recordedCapital) },
          { label: "Accumulated profit / loss", amount: display(accumulatedProfit) },
          lines.opening_capital, lines.opening_retained_earnings, lines.drawings,
          { label: "Total owner’s equity", amount: display(equity), total: true },
        ] },
      ]}
      totals={[
        { label: "Total liabilities and owner’s equity", amount: display(liabilities + equity), total: true },
        { label: "Difference (assets less liabilities and equity)", amount: complete ? display(difference) : undefined, missing: "Needs closing balances", total: true },
      ]} />
    <div className={`rounded-xl border p-4 text-sm ${complete && difference === 0n ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
      {!complete ? "Closing balances are incomplete. Totals reflect entered and recorded amounts. Enter zero for a balance that does not apply."
        : difference !== 0n ? "Review the difference between total assets and total liabilities plus equity."
          : "The accounting equation balances. Verify the underlying figures before marking reviewed."}
    </div>
    {trackedExpenseDues > 0n && !addExpenseDues && <p className="rounded-xl border bg-white p-4 text-sm text-slate-700">
      Saved unpaid business expenses total {display(trackedExpenseDues)}. This statement uses manual payables. Use Edit closing balances to show tracked supplier bills separately.
    </p>}
    {activity && <details open className="rounded-xl border bg-white p-4">
      <summary className="cursor-pointer font-semibold">Saved figures behind accumulated profit</summary>
      <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        {[
          ["Business income before GST", activity.revenue],
          ["Service charges included in income", activity.service_charge_income],
          ["Agency payroll cost", activity.payroll_cost],
          ["Payroll shortfall included in payroll cost", activity.payroll_shortfall],
          ["Operating expenses", activity.operating_expenses],
          ["Accumulated profit / loss", report.accumulated_profit],
        ].map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b pb-2">
          <dt>{label}</dt><dd className="shrink-0 font-semibold tabular-nums">{rupees(value)}</dd>
        </div>)}
      </dl>
      <p className="mt-3 text-xs text-slate-600">Figures cover saved business records through the selected closing month.</p>
    </details>}
    {!report.preview && <details ref={closingEditor} className="rounded-xl border bg-white p-4">
      <summary className="cursor-pointer font-semibold">Edit closing balances and review</summary>
      <div className="mt-4 space-y-4">
        {report.bank_balances && <div className="rounded-xl border bg-white p-4 text-sm">
          <p>{report.bank_balances.reconciled_count} of {report.bank_balances.account_count} bank accounts reconciled. Verified bank assets: {display(paise(report.bank_balances.bank_assets))}. Overdrafts: {display(paise(report.bank_balances.overdrafts))}. Include overdrafts under loans.</p>
          <Button type="button" className="mt-3" variant="outline" disabled={busy || !report.bank_balances.available}
            onClick={() => { setBalances(value => ({ ...value, bank: report.bank_balances!.bank_assets })); edit(); }}>
            Use reconciled bank assets
          </Button>
          <p className="mt-2 text-xs text-slate-500">Available only after every tracked bank account is reconciled. Confirm all company bank accounts are included.</p>
        </div>}
        {report.supplier_dues && <div className="rounded-xl border bg-slate-50 p-4 text-sm">
          <label className="flex items-start gap-3 font-medium">
            <input type="checkbox" className="mt-1 size-4" checked={addExpenseDues} disabled={busy} onChange={event => { setAddExpenseDues(event.target.checked); edit(); }} />
            <span>Add unpaid business expenses from saved bills ({display(trackedExpenseDues)})</span>
          </label>
          <p className="mt-2 text-slate-600">When enabled, enter only the remaining salary and supplier obligations in the manual payables field. If a saved statement already includes these bills in payables, subtract them from that field before enabling this option.</p>
          {report.supplier_dues.legacy_count > 0 && <p className="mt-2 text-slate-600">{report.supplier_dues.legacy_count} older expenses still need payment review in Business Expenses.</p>}
        </div>}
        <Problem text={problem} />
        <form onSubmit={event => { event.preventDefault(); void save(); }}>
          <fieldset disabled={busy} className="space-y-5">
            {groups.map(group => <details open={group.id === "assets"} key={group.id} className="rounded-xl border bg-white p-5">
              <summary className="cursor-pointer text-lg font-semibold">{group.title}</summary>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                {group.fields.map(([key, label, help]) => <Field key={key} label={label}>
                  <Input id={`closing-balance-${key}`} aria-label={label} type="number" inputMode="decimal" min={key === "opening_retained_earnings" ? "-100000000000000" : "0"}
                    max="100000000000000" step="0.01" value={balances[key]} placeholder="Enter verified amount, or 0 if none"
                    onChange={event => { setBalances(values => ({ ...values, [key]: event.target.value })); edit(); }} />
                  <p className="text-xs text-slate-500">{help}</p>
                </Field>)}
              </div>
            </details>)}
            <p className="text-sm text-slate-600">Accumulated profit uses invoice service months, agency payroll and operating expenses through the closing date. Include outstanding taxes, salary costs and other obligations in the closing balances.</p>
            <Field label="Review notes">
              <Textarea aria-label="Balance sheet notes" maxLength={1000} value={notes} onChange={event => { setNotes(event.target.value); edit(); }} />
            </Field>
            <label className="flex items-start gap-3 rounded-lg border bg-white p-4 text-sm">
              <input type="checkbox" className="mt-1 size-4" aria-label="Mark balance sheet reviewed" checked={reviewed}
                disabled={!complete || difference !== 0n || report.unassigned_invoice_count > 0}
                onChange={event => { setReviewed(event.target.checked); setDirty(true); }} />
              <span>I verified the closing balances, opening equity, payroll and taxes. Mark this balanced statement reviewed.</span>
            </label>
            <Button type="submit" disabled={busy || !!report.saved && !dirty}>{busy ? "Saving…" : reviewed ? "Save reviewed balance sheet" : "Save balance sheet draft"}</Button>
          </fieldset>
        </form>
      </div>
    </details>}
  </div>;
}
