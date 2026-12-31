import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiGet, apiPut, apiDelete } from "@/lib/api";
import { getCompanies, operationError, selectClass } from "@/lib/operations";
import AndroidAppSharing from "./AndroidAppSharing";
import EmployeeLoginSharing from "./EmployeeLoginSharing";
import EmployeeAccess from "./EmployeeAccess";

/** Owner-only Attendance Access section under Workforce in the website admin. */
export default function EmployeeAccessManager({ initialCompanyId = "", initialAssignmentId }: {
  initialCompanyId?: string;
  initialAssignmentId?: string;
}) {
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [assignmentId, setAssignmentId] = useState(initialAssignmentId);
  const companies = useQuery({ queryKey: ["ops", "employee-access-companies"], queryFn: getCompanies });
  const selected = companies.data?.find((company) => company.id === companyId && !company.archived);
  return <section className="space-y-5" data-testid="attendance-access-manager">
    <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-[#0F2444]"><KeyRound className="h-5 w-5 text-[#C2410C]" />Attendance Access</h2>
      <p className="mt-1 text-sm text-slate-600">Manage employee PINs, app access, company shifts and reminders.</p>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="block w-full max-w-md text-sm font-medium">Company for app access
          <select className={selectClass + " mt-1"} value={companyId} onChange={(event) => { setCompanyId(event.target.value); setAssignmentId(undefined); }}>
            <option value="">Select company</option>
            {(companies.data ?? []).filter((company) => !company.archived).map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
        </label>
        {selected && assignmentId && <Button type="button" variant="outline" onClick={() => setAssignmentId(undefined)}>Show all employees &amp; shifts</Button>}
      </div>
      {companies.isPending && <p role="status" className="mt-3 text-sm">Loading companies…</p>}
      {companies.isError && <div role="alert" className="mt-3 text-sm text-red-700">{operationError(companies.error)} <Button type="button" variant="outline" onClick={() => void companies.refetch()}>Try again</Button></div>}
      {!companies.isPending && !companies.isError && !selected && <p className="mt-3 text-sm text-slate-500">Select a company to manage its employees’ attendance access.</p>}
    </div>
    <AndroidAppSharing />
    <EmployeeLoginSharing />
    {selected && <EmployeeAccess key={`${selected.id}:${assignmentId ?? "all"}`} companyId={selected.id} companyName={selected.name} assignmentId={assignmentId} api={{ apiGet, apiPut, apiDelete }} formatError={operationError} />}
  </section>;
}
