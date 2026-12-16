import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiGet, apiPut, apiDelete } from "@/lib/api";
import { getCompanies, operationError, selectClass } from "@/lib/operations";
import EmployeeAccess from "./EmployeeAccess";

/** Owner-only, same-page controls within the website's Attendance section. */
export default function EmployeeAccessManager() {
  const [open, setOpen] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const companies = useQuery({ queryKey: ["ops", "employee-access-companies"], queryFn: getCompanies, enabled: open });
  const selected = companies.data?.find((company) => company.id === companyId && !company.archived);
  return <section className="mb-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-5" data-testid="inline-employee-access">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="font-semibold text-[#0F2444]">Employee attendance app</h2>
        <p className="mt-1 text-sm text-slate-600">Manage employee PINs, app access, shifts and reminders here. Review submitted attendance in the monthly sheet below.</p>
      </div>
      <Button type="button" aria-expanded={open} aria-controls="inline-employee-access-panel" onClick={() => setOpen(!open)}><KeyRound className="h-4 w-4" />{open ? "Close app access" : "Manage employee app access"}</Button>
    </div>
    {open && <div id="inline-employee-access-panel" className="mt-4 space-y-4">
      <label className="block max-w-md text-sm font-medium">Company for app access
        <select className={selectClass + " mt-1"} value={companyId} onChange={(event) => setCompanyId(event.target.value)}>
          <option value="">Select company</option>
          {(companies.data ?? []).filter((company) => !company.archived).map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
        </select>
      </label>
      {companies.isPending && <p role="status" className="text-sm">Loading companies…</p>}
      {companies.isError && <div role="alert" className="text-sm text-red-700">{operationError(companies.error)} <Button type="button" variant="outline" onClick={() => void companies.refetch()}>Try again</Button></div>}
      {selected && <EmployeeAccess key={selected.id} companyId={selected.id} companyName={selected.name} api={{ apiGet, apiPut, apiDelete }} formatError={operationError} />}
    </div>}
  </section>;
}
