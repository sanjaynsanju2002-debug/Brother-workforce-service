import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { latestFinancialYear, reportingModes, reportingPeriods, type ReportingMode } from "@/lib/balancePeriods";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPut } from "@/lib/api";
import { indiaToday } from "@/lib/finance";
import { formatIndianDate } from "@/lib/calendarDate";
import { operationError } from "@/lib/operations";
import { Field, Heading, Problem, QueryStatus } from "../operations/Common";

type Key = "bank" | "cash" | "receivables" | "fixed_assets" | "other_assets" | "loans" | "payables" | "tax_payable" | "other_liabilities" | "opening_capital" | "opening_retained_earnings" | "drawings";
type Balances = Record<Key, string | null>;
type Pending = { dirty: boolean; busy: boolean };
type Snapshot = { revision: number; balances: Balances; notes: string; reviewed: boolean; reviewed_by: string | null };
type Report = { bank_balances?: { available: boolean; account_count: number; reconciled_count: number; bank_assets: string; overdrafts: string }; supplier_dues?: { amount: string; legacy_count: number }; month: string; as_of: string; source_fingerprint: string; saved: Snapshot | null; recorded_capital: string; accumulated_profit: string; status: string; sources_changed: boolean; warnings: string[]; unassigned_invoice_count: number };
const groups: { title: string; fields: [Key, string, string][] }[] = [
  { title: "Assets", fields: [["bank", "Bank balances", "Verified closing balances from bank statements. Exclude overdrafts; include them under loans."], ["cash", "Cash in hand", "Cash physically held at month-end."], ["receivables", "Customer receivables", "Unpaid customer balances, including applicable tax."], ["fixed_assets", "Fixed assets — net book value", "Assets after accumulated depreciation."], ["other_assets", "Other assets", "Deposits, prepaid expenses, input tax balances and other recoverable amounts."]] },
  { title: "Liabilities", fields: [["loans", "Loans and bank overdrafts", "Outstanding borrowing, including repayable funds received from individuals."], ["payables", "Salary and supplier payables", "Unpaid payroll and supplier costs at month-end."], ["tax_payable", "Taxes and statutory dues", "Outstanding GST, TDS, PF, ESI and other statutory dues."], ["other_liabilities", "Other liabilities / customer advances", "Amounts owed or received before earning the related income."]] },
  { title: "Opening equity and withdrawals", fields: [["opening_capital", "Capital not already in the register", "Prior capital only. Do not enter contributions already included automatically below."], ["opening_retained_earnings", "Profit / loss before saved business records", "Prior accumulated profits or losses not covered by saved invoices, payroll and expenses. A loss is negative."], ["drawings", "Cumulative owner withdrawals", "Owner drawings through this date. Keep personal withdrawals outside business expenses."]] },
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
  const periods = reportingPeriods(year, mode, today);
  const period = periods.find(item => item.month === selectedMonth) ?? periods[periods.length - 1];
  const month = period.month;
  const label = (p: typeof period) => p.prefix + " · " + formatIndianDate(p.start) + " – " + formatIndianDate(p.end);
  const canSwitch = () => !pending.busy && (!pending.dirty || window.confirm("Discard unsaved balance sheet changes before switching reports?"));
  const [pending, setPending] = useState<Pending>({ dirty: false, busy: false });
  const query = useQuery({ queryKey: ["balance-sheet", month], queryFn: () => apiGet<Report>(`/admin/balance-sheet?month=${month}`), refetchOnWindowFocus: false, refetchOnReconnect: false });
  return <section className="space-y-5" data-testid="balance-sheet-panel">
    <Heading title="Balance Sheet" text="Choose a completed reporting period. Assets, liabilities and equity are shown at its closing date." />
    <div className="space-y-4 rounded-xl border bg-white p-4">
      <div role="group" aria-label="Report frequency" className="flex flex-wrap gap-2">
        {reportingModes.map(value => <Button key={value} type="button" aria-pressed={mode === value} variant={mode === value ? "default" : "outline"} disabled={pending.busy}
          onClick={() => { if (mode === value || !canSwitch()) return; setMode(value); setYear(latestFinancialYear(value, today)); setSelectedMonth(""); }}>{value}</Button>)}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Financial year (April–March)"><select aria-label="Financial year" className="rounded-md border p-2" value={year} disabled={pending.busy}
          onChange={e => { if (canSwitch()) { setYear(Number(e.target.value)); setSelectedMonth(""); } }}>
          {Array.from({ length: latestFinancialYear(mode, today) - 1900 + 1 }, (_, index) => latestFinancialYear(mode, today) - index).map(y => <option key={y} value={y}>{y}–{y + 1}</option>)}
        </select></Field>
        <Field label="Reporting period"><select aria-label="Reporting period" className="max-w-full rounded-md border p-2" value={month} disabled={pending.busy || periods.length === 1}
          onChange={e => { if (canSwitch()) setSelectedMonth(e.target.value); }}>
          {periods.map(p => <option key={p.month} value={p.month}>{label(p)}</option>)}
        </select></Field>
      </div>
    </div>
    <QueryStatus pending={query.isPending} error={query.error} retry={() => { if (!pending.busy && (!pending.dirty || window.confirm("Discard unsaved balances and reload?"))) void query.refetch(); }} />
    {query.data && !query.isFetching && <Editor key={`${month}:${query.dataUpdatedAt}`} periodLabel={label(period)} report={query.data} onPendingChange={state => { setPending(state); onPendingChange?.(state); }} reload={() => query.refetch()} />}
    {query.isFetching && query.data && <p role="status">Refreshing source figures…</p>}
  </section>;
}
function Editor({ periodLabel, report, onPendingChange, reload }: { periodLabel: string; report: Report; onPendingChange: (state: Pending) => void; reload: () => unknown }) {
  const [balances, setBalances] = useState(() => startBalances(report.saved));
  const [notes, setNotes] = useState(report.saved?.notes ?? "");
  const [reviewed, setReviewed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const listener = useRef(onPendingChange);
  useEffect(() => { listener.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { listener.current({ dirty, busy }); }, [dirty, busy]);
  useEffect(() => () => listener.current({ dirty: false, busy: false }), []);
  useEffect(() => { const block = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", block); return () => window.removeEventListener("beforeunload", block); }, [dirty, busy]);
  const get = (key: Key) => valid(balances[key]) ? paise(balances[key]) : 0n;
  const assets = get("bank") + get("cash") + get("receivables") + get("fixed_assets") + get("other_assets");
  const liabilities = get("loans") + get("payables") + get("tax_payable") + get("other_liabilities");
  const equity = paise(report.recorded_capital) + paise(report.accumulated_profit) + get("opening_capital") + get("opening_retained_earnings") - get("drawings");
  const difference = assets - liabilities - equity;
  const complete = keys.every(key => valid(balances[key]) && (key === "opening_retained_earnings" || !balances[key].startsWith("-")));
  const edit = () => { setDirty(true); setReviewed(false); setProblem(""); };
  const save = async () => {
    if (busy) return;
    setBusy(true); setProblem("");
    try {
      await apiPut("/admin/balance-sheet", { month: report.month, revision: report.saved?.revision ?? null, source_fingerprint: report.source_fingerprint, balances: Object.fromEntries(keys.map(key => [key, balances[key] || null])), reviewed, notes });
      setDirty(false); listener.current({ dirty: false, busy: false }); void reload();
    } catch (error) { setProblem(operationError(error)); }
    finally { setBusy(false); }
  };
  return <div className="space-y-5">
    <div className="flex flex-wrap justify-between gap-3 rounded-xl bg-[#0F2444] p-5 text-white"><div><h2 className="text-lg font-semibold">{periodLabel}</h2><p className="mt-1 text-sm text-slate-300">As at {formatIndianDate(report.as_of)} · {dirty ? "Unsaved draft" : report.status}{report.saved?.reviewed_by ? ` · Last review: ${report.saved.reviewed_by}` : ""}</p></div><Button variant="outline" className="bg-transparent text-white hover:bg-white/10 hover:text-white" disabled={busy} onClick={() => { if (!dirty || window.confirm("Discard unsaved balances and reload source figures?")) void reload(); }}>Reload source figures</Button></div>
    {report.sources_changed && <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">Invoices, payroll, expenses or capital changed after this balance sheet was saved. Review closing balances against the updated figures before reconciling again.</p>}
    {report.warnings.map(warning => <p key={warning} role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{warning}</p>)}
    {report.bank_balances && <div className="rounded-xl border bg-white p-4 text-sm"><p>{report.bank_balances.reconciled_count} of {report.bank_balances.account_count} bank accounts reconciled. Verified bank assets: {display(paise(report.bank_balances.bank_assets))}. Overdrafts: {display(paise(report.bank_balances.overdrafts))} — include these separately in loans and overdrafts.</p><Button type="button" className="mt-3" variant="outline" disabled={busy || !report.bank_balances.available} onClick={() => { setBalances(value => ({ ...value, bank: report.bank_balances!.bank_assets })); edit(); }}>Use reconciled bank assets</Button><p className="mt-2 text-xs text-slate-500">Available only after every tracked bank account is reconciled. Confirm all company bank accounts are included.</p></div>}
    {report.supplier_dues && <p className="rounded-xl border bg-slate-50 p-4 text-sm">Tracked unpaid operating bills at month-end: {display(paise(report.supplier_dues.amount))}. Add unpaid payroll and other supplier obligations when entering Salary and supplier payables. {report.supplier_dues.legacy_count} legacy expense entries still need payment review.</p>}
    <div className="grid gap-3 sm:grid-cols-3">{[["Total assets", assets], ["Total liabilities", liabilities], ["Total owner’s equity", equity]].map(([label, value]) => <div key={String(label)} className="rounded-xl border bg-white p-5"><p className="text-sm text-slate-500">{label as string}</p><p className="mt-2 text-xl font-bold">{display(value as bigint)}</p></div>)}</div>
    <div className={`rounded-xl border p-4 ${complete && difference === 0n ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}><p className="font-semibold" data-testid="balance-sheet-difference">Difference: {display(difference)}</p><p className="mt-1 text-sm">{!complete ? "Closing balances are incomplete. Enter zero for a balance that does not apply." : difference !== 0n ? "Assets must equal liabilities plus equity. Review the difference; no balancing amount is added automatically." : "The accounting equation balances. Verify the underlying figures before marking reviewed."}</p></div>
    <Problem text={problem} />
    <form className="space-y-5" onSubmit={event => { event.preventDefault(); void save(); }}><fieldset disabled={busy} className="space-y-5">
      {groups.map(group => <details open={group.title === "Assets"} key={group.title} className="rounded-xl border bg-white p-5"><summary className="cursor-pointer text-lg font-semibold">{group.title}</summary><div className="mt-4 grid gap-4 md:grid-cols-2">{group.fields.map(([key, label, help]) => <Field key={key} label={label}><Input aria-label={label} type="number" inputMode="decimal" min={key === "opening_retained_earnings" ? "-100000000000000" : "0"} max="100000000000000" step="0.01" value={balances[key]} placeholder="Enter verified amount, or 0 if none" onChange={event => { setBalances(values => ({ ...values, [key]: event.target.value })); edit(); }} /><p className="text-xs text-slate-500">{help}</p></Field>)}</div></details>)}
      <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Included automatically in owner’s equity</h3><dl className="mt-3 space-y-2 text-sm"><div className="flex justify-between gap-4"><dt>Active capital contributions through {formatIndianDate(report.as_of)}</dt><dd className="font-semibold">{display(paise(report.recorded_capital))}</dd></div><div className="flex justify-between gap-4"><dt>Accumulated profit / loss from saved business records</dt><dd className="font-semibold" data-testid="balance-sheet-profit">{display(paise(report.accumulated_profit))}</dd></div></dl><p className="mt-3 text-xs text-slate-500">Profit uses invoice service months, agency payroll and operating expenses through this month. Capital is counted once and is excluded from profit. Closing assets and liabilities must include all outstanding taxes, salary costs and other obligations.</p></div>
      <Field label="Review notes"><Textarea aria-label="Balance sheet notes" maxLength={1000} value={notes} onChange={event => { setNotes(event.target.value); edit(); }} /></Field>
      <label className="flex items-start gap-3 rounded-lg border bg-white p-4 text-sm"><input type="checkbox" className="mt-1 size-4" aria-label="Mark balance sheet reviewed" checked={reviewed} disabled={!complete || difference !== 0n || report.unassigned_invoice_count > 0} onChange={event => { setReviewed(event.target.checked); setDirty(true); }} /><span>I verified the closing balances, opening equity, payroll and taxes. Mark this balanced statement reviewed.</span></label>
      <Button type="submit" disabled={busy || !!report.saved && !dirty}>{busy ? "Saving…" : reviewed ? "Save reviewed balance sheet" : "Save balance sheet draft"}</Button>
    </fieldset></form>
  </div>;
}
