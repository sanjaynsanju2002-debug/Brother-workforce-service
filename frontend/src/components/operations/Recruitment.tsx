import {matchesProfile,sharedPhone,upcoming} from "./recruitmentTools";
import { useDraftGuard, type LeaveGuard } from "./useDraftGuard";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPut } from "@/lib/api";
import type { DeploymentDraft } from "../site/WorkforceManager";
import { indiaToday } from "@/lib/finance";
import { formatIndianDate } from "@/lib/calendarDate";
import { OPS, getCompanies, operationError, type WorkerOption } from "@/lib/operations";
import { Field, Heading, Problem, QueryStatus } from "./Common";
import { box, selectClass, useOperationsRefresh } from "@/lib/operations";

const steps = ["Terms explained", "Documents checked", "Payroll details verified", "Safety induction", "Site contact shared"];
type Form = { joining_checks?: string[]; worker_id: string; company_id: string; job_id: string; shortlist_id: string; stage: string; interview_date: string; joining_date: string; follow_up_date: string; notes: string; revision: number | null };
type Record = Form & { id: string; worker_name: string; company_name: string; job_title: string; shortlist_name: string };
const stages = ["Contacted", "Interview", "Selected", "Joining Scheduled", "Joined", "No-show", "Rejected", "Withdrawn"];
const blank = (): Form => ({ worker_id: "", company_id: "", job_id: "", shortlist_id: "", stage: "Contacted", interview_date: "", joining_date: "", follow_up_date: "", notes: "", revision: null });
export default function Recruitment({ prepare, guard }: { guard?: LeaveGuard; prepare?: (draft: DeploymentDraft) => void }) {
  const [due, setDue] = useState("");
  const today = indiaToday();
  const [form, setForm] = useState(blank); const [problem, setProblem] = useState(""); const [search, setSearch] = useState(""); const [stage, setStage] = useState(""); const [workerSearch, setWorkerSearch] = useState("");
  const formRef = useRef<HTMLFormElement>(null); const refresh = useOperationsRefresh();
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies });
  const workers = useQuery({ queryKey: ["ops", "workers"], queryFn: () => apiGet<WorkerOption[]>("/admin/talents") });
  const jobs = useQuery({ queryKey: ["ops", "jobs"], queryFn: () => apiGet<{ id: string; title: string }[]>("/admin/jobs") });
  const lists = useQuery({ queryKey: ["ops", "shortlists"], queryFn: () => apiGet<{ id: string; name: string }[]>("/admin/shortlists") });
  const query = useQuery({ queryKey: ["ops", "recruitment"], queryFn: () => apiGet<Record[]>(`${OPS}/recruitment`) });
  const save = useMutation({ mutationFn: () => apiPut(`${OPS}/recruitment`, { ...form, company_id: form.company_id || null, job_id: form.job_id || null, shortlist_id: form.shortlist_id || null, interview_date: form.interview_date || null, joining_date: form.joining_date || null, follow_up_date: form.follow_up_date || null }), onSuccess: () => { replaceForm(blank()); setProblem(""); setWorkerSearch(""); refresh(); toast.success("Recruitment progress saved"); }, onError: (e) => setProblem(operationError(e)) });
  const { canLeave, setBaseline } = useDraftGuard(form, save.isPending, guard);
  function replaceForm(next: Form) {
    setBaseline(next);
    setForm(next);
  }
  const items = (query.data ?? []).filter((r) => (!stage || r.stage === stage) && `${r.worker_name} ${r.company_name} ${r.job_title} ${r.shortlist_name} ${r.notes}`.toLowerCase().includes(search.toLowerCase()));
  const visible = due ? items.filter(r => r.follow_up_date && !["Joined", "Rejected", "Withdrawn"].includes(r.stage) &&
    (due === "today" ? r.follow_up_date === today : r.follow_up_date < today)).sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date)) : items;
  const requirements = useQuery({
    queryKey: ["ops", "requirements"],
    queryFn: () => apiGet<{id:string; role:string; company_name:string; status:string; company_archived:boolean}[]>(OPS + "/requirements"),
  });
  const candidates = (workers.data ?? []).filter(w=>w.id===form.worker_id || matchesProfile(w,workerSearch));
  const selected = workers.data?.find(w=>w.id===form.worker_id);
  const shared = sharedPhone(workers.data??[],selected);
  const agenda = upcoming(query.data??[],today);
  return <section className="space-y-5" data-testid="recruitment-panel"><Heading title="Recruitment Progress" text="Track interviews, selections and joining for people already in Talent Bank. Link each record to a company, job or shortlist, and set the next follow-up."><Button type="button" variant="outline" size="sm" onClick={() => query.refetch()}>Refresh records</Button></Heading>
    {query.isSuccess && <details className={box} open={agenda.length>0}>
      <summary className="cursor-pointer font-semibold">Next seven days · {agenda.length} scheduled events</summary>
      <p className="my-2 text-xs text-slate-600">All active cases, including today. Choose an event to filter the progress list.</p>
      {agenda.map(e=><button key={e.row.id+e.label} type="button" className="flex w-full flex-wrap items-center justify-between gap-2 border-t py-3 text-left text-sm" onClick={()=>{
        setSearch(e.row.worker_name);setDue("");setStage(e.row.stage);
        document.getElementById("recruitment-stages")?.scrollIntoView();
      }}><span><strong>{e.row.worker_name}</strong> · {e.row.company_name||e.row.job_title||e.row.shortlist_name}</span><span>{e.label} · {formatIndianDate(e.date)}</span></button>)}
    </details>}
    <form ref={formRef} className={`${box} space-y-4`} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}><h2 className="font-semibold">{form.revision ? "Update recruitment" : "Track a candidate"}</h2><Problem text={problem} /><fieldset disabled={save.isPending} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <Field label="Search by staffing requirement">
        <select className={selectClass} aria-label="Search by staffing requirement" value="" disabled={!!form.revision}
          onChange={e => setWorkerSearch(requirements.data?.find(r=>r.id===e.target.value)?.role || "")}>
          <option value="">Copy role into candidate search…</option>
          {requirements.data?.filter(r=>r.status==="Open" && !r.company_archived).map(r=>
            <option key={r.id} value={r.id}>{r.company_name} · {r.role}</option>)}
        </select>
      </Field>
      <p className="text-sm">All search words must appear in the profile. Edit the words to broaden results. Your current selection stays visible. Confirm skills and availability before contacting anyone.</p>
      <Field label="Find a candidate"><Input aria-label="Find recruitment candidate" placeholder="Name, phone, skill or qualification" value={workerSearch} onChange={(e) => setWorkerSearch(e.target.value)} disabled={!!form.revision} /></Field>
      <Field label="Talent Bank candidate *"><select required aria-label="Recruitment candidate" className={selectClass} disabled={!!form.revision} value={form.worker_id} onChange={(e) => setForm({ ...form, worker_id: e.target.value })}><option value="">Select candidate</option>{form.revision && !candidates.some((w) => w.id === form.worker_id) && <option value={form.worker_id}>Saved candidate profile</option>}{candidates.map((w) => <option key={w.id} value={w.id}>{w.full_name} · {w.education || "Qualification not set"} · {w.mobile}</option>)}</select></Field>
      {!!shared && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2">This phone also appears on {shared} other profile(s). Confirm the person before saving. Family members may share a number.</p>}
      <Field label="Company"><select aria-label="Recruitment company" className={selectClass} disabled={!!form.revision} value={form.company_id} onChange={(e) => setForm({ ...form, company_id: e.target.value })}><option value="">Select company (optional)</option>{form.revision && form.company_id && !companies.data?.some((c) => c.id === form.company_id) && <option value={form.company_id}>Saved company</option>}{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Job"><select aria-label="Recruitment job" className={selectClass} disabled={!!form.revision} value={form.job_id} onChange={(e) => setForm({ ...form, job_id: e.target.value })}><option value="">Select job (optional)</option>{form.revision && form.job_id && !jobs.data?.some((j) => j.id === form.job_id) && <option value={form.job_id}>Saved job</option>}{jobs.data?.map((j) => <option key={j.id} value={j.id}>{j.title}</option>)}</select></Field>
      <Field label="Shortlist"><select aria-label="Recruitment shortlist" className={selectClass} disabled={!!form.revision} value={form.shortlist_id} onChange={(e) => setForm({ ...form, shortlist_id: e.target.value })}><option value="">Select shortlist (optional)</option>{form.revision && form.shortlist_id && !lists.data?.some((l) => l.id === form.shortlist_id) && <option value={form.shortlist_id}>Saved shortlist</option>}{lists.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
      <Field label="Stage"><select aria-label="Recruitment stage" className={selectClass} value={form.stage} onChange={(e) => setForm({ ...form, stage: e.target.value })}>{stages.map((s) => <option key={s}>{s}</option>)}</select></Field>
      <Field label="Interview date"><DateInput aria-label="Interview date" required={form.stage === "Interview"} value={form.interview_date} onValueChange={(v) => setForm({ ...form, interview_date: v })} /></Field>
      <Field label="Joining date"><DateInput aria-label="Recruitment joining date" required={["Joining Scheduled", "Joined", "No-show"].includes(form.stage)} value={form.joining_date} onValueChange={(v) => setForm({ ...form, joining_date: v })} /></Field>
      <Field label="Next follow-up"><DateInput aria-label="Recruitment follow-up date" value={form.follow_up_date} onValueChange={(v) => setForm({ ...form, follow_up_date: v })} /></Field>
      <fieldset className="sm:col-span-2 grid gap-2 rounded-lg border p-3">
        <legend>Joining checklist · saved with progress</legend>
        {steps.map(step=><label key={step}><input type="checkbox" checked={form.joining_checks?.includes(step) ?? false}
          onChange={e=>setForm({...form,joining_checks:e.target.checked ? [...(form.joining_checks||[]),step] : form.joining_checks?.filter(x=>x!==step)})}/> {step}</label>)}
      </fieldset>
      <div className="sm:col-span-2"><Field label="Notes"><Textarea aria-label="Recruitment notes" maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit">Save progress</Button>{form.revision && <Button type="button" variant="outline" onClick={() => { if (!canLeave()) return; replaceForm(blank()); setProblem(""); }}>Cancel edit</Button>}</div></fieldset><p className="text-xs text-slate-500">Marking Joined records the outcome. Add the person's deployment in Company Workforce, selecting their existing Talent Bank profile.</p></form>
    <QueryStatus pending={query.isPending || companies.isPending || workers.isPending || jobs.isPending || lists.isPending} error={query.error || companies.error || workers.error || jobs.error || lists.error} retry={() => { void query.refetch(); void companies.refetch(); void workers.refetch(); void jobs.refetch(); void lists.refetch(); }} />
    <div id="recruitment-stages" role="group" aria-label="Recruitment by stage" className="flex flex-wrap gap-2">
      {stages.map(name => <button key={name} type="button" aria-pressed={stage === name}
        className="min-h-11 rounded-lg border px-3 text-sm aria-pressed:bg-slate-900 aria-pressed:text-white"
        onClick={() => { setStage(stage === name ? "" : name); setDue(""); setSearch(""); }}>
        {name} ({(query.data ?? []).filter(row => row.stage === name).length})
      </button>)}
    </div>
    <div className="grid gap-3 sm:grid-cols-2"><Input aria-label="Search recruitment records" placeholder="Search candidate, company or role" value={search} onChange={(e) => setSearch(e.target.value)} /><select aria-label="Filter recruitment stage" className={selectClass} value={stage} onChange={(e) => setStage(e.target.value)}><option value="">All stages</option>{stages.map((s) => <option key={s}>{s}</option>)}</select>
      <select aria-label="Follow-up date filter" className={selectClass} value={due} onChange={e => setDue(e.target.value)}>
        <option value="">All follow-ups</option><option value="today">Due today</option><option value="overdue">Overdue</option>
      </select></div>
    {query.isSuccess && !visible.length && <p className={`${box} text-sm text-slate-500`}>No recruitment records found.</p>}
    {visible.map((r) => <article key={r.id} className={`${box} space-y-3`}><div className="flex flex-wrap justify-between gap-3"><div><h2 className="font-semibold">{r.worker_name}</h2><p className="mt-1 text-sm text-slate-600">{[r.company_name, r.job_title, r.shortlist_name].filter(Boolean).join(" · ")}</p></div><span className="h-fit rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-orange-900">{r.stage}</span></div><p className="text-xs text-slate-500">{[r.interview_date && `Interview ${formatIndianDate(r.interview_date)}`, r.joining_date && `Joining ${formatIndianDate(r.joining_date)}`, r.follow_up_date && `Follow up ${formatIndianDate(r.follow_up_date)}`].filter(Boolean).join(" · ") || "No dates scheduled"}</p>{r.notes && <p className="whitespace-pre-wrap text-sm">{r.notes}</p>}<Button variant="outline" size="sm" onClick={() => { if (!canLeave()) return; replaceForm({ joining_checks: r.joining_checks, worker_id: r.worker_id, company_id: r.company_id || "", job_id: r.job_id || "", shortlist_id: r.shortlist_id || "", stage: r.stage, interview_date: r.interview_date || "", joining_date: r.joining_date || "", follow_up_date: r.follow_up_date || "", notes: r.notes, revision: r.revision }); setProblem(""); formRef.current?.scrollIntoView({ behavior: "smooth" }); }}>Update progress</Button>
      <p className="text-sm">Joining checklist · {new Set(r.joining_checks).size}/{steps.length}</p>
      {r.stage === "Joined" && prepare && workers.data?.some(w => w.id === r.worker_id && w.status !== "Archived") &&
        <Button variant="outline" size="sm" onClick={() => prepare({ worker_id: r.worker_id, full_name: r.worker_name,
          mobile: workers.data?.find(w => w.id === r.worker_id)?.mobile ?? "", client_id: r.company_id || "",
          role: r.job_title || "", start_date: r.joining_date || "" })}>Prepare deployment</Button>}
    </article>)}
  </section>;
}
