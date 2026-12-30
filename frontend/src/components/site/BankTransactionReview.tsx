import { useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Ellipsis } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet } from "@/lib/api";
import { bankMoney, decimalPaise, type BankAdjustment, type BankReport, type BookItem, type StatementRow } from "@/lib/banking";
import { formatIndianDate } from "@/lib/calendarDate";
import { selectClass } from "@/lib/operations";

type Account = { code: number; name: string; group: string };
type View = "For review" | "Posted & matched" | "Excluded";
type Direction = "all" | "spent" | "received";
type Filters = { from: string; to: string; direction: Direction; search: string };
const views: View[] = ["For review", "Posted & matched", "Excluded"];
const pageSize = 20;
const emptyFilters: Filters = { from: "", to: "", direction: "all", search: "" };
const accountLabel = (account: Account) => `${account.code} · ${account.name}`;

type Actions = {
  onMatch: (row: StatementRow, item: BookItem) => void;
  onUnmatch: (row: StatementRow) => void;
  onPost: (row: StatementRow, category: string, code: number | null, notes: string) => void;
  onUndo: (entry: BankAdjustment) => void;
  onStatus: (row: StatementRow, status: "Active" | "Voided") => void;
};

export default function BankTransactionReview({ report, disabled, ...actions }: Actions & { report: BankReport; disabled: boolean }) {
  const [view, setView] = useState<View>("For review");
  const [draftFilters, setDraftFilters] = useState<Filters>(emptyFilters);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [filterError, setFilterError] = useState("");
  const [page, setPage] = useState(0);
  const chart = useQuery({
    queryKey: ["accounting", "bank-accounts"],
    queryFn: () => apiGet<Account[]>("/admin/accounting/accounts?for_bank=true"),
  });
  const entries = new Map(report.adjustments.filter(entry => entry.status === "Active").map(entry => [entry.statement_id, entry]));
  const posted = report.statement_rows.filter(row => row.match_valid || row.posted_account_code != null);
  const review = report.statement_rows.filter(row => !row.match_valid && row.posted_account_code == null);
  const records = { "For review": review, "Posted & matched": posted, "Excluded": report.voided_rows };
  const query = filters.search.trim().toLowerCase();
  const filteredByUser = Boolean(filters.from || filters.to || query || filters.direction !== "all");
  const accountNames = new Map(chart.data?.map(item => [item.code, accountLabel(item)]));
  const filtered = records[view].filter(row => {
    const spent = row.amount_paise.startsWith("-");
    const date = row.transaction_date;
    const account = row.posted_account_code == null ? "" : accountNames.get(row.posted_account_code) ?? String(row.posted_account_code);
    return (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to) &&
      (filters.direction === "all" || spent === (filters.direction === "spent")) &&
      (!query || [row.description, row.reference, date, formatIndianDate(date), decimalPaise(row.amount_paise), account]
        .some(value => value.toLowerCase().includes(query)));
  });
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1));
  const displayed = filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  const updateFilter = <Key extends keyof Filters>(field: Key, value: Filters[Key]) => {
    setDraftFilters(current => ({ ...current, [field]: value }));
    setFilterError("");
  };

  return <section aria-label="Bank transaction review" className="@container/bank rounded-xl border border-slate-200 bg-white text-slate-900">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5">
      <div role="group" aria-label="Transaction status" className="flex flex-wrap gap-1">
        {views.map(item => <button type="button" key={item} aria-pressed={view === item}
          className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${view === item ? "bg-[#0F2444] text-white" : "text-slate-600 hover:bg-slate-100"}`}
          onClick={() => { setView(item); setPage(0); }}>
          {item}<span className={`rounded px-1.5 text-xs tabular-nums ${view === item ? "bg-white/20" : "bg-slate-100"}`}>{records[item].length}</span>
        </button>)}
      </div>
    </header>
    <form aria-label="Bank transaction filters" className="space-y-2 border-b border-slate-200 px-4 py-3 sm:px-5"
      onSubmit={event => {
        event.preventDefault();
        if (draftFilters.from && draftFilters.to && draftFilters.from > draftFilters.to) {
          setFilterError("Choose a From date on or before the To date.");
          return;
        }
        setFilters({ ...draftFilters });
        setPage(0);
      }}>
      <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <label className="min-w-0 space-y-1 text-xs font-medium"><span className="block">From date</span>
          <Input type="date" value={draftFilters.from} aria-invalid={!!filterError}
            onChange={event => updateFilter("from", event.target.value)} className="h-9 w-full sm:w-36" />
        </label>
        <label className="min-w-0 space-y-1 text-xs font-medium"><span className="block">To date</span>
          <Input type="date" value={draftFilters.to} aria-invalid={!!filterError}
            onChange={event => updateFilter("to", event.target.value)} className="h-9 w-full sm:w-36" />
        </label>
        <label className="min-w-0 space-y-1 text-xs font-medium"><span className="block">Type</span>
          <select aria-label="Filter by transaction direction" className={`${selectClass} h-9 w-full sm:w-auto`}
            value={draftFilters.direction} onChange={event => updateFilter("direction", event.target.value as Direction)}>
            <option value="all">All transactions</option><option value="spent">Spent</option><option value="received">Received</option>
          </select>
        </label>
        <label className="min-w-0 space-y-1 text-xs font-medium"><span className="block">Search</span>
          <Input aria-label="Search bank transactions" placeholder="Details, reference, amount or code" value={draftFilters.search}
            onChange={event => updateFilter("search", event.target.value)} className="h-9 w-full sm:w-60" />
        </label>
        <div className="col-span-2 flex gap-2">
          <Button type="submit" size="sm" variant="outline">Apply filters</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!filteredByUser && draftFilters === emptyFilters}
            onClick={() => { setDraftFilters(emptyFilters); setFilters(emptyFilters); setFilterError(""); setPage(0); }}>Clear filters</Button>
        </div>
      </div>
      {filterError && <p role="alert" className="text-sm text-red-700">{filterError}</p>}
      {filteredByUser && <p role="status" className="text-xs text-slate-600">Showing {filtered.length} of {records[view].length} transactions</p>}
    </form>
    {chart.isError && <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm">
      Chart of accounts could not be loaded. <Button size="sm" variant="outline" onClick={() => void chart.refetch()}>Reload accounts</Button>
    </div>}
    <table aria-label="Bank transactions" className="block w-full text-sm @min-[50rem]/bank:table @min-[50rem]/bank:table-fixed">
      <thead className="sr-only bg-[#eaf0f6] text-left text-xs font-semibold text-[#324760] @min-[50rem]/bank:not-sr-only">
        <tr className="border-b border-slate-200">
          <th scope="col" className="w-[8rem] px-3 py-2.5">Transaction date</th>
          <th scope="col" className="px-3 py-2.5">Bank details</th>
          <th scope="col" className="w-[29%] px-3 py-2.5">Categorize or match</th>
          <th scope="col" className="w-[7rem] px-3 py-2.5 text-right">Spent</th>
          <th scope="col" className="w-[7rem] px-3 py-2.5 text-right">Received</th>
          <th scope="col" className="w-[7.25rem] px-3 py-2.5 text-right">Action</th>
        </tr>
      </thead>
      <tbody className="block @min-[50rem]/bank:table-row-group">
        {displayed.map(row => <TransactionRow key={`${view}:${row.id}`} row={row} view={view} disabled={disabled}
          accounts={chart.data ?? []} entry={entries.get(row.id)} {...actions} />)}
      </tbody>
    </table>
    {!displayed.length && <p className="p-5 text-sm text-slate-600">{filteredByUser ? "No transactions match these filters." : view === "For review" ? "No transactions to review for this month." : "No transactions in this view."}</p>}
    {filtered.length > pageSize && <div className="flex flex-wrap items-center justify-end gap-3 p-4 text-sm">
      <span className="text-slate-600">{currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, filtered.length)} of {filtered.length}</span>
      <Button size="sm" variant="outline" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</Button>
      <Button size="sm" variant="outline" disabled={(currentPage + 1) * pageSize >= filtered.length} onClick={() => setPage(currentPage + 1)}>Next</Button>
    </div>}
  </section>;
}

function TransactionRow({ row, view, entry, accounts, disabled, onMatch, onUnmatch, onPost, onUndo, onStatus }:
  Actions & { row: StatementRow; view: View; entry?: BankAdjustment; accounts: Account[]; disabled: boolean }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [accountTextEdited, setAccountTextEdited] = useState(false);
  const [bookRef, setBookRef] = useState("");
  const [notes, setNotes] = useState("");
  const [expanded, setExpanded] = useState(false);
  const suggestions = row.suggestions ?? [];
  const match = suggestions.length === 1 ? suggestions[0] : suggestions.find(item => item.source_ref === bookRef);
  const postedAccount = accounts.find(item => item.code === row.posted_account_code);
  const canCategorize = view === "For review" && !row.match && !entry;
  const readyToAdd = account != null && !accountTextEdited;
  const spent = row.amount_paise.startsWith("-");
  const amount = bankMoney(row.amount_paise.replace(/^-/, ""));
  const post = () => {
    if (!account || !readyToAdd) return;
    if (suggestions.length && !window.confirm("A recorded payment may match. Add this as a separate transaction?")) return;
    onPost(row, "Chart of accounts", account.code, notes.trim());
  };

  return <>
    <tr className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 border-b border-slate-200 px-3 py-2.5 hover:bg-slate-50 @min-[50rem]/bank:table-row @min-[50rem]/bank:px-0 @min-[50rem]/bank:py-0 [&>td]:py-1 @min-[50rem]/bank:[&>td]:px-3 @min-[50rem]/bank:[&>td]:py-2.5">
      <td className="col-start-1 row-start-2 whitespace-nowrap text-xs text-slate-500 @min-[50rem]/bank:text-sm">
        <time dateTime={row.transaction_date}>{formatIndianDate(row.transaction_date)}</time>
      </td>
      <td className="col-start-1 row-start-1 min-w-0 break-words font-medium">
        {row.description}{row.reference && <span className="block break-all text-xs font-normal text-slate-500">{row.reference}</span>}
      </td>
      <td className="col-span-2 row-start-3 min-w-0">
        {row.posted_account_code != null ? <p className="text-sm font-medium text-teal-800">Posted · {postedAccount ? accountLabel(postedAccount) : row.posted_account_code}</p>
          : row.match ? <p className={row.match_valid ? "font-medium text-teal-800" : "font-medium text-amber-800"}>{row.match_valid ? `Matched · ${row.matched_description ?? ""}` : "Match needs review"}</p>
          : entry ? <p className="text-slate-600">{entry.category}</p>
          : canCategorize ? <div className="space-y-1.5">
            {suggestions.length === 1 && <p className="break-words text-xs text-slate-600">
              <span className="mr-1.5 rounded bg-teal-50 px-1.5 py-0.5 font-semibold text-teal-800">Possible match</span>
              {suggestions[0].description} · {formatIndianDate(suggestions[0].transaction_date)}
            </p>}
            {suggestions.length > 1 && <select aria-label={`Book match for ${row.description}`} className={`${selectClass} w-full`} value={bookRef}
              disabled={disabled} onChange={event => setBookRef(event.target.value)}>
              <option value="">{suggestions.length} possible matches</option>
              {suggestions.map(item => <option key={item.source_ref} value={item.source_ref}>{formatIndianDate(item.transaction_date)} · {item.description} · {item.reference}</option>)}
            </select>}
            <AccountPicker accounts={accounts} value={account} onChange={value => { setAccount(value); setAccountTextEdited(false); }}
              onEdit={setAccountTextEdited} disabled={disabled} description={row.description} />
          </div> : null}
      </td>
      <td className={`col-start-2 row-start-1 whitespace-nowrap text-right tabular-nums ${spent ? "" : "hidden @min-[50rem]/bank:table-cell"}`}>
        {spent && <><span className="mr-1 text-xs text-slate-500 @min-[50rem]/bank:hidden">Spent</span>{amount}</>}
      </td>
      <td className={`col-start-2 row-start-1 whitespace-nowrap text-right tabular-nums ${spent ? "hidden @min-[50rem]/bank:table-cell" : "text-teal-800"}`}>
        {!spent && <><span className="mr-1 text-xs text-slate-500 @min-[50rem]/bank:hidden">Received</span>{amount}</>}
      </td>
      <td className="col-span-2 row-start-4 text-right">
        <div className="flex items-center justify-end gap-1">
          {view === "Excluded" ? <Button size="sm" variant="outline" disabled={disabled} onClick={() => onStatus(row, "Active")}>Reinstate</Button>
            : <>
              {canCategorize && (!readyToAdd && suggestions.length
                ? <Button size="sm" variant="outline" disabled={disabled || !match} onClick={() => match && onMatch(row, match)}>Match</Button>
                : <Button size="sm" disabled={disabled || !readyToAdd} onClick={post}>Add</Button>)}
              <Button size="icon-sm" variant="ghost" aria-expanded={expanded} aria-label={`Details for ${row.description}`}
                onClick={() => setExpanded(!expanded)}><Ellipsis aria-hidden /></Button>
            </>}
        </div>
      </td>
    </tr>
    {expanded && <tr className="block border-b border-slate-200 bg-slate-50 @min-[50rem]/bank:table-row">
      <td colSpan={6} className="block space-y-3 p-3 @min-[50rem]/bank:table-cell @min-[50rem]/bank:px-5">
        {row.posted_account_code != null && entry ? <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">{entry.notes || row.description}</p>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => onUndo(entry)}>Undo posting</Button>
        </div> : row.match ? <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">{row.match_valid ? row.matched_description : "The match needs review."}</p>
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => onUnmatch(row)}>Unmatch</Button>
        </div> : entry ? <Button size="sm" variant="outline" disabled={disabled} onClick={() => onUndo(entry)}>Undo adjustment</Button>
          : <>
            <label className="block max-w-lg text-sm"><span className="mb-1 block font-medium">Memo <span className="font-normal text-slate-500">(optional)</span></span>
              <Input value={notes} maxLength={500} disabled={disabled} placeholder="Employee ID, client or other reference" onChange={event => setNotes(event.target.value)} /></label>
            <div className="flex flex-wrap items-start gap-2">
              {readyToAdd && match && <Button size="sm" variant="outline" disabled={disabled} onClick={() => onMatch(row, match)}>Match existing payment</Button>}
              <Button size="sm" variant="outline" disabled={disabled} onClick={() => onStatus(row, "Voided")}>Exclude row</Button>
              <LegacyAdjustment row={row} disabled={disabled} notes={notes} onPost={onPost} />
            </div>
          </>}
      </td>
    </tr>}
  </>;
}

function AccountPicker({ accounts, value, onChange, onEdit, disabled, description }: {
  accounts: Account[]; value: Account | null; onChange: (value: Account | null) => void;
  onEdit: (edited: boolean) => void; disabled: boolean; description: string;
}) {
  return <Combobox.Root items={accounts} value={value} onValueChange={onChange} itemToStringLabel={accountLabel}
    onInputValueChange={(input, detail) => {
      if (detail.reason === "input-change" || detail.reason === "input-clear")
        onEdit(value != null && input !== accountLabel(value));
    }}
    isItemEqualToValue={(item, selected) => item.code === selected.code} disabled={disabled || !accounts.length}
    openOnInputClick autoHighlight>
    <div className="relative">
      <Combobox.Input aria-label={`Category account for ${description}`} placeholder="Choose account by code or name"
        className="h-8 w-full rounded-md border border-slate-300 bg-white py-1 pl-2.5 pr-8 text-xs text-slate-900 focus:ring-2 focus:ring-[#336b87] focus:outline-none disabled:opacity-60" />
      <Combobox.Trigger aria-label={`Show accounts for ${description}`} className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-r-md text-slate-500">
        <ChevronDown className="size-3.5" aria-hidden />
      </Combobox.Trigger>
    </div>
    <Combobox.Portal>
      <Combobox.Positioner align="start" sideOffset={4} className="z-50 w-[min(calc(100vw-2rem),24rem)]">
        <Combobox.Popup className="max-h-[min(18rem,var(--available-height))] overflow-auto rounded-lg border border-slate-200 bg-white p-1 text-slate-900 shadow-lg">
          <Combobox.Empty className="p-2 text-sm text-slate-500">No matching accounts</Combobox.Empty>
          <Combobox.List>
            {(item: Account) => <Combobox.Item value={item} key={item.code}
              className="cursor-pointer rounded-md px-2.5 py-1.5 text-sm data-highlighted:bg-[#eaf0f6] data-selected:font-semibold">
              {accountLabel(item)}<span className="block text-xs font-normal text-slate-500">{item.group}</span>
            </Combobox.Item>}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  </Combobox.Root>;
}

function LegacyAdjustment({ row, disabled, notes, onPost }: { row: StatementRow; disabled: boolean; notes: string; onPost: Actions["onPost"] }) {
  const [category, setCategory] = useState("");
  const options = row.amount_paise.startsWith("-") ? ["Transfer out", "Loan repaid", "Owner drawings", "Bank charge", "GST payment", "ESIC payment", "Tax / statutory payment"]
    : ["Transfer in", "Loan received", "Interest income"];
  return <details className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-sm">
    <summary className="cursor-pointer">Bank-only adjustments</summary>
    <div className="mt-2 flex flex-wrap gap-2">
      <select aria-label={`Adjustment category for ${row.description}`} className={selectClass} value={category} disabled={disabled}
        onChange={event => setCategory(event.target.value)}><option value="">Choose adjustment type</option>
        {options.map(option => <option key={option}>{option}</option>)}</select>
      <Button size="sm" variant="outline" disabled={disabled || !category}
        onClick={() => { if (window.confirm(`Record a bank-only adjustment as “${category}”?`)) onPost(row, category, null, notes.trim()); }}>Record adjustment</Button>
    </div>
  </details>;
}
