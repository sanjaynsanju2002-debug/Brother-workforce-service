import {RecoveryBin} from "./RecoveryBin";
import {Worksite} from "./Worksite";
import OwnerSecurity from "./OwnerSecurity";
import SystemStatus from "./SystemStatus";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError, apiGet, apiPatch, apiPost, apiPut } from "@/lib/api";
import { formatIndianDateTime } from "@/lib/calendarDate";

type Staff = { invoice_access?: boolean; id: string; name: string; username: string; role: "operator" | "viewer" | "recruiter" | "attendance" | "finance" | "client"; company_ids?: string[]; disabled: boolean };
type Gaps = { missing_resumes: number; missing_logos?: number; missing_documents?: number };
type Coverage = Gaps & { records: number; record_limit: number; bytes_used: number; byte_limit: number; overdue: boolean; created_at: string; workers: number; resumes: number };

export function BackupCheck() {
  const check = useMutation({ mutationFn: () => apiGet<Coverage>("/admin/backups/coverage") });
  const report = check.data;
  const warning = report && attachmentWarning(report);
  const usage = report && Math.max(report.records / report.record_limit, report.bytes_used / report.byte_limit);
  return (
    <div className="mt-4 rounded-lg border p-4 text-sm">
      <Button type="button" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
        {check.isPending ? "Checking…" : "Check latest automatic backup"}
      </Button>
      <div aria-live="polite" className="mt-2">
        {check.isError && <p role="alert" className="text-red-700">{message(check.error)}</p>}
        {report && <>
          <p>Verified encrypted copy from {formatIndianDateTime(report.created_at)}</p>
          {report.overdue && <p role="alert" className="text-red-700">Backup overdue by the 26-hour freshness check. Check storage and the scheduler.</p>}
          {report.byte_limit > 0 && <>
            <p>{report.records} / {report.record_limit} records · {(report.bytes_used / 1048576).toFixed(1)} / {report.byte_limit / 1048576} MiB uncompressed</p>
            {usage !== undefined && usage >= 0.7 && <p role="alert" className="text-amber-900">
              {usage >= 0.95 ? "Critical" : usage >= 0.85 ? "High" : "Warning"} · {Math.floor(usage * 100)}% of a backup limit used. Arrange a larger export before the limit is reached.
            </p>}
          </>}
          <p>{report.workers} workers · {report.resumes} résumé files</p>
          <p className={warning ? "font-medium text-amber-900" : "text-emerald-800"}>
            {warning || "No missing attachments detected in this copy."}
          </p>
        </>}
      </div>
      <p className="mt-2 text-slate-600">This checks the saved archive only. Keep a separate database backup for employee access, report deliveries, invoice counters and analytics.</p>
    </div>
  );
}

function attachmentWarning({ missing_resumes, missing_logos = 0, missing_documents = 0 }: Gaps) {
  const missing = [
    missing_resumes && `Résumés (${missing_resumes})`,
    missing_logos && `Client logos (${missing_logos})`,
    missing_documents && `Documents (${missing_documents})`,
  ].filter(Boolean);
  return missing.length ? `Incomplete backup. Missing files include ${missing.join(", ")}. Check the originals before relying on this copy.` : "";
}
type Preview = Gaps & { sha256: string; created_at: string; counts: Record<string, { new: number; existing: number }> };
const emptyStaff = { name: "", username: "", pin: "", role: "recruiter" as Staff["role"], company_ids: [] as string[] };
const message = (e: unknown) => e instanceof ApiError && typeof (e.body as { detail?: string })?.detail === "string" ? (e.body as { detail: string }).detail : "Could not complete this request. Please try again.";

async function backupPost<T>(path: string, file: File, sha?: string): Promise<T> {
  const data = new FormData(); data.append("file", file); if (sha) data.append("sha256", sha);
  const response = await fetch(`/api/admin/backups/${path}`, { method: "POST", body: data });
  const body = await response.json(); if (!response.ok) throw new ApiError(response.status, body); return body;
}

export default function AdminControls() {
  const qc = useQueryClient();
  const companies = useQuery({ queryKey: ["staff-company-options"], queryFn: () => apiGet<{ id: string; name: string }[]>("/admin/operations/attendance-companies") });
  const staff = useQuery({ queryKey: ["admin-team"], queryFn: () => apiGet<Staff[]>("/admin/team") });
  const [form, setForm] = useState(emptyStaff);
  const [responseTarget, setResponseTarget] = useState("");
  const service = useQuery({ queryKey: ["service-info"], queryFn: () => apiGet<{ enquiry_response_target: string }>("/service-info") });
  const saveTarget = useMutation({ mutationFn: () => apiPut("/admin/service-info", { enquiry_response_target: responseTarget }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["service-info"] }); setResponseTarget(""); toast.success("Published enquiry response target updated"); }, onError: (e) => toast.error(message(e)) });
  const [editingAccess, setEditingAccess] = useState<Staff | null>(null);
  const [resetUser, setResetUser] = useState<Staff | null>(null);
  const [resetPin, setResetPin] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const create = useMutation({ mutationFn: () => apiPost<Staff>("/admin/team", form), onSuccess: () => { setForm(emptyStaff); void staff.refetch(); toast.success("Staff account created. Share the account and PIN privately."); }, onError: (e) => toast.error(message(e)) });
  const change = useMutation({ mutationFn: ({ id, ...body }: { id: string; disabled?: boolean; role?: Staff["role"]; company_ids?: string[]; invoice_access?: boolean; pin?: string }) => apiPatch<Staff>(`/admin/team/${id}`, body), onSuccess: () => { void staff.refetch(); toast.success("Staff access updated. Their sessions were signed out."); }, onError: (e) => toast.error(message(e)) });
  async function downloadBackup() {
    setBusy(true); setResult("");
    try {
      const response = await fetch("/api/admin/backups/download");
      if (!response.ok) throw new ApiError(response.status, await response.json());
      const url = URL.createObjectURL(await response.blob()); const a = document.createElement("a");
      a.href = url; a.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] || "BWS-business-backup.zip"; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      const warning = attachmentWarning({
        missing_resumes: Number(response.headers.get("X-BWS-Missing-Resumes")),
        missing_logos: Number(response.headers.get("X-BWS-Missing-Logos")),
        missing_documents: Number(response.headers.get("X-BWS-Missing-Documents")),
      });
      setResult("Backup downloaded. " + (warning || "Keep a copy outside this device and preview it below to check its contents."));
    } catch (e) { toast.error(message(e)); } finally { setBusy(false); }
  }
  async function inspect() {
    if (!file) return; setBusy(true); setPreview(null); setResult("");
    try { setPreview(await backupPost<Preview>("inspect", file)); } catch (e) { toast.error(message(e)); } finally { setBusy(false); }
  }
  async function restore() {
    if (!file || !preview || !window.confirm("Add the missing records from this backup? Existing records will be kept. Ask your team to pause edits until this finishes.")) return;
    setBusy(true);
    try { const r = await backupPost<{ added: number; skipped: number }>("restore", file, preview.sha256); setResult(`Restore complete: ${r.added} records added; ${r.skipped} existing or conflicting records kept.`); setPreview(null); setFile(null); if (input.current) input.current.value = ""; void qc.invalidateQueries(); } catch (e) { toast.error(message(e)); } finally { setBusy(false); }
  }
  return <div className="grid gap-6 lg:col-span-2">
    <SystemStatus />
    <OwnerSecurity />
    <RecoveryBin />
    <Worksite companies={companies.data??[]}/>
    <section className="rounded-xl border bg-white p-5 sm:p-6"><h3 className="text-lg font-semibold text-[#0F2444]">Staff accounts</h3><p className="mt-2 text-sm text-slate-600">Give each team member their own account. Recruiters manage applications; operators manage recruitment and workforce; attendance staff work only with assigned companies; finance staff manage billing and payroll; viewers can read non-financial records. Permanent removal is owner-only. Only the owner can change security, email settings, staff access or backups.</p>
      <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
        <div><Label htmlFor="staff-name">Staff name</Label><Input id="staff-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        <div><Label htmlFor="staff-username">Account name</Label><Input id="staff-username" required autoComplete="off" pattern="[a-zA-Z0-9][a-zA-Z0-9._-]{2,49}" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
        <div><Label htmlFor="staff-pin">New PIN (8–12 digits)</Label><Input id="staff-pin" required type="password" inputMode="numeric" autoComplete="new-password" pattern="[0-9]{8,12}" value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value })} /></div>
        <div><Label htmlFor="staff-role">Access</Label><select id="staff-role" className="h-11 w-full rounded-lg border px-3 text-sm" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Staff["role"] })}><option value="recruiter">Recruitment</option><option value="operator">Workforce operator</option><option value="attendance">Attendance manager</option><option value="client">Client attendance verifier</option><option value="finance">Finance</option><option value="viewer">View only (non-financial)</option></select></div>
        {["attendance", "client"].includes(form.role) && <fieldset className="sm:col-span-2 lg:col-span-5"><legend className="text-sm font-medium">Assigned companies (select at least one)</legend><div className="mt-2 flex flex-wrap gap-4">{companies.data?.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.company_ids.includes(c.id)} onChange={(e) => setForm({ ...form, company_ids: e.target.checked ? [...form.company_ids, c.id] : form.company_ids.filter((id) => id !== c.id) })} />{c.name}</label>)}</div></fieldset>}
        <Button className="self-end" disabled={create.isPending || ["attendance", "client"].includes(form.role) && !form.company_ids.length}>Add staff account</Button>
      </form>
      {staff.isError && <p role="alert" className="mt-3 text-red-700">Could not load staff accounts.</p>}
      <div className="mt-4 space-y-3">{staff.data?.map((s) => <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3" key={s.id}><div><p className="font-semibold">{s.name}</p><p className="text-sm text-slate-600">{s.username} · {s.role} · {s.disabled ? "Disabled" : "Active"}</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" disabled={change.isPending} onClick={() => setEditingAccess({ ...s, company_ids: s.company_ids || [] })}>Edit access</Button><Button variant="outline" disabled={change.isPending} onClick={() => { setResetUser(s); setResetPin(""); }}>Reset PIN</Button><Button variant="outline" disabled={change.isPending} onClick={() => { if (window.confirm(`${s.disabled ? "Enable" : "Disable"} access for ${s.name}?`)) change.mutate({ id: s.id, disabled: !s.disabled }); }}>{s.disabled ? "Enable" : "Disable"}</Button></div></div>)}</div>
      {editingAccess && <form className="mt-4 space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); change.mutate({ id: editingAccess.id, role: editingAccess.role, company_ids: editingAccess.company_ids, invoice_access: editingAccess.role==="client" && !!editingAccess.invoice_access }, { onSuccess: () => setEditingAccess(null) }); }}>
        <Label htmlFor="edit-staff-role">Access for {editingAccess.name}</Label><select id="edit-staff-role" className="h-11 w-full rounded-lg border px-3" value={editingAccess.role} onChange={(e) => setEditingAccess({ ...editingAccess, role: e.target.value as Staff["role"] })}><option value="recruiter">Recruitment</option><option value="operator">Workforce operator</option><option value="attendance">Attendance manager</option><option value="client">Client attendance verifier</option><option value="finance">Finance</option><option value="viewer">View only (non-financial)</option></select>
        {["attendance", "client"].includes(editingAccess.role) && <fieldset><legend>Assigned companies</legend><div className="mt-2 flex flex-wrap gap-4">{companies.data?.map((c) => <label key={c.id} className="flex items-center gap-2"><input type="checkbox" checked={editingAccess.company_ids?.includes(c.id) || false} onChange={(e) => setEditingAccess({ ...editingAccess, company_ids: e.target.checked ? [...(editingAccess.company_ids || []), c.id] : editingAccess.company_ids?.filter((id) => id !== c.id) })} />{c.name}</label>)}</div></fieldset>}
        {editingAccess.role==="client" && <label className="block text-sm"><input type="checkbox" checked={!!editingAccess.invoice_access} onChange={e=>setEditingAccess({...editingAccess,invoice_access:e.target.checked})}/> Allow monthly invoice numbers, totals, due dates and balances for all assigned companies. Changing the company list switches this off. Save assignments first, then edit access again to enable.</label>}
        <div className="flex gap-2"><Button disabled={change.isPending || ["attendance", "client"].includes(editingAccess.role) && !editingAccess.company_ids?.length}>Save access</Button><Button type="button" variant="outline" onClick={() => setEditingAccess(null)}>Cancel</Button></div>
      </form>}
      {resetUser && <form className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); change.mutate({ id: resetUser.id, pin: resetPin }, { onSuccess: () => { setResetUser(null); setResetPin(""); } }); }}><div><Label htmlFor="reset-staff-pin">New PIN for {resetUser.name} (8–12 digits)</Label><Input id="reset-staff-pin" type="password" autoComplete="new-password" inputMode="numeric" required pattern="[0-9]{8,12}" value={resetPin} onChange={(e) => setResetPin(e.target.value)} /></div><Button disabled={change.isPending}>Save new PIN</Button><Button type="button" variant="outline" onClick={() => { setResetUser(null); setResetPin(""); }}>Cancel</Button></form>}
    </section>
    <section className="rounded-xl border bg-white p-5 sm:p-6"><h3 className="text-lg font-semibold text-[#0F2444]">Enquiry response target</h3><p className="mt-2 text-sm text-slate-600">Publish a response timeframe only when your team has agreed it and can meet it. It appears on the employer's enquiry receipt.</p><p className="mt-2 text-sm">Current target: {service.data?.enquiry_response_target || "Not published"}</p><form className="mt-4 flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); saveTarget.mutate(); }}><div className="min-w-0 flex-1"><Label htmlFor="enquiry-response-target">New target (leave blank to clear)</Label><Input id="enquiry-response-target" maxLength={160} value={responseTarget} onChange={(e) => setResponseTarget(e.target.value)} placeholder="Enter your agreed response timeframe" /></div><Button className="self-end" disabled={saveTarget.isPending}>Save target</Button></form></section>
    <section className="rounded-xl border bg-white p-5 sm:p-6"><h3 className="text-lg font-semibold text-[#0F2444]">Business backup &amp; restore</h3><p className="mt-2 text-sm text-slate-600">Download a backup weekly and before bulk changes. It includes business records, billing details and available attachments. Keep it private on a second device or secure storage. Login credentials, email settings, analytics and hosting configuration are excluded.</p><p className="mt-2 text-sm text-slate-600">Pause team edits during backup or restore. Restore adds missing records and keeps existing records, including saved invoices and payroll. It cannot roll existing records back to an earlier version. Keep a database backup separately for full recovery.</p>
      <BackupCheck />
      <Button type="button" className="mt-4" disabled={busy} onClick={() => void downloadBackup()}>{busy ? "Working…" : "Download business backup"}</Button>
      <div className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto]"><div><Label htmlFor="backup-file">Choose a BWS backup ZIP (max 64 MB)</Label><Input ref={input} id="backup-file" type="file" accept=".zip,application/zip" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setResult(""); }} /></div><Button className="self-end" variant="outline" disabled={busy || !file} onClick={() => void inspect()}>Preview restore</Button></div>
      {preview && <div className="mt-4 rounded-lg border p-4"><p className="font-semibold">Backup created {formatIndianDateTime(preview.created_at)} IST</p><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Records</th><th className="p-2">To add</th><th className="p-2">Already saved</th></tr></thead><tbody>{Object.entries(preview.counts).map(([key, value]) => <tr key={key} className="border-t"><td className="p-2">{key.replaceAll("_", " ")}</td><td className="p-2">{value.new}</td><td className="p-2">{value.existing}</td></tr>)}</tbody></table></div>{attachmentWarning(preview) && <p role="alert" className="mt-3 text-sm text-amber-800">{attachmentWarning(preview)}</p>}<Button type="button" className="mt-4" disabled={busy} onClick={() => void restore()}>Restore missing records</Button></div>}
      {result && <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700" role="status">{result}</p>}
    </section>
  </div>;
}
