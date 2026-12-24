import { useMutation } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import { formatIndianDateTime } from "@/lib/calendarDate";
import { Button } from "@/components/ui/button";

const labels = {
  attendance_report_deliveries: "Attendance report deliveries",
  attendance_reminder_devices: "Reminder devices",
  employee_portal_access: "Employee portal access records",
  invoice_counters: "Invoice counters",
  visits: "Website visits",
  journey_events: "Website actions",
};
type Report = { checked_at: string; counts: Record<keyof typeof labels, number> };

export default function RecoveryCounts() {
  const check = useMutation({ mutationFn: () => apiGet<Report>("/admin/system/recovery-counts") });
  const report = check.data;
  return (
    <div className="rounded-lg border p-4">
      <h4 className="font-semibold">Records outside the business ZIP</h4>
      <p className="my-2 text-slate-600">These six collections need a separate database backup. Live counts alone cannot confirm recovery.</p>
      <Button type="button" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? "Counting…" : report ? "Refresh counts" : "Check live counts"}
      </Button>
      <div aria-live="polite">
        {check.isError && <p role="alert" className="mt-3 text-red-700">Could not load counts. Try again.</p>}
        {report && <>
          <p className="mt-3 text-slate-600">Checked {formatIndianDateTime(report.checked_at)}</p>
          <dl className="mt-2 divide-y">
            {(Object.keys(labels) as (keyof typeof labels)[]).map(key => (
              <div key={key} className="flex justify-between gap-3 py-2">
                <dt>{labels[key]}</dt>
                <dd className="font-semibold tabular-nums">{report.counts[key]?.toLocaleString("en-IN") ?? "Unavailable"}</dd>
              </div>
            ))}
          </dl>
        </>}
      </div>
    </div>
  );
}
