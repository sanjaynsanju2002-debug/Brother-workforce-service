import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileArchive, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiGet } from "@/lib/api";
import { monthLabel, rupees } from "@/lib/finance";
import { OPS, box, downloadPrivate, operationError, selectClass } from "@/lib/operations";
import type { PayrollCompany, PayrollEmployee } from "@/lib/payroll";
import { Field, Heading, Problem, QueryStatus } from "./Common";

type Employee = Pick<PayrollEmployee, "assignment_id" | "employee_id" | "full_name" | "role"> & { payable: string };
type Register = { id: string; revision: number; items: Employee[] };
const filename = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 70);
const base = OPS + "/payroll";

export default function SalarySlips() {
  const [company, setCompany] = useState("");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState("");
  const [problem, setProblem] = useState("");
  const companies = useQuery({
    queryKey: ["payroll-companies"],
    queryFn: () => apiGet<PayrollCompany[]>("/admin/payroll/companies"),
  });
  const selected = companies.data?.find(c => c.id === company);
  const months = useQuery({
    queryKey: ["ops", "slip-months", company],
    queryFn: () => apiGet<string[]>(base + "/slip-months?company_id=" + encodeURIComponent(company)),
    enabled: !!selected, gcTime: 0,
  });
  const ready = !!selected && !!month && !!months.data?.includes(month);
  const slips = useQuery({
    queryKey: ["ops", "salary-slips", company, month],
    queryFn: () => apiGet<Register>(base + "/slips?" + new URLSearchParams({ company_id: company, month })),
    enabled: ready, gcTime: 0,
  });
  const register = ready && slips.isSuccess && !months.isError && !companies.isError ? slips.data : undefined;
  const employees = register?.items ?? [];
  const visible = employees.filter(e => (e.full_name + " " + (e.employee_id || "")).toLowerCase().includes(search.trim().toLowerCase()));
  const busy = !!loading;

  function changeMonth(value: string) {
    setMonth(value);
    setSearch("");
    setProblem("");
  }

  async function download(employee?: Employee) {
    if (busy || !register || !selected) return;
    const endpoint = employee ? "payslip/" + encodeURIComponent(employee.assignment_id) + ".pdf" : "payslips.zip";
    const name = employee
      ? "BWS-Payslip-" + month + "-" + filename(employee.employee_id || employee.assignment_id) + "-" + filename(employee.full_name) + ".pdf"
      : "BWS-Payslips-" + filename(selected.name) + "-" + month + ".zip";
    setLoading(employee ? employee.assignment_id : "zip");
    setProblem("");
    try {
      await downloadPrivate(base + "/" + encodeURIComponent(register.id) + "/" + endpoint + "?revision=" + register.revision, name);
    } catch (error) {
      setProblem(operationError(error));
      void months.refetch();
      void slips.refetch();
    } finally {
      setLoading("");
    }
  }

  return <section className="space-y-5 text-[#102B50]">
    <Heading title="Salary Slips" text="Choose a saved payroll to download private employee PDFs. Downloads do not record payments or release slips to employees." />
    <div className={box + " grid gap-4 sm:grid-cols-2"}>
      <Field label="Company">
        <select aria-label="Salary slips company" className={selectClass} disabled={busy || !companies.isSuccess} value={company}
          onChange={event => { setCompany(event.target.value); changeMonth(""); }}>
          <option value="">Select company</option>
          {companies.data?.map(c => <option key={c.id} value={c.id}>{c.name}{c.saved_only ? " (saved payroll)" : ""}</option>)}
        </select>
      </Field>
      <Field label="Payroll month">
        <select aria-label="Salary slips month" className={selectClass} disabled={busy || !selected || !months.data?.length}
          value={ready ? month : ""} onChange={event => changeMonth(event.target.value)}>
          <option value="">Select month</option>
          {months.data?.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
      </Field>
    </div>
    <QueryStatus pending={companies.isPending} error={companies.error} retry={() => companies.refetch()} />
    {companies.isSuccess && !companies.data.length && <p>No companies available.</p>}
    {selected && <QueryStatus pending={months.isPending} error={months.error} retry={() => months.refetch()} />}
    {selected && months.isSuccess && !months.data.length && <p className={box}>No saved payroll for this company. Save a register in Payroll first.</p>}
    {ready && <QueryStatus pending={slips.isPending} error={slips.error} retry={() => slips.refetch()} />}
    <Problem text={problem} />
    {register && selected && <div className={box + " space-y-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 break-words">
          <h2 className="font-semibold">{selected.name} · {monthLabel(month)}</h2>
          <p className="text-sm text-slate-600">{employees.length} individual {employees.length === 1 ? "PDF" : "PDFs"} · Payroll revision {register.revision}</p>
        </div>
        <Button type="button" disabled={busy || !employees.length} onClick={() => void download()}>
          {loading === "zip" ? <Loader2 className="animate-spin" /> : <FileArchive />}
          {loading === "zip" ? "Preparing ZIP…" : "Download all (" + employees.length + ") as ZIP"}
        </Button>
      </div>
      <p className="text-sm text-slate-600">The ZIP includes everyone in this payroll, even when you search. Share only the individual PDF with each employee.</p>
      <Input aria-label="Search salary slips" placeholder="Search employee name or ID" value={search} onChange={e => setSearch(e.target.value)} />
      {!visible.length && <p role="status">{employees.length ? "No matching employees." : "No employees in this payroll."}</p>}
      <ul className="divide-y divide-slate-200">
        {visible.map(employee => <li className="grid items-center gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-6" key={employee.assignment_id}>
          <div className="min-w-0 break-words"><h3 className="font-semibold">{employee.full_name}</h3>
            <p className="text-sm text-slate-600">{employee.employee_id || employee.assignment_id}{employee.role && " · " + employee.role}</p>
          </div>
          <p className="sm:text-right"><span className="mr-2 text-xs text-slate-500 sm:mr-0 sm:block">Net pay</span>{rupees(employee.payable)}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void download(employee)}
            aria-label={"Download PDF for " + employee.full_name + " " + (employee.employee_id || employee.assignment_id)}>
            {loading === employee.assignment_id ? <Loader2 className="animate-spin" /> : <Download />}Download PDF
          </Button>
        </li>)}
      </ul>
    </div>}
  </section>;
}
