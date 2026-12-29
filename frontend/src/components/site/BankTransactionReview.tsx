import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet } from "@/lib/api";
import { bankMoney, type BankAdjustment, type BankReport, type BookItem, type StatementRow } from "@/lib/banking";
import { formatIndianDate } from "@/lib/calendarDate";
import { selectClass } from "@/lib/operations";

type Account = { code: number; name: string; group: string };
type View = "For review" | "Posted & matched" | "Excluded";
const views: View[] = ["For review", "Posted & matched", "Excluded"];
const pageSize = 20;

type Actions = {
  onMatch: (row: StatementRow, item: BookItem) => void;
  onUnmatch: (row: StatementRow) => void;
  onPost: (row: StatementRow, category: string, code: number | null, notes: string) => void;
  onUndo: (entry: BankAdjustment) => void;
  onStatus: (row: StatementRow, status: "Active" | "Voided") => void;
};

export default function BankTransactionReview({ report, disabled, ...actions }: Actions & { report: BankReport; disabled: boolean }) {
  const [view, setView] = useState<View>("For review");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const chart = useQuery({
    queryKey: ["accounting", "bank-accounts"],
    queryFn: () => apiGet<Account[]>("/admin/accounting/accounts?for_bank=true"),
  });
  const activeEntries = new Map(report.adjustments.filter(entry => entry.status === "Active").map(entry => [entry.statement_id, entry]));
  const posted = report.statement_rows.filter(row => row.match_valid || row.posted_account_code != null);
  const review = report.statement_rows.filter(row => !row.match_valid && row.posted_account_code == null);
  const records = { "For review": review, "Posted & matched": posted, "Excluded": report.voided_rows };
  const filtered = records[view].filter(row =>
    [row.description, row.reference, row.transaction_date].some(value => value.toLowerCase().includes(search.trim().toLowerCase())));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const displayed = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  return <section aria-label="Bank transaction review" className="overflow-hidden rounded-xl border border-slate-200 bg-white">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-4 sm:p-5">
      <div><h2 className="text-lg font-semibold text-slate-900">Bank transactions</h2>
        <p className="mt-1 text-sm text-slate-600">Match a recorded payment or choose an account to post a new entry.</p></div>
      <Input aria-label="Search bank transactions" placeholder="Search description or reference" value={search}
        onChange={event => { setSearch(event.target.value); setPage(0); }} className="max-w-xs" />
    </header>
    <div className="flex flex-wrap gap-x-4 border-b border-slate-200 px-4 sm:px-5" role="group" aria-label="Transaction status">
      {views.map(item => <button type="button" key={item} aria-pressed={view === item}
        className={`flex items-center gap-2 border-b-2 py-3 text-sm font-medium ${view === item ? "border-[#0F2444] text-[#0F2444]" : "border-transparent text-slate-600"}`}
        onClick={() => { setView(item); setPage(0); setSelected(""); }}>
        {item}<span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums">{records[item].length}</span>
      </button>)}
    </div>
    <div className="hidden grid-cols-[7rem_minmax(0,1fr)_8rem_8rem_8rem] gap-3 bg-slate-50 px-5 py-2 text-xs font-semibold text-slate-600 md:grid" aria-hidden>
      <span>Date</span><span>Description</span><span className="text-right">Money out</span><span className="text-right">Money in</span><span className="text-right">Action</span>
    </div>
    {displayed.map(row => {
      const entry = activeEntries.get(row.id);
      const account = chart.data?.find(item => item.code === row.posted_account_code);
      const received = BigInt(row.amount_paise) > 0n;
      const expanded = selected === row.id;
      return <div key={row.id} className="border-b border-slate-100 last:border-b-0">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-3 text-sm md:grid-cols-[7rem_minmax(0,1fr)_8rem_8rem_8rem] md:gap-3 md:px-5">
          <span className="col-start-1 row-start-2 text-xs text-slate-500 md:row-start-1 md:text-sm">{formatIndianDate(row.transaction_date)}</span>
          <div className="col-start-1 row-start-1 min-w-0 md:col-start-2">
            <p className="break-words font-medium text-slate-900">{row.description}</p>
            {row.reference && <p className="break-all text-xs text-slate-500">{row.reference}</p>}
            {row.posted_account_code != null ? <p className="mt-1 text-xs font-medium text-emerald-800">Posted · {row.posted_account_code} {account?.name}</p>
              : row.match_valid ? <p className="mt-1 text-xs font-medium text-emerald-800">Matched · {row.matched_description}</p>
              : (row.suggestions?.length ?? 0) > 0 && view === "For review" ? <p className="mt-1 text-xs font-medium text-[#336B87]">Possible match</p> : null}
          </div>
          <span className="hidden text-right tabular-nums md:block">{received ? "—" : bankMoney(row.amount_paise).slice(1)}</span>
          <span className="hidden text-right tabular-nums md:block">{received ? bankMoney(row.amount_paise) : "—"}</span>
          <span className="col-start-2 row-start-1 text-right font-medium tabular-nums md:hidden">{bankMoney(row.amount_paise)}</span>
          <div className="col-start-2 row-start-2 flex justify-end md:col-start-5 md:row-start-1">
            {view === "Excluded" ? <Button size="sm" variant="outline" disabled={disabled} onClick={() => actions.onStatus(row, "Active")}>Reinstate</Button>
              : <Button size="sm" variant={view === "For review" && !expanded ? "default" : "outline"} disabled={disabled}
                aria-expanded={expanded} aria-label={`${expanded ? "Close" : "Review"} ${row.description}`}
                onClick={() => setSelected(expanded ? "" : row.id)}>{expanded ? "Close" : view === "For review" ? "Review" : "Details"}</Button>}
          </div>
        </div>
        {expanded && <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-4 md:px-5">
          {row.posted_account_code != null && entry ? <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="text-sm font-semibold">Posted to {row.posted_account_code} {account?.name}</p>
              {entry.notes && <p className="text-sm text-slate-600">{entry.notes}</p>}</div>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => actions.onUndo(entry)}>Undo posting</Button>
          </div> : row.match ? <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">{row.match_valid ? row.matched_description : "The match needs review."}</p>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => actions.onUnmatch(row)}>Unmatch</Button>
          </div> : <ReviewActions key={row.id} row={row} disabled={disabled} accounts={chart.data ?? []}
            accountError={chart.isError} retryAccounts={() => void chart.refetch()} legacyEntry={entry} {...actions} />}
        </div>}
      </div>;
    })}
    {!displayed.length && <p className="p-5 text-sm text-slate-600">{search ? "No transactions match your search." : view === "For review" ? "No transactions to review for this month." : "No transactions in this view."}</p>}
    {filtered.length > pageSize && <div className="flex flex-wrap items-center justify-end gap-3 p-4 text-sm">
      <span className="text-slate-600">{currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, filtered.length)} of {filtered.length}</span>
      <Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
      <Button size="sm" variant="outline" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</Button>
    </div>}
  </section>;
}

function ReviewActions({ row, disabled, accounts, accountError, retryAccounts, legacyEntry, onMatch, onPost, onUndo, onStatus }:
  Actions & { row: StatementRow; disabled: boolean; accounts: Account[]; accountError: boolean; retryAccounts: () => void; legacyEntry?: BankAdjustment }) {
  const [bookRef, setBookRef] = useState("");
  const [category, setCategory] = useState("");
  const [code, setCode] = useState("");
  const [query, setQuery] = useState("");
  const [notes, setNotes] = useState("");
  const options = accounts.filter(item => String(item.code) === code || `${item.code} ${item.name} ${item.group}`.toLowerCase().includes(query.trim().toLowerCase()));
  const possibleMatch = row.suggestions?.find(item => item.source_ref === bookRef);
  const legacyOptions = BigInt(row.amount_paise) > 0n ? ["Transfer in", "Loan received", "Interest income"]
    : ["Transfer out", "Loan repaid", "Owner drawings", "Bank charge", "GST payment", "ESIC payment", "Tax / statutory payment"];

  return <>
    {(row.suggestions?.length ?? 0) > 0 && <div className="flex flex-wrap items-center gap-2">
      <select aria-label={`Book match for ${row.description}`} className={`${selectClass} max-w-xl`} value={bookRef}
        disabled={disabled} onChange={event => setBookRef(event.target.value)}>
        <option value="">Choose the existing payment</option>
        {row.suggestions?.map(item => <option key={item.source_ref} value={item.source_ref}>{formatIndianDate(item.transaction_date)} · {item.description} · {item.reference}</option>)}
      </select>
      <Button size="sm" variant="outline" disabled={disabled || !possibleMatch} onClick={() => possibleMatch && onMatch(row, possibleMatch)}>Confirm match</Button>
    </div>}
    {legacyEntry ? <div className="flex flex-wrap items-center gap-3 text-sm">
      <span>Existing adjustment · {legacyEntry.category}</span>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => onUndo(legacyEntry)}>Undo adjustment</Button>
    </div> : <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span className="block font-medium">Find an account</span>
          <Input placeholder="Code or name, e.g. 1050" value={query} disabled={disabled} onChange={event => setQuery(event.target.value)} /></label>
        <label className="space-y-1 text-sm"><span className="block font-medium">Category account</span>
          <select aria-label="Category account" className={`${selectClass} w-full`} value={code} disabled={disabled || !accounts.length}
            onChange={event => setCode(event.target.value)}>
            <option value="">{accountError ? "Accounts unavailable" : !accounts.length ? "Loading accounts…" : !options.length ? "No matching accounts" : "Choose code and account"}</option>
            {options.map(item => <option key={item.code} value={item.code}>{item.code} · {item.name} ({item.group})</option>)}
          </select></label>
      </div>
      {accountError && <Button size="sm" variant="outline" onClick={retryAccounts}>Reload accounts</Button>}
      <label className="block text-sm"><span className="mb-1 block font-medium">Memo <span className="font-normal text-slate-500">(optional)</span></span>
        <Input value={notes} maxLength={500} disabled={disabled} placeholder="Employee ID, client or other reference" onChange={event => setNotes(event.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={disabled || !code} onClick={() => {
          if (!row.suggestions?.length || window.confirm("A recorded payment may match. Post this as a separate transaction?"))
            onPost(row, "Chart of accounts", Number(code), notes.trim());
        }}>Post to account</Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onStatus(row, "Voided")}>Exclude row</Button>
      </div>
      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer">Bank-only adjustments</summary>
        <p className="my-2">Use these adjustment types for the existing reconciliation workflow.</p>
        <div className="flex flex-wrap gap-2">
          <select aria-label={`Adjustment category for ${row.description}`} className={selectClass} value={category} disabled={disabled}
            onChange={event => setCategory(event.target.value)}><option value="">Choose adjustment type</option>
            {legacyOptions.map(option => <option key={option}>{option}</option>)}</select>
          <Button size="sm" variant="outline" disabled={disabled || !category}
            onClick={() => { if (window.confirm(`Record a bank-only adjustment as “${category}”?`)) onPost(row, category, null, notes.trim()); }}>Record adjustment</Button>
        </div>
      </details>
    </>}
  </>;
}
