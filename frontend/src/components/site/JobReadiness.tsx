import { missingJobSearchDetails } from "@/lib/jobValidation";
import type { JobCreate } from "@/types";

export function JobSearchVerification({ job, onChange }: { job: JobCreate; onChange: (checked: boolean) => void }) {
  const missing = missingJobSearchDetails(job);
  return <div className="space-y-2">
    <label className="flex items-start gap-3 text-sm"><input className="mt-1 h-5 w-5" type="checkbox" checked={job.schema_ready || false} onChange={(event) => onChange(event.target.checked)} aria-describedby="job-search-help" data-testid="job-search-verification" /><span>I verified the full description, qualification, working hours, hiring company and location for job search listings.</span></label>
    <p id="job-search-help" className="text-xs text-slate-600">Optional. You can save and activate the job on your website with any fields left blank.</p>
    {!!job.schema_ready && missing.length > 0 && <p role="status" className="text-sm text-slate-600" data-testid="job-search-missing">Job search verification will be off until you add {missing.join(", ")}.</p>}
  </div>;
}
