import { useState } from "react";
import ShiftReminders from "./ShiftReminders";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ExternalLink, KeyRound, Loader2, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatIndianDate } from "@/lib/calendarDate";
import type { ShiftName } from "@/lib/shifts";
import { OPS } from "@/lib/operations";

type EmployeeAccessRow = {
  assignment_id: string;
  full_name: string;
  employee_id?: string | null;
  role: string;
  shift: ShiftName;
  access_enabled: boolean;
  upcoming_start_date?: string | null;
};

type AccessApi = Pick<typeof import("@/lib/api"), "apiGet" | "apiPut" | "apiDelete">;

export default function EmployeeAccess({
  companyId, companyName, api, formatError, showWorkforceLink, assignmentId,
}: {
  companyId: string;
  companyName: string;
  api: AccessApi;
  formatError: (error: unknown) => string;
  showWorkforceLink?: boolean;
  assignmentId?: string;
}) {
  const [pins, setPins] = useState<Record<string, string>>({});
  const [pendingId, setPendingId] = useState("");
  const query = useQuery({
    queryKey: ["employee-attendance-access", companyId],
    queryFn: () => api.apiGet<EmployeeAccessRow[]>(`${OPS}/attendance/access?company_id=${encodeURIComponent(companyId)}`),
  });
  const enable = useMutation({
    mutationFn: ({ assignmentId, pin }: { assignmentId: string; pin: string }) => api.apiPut(`${OPS}/attendance/access/${assignmentId}`, { pin }),
    onMutate: ({ assignmentId }) => setPendingId(assignmentId),
    onSuccess: async (_, { assignmentId }) => {
      setPins((current) => ({ ...current, [assignmentId]: "" }));
      toast.success("Employee attendance PIN saved");
      await query.refetch();
    },
    onError: (error) => toast.error(formatError(error)),
    onSettled: () => setPendingId(""),
  });
  const disable = useMutation({
    mutationFn: (assignmentId: string) => api.apiDelete(`${OPS}/attendance/access/${assignmentId}`),
    onMutate: (assignmentId) => setPendingId(assignmentId),
    onSuccess: async () => {
      toast.success("Employee attendance access disabled");
      await query.refetch();
    },
    onError: (error) => toast.error(formatError(error)),
    onSettled: () => setPendingId(""),
  });

  if (query.isPending) return <p role="status" className="p-4 text-sm text-slate-600">Loading employee access…</p>;
  if (query.isError) return <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
    <p>{formatError(query.error)}</p>
    <Button type="button" variant="outline" className="mt-2" onClick={() => void query.refetch()}>Try again</Button>
  </div>;
  const employees = assignmentId ? query.data.filter((employee) => employee.assignment_id === assignmentId) : query.data;
  return <><section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b p-4 sm:p-5">
      <div><div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[#EA580C]" /><h2 className="text-lg font-semibold">Employee app access</h2></div><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">Create a private 6-digit PIN for each employee at {companyName}. Employees sign in to the BWS Attendance Android app using their employee ID and this PIN. Resetting or disabling access signs that employee out everywhere.</p></div>
      {showWorkforceLink && <a href="https://brothersworkforcesolutions.in/admin?tab=workforce" className="inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium hover:bg-slate-50">Company Workforce<ExternalLink className="h-3.5 w-3.5" /></a>}
    </div>
    {!employees.length ? <div className="p-10 text-center"><Users className="mx-auto h-8 w-8 text-slate-300" /><p className="mt-3 font-medium">{assignmentId ? "Employee unavailable for app setup" : "No current or upcoming employees"}</p><p className="mt-1 text-sm text-slate-500">Review the company’s assignments in Company Workforce.</p></div> : <div className="divide-y divide-slate-100">{employees.map((employee) => {
      const pin = pins[employee.assignment_id] ?? "";
      const busy = enable.isPending || disable.isPending;
      return <article key={employee.assignment_id} className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(15rem,1fr)_minmax(12rem,18rem)_auto] lg:items-end">
        <div className="flex min-w-0 items-center gap-3">
          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${employee.access_enabled ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{employee.access_enabled ? <ShieldCheck className="h-5 w-5" /> : <KeyRound className="h-5 w-5" />}</span>
          <div className="min-w-0">
            <h3 className="truncate font-semibold">{employee.full_name}</h3>
            <p className="mt-1 truncate text-xs text-slate-500">{employee.employee_id || "Employee ID required"}{employee.role ? ` · ${employee.role}` : ""} · {employee.shift}</p>
            <p className={`mt-1 text-xs font-semibold ${employee.access_enabled ? "text-emerald-700" : "text-slate-500"}`}>{employee.access_enabled ? "PIN configured" : "PIN setup pending"}</p>
            {employee.upcoming_start_date && <p className="mt-1 text-xs text-slate-600">Starts {formatIndianDate(employee.upcoming_start_date)}. App sign-in opens on this date.</p>}
          </div>
        </div>
        <div><Label htmlFor={`access-pin-${employee.assignment_id}`} className="mb-1.5 block text-xs text-slate-500">{employee.access_enabled ? "New PIN to reset access" : "Create 6-digit PIN"}</Label><Input id={`access-pin-${employee.assignment_id}`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} disabled={!employee.employee_id || busy} value={pin} onChange={(event) => setPins((current) => ({ ...current, [employee.assignment_id]: event.target.value.replace(/\D/g, "").slice(0, 6) }))} placeholder="6 digits" /></div>
        <div className="flex flex-wrap gap-2 lg:justify-end"><Button type="button" disabled={!employee.employee_id || pin.length !== 6 || busy} onClick={() => enable.mutate({ assignmentId: employee.assignment_id, pin })} className="bg-[#EA580C] text-white hover:bg-[#C2410C]">{pendingId === employee.assignment_id && enable.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}{employee.access_enabled ? "Reset PIN" : "Enable access"}</Button>{employee.access_enabled && <Button type="button" variant="outline" disabled={busy} onClick={() => { if (window.confirm(`Disable attendance access for ${employee.full_name}?`)) disable.mutate(employee.assignment_id); }}>Disable</Button>}</div>
        {!employee.employee_id && <p className="text-xs text-amber-700 lg:col-start-2 lg:col-span-2">Add a unique employee ID in Company Workforce before enabling portal access.</p>}
      </article>;
    })}</div>}
    <p className="border-t bg-slate-50 p-4 text-xs leading-5 text-slate-500">Give each employee a different PIN and share it privately.</p>
  </section>{!assignmentId && <ShiftReminders key={companyId} companyId={companyId} api={api} formatError={formatError}/>}</>;
}

