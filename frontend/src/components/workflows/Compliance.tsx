import Workbooks from "./Workbooks";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import { indiaToday, previousMonth } from "@/lib/finance";
import { Button } from "@/components/ui/button";
type Row = Record<string, string>;
type Entry = {
  kind: string;
  reference: string;
  source: string;
  due: string;
  completed: string;
  amount: string;
  taxable: string;
  portal_tax?: string;
  invoice_tax?: string;
  revision: number;
  cancelled: boolean;
  id: string;
};
type Report = {
  invoices: Row[];
  workers: Row[];
  totals: Row;
  entries: Entry[];
  cases: Record<string, { revision: number; decision: string; basis: string }>;
};
const root = "/admin/compliance/";
export function Alerts() {
  const q = useQuery({
    queryKey: ["due-alerts"],
    queryFn: () => apiGet<Row[]>(root + "alerts"),
    refetchInterval: 600000,
  });
  if (q.isError) return <p>Could not load deadline reminders.</p>;
  return Array.isArray(q.data) && q.data.length ? (
    <aside className="rounded-xl p-4 bg-amber-50">
      <strong>Due within seven days or overdue</strong>
      {q.data.map((r) => (
        <p key={r.month + r.kind}>
          {r.kind} · {r.month} · {r.due}{" "}
          {r.due < indiaToday() ? " · Overdue" : ""}
        </p>
      ))}
    </aside>
  ) : null;
}
export function Sheet({ title, rows }: { title: string; rows: Row[] }) {
  if (!rows.length) return <p>{title} · No rows</p>;
  const keys = Object.keys(rows[0]);
  function download() {
    const csv = [keys, ...rows.map((r) => keys.map((k) => r[k]))]
      .map((row) =>
        row
          .map((v) => {
            const s = String(v ?? "");
            return (
              '"' +
              (/^[\s=+@-]/.test(s) && !/^[-]?\d+(\.\d+)?$/.test(s) ? "'" : "") +
              s.replaceAll('"', '""') +
              '"'
            );
          })
          .join(","),
      )
      .join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(["\uFEFF", csv], { type: "text/csv" }),
    );
    a.download = title + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <details className="border rounded-lg p-3">
      <summary className="cursor-pointer">
        {title} ({rows.length})
      </summary>
      <Button variant="outline" onClick={download}>
        Download CSV
      </Button>
      <div className="overflow-auto max-h-96">
        <table className="text-sm text-left">
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k} className="p-2">
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                {keys.map((k) => (
                  <td key={k} className="p-2">
                    {r[k]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
const kinds = [
  "PF",
  "ESI",
  "GSTR-1",
  "GSTR-3B",
  "Payroll",
  "Credit note",
  "Input credit",
];
export default function Compliance() {
  const [month, setMonth] = useState(previousMonth(indiaToday()));
  const [kind, select] = useState("ESI");
  const [id, edit] = useState("");
  const [msg, set] = useState("");
  const [worker, choose] = useState("");
  const [busy, wait] = useState(false);
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["compliance", month],
    enabled: !!month,
    queryFn: () => apiGet<Report>(root + "month?month=" + month),
  });
  const d = q.data,
    adjust = kinds.indexOf(kind) > 4;
  const review = d?.cases?.[worker];
  const row = d?.entries?.find((e) => (adjust ? e.id === id : e.kind === kind));
  return (
    <section className="rounded-xl bg-white p-4 border space-y-4">
      <h2 className="font-semibold text-lg">
        Monthly compliance · All clients
      </h2>
      <Alerts />
      <label>
        Reporting month{" "}
        <input
          type="month"
          disabled={busy}
          value={month}
          onChange={(e) => {
            setMonth(e.target.value);
            choose("");
            edit("");
            set("");
          }}
        />
      </label>
      {q.isError && <p role="alert">Could not load monthly records.</p>}
      {d?.totals && (
        <>
          <Workbooks month={month} key={month} />
          <p>
            Preparation only. Review eligibility, invoice dates, unclassified
            tax, credit limits and portal balances before filing. Enter only
            reconciled input credit. These adjustments do not change invoices or
            accounts.
          </p>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
            {Object.entries(d.totals).map(([k, v]) => (
              <div className="bg-slate-50 rounded p-3" key={k}>
                {k}
                <div className="font-bold">₹{v}</div>
              </div>
            ))}
          </div>
          <details className="p-3 border rounded-lg">
            <summary>Monthly ESI eligibility decisions</summary>
            <p>
              Confirm membership, applicable wages, exemptions and contribution
              periods. The screening figure is only a prompt. Decisions here do
              not change payroll.
            </p>
            <select
              aria-label="Employee for ESI"
              className="w-full border p-2"
              disabled={busy}
              value={worker}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Select a payroll employee</option>
              {d.workers.map((w) => (
                <option key={w.assignment} value={w.assignment}>
                  {w.company} · {w.employee} · {w.code} · {w.eligibility}
                </option>
              ))}
            </select>
            {worker && (
              <form
                className="grid gap-2"
                key={worker + review?.revision}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  wait(true);
                  try {
                    await apiPut(root + "eligibility?month=" + month, {
                      assignment: worker,
                      decision: f.get("decision"),
                      basis: f.get("basis"),
                      revision: review?.revision ?? null,
                    });
                    await q.refetch();
                    choose("");
                    set("ESI review saved.");
                  } catch {
                    set("Refresh and check the employee before retrying.");
                  } finally {
                    wait(false);
                  }
                }}
              >
                <select
                  className="border p-2"
                  name="decision"
                  aria-label="Eligibility"
                  defaultValue={review?.decision}
                >
                  {["Pending review", "Covered", "Excluded"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
                <label>
                  Basis for this decision, without identity numbers
                  <input
                    className="block w-full p-2 border"
                    name="basis"
                    minLength={4}
                    maxLength={180}
                    required
                    defaultValue={review?.basis}
                  />
                </label>
                <Button disabled={busy} type="submit">
                  Save eligibility review
                </Button>
              </form>
            )}
          </details>
          <Sheet title={"ESI and PF review " + month} rows={d.workers} />
          <Sheet
            title={"GSTR-1 invoice preparation " + month}
            rows={d.invoices}
          />
          <Sheet title={"GSTR-3B summary " + month} rows={[d.totals]} />
          <Sheet
            title={"Adjustments and filing records " + month}
            rows={d.entries.map((e) => ({
              kind: e.kind,
              reference: e.reference,
              source: e.source,
              date: e.completed,
              amount: e.amount,
              taxable: e.taxable,
              invoiceTax: e.invoice_tax ?? "",
              portalTax: e.portal_tax ?? "",
              difference:
                e.invoice_tax != null && e.portal_tax != null
                  ? (Number(e.invoice_tax) - Number(e.portal_tax)).toFixed(2)
                  : "",
              status: e.cancelled
                ? "Cancelled"
                : e.completed
                  ? "Recorded"
                  : "Open",
            }))}
          />
          <h3 className="font-semibold">Deadlines, payments and adjustments</h3>
          <p>
            Set each applicable deadline for this month. Daily work shows
            reminders from seven days before the due date. Leave completion
            blank while pending.
          </p>
          {d.entries.map((e) => (
            <div key={e.id}>
              <Button
                disabled={busy}
                variant="outline"
                onClick={() => {
                  edit(e.id);
                  select(e.kind);
                  set("");
                }}
              >
                Edit {e.kind}
              </Button>{" "}
              {e.reference} · ₹{e.amount} ·{" "}
              {e.cancelled ? "Cancelled" : e.completed || "Due " + e.due}
            </div>
          ))}
          <select
            className="border rounded p-2"
            disabled={busy}
            aria-label="Record type"
            value={kind}
            onChange={(e) => {
              select(e.target.value);
              edit("");
              set("");
            }}
          >
            {kinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          {adjust && row && (
            <Button onClick={() => edit("")}>New adjustment</Button>
          )}
          <form
            className="grid gap-3 sm:grid-cols-2"
            key={month + kind + row?.id + row?.revision}
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              wait(true);
              set("");
              try {
                await apiPut(root + "entry?month=" + month, {
                  kind,
                  revision: row?.revision ?? null,
                  reference: f.get("reference"),
                  source: f.get("source") || "",
                  due: f.get("due") || null,
                  completed: f.get("completed") || null,
                  portal_tax: f.get("portal_tax"),
                  invoice_tax: f.get("invoice_tax"),
                  taxable: f.get("taxable") || "0",
                  amount: f.get("amount") || "0",
                  cancelled: f.has("cancelled"),
                });
                await q.refetch();
                await client.invalidateQueries({ queryKey: ["due-alerts"] });
                edit("");
                set("Saved.");
              } catch {
                set(
                  "Unable to save. Check dates, amounts, references and refresh before retrying.",
                );
              } finally {
                wait(false);
              }
            }}
          >
            {[
              [
                "reference",
                adjust ? "Document number" : "Acknowledgement or challan",
                "text",
              ],
              [
                adjust ? "source" : "due",
                adjust
                  ? kind === "Credit note"
                    ? "Original invoice number"
                    : "Supplier and invoice"
                  : "Due date",
                adjust ? "text" : "date",
              ],
              [
                "completed",
                adjust ? "Document date" : "Completion date",
                "date",
              ],
              [
                "amount",
                kind === "Input credit"
                  ? "Eligible ITC after review"
                  : adjust
                    ? "Tax amount"
                    : "Paid amount",
                "number",
              ],
              ...(kind === "Input credit"
                ? [
                    ["invoice_tax", "Purchase invoice tax", "number"],
                    ["portal_tax", "GSTR-2B tax", "number"],
                  ]
                : []),
              ...(kind === "Credit note"
                ? [["taxable", "Taxable reduction", "number"]]
                : []),
            ].map(([key, label, type]) => (
              <label key={key}>
                {label}
                <input
                  type={type}
                  name={key}
                  min={type === "number" ? 0 : undefined}
                  step={type === "number" ? "0.01" : undefined}
                  className="block border w-full p-2 rounded"
                  defaultValue={String(row?.[key as keyof Entry] ?? "")}
                  readOnly={adjust && !!row && key === "reference"}
                  required={adjust || key === "due"}
                />
              </label>
            ))}
            {row && (
              <label>
                <input
                  name="cancelled"
                  type="checkbox"
                  defaultChecked={row.cancelled}
                />{" "}
                Cancel record
              </label>
            )}
            <Button type="submit" disabled={busy}>
              Save {kind}
            </Button>
            <p role="status">{msg}</p>
          </form>
        </>
      )}
    </section>
  );
}
