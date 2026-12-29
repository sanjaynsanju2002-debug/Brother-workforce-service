import { Fragment, useState } from "react";
import { ChevronDown, Printer, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatIndianDate } from "@/lib/calendarDate";
import "./balance-statement.css";

export type StatementLine = { label: string; amount?: string; total?: boolean; testId?: string; missing?: string; onEnter?: () => void };
type StatementGroup = { id: string; label: string; amount?: string; children: LineOrGroup[] };
type LineOrGroup = StatementLine | StatementGroup;

type Props = {
  asOf: string;
  title?: string;
  periodLabel?: string;
  status: string;
  sections: StatementGroup[];
  totals: StatementLine[];
  refresh?: () => void;
  busy?: boolean;
};

const isGroup = (node: LineOrGroup): node is StatementGroup => "children" in node;
const groupIDs = (nodes: LineOrGroup[]): string[] => nodes.flatMap(node => isGroup(node) ? [node.id, ...groupIDs(node.children)] : []);
const headingPadding = ["pl-3 sm:pl-4", "pl-6 sm:pl-8", "pl-9 sm:pl-12", "pl-12 sm:pl-16"];

function Amount({ value, testId, missing, onEnter, label }: {
  value?: string; testId?: string; missing?: string; onEnter?: () => void; label?: string;
}) {
  return <TableCell data-testid={testId} className="whitespace-normal break-words py-1.5 pr-3 text-right tabular-nums sm:pr-4">
    {value ?? (onEnter ? <Button type="button" variant="link" size="sm" className="h-auto whitespace-normal px-0 text-right"
      onClick={onEnter} aria-label={`Enter ${label}`.toLowerCase()}>{missing}</Button>
      : <span className="text-xs text-slate-500">{missing ?? "No journal figures"}</span>)}
  </TableCell>;
}

export default function BalanceStatement({ asOf, title = "Balance Sheet", periodLabel, status, sections, totals, refresh, busy }: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [compact, setCompact] = useState(false);
  const allIDs = groupIDs(sections);
  const allClosed = allIDs.length > 0 && allIDs.every(id => collapsed.has(id));
  const toggle = (id: string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  function row(node: LineOrGroup, depth: number) {
    const padding = headingPadding[Math.min(depth, headingPadding.length - 1)];
    if (!isGroup(node)) {
      return <TableRow key={node.label} className={node.total ? "border-t border-slate-300 bg-slate-50 font-semibold" : "border-slate-100"}>
        <TableHead scope="row" className={`h-auto whitespace-normal py-1.5 text-inherit ${padding} ${node.total ? "font-semibold" : "font-normal"}`}>{node.label}</TableHead>
        <Amount value={node.amount} testId={node.testId} missing={node.missing} onEnter={node.onEnter} label={node.label} />
      </TableRow>;
    }
    const open = !collapsed.has(node.id);
    return <Fragment key={node.id}>
      <TableRow className={depth === 0 ? "border-slate-200 bg-[#e9eff7] font-semibold text-[#0F2444]" : "border-slate-200 bg-slate-50/80 font-medium"}>
        <TableHead className={`h-auto whitespace-normal py-1 text-inherit ${padding}`}>
          <button type="button" aria-expanded={open} onClick={() => toggle(node.id)}
            className="flex min-h-7 items-center gap-2 rounded px-0.5 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2">
            <ChevronDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${open ? "" : "-rotate-90"}`} />{node.label}
          </button>
        </TableHead>
        {node.amount === undefined ? <TableCell /> : <Amount value={node.amount} />}
      </TableRow>
      {open && node.children.map(child => row(child, depth + 1))}
    </Fragment>;
  }

  return <article data-balance-statement className="mx-auto w-full max-w-4xl rounded-xl border border-slate-200 bg-white shadow-sm">
    <div data-statement-toolbar className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5 sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setCollapsed(allClosed ? new Set() : new Set(allIDs))}>
          {allClosed ? "Expand all" : "Collapse all"}
        </Button>
        <Button type="button" variant="ghost" size="sm" aria-pressed={compact} onClick={() => setCompact(value => !value)}>Compact</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {refresh && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={refresh}>
          <RefreshCw aria-hidden="true" className="size-4" /> Refresh
        </Button>}
        <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
          <Printer aria-hidden="true" className="size-4" /> Print
        </Button>
      </div>
    </div>
    <header className="px-4 pb-5 pt-6 text-center sm:pt-8">
      <p className="text-sm font-semibold text-[#0F2444] sm:text-base">Brothers Workforce Solutions</p>
      <h2 className="mt-1 text-2xl font-bold tracking-tight text-[#0F2444]">{title}</h2>
      <p className="mt-1 text-sm text-slate-600">{periodLabel ?? `As of ${formatIndianDate(asOf)}`}</p>
      <p role="status" className="mt-2 text-xs font-medium text-slate-600">{status}</p>
    </header>
    <div className={`px-2 pb-4 sm:px-5 ${compact ? "[&_td]:py-0.5 [&_th]:py-0.5 [&_tbody_button]:min-h-5 [&_tbody_button]:py-0" : ""}`}>
      <Table className="table-fixed">
        <TableCaption className="sr-only">{title} · {periodLabel ?? formatIndianDate(asOf)}</TableCaption>
        <TableHeader className="border-t border-slate-200 bg-slate-50">
          <TableRow>
            <TableHead scope="col" className="w-[67%] whitespace-normal pl-3 sm:pl-4">Account</TableHead>
            <TableHead scope="col" className="whitespace-normal pr-3 text-right sm:pr-4">Total (₹)</TableHead>
          </TableRow>
        </TableHeader>
        {sections.map(group => <TableBody key={group.id}>{row(group, 0)}</TableBody>)}
        <TableFooter>{totals.map(total => row(total, 0))}</TableFooter>
      </Table>
    </div>
  </article>;
}

export type JournalStatement = {
  as_of: string;
  voucher_count: number;
  expense_posting_count?: number;
  bank_posting_count?: number;
  balance: { group: string; items: { name: string; amount: string | null }[]; subtotal: string | null }[];
  balance_totals: { assets: string | null; liabilities_equity: string | null; difference: string | null };
};

const rupeeAmount = (value: string | null) => {
  if (value === null) return undefined;
  const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
  return `${value.startsWith("-") ? "-" : ""}₹${new Intl.NumberFormat("en-IN").format(BigInt(whole))}.${fraction.padEnd(2, "0")}`;
};

export function JournalBalanceStatement({ report, refresh, busy }: { report: JournalStatement; refresh?: () => void; busy?: boolean }) {
  const group = (item: JournalStatement["balance"][number]): StatementGroup => ({
    id: item.group, label: item.group, amount: rupeeAmount(item.subtotal),
    children: item.items.map(line => ({ label: line.name, amount: rupeeAmount(line.amount) })),
  });
  const equity = report.balance.find(item => item.group === "Equity");
  const assets = rupeeAmount(report.balance_totals.assets);
  const sections: StatementGroup[] = [
    { id: "assets", label: "Assets", amount: assets, children: [
      ...report.balance.filter(item => item.group.endsWith("assets")).map(group),
      { label: "Total assets", amount: assets, total: true },
    ] },
    { id: "liabilities", label: "Liabilities", children: report.balance.filter(item => item.group.endsWith("liabilities")).map(group) },
    ...(equity ? [group(equity)] : []),
  ];
  return <BalanceStatement asOf={report.as_of}
    status={report.bank_posting_count ? "Draft from posted entries, including bank transactions" : report.expense_posting_count ? "Draft from posted journal entries and saved expenses" : report.voucher_count ? "Draft from posted journal entries" : "No vouchers posted through this date"}
    sections={sections} refresh={refresh} busy={busy}
    totals={[
      { label: "Total liabilities and equity", amount: rupeeAmount(report.balance_totals.liabilities_equity), total: true },
      { label: "Difference (assets less liabilities and equity)", amount: rupeeAmount(report.balance_totals.difference), total: true },
    ]} />;
}
