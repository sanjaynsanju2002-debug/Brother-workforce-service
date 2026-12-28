import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet, apiPut } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Sheet } from "./Compliance";
type Person = {
  id: string;
  company: string;
  name: string;
  code: string;
  status: string;
  wages: string;
  outstanding: string;
  suggested: string;
  settlement: string;
  recovered: string;
  excess: string;
  term: Record<string, string>;
};
type Book = {
  people: Person[];
  summary: Record<string, string>;
  missing: number;
  unassigned: number;
  pending: number;
  proofs: number;
};
export default function Workbooks({ month }: { month: string }) {
  const [person, setPerson] = useState("");
  const [busy, wait] = useState(false);
  const [msg, set] = useState("");
  const q = useQuery({
    queryKey: ["workbook", month],
    queryFn: () => apiGet<Book>("/admin/compliance/workbook?month=" + month),
    enabled: !!month,
  });
  const d = q.data;
  if (!d?.people)
    return (
      <p>
        {q.isError
          ? "Could not load business summary."
          : "Loading business summary…"}
      </p>
    );
  const selected = d.people.find((p) => p.id === person);
  return (
    <section className="space-y-3 border rounded-lg p-3">
      <h3 className="font-semibold">Business summary and final settlement</h3>
      <p>
        Open employee requests {d.pending} · Pending documents {d.proofs} ·
        Missing payroll companies {d.missing} · Invoices without a service month{" "}
        {d.unassigned}
      </p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {Object.entries(d.summary).map(([k, v]) => (
          <div className="bg-slate-50 rounded p-3" key={k}>
            {k}
            <div className="font-bold">₹{v}</div>
          </div>
        ))}
      </div>
      <p>
        Profit uses service months and saved costs. Collections use dated
        receipts. Worksheet adjustments are excluded. Check missing records
        before relying on these figures.
      </p>
      <Sheet
        title={"Agency settlement estimates " + month}
        rows={d.people.map((p) => ({
          company: p.company,
          employee: p.name,
          code: p.code,
          status: p.status,
          wages: p.wages,
          recovered: p.recovered,
          outstanding: p.outstanding,
          excess: p.excess,
          benefits: p.term.benefits || "0",
          deductions: p.term.deductions || "0",
          estimate: p.settlement,
        }))}
      />
      <select
        className="p-2 border rounded w-full"
        aria-label="Settlement employee"
        value={person}
        disabled={busy}
        onChange={(e) => {
          setPerson(e.target.value);
          set("");
        }}
      >
        <option value="">Select employee to review settlement or loan</option>
        {d.people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.company} · {p.name} · {p.code}
          </option>
        ))}
      </select>
      {selected && (
        <>
          <p>
            Unpaid wages ₹{selected.wages} · Loan balance ₹
            {selected.outstanding} · Next recovery ₹{selected.suggested} ·
            Estimated settlement ₹{selected.settlement}
          </p>
          <p>
            One current plan per assignment. Enter only loans already issued
            outside salary payments. Monthly salary loan deductions since the
            start count as recoveries. Zero instalment means recover in full.
            Check benefits and deductions separately. Saving updates the
            estimate across reports without issuing money.
          </p>
          <form
            key={person + selected.term.revision}
            className="grid sm:grid-cols-2 gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              wait(true);
              const f = new FormData(e.currentTarget);
              try {
                await apiPut("/admin/compliance/terms", {
                  ...Object.fromEntries(f),
                  assignment_id: person,
                  revision: selected.term.revision ?? null,
                });
                await q.refetch();
                set("Estimate updated. Review the figures before settlement.");
              } catch {
                set("Check the loan amounts and refresh before retrying.");
              } finally {
                wait(false);
              }
            }}
          >
            {Object.entries({
              start: "First recovery month",
              principal: "Loan principal (₹)",
              installment: "Monthly instalment (₹)",
              benefits: "Additional benefits (₹)",
              deductions: "Other outstanding deductions (₹)",
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  required
                  className="p-2 rounded border w-full"
                  name={key}
                  type={key === "start" ? "month" : "number"}
                  min={key === "start" ? undefined : 0}
                  step={key === "start" ? undefined : "0.01"}
                  defaultValue={
                    selected.term[key] ?? (key === "start" ? month : 0)
                  }
                />
              </label>
            ))}
            <Button type="submit" disabled={busy}>
              Save and calculate estimate
            </Button>
          </form>
          <p role="status">{msg}</p>
        </>
      )}
    </section>
  );
}
