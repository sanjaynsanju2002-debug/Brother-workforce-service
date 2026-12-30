import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { JournalBalanceStatement, type JournalStatement } from "./BalanceStatement";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiGet, apiPost } from "@/lib/api";
import { latestFinancialYear, reportingModes, reportingPeriods, type ReportingMode } from "@/lib/balancePeriods";
import { formatIndianDate } from "@/lib/calendarDate";
import { indiaToday } from "@/lib/finance";
import { operationError } from "@/lib/operations";
import { Field, Heading, Problem, QueryStatus } from "../operations/Common";

type Account = { code: number; name: string; group: string };
type Amount = string | null;
type Line = { account_code: number; debit: Amount; credit: Amount };
type Voucher = { id: string; entry_date: string; description: string; reference: string; lines: Line[] };
type LedgerLine = Omit<Voucher, "lines"> & { voucher: string; debit: Amount; credit: Amount; running: string };
type Page<T> = { items: T[]; has_more: boolean };
type Report = JournalStatement & {
  trial: (Account & { debit: Amount; credit: Amount })[];
  trial_totals: { debit: Amount; credit: Amount; difference: Amount };
};
type View = "Journal" | "General Ledger" | "Trial Balance" | "Balance Sheet" | "Accounts";
type Pending = { dirty: boolean; busy: boolean };
const views: View[] = ["Journal", "General Ledger", "Trial Balance", "Balance Sheet", "Accounts"];
const path = "/admin/accounting";
const selectClass = "h-10 max-w-full rounded-md border bg-white px-2 text-sm";
const panel = "space-y-4 rounded-xl border bg-white p-4";
const currency = new Intl.NumberFormat("en-IN");

function toPaise(value: string) {
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return value.startsWith("-") ? -paise : paise;
}

function displayPaise(value: bigint) {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? "-" : ""}₹${currency.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}

const showMoney = (value: Amount) => value === null ? "—" : displayPaise(toPaise(value));
const validMoney = (value: string) => /^\d{1,15}(?:\.\d{1,2})?$/.test(value) && toPaise(value) > 0n;
const newLine = (key: number) => ({ key, code: "", side: key === 1 ? "Credit" : "Debit", amount: "" });
const freshVoucher = () => ({ id: "", entry_date: indiaToday(), description: "", reference: "", lines: [newLine(0), newLine(1)] });

function Pagination({ page, more, navigate }: { page: number; more: boolean; navigate: (page: number) => void }) {
  return <div className="flex items-center gap-3">
    <Button type="button" variant="outline" disabled={page === 1} onClick={() => navigate(page - 1)}>Previous</Button>
    <span className="text-sm">Page {page}</span>
    <Button type="button" variant="outline" disabled={!more || page === 10000} onClick={() => navigate(page + 1)}>Next</Button>
  </div>;
}

export default function Accounting({ onPendingChange }: { onPendingChange: (state: Pending) => void }) {
  const today = indiaToday();
  const [view, setView] = useState<View>("Journal");
  const [mode, setMode] = useState<ReportingMode>("Annual");
  const [year, setYear] = useState(() => latestFinancialYear("Annual", today));
  const [selectedMonth, setSelectedMonth] = useState("");
  const [accountCode, setAccountCode] = useState(1010);
  const [ledgerPage, setLedgerPage] = useState(1);
  const periods = reportingPeriods(year, mode, today);
  const period = periods.find(p => p.month === selectedMonth) ?? periods.at(-1);
  const cutoff = period && period.end > today ? today : period?.end ?? "";
  const [pending, setPending] = useState<Pending>({dirty: false, busy: false});
  const onPending = useRef(onPendingChange);
  useEffect(() => { onPending.current = onPendingChange; }, [onPendingChange]);
  useEffect(() => { onPending.current(pending); }, [pending]);
  useEffect(() => () => onPending.current({dirty: false, busy: false}), []);
  useEffect(() => {
    const block = (event: BeforeUnloadEvent) => {
      if (pending.dirty || pending.busy) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", block);
    return () => window.removeEventListener("beforeunload", block);
  }, [pending]);

  const chart = useQuery({ queryKey: ["accounting", "accounts"], queryFn: () => apiGet<Account[]>(`${path}/accounts`) });
  const report = useQuery({ queryKey: ["accounting", "reports", cutoff],
    queryFn: () => apiGet<Report>(`${path}/reports?as_of=${cutoff}`),
    enabled: Boolean(cutoff) && (view === "Trial Balance" || view === "Balance Sheet") });
  const ledger = useQuery({ queryKey: ["accounting", "ledger", accountCode, cutoff, ledgerPage],
    queryFn: () => apiGet<Page<LedgerLine> & {closing: Amount}>(`${path}/ledger?account_code=${accountCode}&as_of=${cutoff}&page=${ledgerPage}`),
    enabled: Boolean(cutoff) && view === "General Ledger" });

  function changeView(next: View) {
    if (next === view || pending.busy) return;
    if (pending.dirty && !window.confirm("Discard this unposted voucher?")) return;
    setPending({dirty: false, busy: false});
    setView(next);
  }

  return <section className="space-y-5">
    <Heading title="Accounting" text="Post double-entry vouchers and review the ledger and financial reports." />
    <div role="group" aria-label="Accounting views" className="flex flex-wrap gap-2">
      {views.map(item => <Button key={item} type="button" variant={view === item ? "default" : "outline"}
        aria-pressed={view === item} disabled={pending.busy} onClick={() => changeView(item)}>{item}</Button>)}
    </div>
    <QueryStatus pending={chart.isPending} error={chart.error} retry={chart.refetch} />
    {chart.data && view === "Journal" && <Journal accounts={chart.data} setPending={setPending} />}
    {chart.data && view === "Accounts" && <div className={panel}><Table>
      <TableCaption>Chart of accounts</TableCaption>
      <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Account</TableHead><TableHead>Report group</TableHead></TableRow></TableHeader>
      <TableBody>{chart.data.map(a => <TableRow key={a.code}><TableCell>{a.code}</TableCell><TableCell>{a.name}</TableCell><TableCell>{a.group}</TableCell></TableRow>)}</TableBody>
    </Table></div>}
    {!["Journal", "Accounts"].includes(view) && <div className={panel}>
      <div role="group" aria-label="Report frequency" className="flex flex-wrap gap-2">
        {reportingModes.map(item => <Button key={item} type="button" variant={mode === item ? "default" : "outline"} aria-pressed={mode === item}
          onClick={() => { if (item !== mode) { setMode(item); setYear(latestFinancialYear(item, today)); setSelectedMonth(""); setLedgerPage(1); } }}>{item}</Button>)}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Financial year (April–March)">
          <select aria-label="Financial year" className={selectClass} value={year} onChange={e => { setYear(Number(e.target.value)); setSelectedMonth(""); setLedgerPage(1); }}>
            {Array.from({length: latestFinancialYear(mode, today) - 1900 + 1}, (_, i) => latestFinancialYear(mode, today) - i)
              .map(y => <option key={y} value={y}>{y}–{y + 1}</option>)}
          </select>
        </Field>
        <Field label="Reporting period">
          <select aria-label="Reporting period" className={selectClass} value={period?.month ?? ""} onChange={e => { setSelectedMonth(e.target.value); setLedgerPage(1); }}>
            {periods.map(p => <option key={p.month} value={p.month}>{p.prefix} through {formatIndianDate(p.end > today ? today : p.end)}</option>)}
          </select>
        </Field>
        {view === "General Ledger" && chart.data && <Field label="Account">
          <select aria-label="Ledger account" className={selectClass} value={accountCode} onChange={e => { setAccountCode(Number(e.target.value)); setLedgerPage(1); }}>
            {chart.data.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
          </select>
        </Field>}
      </div>
      {view === "General Ledger" ? <>
        <QueryStatus pending={ledger.isPending} error={ledger.error} retry={ledger.refetch} />
        {ledger.data && <>
          <p className="text-sm">Closing balance {showMoney(ledger.data.closing)} (debit positive)</p>
          {ledger.data.items.length === 0 ? <p className="text-sm text-slate-600">No account entries through this date.</p> : <Table>
            <TableHeader><TableRow>{["Date", "Voucher", "Description", "Reference", "Debit", "Credit", "Running Dr/(Cr)"].map(item => <TableHead key={item}>{item}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{ledger.data.items.map(line => <TableRow key={line.id}>
              <TableCell>{formatIndianDate(line.entry_date)}</TableCell><TableCell>{line.voucher}</TableCell><TableCell className="whitespace-normal">{line.description}</TableCell><TableCell className="whitespace-normal">{line.reference}</TableCell>
              <AmountCell amount={line.debit} /><AmountCell amount={line.credit} /><AmountCell amount={line.running} />
            </TableRow>)}</TableBody>
          </Table>}
          <Pagination page={ledgerPage} more={ledger.data.has_more} navigate={setLedgerPage} />
        </>}
      </> : <>
        <QueryStatus pending={report.isPending} error={report.error} retry={report.refetch} />
        {report.data && <>
          <p className="text-sm text-slate-600">{report.data.bank_posting_count ? "Includes categorized bank transactions through the selected date." : report.data.voucher_count ? "Draft from posted vouchers. Verify the figures against your records." : "No vouchers have been posted through this date."}</p>
          {view === "Trial Balance" ? <TrialBalance report={report.data} /> : <JournalBalanceStatement report={report.data} refresh={() => { void report.refetch(); }} busy={report.isFetching} />}
        </>}
      </>}
    </div>}
  </section>;
}

function AmountCell({ amount }: { amount: Amount }) {
  return <TableCell className="text-right tabular-nums">{showMoney(amount)}</TableCell>;
}

function TrialBalance({ report }: { report: Report }) {
  return <Table>
    <TableCaption>Trial balance as of {formatIndianDate(report.as_of)}</TableCaption>
    <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Account</TableHead><TableHead>Group</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
    <TableBody>{report.trial.map(a => <TableRow key={a.code}><TableCell>{a.code}</TableCell><TableCell>{a.name}</TableCell><TableCell>{a.group}</TableCell><AmountCell amount={a.debit} /><AmountCell amount={a.credit} /></TableRow>)}</TableBody>
    <TableFooter><TableRow><TableHead scope="row" colSpan={3}>Totals</TableHead><AmountCell amount={report.trial_totals.debit} /><AmountCell amount={report.trial_totals.credit} /></TableRow>
      <TableRow><TableHead scope="row" colSpan={4}>Debit less credit</TableHead><AmountCell amount={report.trial_totals.difference} /></TableRow></TableFooter>
  </Table>;
}

function Journal({ accounts, setPending }: { accounts: Account[]; setPending: (state: Pending) => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(freshVoucher);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState("");
  const [page, setPage] = useState(1);
  const key = useRef(2);
  const list = useQuery({ queryKey: ["accounting", "vouchers", page], queryFn: () => apiGet<Page<Voucher>>(`${path}/vouchers?page=${page}`) });
  const names = new Map(accounts.map(a => [a.code, a.name]));
  const total = (side: string) => draft.lines.reduce((sum, line) =>
    sum + (line.side === side && validMoney(line.amount) ? toPaise(line.amount) : 0n), 0n);
  const debits = total("Debit");
  const credits = total("Credit");
  const change = (next: typeof draft) => { setDraft(next); setPending({dirty: true, busy: false}); setProblem(""); setSaved(""); };

  async function post(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!draft.lines.every(line => line.code && validMoney(line.amount)) || debits !== credits) {
      setProblem("Choose an account and a positive amount for each line. Total debits and credits must agree.");
      return;
    }
    setProblem("");
    setBusy(true);
    setPending({dirty: true, busy: true});
    try {
      const savedVoucher = await apiPost<Voucher>(`${path}/vouchers`, {...draft, lines: draft.lines.map(line => ({
        account_code: Number(line.code), debit: line.side === "Debit" ? line.amount : null, credit: line.side === "Credit" ? line.amount : null,
      }))});
      setDraft(freshVoucher());
      setSaved(`Voucher ${savedVoucher.id} posted.`);
      setPage(1);
      setPending({dirty: false, busy: false});
      void queryClient.invalidateQueries({queryKey: ["accounting"]});
      void queryClient.invalidateQueries({queryKey: ["balance-sheet"]});
    } catch (error) {
      setProblem(operationError(error));
      setPending({dirty: true, busy: false});
    } finally { setBusy(false); }
  }

  return <>
    <form className={panel} onSubmit={post}>
      <div><h2 className="text-lg font-semibold">Post a voucher</h2>
        <p className="mt-1 text-sm text-slate-600">Use a unique voucher number. For changes to a posted voucher, enter a correcting voucher and reference the original.</p>
        <p className="mt-1 text-sm text-slate-600">Enter verified opening balances first. Saved operating expenses, their payments and bank charges appear automatically in the ledger and statements.</p>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Voucher number"><Input aria-label="Voucher number" inputMode="numeric" pattern="[1-9][0-9]{0,14}" required value={draft.id} onChange={e => change({...draft, id: e.target.value})} /></Field>
          <Field label="Posting date"><Input aria-label="Posting date" type="date" required max={indiaToday()} value={draft.entry_date} onChange={e => change({...draft, entry_date: e.target.value})} /></Field>
          <Field label="Description"><Input aria-label="Description" required maxLength={240} value={draft.description} onChange={e => change({...draft, description: e.target.value})} /></Field>
          <Field label="Document or party reference"><Input aria-label="Document or party reference" maxLength={150} value={draft.reference} onChange={e => change({...draft, reference: e.target.value})} /></Field>
        </div>
        {draft.lines.map((line, index) => {
          const update = (fields: Partial<typeof line>) => change({...draft, lines: draft.lines.map(item => item.key === line.key ? {...item, ...fields} : item)});
          return <div key={line.key} className="grid items-end gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_auto_minmax(0,1fr)_auto]">
            <Field label={`Account ${index + 1}`}><select aria-label={`Account ${index + 1}`} className={`w-full ${selectClass}`} required value={line.code} onChange={e => update({code: e.target.value})}>
              <option value="">Select an account</option>{accounts.map(a => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}
            </select></Field>
            <Field label="Side"><select aria-label={`Side ${index + 1}`} className={selectClass} value={line.side} onChange={e => update({side: e.target.value})}><option>Debit</option><option>Credit</option></select></Field>
            <Field label="Amount (₹)"><Input aria-label={`Amount ${index + 1}`} inputMode="decimal" required value={line.amount} onChange={e => update({amount: e.target.value})} /></Field>
            <Button type="button" variant="outline" disabled={draft.lines.length <= 2} aria-label={`Remove line ${index + 1}`}
              onClick={() => change({...draft, lines: draft.lines.filter(item => item.key !== line.key)})}>Remove</Button>
          </div>;
        })}
        <div className="flex flex-wrap items-center gap-4">
          <Button type="button" variant="outline" disabled={draft.lines.length >= 100} onClick={() => change({...draft, lines: [...draft.lines, newLine(key.current++)]})}>Add line</Button>
          <span className="text-sm tabular-nums" aria-live="polite">Debits {displayPaise(debits)} · Credits {displayPaise(credits)} · Difference {displayPaise(debits - credits)}</span>
        </div>
        <Button type="submit">{busy ? "Posting…" : "Post voucher"}</Button>
      </fieldset>
      <Problem text={problem} />
      {saved && <p role="status" className="text-sm">{saved}</p>}
    </form>
    <div className={panel}>
      <h2 className="text-lg font-semibold">Posted vouchers</h2>
      <QueryStatus pending={list.isPending} error={list.error} retry={list.refetch} />
      {list.data && <>
        {list.data.items.length === 0 && <p className="text-sm text-slate-600">No vouchers on this page.</p>}
        {list.data.items.map(voucher => <details key={voucher.id} className="rounded-lg border p-3">
          <summary className="cursor-pointer break-words text-sm font-medium">Voucher {voucher.id} · {formatIndianDate(voucher.entry_date)} · {voucher.description}</summary>
          {voucher.reference && <p className="mt-2 break-words text-sm">Reference {voucher.reference}</p>}
          <Table>
            <TableHeader><TableRow><TableHead>Account</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
            <TableBody>{voucher.lines.map((line, i) => <TableRow key={i}>
              <TableCell>{line.account_code} {names.get(line.account_code)}</TableCell><AmountCell amount={line.debit} /><AmountCell amount={line.credit} />
            </TableRow>)}</TableBody>
          </Table>
        </details>)}
        <Pagination page={page} more={list.data.has_more} navigate={setPage} />
      </>}
    </div>
  </>;
}
