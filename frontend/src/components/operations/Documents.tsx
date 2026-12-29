import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiDelete, apiGet, apiPut } from "@/lib/api";
import { formatIndianDate } from "@/lib/calendarDate";
import { OPS, downloadPrivate, getCompanies, operationError, type WorkerOption } from "@/lib/operations";
import { indiaToday } from "@/lib/finance";
import { Field, Heading, Problem, QueryStatus } from "./Common";
import { box, selectClass, useOperationsRefresh } from "@/lib/operations";

type Form = { company_id: string; worker_id: string; title: string; category: string; status: string; expiry_date: string; follow_up_date: string; notes: string; revision: number | null };
type Document = Form & { id: string; entity_name: string; filename: string | null; owner_only?: boolean };
const blank = (category: string): Form => ({ company_id: "", worker_id: "", title: "", category, status: "Missing", expiry_date: "", follow_up_date: "", notes: "", revision: null });
const categories = ["Company agreement", "Worker onboarding", "Payment receipt", "Other"];
const businessCategories = ["GST", "Letterhead", "PF Registration", "Establishment", "Other"];
const statuses = ["Missing", "Received", "Verified", "Not required"];
const attachmentTypes = ".pdf,.jpg,.jpeg,.png,.docx";
const attachmentSizeLimit = 5 * 1024 * 1024;

export default function Documents({ isOwner, internalOnly = false }: { isOwner: boolean; internalOnly?: boolean }) {
  const defaultLink = internalOnly ? "internal" : "company";
  const defaultCategory = internalOnly ? "Other" : "Company agreement";
  const [form, setForm] = useState(() => blank(defaultCategory)); const [editing, setEditing] = useState(""); const [entityType, setEntityType] = useState(defaultLink); const [problem, setProblem] = useState(""); const [search, setSearch] = useState(""); const [status, setStatus] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [attachment, setAttachment] = useState<File | null>(null);
  const attachmentInput = useRef<HTMLInputElement>(null);
  const id = useRef(crypto.randomUUID()); const formRef = useRef<HTMLFormElement>(null); const refresh = useOperationsRefresh();
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies, enabled: !internalOnly });
  const workers = useQuery({ queryKey: ["ops", "workers"], queryFn: () => apiGet<WorkerOption[]>("/admin/talents"), enabled: !internalOnly });
  const query = useQuery({ queryKey: ["ops", "documents"], queryFn: () => apiGet<Document[]>(`${OPS}/documents`) });
  const clearAttachment = () => {
    setAttachment(null);
    if (attachmentInput.current) attachmentInput.current.value = "";
  };
  const attachmentProblem = attachment && (attachment.size === 0 || attachment.size > attachmentSizeLimit)
    ? "Choose a non-empty file up to 5 MB."
    : "";
  const reset = () => {
    setForm(blank(defaultCategory)); setEditing(""); setEntityType(defaultLink); id.current = crypto.randomUUID(); setProblem("");
    clearAttachment();
  };
  const save = useMutation({
    mutationFn: async (file: File | null) => {
      const path = `${OPS}/documents/${editing || id.current}`;
      const details = {
        ...form,
        company_id: entityType === "company" ? form.company_id : null,
        worker_id: entityType === "worker" ? form.worker_id : null,
        owner_only: entityType === "internal",
        expiry_date: form.expiry_date || null,
        follow_up_date: form.follow_up_date || null,
      };
      if (!file) return apiPut(path, details);
      const body = new FormData();
      body.set("details", JSON.stringify(details));
      body.set("file", file);
      const response = await fetch(`/api${path}/with-file`, { method: "PUT", body });
      if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null));
    },
    onSuccess: (_result, file) => {
      if (internalOnly) {
        setSearch(form.title);
        setStatus("");
        setCategoryFilter("");
      }
      reset();
      refresh();
      toast.success(file ? "Document and file saved" : "Document saved");
    },
    onError: (e) => setProblem(operationError(e)),
  });
  const formCategories = entityType === "internal" ? businessCategories : categories;
  const currentFilename = query.data?.find((record) => record.id === editing)?.filename;
  const items = (query.data ?? []).filter((record) =>
    (!internalOnly || record.owner_only) &&
    (!status || record.status === status) &&
    (!categoryFilter || record.category === categoryFilter) &&
    `${record.title} ${record.filename || ""} ${record.entity_name} ${record.notes} ${record.category}`.toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="space-y-5" data-testid="documents-panel"><Heading
    title={internalOnly ? "Documents" : "Documents & Reminders"}
    text={internalOnly ? "Store and download business documents. Only the owner can access these files." : "Keep company agreements, worker onboarding checklists and receipts together. Missing documents and expiry dates stay visible for follow-up."}
  ><Button type="button" variant="outline" size="sm" onClick={() => query.refetch()}>Refresh records</Button></Heading>
    <form ref={formRef} className={`${box} space-y-4`} onSubmit={(e) => { e.preventDefault(); if (!save.isPending && !attachmentProblem) save.mutate(attachment); }}><h2 className="font-semibold">{internalOnly ? (editing ? "Edit document" : "Add a business document") : (editing ? "Edit checklist item" : "Add a document / checklist item")}</h2><Problem text={problem} /><fieldset disabled={save.isPending} className="grid min-w-0 gap-4 sm:grid-cols-2">
      {!internalOnly && <Field label="Link to"><select aria-label="Document belongs to" disabled={!!editing} className={selectClass} value={entityType} onChange={(e) => { const link = e.target.value; setEntityType(link); setForm({ ...form, company_id: "", worker_id: "", category: link === "internal" ? "Other" : link === "worker" ? "Worker onboarding" : "Company agreement" }); }}><option value="company">Company</option><option value="worker">Worker</option>{isOwner && <option value="internal">Internal (owner only)</option>}</select></Field>}
      {entityType !== "internal" && <Field label={entityType === "company" ? "Company *" : "Worker *"}><select required aria-label="Document company or worker" className={selectClass} disabled={!!editing} value={entityType === "company" ? form.company_id : form.worker_id} onChange={(e) => setForm({ ...form, [entityType === "company" ? "company_id" : "worker_id"]: e.target.value })}><option value="">Select {entityType}</option>{editing && entityType === "company" && form.company_id && !companies.data?.some((c) => c.id === form.company_id) && <option value={form.company_id}>{query.data?.find((r) => r.id === editing)?.entity_name} (saved company)</option>}{editing && entityType === "worker" && form.worker_id && !workers.data?.some((w) => w.id === form.worker_id) && <option value={form.worker_id}>{query.data?.find((r) => r.id === editing)?.entity_name} (saved worker)</option>}{entityType === "company" ? companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>) : workers.data?.map((w) => <option key={w.id} value={w.id}>{w.full_name} · {w.mobile}</option>)}</select></Field>}
      <Field label={internalOnly ? "Document title *" : "Document / checklist title *"}><Input required aria-label="Document title" maxLength={150} placeholder={internalOnly ? "e.g. GST registration certificate" : "e.g. Signed agreement or qualification certificate"} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
      <Field label="Category"><select aria-label="Document category" className={selectClass} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{!formCategories.includes(form.category) && <option>{form.category}</option>}{formCategories.map((s) => <option key={s}>{s}</option>)}</select></Field>
      <Field label={internalOnly ? "Status" : "Checklist status"}><select aria-label="Document status" className={selectClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></Field>
      <Field label="Expiry date"><DateInput aria-label="Document expiry date" value={form.expiry_date} onValueChange={(v) => setForm({ ...form, expiry_date: v })} /></Field>
      <Field label="Follow-up / reminder date"><DateInput aria-label="Document follow-up date" value={form.follow_up_date} onValueChange={(v) => setForm({ ...form, follow_up_date: v })} /></Field>
      <div className="sm:col-span-2"><Field label="Notes"><Textarea aria-label="Document notes" maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field></div>
      {internalOnly && <div className="space-y-2 sm:col-span-2">
        <Field label="Attach file (optional)">
          <Input ref={attachmentInput} type="file" aria-label="Attach file" accept={attachmentTypes} onChange={(e) => {
            setAttachment(e.target.files?.[0] ?? null);
            setProblem("");
          }} />
        </Field>
        <p className="text-xs text-slate-500">PDF, JPG, PNG or Word (.docx), up to 5 MB.</p>
        {currentFilename && <p className="text-xs text-slate-500">Current file is {currentFilename}. Choose a new file to replace it.</p>}
        {attachment && <Button type="button" variant="outline" size="sm" onClick={() => { clearAttachment(); setProblem(""); }}>Clear selected file</Button>}
        <Problem text={attachmentProblem} />
      </div>}
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={!!attachmentProblem}>{internalOnly ? "Save document" : "Save checklist"}</Button>{editing && <Button type="button" variant="outline" onClick={reset}>Cancel edit</Button>}</div>
    </fieldset>{!internalOnly && <p className="text-xs text-slate-500">Save each required onboarding item separately. Received / Verified can also describe a paper document held in your office. Upload a PDF, JPG, PNG or Word (.docx) file below, up to 5 MB.</p>}</form>
    <QueryStatus pending={query.isPending || (!internalOnly && (companies.isPending || workers.isPending))} error={query.error || (!internalOnly && (companies.error || workers.error)) || null} retry={() => { void query.refetch(); if (!internalOnly) { void companies.refetch(); void workers.refetch(); } }} />
    <div className={`grid gap-3 ${internalOnly ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      <Input aria-label="Search documents" placeholder={internalOnly ? "Search documents" : "Search company, worker or document"} value={search} onChange={(e) => setSearch(e.target.value)} />
      {internalOnly && <select aria-label="Filter document category" className={selectClass} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="">All categories</option>{businessCategories.map((category) => <option key={category}>{category}</option>)}</select>}
      <select aria-label="Filter document status" className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All checklist statuses</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select>
    </div>
    {query.isSuccess && !items.length && <p className={`${box} text-sm text-slate-500`}>No matching documents or checklist items.</p>}
    {items.map((r) => <DocumentCard key={`${r.id}:${r.revision}`} record={r} disableEdit={save.isPending} onEdit={() => { clearAttachment(); setEditing(r.id); setEntityType(r.owner_only ? "internal" : r.worker_id ? "worker" : "company"); setForm({ company_id: r.company_id || "", worker_id: r.worker_id || "", title: r.title, category: r.category, status: r.status, expiry_date: r.expiry_date || "", follow_up_date: r.follow_up_date || "", notes: r.notes, revision: r.revision }); setProblem(""); formRef.current?.scrollIntoView({ behavior: "smooth" }); }} />)}
  </section>;
}
function DocumentCard({ record: r, disableEdit, onEdit }: { record: Document; disableEdit: boolean; onEdit: () => void }) {
  const [file, setFile] = useState<File | null>(null); const [problem, setProblem] = useState(""); const refresh = useOperationsRefresh();
  const upload = useMutation({ mutationFn: async () => { const body = new FormData(); body.set("file", file!); const response = await fetch(`/api${OPS}/documents/${r.id}/file?revision=${r.revision}`, { method: "POST", body }); if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null)); }, onSuccess: () => { refresh(); toast.success("Private document attached"); }, onError: (e) => setProblem(operationError(e)) });
  const remove = useMutation({ mutationFn: () => apiDelete(`${OPS}/documents/${r.id}?revision=${r.revision}`), onSuccess: () => { refresh(); toast.success("Document and file moved to the recycle bin"); }, onError: (e) => setProblem(operationError(e)) });
  return <article className={`${box} space-y-3`}><div className="flex flex-wrap justify-between gap-2"><div><h2 className="font-semibold">{r.title}</h2><p className="mt-1 text-sm text-slate-600">{r.entity_name} · {r.category}</p></div><span className={`h-fit rounded-full px-3 py-1 text-xs font-semibold ${r.status === "Missing" ? "bg-amber-50 text-amber-900" : "bg-slate-100"}`}>{r.status}</span></div>
    <p className={`text-xs ${r.expiry_date && r.expiry_date < indiaToday() ? "text-red-700" : "text-slate-500"}`}>{[r.expiry_date && `Expires ${formatIndianDate(r.expiry_date)}`, r.follow_up_date && `Follow up ${formatIndianDate(r.follow_up_date)}`].filter(Boolean).join(" · ") || "No reminder date"}</p>{r.notes && <p className="whitespace-pre-wrap text-sm">{r.notes}</p>}<Problem text={problem} />
    <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={onEdit} disabled={disableEdit || upload.isPending || remove.isPending}>Edit checklist</Button>{r.filename && <Button variant="outline" size="sm" onClick={() => void downloadPrivate(`${OPS}/documents/${r.id}/file`, r.filename!).catch((e) => setProblem(operationError(e)))}>Download {r.filename}</Button>}<Button variant="outline" size="sm" disabled={upload.isPending || remove.isPending} onClick={() => { if (window.confirm(`Move ${r.title} and its attached file to the 30-day recycle bin?`)) remove.mutate(); }}>Delete</Button></div>
    <form className="flex flex-wrap items-center gap-3 border-t pt-3" onSubmit={(e) => { e.preventDefault(); upload.mutate(); }}><input type="file" aria-label={`Attach file for ${r.title}`} accept={attachmentTypes} className="max-w-full text-xs" onChange={(e) => { const selected = e.target.files?.[0] ?? null; if (selected && (selected.size <= 0 || selected.size > attachmentSizeLimit)) { setProblem("Choose a file up to 5 MB."); e.target.value = ""; setFile(null); } else { setFile(selected); setProblem(""); } }} disabled={upload.isPending || remove.isPending} /><Button type="submit" variant="outline" size="sm" disabled={!file || upload.isPending || remove.isPending}>{r.filename ? "Replace attached file" : "Upload file"}</Button></form>
  </article>;
}
