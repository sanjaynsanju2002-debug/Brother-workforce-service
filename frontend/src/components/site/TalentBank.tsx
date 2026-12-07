import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, MessageSquare, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api";
import { AVAILABILITY, SKILL_CATEGORIES } from "@/lib/brand";
import { filterTalents, QUALIFICATION_FILTERS, QUALIFICATION_SUGGESTIONS, type GenderFilter, type QualificationFilter } from "@/lib/talentSearch";
import { waLink, workerMessage } from "@/lib/wa";
import type { Ok, Worker, WorkerCreate } from "@/types";

type TalentImportResult = {
  ok: boolean;
  imported: number;
  attached: number;
  skipped: number;
  errors: string[];
};

import { MAX_RESUME_SIZE } from "@/lib/uploads";
const talentError = (e: unknown) => e instanceof ApiError && typeof (e.body as { detail?: string })?.detail === "string" ? (e.body as { detail: string }).detail : "Could not update the talent profile";
const GENDER_VIEWS: { value: GenderFilter; label: string }[] = [
  { value: "", label: "All candidates" },
  { value: "men", label: "Men" },
  { value: "women", label: "Women" },
];
const TALENT_STATUS = ["Available", "Contacted", "Shortlisted", "Deployed", "Archived"];

const EMPTY_TALENT: WorkerCreate = {
  full_name: "",
  mobile: "",
  email: "",
  whatsapp: "",
  current_location: "",
  education: "",
  experience: "",
  skill_category: "Skilled",
  skills: "",
  expected_salary: "",
  availability: "Immediate",
};

async function uploadResume(workerId: string, file: File): Promise<void> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch(`/api/workers/${workerId}/resume`, {
    method: "POST",
    body,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const detail = data && typeof data.detail === "string" ? data.detail : "Resume upload failed";
    throw new Error(detail);
  }
}

export default function TalentBank({ pin }: { pin: string }) {
  const qc = useQueryClient();
  const q = "";
  const [form, setForm] = useState<WorkerCreate>({ ...EMPTY_TALENT });
  const [resume, setResume] = useState<File | null>(null);
  const [importZip, setImportZip] = useState<File | null>(null);
  const [lastImport, setLastImport] = useState<TalentImportResult | null>(null);
  const [regionQuery, setRegionQuery] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("");
  const [qualificationFilter, setQualificationFilter] = useState<QualificationFilter>("");
  const [editingQualification, setEditingQualification] = useState<{ id: string; name: string; education: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const talents = useQuery({
    queryKey: ["admin-talents", pin, "full-list"],
    queryFn: () => apiGet<Worker[]>("/admin/talents?all_records=true"),
  });

  const filteredTalents = filterTalents(talents.data ?? [], {
    search: searchQuery,
    region: regionQuery,
    qualification: qualificationFilter,
    gender: genderFilter,
  });
  const hasFilters = searchQuery || regionQuery || qualificationFilter || genderFilter;
  const clearFilters = () => {
    setSearchQuery("");
    setRegionQuery("");
    setQualificationFilter("");
    setGenderFilter("");
  };
  const saveQualification = useMutation({
    mutationFn: ({ id, education }: { id: string; education: string }) => apiPatch<Worker>(`/admin/talents/${id}/qualification`, { education }),
    onSuccess: () => {
      setEditingQualification(null);
      for (const key of ["admin-talents", "admin-workers", "shortlist-members", "job-matches"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success("Candidate qualification saved");
    },
    onError: (e) => toast.error(talentError(e)),
  });

  const createTalent = useMutation({
    mutationFn: async () => {
      const created = await apiPost<Worker>(`/admin/talents${q}`, form);
      let resumeUploaded = true;
      if (resume) {
        try {
          await uploadResume(created.id, resume);
        } catch {
          resumeUploaded = false;
        }
      }
      return { created, resumeUploaded };
    },
    onSuccess: ({ resumeUploaded }) => {
      qc.invalidateQueries({ queryKey: ["admin-talents", pin] });
      qc.invalidateQueries({ queryKey: ["admin-stats", pin] });
      setForm({ ...EMPTY_TALENT });
      setResume(null);
      if (resumeUploaded) {
        toast.success("Talent added to the Talent Bank");
      } else {
        toast.warning("Talent saved, but the resume upload failed. You can upload it again below.");
      }
    },
    onError: () => toast.error("Could not add talent"),
  });

  const bulkImport = useMutation({
    mutationFn: async (file: File) => {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`/api/admin/talents/import${q}`, {
        method: "POST",
        body,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.detail || "Bulk import failed");
      }
      return data as TalentImportResult;
    },
    onSuccess: (result) => {
      setLastImport(result);
      qc.invalidateQueries({ queryKey: ["admin-talents", pin] });
      setImportZip(null);
      if (importInputRef.current) importInputRef.current.value = "";
      const summary = `${result.imported} new, ${result.attached} resumes added${result.skipped ? `, ${result.skipped} skipped` : ""}`;
      if (result.errors.length) {
        toast.warning(`${summary}. ${result.errors.length} row(s) need attention.`);
      } else {
        toast.success(summary);
      }
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Bulk import failed"),
  });

  const updateStatus = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      apiPatch<Worker>(`/admin/workers/${v.id}${q}`, { status: v.status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-talents", pin] });
      toast.success("Talent status updated");
    },
    onError: (e) => toast.error(talentError(e)),
  });

  const deleteTalent = useMutation({
    mutationFn: (id: string) => apiDelete<Ok>(`/admin/talents/${id}${q}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-talents", pin] });
      toast.success("Talent removed");
    },
    onError: (e) => toast.error(talentError(e)),
  });

  const replaceResume = async (workerId: string, file: File | null) => {
    if (!file) return;
    if (file.size > MAX_RESUME_SIZE) {
      toast.error("Resume must be 2 MB or smaller");
      return;
    }
    try {
      await uploadResume(workerId, file);
      await qc.invalidateQueries({ queryKey: ["admin-talents", pin] });
      toast.success("Resume uploaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Resume upload failed");
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim() || !form.mobile.trim() || !form.current_location.trim()) {
      toast.error("Name, mobile number and location are required");
      return;
    }
    if (resume && resume.size > MAX_RESUME_SIZE) {
      toast.error("Resume must be 2 MB or smaller");
      return;
    }
    createTalent.mutate();
  };

  return (
    <div className="space-y-6">
      <Card className="border-slate-200 bg-white">
        <CardContent className="p-4 sm:p-6">
          <div className="mb-5">
            <h3 className="text-lg font-semibold text-[#0F2444]">Add Talent</h3>
            <p className="mt-1 text-sm text-slate-500">
              Add candidates you source directly. Their resumes are stored privately and can be matched to your job posts.
            </p>
          </div>

          <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
            <div>
              <Label className="mb-2 block text-sm">Full name *</Label>
              <Input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="Candidate name"
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Mobile number *</Label>
              <Input
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                placeholder="10-digit mobile number"
                inputMode="tel"
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Email</Label>
              <Input
                type="email"
                value={form.email ?? ""}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="candidate@example.com"
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">WhatsApp number</Label>
              <Input
                value={form.whatsapp ?? ""}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                placeholder="WhatsApp number"
                inputMode="tel"
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Current location *</Label>
              <Input
                value={form.current_location}
                onChange={(e) => setForm({ ...form, current_location: e.target.value })}
                placeholder="Mysuru, Bengaluru, etc."
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Skill category *</Label>
              <Select
                value={form.skill_category}
                onValueChange={(v: string) => setForm({ ...form, skill_category: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SKILL_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                      {category}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="talent-gender" className="mb-2 block text-sm">Gender (optional)</Label>
              <select id="talent-gender" className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
                value={form.gender ?? ""} onChange={(e) => setForm({ ...form, gender: e.target.value || null })}>
                <option value="">Not provided</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <Label className="mb-2 block text-sm">Skills / job role</Label>
              <Input
                value={form.skills ?? ""}
                onChange={(e) => setForm({ ...form, skills: e.target.value })}
                placeholder="Welder, CNC operator, picker/packer..."
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Experience</Label>
              <Input
                value={form.experience ?? ""}
                onChange={(e) => setForm({ ...form, experience: e.target.value })}
                placeholder="e.g. 2 years"
              />
            </div>
            <div>
              <Label htmlFor="talent-qualification" className="mb-2 block text-sm">Qualification</Label>
              <Input
                id="talent-qualification"
                list="talent-qualification-options"
                maxLength={500}
                value={form.education ?? ""}
                onChange={(e) => setForm({ ...form, education: e.target.value })}
                placeholder="e.g. SSLC, PUC, ITI - Fitter, B.Com."
                data-testid="talent-qualification-input"
              />
              <datalist id="talent-qualification-options">{QUALIFICATION_SUGGESTIONS.map((option) => <option key={option} value={option} />)}</datalist>
              <p className="mt-1 text-xs text-slate-500">Enter the candidate's qualification and trade / specialisation, if known.</p>
            </div>
            <div>
              <Label className="mb-2 block text-sm">Expected salary</Label>
              <Input
                value={form.expected_salary ?? ""}
                onChange={(e) => setForm({ ...form, expected_salary: e.target.value })}
                placeholder="e.g. ₹18,000 / month"
              />
            </div>
            <div>
              <Label className="mb-2 block text-sm">Availability</Label>
              <Select
                value={form.availability ?? "Immediate"}
                onValueChange={(v: string) => setForm({ ...form, availability: v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AVAILABILITY.map((option) => (
                    <SelectItem key={option} value={option}>
                      {option}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="md:col-span-2">
              <Label className="mb-2 block text-sm">
                Resume <span className="font-normal text-slate-500">(PDF/DOC/image, maximum 2 MB)</span>
              </Label>
              <Input
                type="file"
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  if (file && file.size > MAX_RESUME_SIZE) {
                    toast.error("Resume must be 2 MB or smaller");
                    e.target.value = "";
                    setResume(null);
                    return;
                  }
                  setResume(file);
                }}
              />
              {resume && (
                <p className="mt-2 text-xs text-slate-500">
                  {resume.name} · {(resume.size / 1024 / 1024).toFixed(1)} MB
                </p>
              )}
            </div>
            <div className="md:col-span-2">
              <Button
                type="submit"
                disabled={createTalent.isPending}
                className="w-full bg-[#C2410C] text-white hover:bg-[#9A3412] sm:w-auto"
              >
                {createTalent.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="mr-2 h-4 w-4" />
                )}
                Add Talent
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white">
        <CardContent className="p-4 sm:p-6">
          <h3 className="text-base font-semibold text-[#0F2444]">Bulk Import Talents</h3>
          <p className="mt-1 text-sm text-slate-500">
            Upload a prepared ZIP package containing talents.csv and the matching resume files. Existing candidates with a resume are skipped; missing resumes are added to their existing profiles.
          </p>
          {lastImport && (
            <div className={`mt-4 rounded-md border p-3 text-sm ${lastImport.errors.length ? "border-amber-300 bg-amber-50 text-amber-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>
              <div className="font-semibold">
                {lastImport.imported} new, {lastImport.attached} resumes added{lastImport.skipped ? `, ${lastImport.skipped} skipped` : ""}.
              </div>
              {lastImport.errors.length > 0 && (
                <div className="mt-2">
                  <div className="font-medium">Resume/file issues:</div>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {lastImport.errors.slice(0, 6).map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                  {lastImport.errors.length > 6 && (
                    <div className="mt-1">+ {lastImport.errors.length - 6} more issue(s)</div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              ref={importInputRef}
              type="file"
              accept=".zip,application/zip"
              onChange={(e) => setImportZip(e.target.files?.[0] ?? null)}
              className="sm:max-w-md"
            />
            <Button
              type="button"
              disabled={bulkImport.isPending}
              onClick={() => {
                const file = importInputRef.current?.files?.[0] ?? importZip;
                if (!file) {
                  toast.error("Choose the Talent Bank ZIP file first");
                  return;
                }
                bulkImport.mutate(file);
              }}
              className="w-full bg-[#C2410C] text-white hover:bg-[#9A3412] sm:w-auto"
            >
              {bulkImport.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              Import ZIP
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-[#0F2444]">Talent Bank</h3>
          <p className="text-sm text-slate-500">
            {talents.data?.length ?? 0} candidate{(talents.data?.length ?? 0) === 1 ? "" : "s"} saved
          </p>
        </div>
        <a
          href={`/api/admin/export/talents.csv${q}`}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-[#0F2444] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0A172C]"
        >
          <Download className="h-4 w-4" /> Download all candidates
        </a>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5" aria-label="Candidate filters">
        <div role="group" aria-label="Filter by gender" className="mb-4 flex flex-wrap gap-2">
          {GENDER_VIEWS.map(view => (
            <Button key={view.value} type="button"
              variant={genderFilter === view.value ? "default" : "outline"}
              aria-pressed={genderFilter === view.value}
              onClick={() => setGenderFilter(view.value)}>
              {view.label}
            </Button>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <div><Label htmlFor="talent-search" className="mb-2 block text-sm font-medium text-[#0F2444]">Search candidates</Label><Input id="talent-search" placeholder="Name, phone, qualification or skills" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} /></div>
          <div><Label htmlFor="talent-qualification-filter" className="mb-2 block text-sm font-medium text-[#0F2444]">Filter by qualification</Label><select id="talent-qualification-filter" className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" value={qualificationFilter} onChange={(e) => setQualificationFilter(e.target.value as QualificationFilter)} data-testid="talent-qualification-filter"><option value="">All qualifications</option>{QUALIFICATION_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>
          <div><Label htmlFor="talent-region" className="mb-2 block text-sm font-medium text-[#0F2444]">Filter by region</Label><Input id="talent-region" placeholder="City, district or state" value={regionQuery} onChange={(e) => setRegionQuery(e.target.value)} /></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          {talents.isSuccess && <span className="text-sm text-slate-500" role="status">
            Showing {filteredTalents.length} of {talents.data.length} candidates
          </span>}
          {hasFilters && <Button type="button" size="sm" variant="outline" onClick={clearFilters}>Clear filters</Button>}
        </div>
      </section>

      <Card className="border-slate-200 bg-white">
        <CardContent className="p-0">
          <Table className="min-w-[1000px]" data-testid="talent-bank-table">
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Gender</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Qualification</TableHead>
                <TableHead>Skills</TableHead>
                <TableHead>Location</TableHead>
                <TableHead>Resume</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {talents.isLoading && (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-slate-500">
                    Loading talents...
                  </TableCell>
                </TableRow>
              )}
              {!talents.isLoading && !talents.isError && (talents.data ?? []).length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-slate-500">
                    No talents added yet.
                  </TableCell>
                </TableRow>
              )}
              {!talents.isLoading && !talents.isError && (talents.data ?? []).length > 0 && filteredTalents.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-slate-500">
                    No candidates match these filters.
                  </TableCell>
                </TableRow>
              )}
              {talents.isError && <TableRow><TableCell colSpan={9} className="py-10 text-center text-red-700">Could not load candidates. <Button type="button" variant="outline" className="ml-3" onClick={() => void talents.refetch()}>Retry</Button></TableCell></TableRow>}
              {filteredTalents.map((talent) => (
                <TableRow key={talent.id}>
                  <TableCell className="font-medium text-[#0F2444]">
                    {talent.full_name}
                    {talent.experience && (
                      <span className="block text-xs font-normal text-slate-500">{talent.experience}</span>
                    )}
                  </TableCell>
                  <TableCell>{talent.gender?.trim() || <span className="text-slate-400">Not provided</span>}</TableCell>
                  <TableCell>
                    {talent.mobile || <span className="text-slate-400">No mobile</span>}
                    {talent.email && (
                      <span className="block text-xs text-slate-500">{talent.email}</span>
                    )}
                    {talent.whatsapp && talent.whatsapp !== talent.mobile && (
                      <span className="block text-xs text-slate-500">WA: {talent.whatsapp}</span>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[280px] align-top">
                    {editingQualification?.id === talent.id ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); saveQualification.mutate(editingQualification); }}>
                      <Label htmlFor={`talent-qualification-${talent.id}`} className="sr-only">Qualification for {talent.full_name}</Label>
                      <Input id={`talent-qualification-${talent.id}`} list="talent-qualification-options" maxLength={500} className="min-w-48" value={editingQualification.education} onChange={(e) => setEditingQualification({ ...editingQualification, education: e.target.value })} disabled={saveQualification.isPending} autoFocus />
                      <div className="flex gap-2"><Button type="submit" size="sm" disabled={saveQualification.isPending}>{saveQualification.isPending ? "Saving…" : "Save"}</Button><Button type="button" size="sm" variant="outline" disabled={saveQualification.isPending} onClick={() => setEditingQualification(null)}>Cancel</Button></div>
                    </form> : <><p className="whitespace-pre-line break-words text-sm" data-testid={`talent-qualification-${talent.id}`}>{talent.education?.trim() || <span className="text-slate-400">Not provided</span>}</p><Button type="button" size="sm" variant="outline" className="mt-2" aria-label={`Edit qualification for ${talent.full_name}`} disabled={saveQualification.isPending} onClick={() => setEditingQualification({ id: talent.id, name: talent.full_name, education: talent.education || "" })}>Edit qualification</Button></>}
                  </TableCell>
                  <TableCell>
                    {talent.skills || talent.skill_category}
                    <span className="block text-xs text-slate-500">{talent.skill_category}</span>
                  </TableCell>
                  <TableCell>
                    {talent.current_location}
                    {talent.preferred_location && (
                      <span className="block text-xs text-slate-500">Preferred: {talent.preferred_location}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      {talent.resume_filename ? (
                        <a
                          href={`/api/workers/${talent.id}/resume${q}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm font-medium text-[#C2410C] underline"
                        >
                          Download
                        </a>
                      ) : (
                        <span className="text-sm text-slate-400">No resume</span>
                      )}
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50">
                        <Upload className="h-3.5 w-3.5" />
                        {talent.resume_filename ? "Replace" : "Upload"}
                        <input
                          type="file"
                          className="hidden"
                          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            void replaceResume(talent.id, file);
                            e.currentTarget.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={talent.status}
                      onValueChange={(status: string) => updateStatus.mutate({ id: talent.id, status })}
                    >
                      <SelectTrigger size="sm" className="min-w-[125px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TALENT_STATUS.map((status) => (
                          <SelectItem key={status} value={status}>
                            {status}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={waLink(talent.whatsapp || talent.mobile, workerMessage(talent.full_name))}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#16A34A] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#15803D]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> WhatsApp
                      </a>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="destructive"
                        disabled={deleteTalent.isPending}
                        onClick={() => {
                          if (window.confirm(`Remove ${talent.full_name} from the Talent Bank?`)) {
                            deleteTalent.mutate(talent.id);
                          }
                        }}
                        aria-label={`Delete ${talent.full_name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
