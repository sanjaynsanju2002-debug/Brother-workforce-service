import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, Loader2, MessageSquare, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
import { filterTalents, QUALIFICATION_FILTERS, QUALIFICATION_SUGGESTIONS, type QualificationFilter } from "@/lib/talentSearch";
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
const PAGE_SIZE = 6;
const compactCell = "block min-w-0 whitespace-normal px-2 py-1.5 @min-[725px]/talent-bank:table-cell";
const compactAction = "bws-btn-soft-lift inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-orange-700";
const mobileHeading = "mb-0.5 block text-[11px] font-medium text-slate-500 @min-[725px]/talent-bank:hidden";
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
  const [page, setPage] = useState(1);
  const [openTool, setOpenTool] = useState<"add" | "import" | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<Worker | null>(null);
  const [qualificationFilter, setQualificationFilter] = useState<QualificationFilter>("");
  const [editingQualification, setEditingQualification] = useState<{ id: string; education: string } | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const resumeInputRef = useRef<HTMLInputElement>(null);

  const talents = useQuery({
    queryKey: ["admin-talents", pin, "full-list"],
    queryFn: () => apiGet<Worker[]>("/admin/talents?all_records=true"),
  });

  const filteredTalents = filterTalents(talents.data ?? [], {
    search: searchQuery,
    region: regionQuery,
    qualification: qualificationFilter,
  });
  const pageCount = Math.max(1, Math.ceil(filteredTalents.length / PAGE_SIZE));
  const visiblePage = Math.min(page, pageCount);
  const pageStart = (visiblePage - 1) * PAGE_SIZE;
  const pageTalents = filteredTalents.slice(pageStart, pageStart + PAGE_SIZE);
  const hasFilters = searchQuery || regionQuery || qualificationFilter;
  const clearFilters = () => {
    setSearchQuery("");
    setRegionQuery("");
    setQualificationFilter("");
    setPage(1);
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
      if (resumeInputRef.current) resumeInputRef.current.value = "";
      setPage(1);
      setOpenTool(null);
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
    <div className="@container/talent-bank min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-semibold text-[#0F2444]">Talent Bank</h3>
          {talents.isSuccess && <p className="text-xs text-slate-600">{talents.data.length} candidates saved</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" aria-controls="talent-add-panel" aria-expanded={openTool === "add"}
            onClick={() => setOpenTool(openTool === "add" ? null : "add")}>
            <Plus className="size-4" />Add Talent
          </Button>
          <Button type="button" size="sm" variant="outline" aria-controls="talent-import-panel" aria-expanded={openTool === "import"}
            onClick={() => setOpenTool(openTool === "import" ? null : "import")}>
            <Upload className="size-4" />Bulk import
          </Button>
          <a className="text-xs font-semibold underline" href="/api/admin/export/talents.xlsx">Download Excel</a>
          <a href={`/api/admin/export/talents.csv${q}`}
            className="bws-btn-soft-lift inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-[#0F2444] hover:bg-slate-100">
            <Download className="size-3.5" />Download CSV
          </a>
        </div>
      </div>
      <div id="talent-add-panel" hidden={openTool !== "add"}>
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
                ref={resumeInputRef}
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
      </div>

      <div id="talent-import-panel" hidden={openTool !== "import"}>
      <Card className="border-slate-200 bg-white">
        <CardContent className="p-4 sm:p-6">
          <h3 className="text-base font-semibold text-[#0F2444]">Bulk Import Talents</h3>
          <p className="mt-1 text-sm text-slate-500">
            Use the Excel export headings for a single .xlsx sheet (5 MB, up to 5,000 rows, no formulas). For resumes, upload a prepared ZIP package containing talents.csv and the matching resume files. Existing candidates with a resume are skipped; missing resumes are added to their existing profiles.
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
              accept=".xlsx,.zip,application/zip"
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
      </div>

      <section className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-3" aria-label="Candidate filters">
        <div className="min-w-0">
          <Label htmlFor="talent-search" className="mb-1 block text-xs font-medium text-[#0F2444]">Search candidates</Label>
          <Input id="talent-search" className="h-8" placeholder="Name, phone or skills" value={searchQuery}
            onChange={(e) => { setSearchQuery(e.target.value); setPage(1); }} />
        </div>
        <div className="min-w-0">
          <Label htmlFor="talent-qualification-filter" className="mb-1 block text-xs font-medium text-[#0F2444]">Qualification</Label>
          <select id="talent-qualification-filter" className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm"
            value={qualificationFilter} onChange={(e) => { setQualificationFilter(e.target.value as QualificationFilter); setPage(1); }}
            data-testid="talent-qualification-filter">
            <option value="">All qualifications</option>
            {QUALIFICATION_FILTERS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </div>
        <div className="min-w-0">
          <Label htmlFor="talent-region" className="mb-1 block text-xs font-medium text-[#0F2444]">Region</Label>
          <Input id="talent-region" className="h-8" placeholder="City, district or state" value={regionQuery}
            onChange={(e) => { setRegionQuery(e.target.value); setPage(1); }} />
        </div>
        {hasFilters && <Button type="button" size="sm" variant="ghost" className="justify-self-start sm:col-span-3" onClick={clearFilters}>Clear filters</Button>}
      </section>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <Table className="block table-fixed text-xs @min-[725px]/talent-bank:table" data-testid="talent-bank-table">
          <TableHeader className="sr-only bg-slate-50 @min-[725px]/talent-bank:not-sr-only">
            <TableRow>
              <TableHead className="h-8 w-[22%]">Candidate & contact</TableHead>
              <TableHead className="h-8 w-[17%]">Qualification</TableHead>
              <TableHead className="h-8 w-[18%]">Skills</TableHead>
              <TableHead className="h-8 w-[13%]">Location</TableHead>
              <TableHead className="h-8 w-[14%]">Status</TableHead>
              <TableHead className="h-8 w-[16%]">Resume & actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="block @min-[725px]/talent-bank:table-row-group">
            {talents.isLoading && <TableRow className="block @min-[725px]/talent-bank:table-row">
              <TableCell colSpan={6} className={compactCell + " py-6 text-center text-slate-500"}>Loading candidates…</TableCell>
            </TableRow>}
            {talents.isSuccess && pageTalents.length === 0 && <TableRow className="block @min-[725px]/talent-bank:table-row">
              <TableCell colSpan={6} className={compactCell + " py-6 text-center text-slate-500"}>
                {talents.data.length === 0 ? "No candidates added yet." : "No candidates match these filters."}
              </TableCell>
            </TableRow>}
            {talents.isError && <TableRow className="block @min-[725px]/talent-bank:table-row">
              <TableCell colSpan={6} className={compactCell + " py-6 text-center text-red-700"}>
                Could not load candidates. <Button type="button" variant="outline" size="sm" className="ml-2" onClick={() => void talents.refetch()}>Retry</Button>
              </TableCell>
            </TableRow>}
            {pageTalents.map((talent) => (
              <TableRow key={talent.id} className="grid grid-cols-2 px-1 py-2 @min-[725px]/talent-bank:table-row @min-[725px]/talent-bank:p-0">
                <TableCell className={compactCell + " col-span-2"}>
                  <button type="button" className="block max-w-full truncate text-left text-sm font-semibold text-[#0F2444] underline-offset-2 hover:underline"
                    onClick={() => setSelectedCandidate(talent)} title="Open full candidate details">
                    {talent.full_name}
                  </button>
                  <p className="truncate text-slate-600">
                    {talent.mobile || "No mobile"}{talent.experience && ` · ${talent.experience}`}
                  </p>
                  {talent.email && <p className="truncate text-slate-500">{talent.email}</p>}
                  {talent.whatsapp && talent.whatsapp !== talent.mobile && <p className="truncate text-slate-500">WA {talent.whatsapp}</p>}
                </TableCell>
                <TableCell className={compactCell}>
                  <span className={mobileHeading} aria-hidden="true">Qualification</span>
                  {editingQualification?.id === talent.id ? <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); saveQualification.mutate(editingQualification); }}>
                    <Label htmlFor={`talent-qualification-${talent.id}`} className="sr-only">Qualification for {talent.full_name}</Label>
                    <Input id={`talent-qualification-${talent.id}`} list="talent-qualification-options" maxLength={500} className="h-8 w-full min-w-0 px-1.5 text-xs"
                      value={editingQualification.education} onChange={(e) => setEditingQualification({ ...editingQualification, education: e.target.value })}
                      disabled={saveQualification.isPending} autoFocus />
                    <div className="flex flex-wrap gap-1">
                      <Button type="submit" size="xs" disabled={saveQualification.isPending}>{saveQualification.isPending ? "Saving…" : "Save"}</Button>
                      <Button type="button" size="xs" variant="outline" disabled={saveQualification.isPending} onClick={() => setEditingQualification(null)}>Cancel</Button>
                    </div>
                  </form> : <>
                    <p className="truncate text-slate-700" data-testid={`talent-qualification-${talent.id}`}>{talent.education?.trim() || "Not provided"}</p>
                    <Button type="button" size="xs" variant="link" className="h-auto px-0 text-xs" aria-label={`Edit qualification for ${talent.full_name}`}
                      disabled={saveQualification.isPending} onClick={() => setEditingQualification({ id: talent.id, education: talent.education || "" })}>Edit</Button>
                  </>}
                </TableCell>
                <TableCell className={compactCell}>
                  <span className={mobileHeading} aria-hidden="true">Skills</span>
                  {talent.skills?.trim() && <p className="line-clamp-2 wrap-anywhere text-xs leading-4 text-slate-700" data-testid="talent-skill-preview">{talent.skills}</p>}
                  <span className="mt-0.5 inline-block max-w-full truncate rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-slate-600">
                    {talent.skill_category}
                  </span>
                </TableCell>
                <TableCell className={compactCell}>
                  <span className={mobileHeading} aria-hidden="true">Location</span>
                  <p className="truncate">{talent.current_location}</p>
                  {talent.preferred_location && <p className="truncate text-slate-500">Prefers {talent.preferred_location}</p>}
                </TableCell>
                <TableCell className={compactCell}>
                  <span className={mobileHeading} aria-hidden="true">Status</span>
                  <Select value={talent.status} onValueChange={(status: string) => updateStatus.mutate({ id: talent.id, status })}>
                    <SelectTrigger size="sm" className="w-full min-w-0 gap-1 px-1.5 text-xs [&_svg]:size-3" aria-label={`Status for ${talent.full_name}`}>
                      <SelectValue className="min-w-0" />
                    </SelectTrigger>
                    <SelectContent>
                      {TALENT_STATUS.map((status) => <SelectItem key={status} value={status}>{status}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className={compactCell + " col-span-2"}>
                  <span className={mobileHeading} aria-hidden="true">Resume & actions</span>
                  <div className="flex flex-wrap items-center gap-1">
                    {talent.resume_filename && <a href={`/api/workers/${talent.id}/resume${q}`} target="_blank" rel="noreferrer"
                      className={compactAction} title="Download resume" aria-label={`Download resume for ${talent.full_name}`}>
                      <Download className="size-3.5" />
                    </a>}
                    <label className={compactAction + " cursor-pointer focus-within:outline-2 focus-within:outline-orange-700"}
                      title={talent.resume_filename ? "Replace resume" : "Upload resume"}>
                      <Upload className="size-3.5" />
                      <input type="file" className="sr-only" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                        aria-label={`${talent.resume_filename ? "Replace" : "Upload"} resume for ${talent.full_name}`} onChange={(e) => {
                          void replaceResume(talent.id, e.target.files?.[0] ?? null);
                          e.currentTarget.value = "";
                        }} />
                    </label>
                    {(talent.whatsapp || talent.mobile) && <a
                      href={waLink(talent.whatsapp || talent.mobile, workerMessage(talent.full_name))}
                      target="_blank" rel="noreferrer" className={compactAction + " text-green-700"}
                      title="Open WhatsApp" aria-label={`WhatsApp ${talent.full_name}`}>
                      <MessageSquare className="size-3.5" />
                    </a>}
                    <Button type="button" size="icon-xs" variant="ghost" className="text-red-700 hover:bg-red-50" disabled={deleteTalent.isPending}
                      title="Delete candidate" aria-label={`Delete ${talent.full_name}`} onClick={() => {
                        if (window.confirm(`Remove ${talent.full_name} from the Talent Bank?`)) deleteTalent.mutate(talent.id);
                      }}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {talents.isSuccess && filteredTalents.length > 0 && <nav aria-label="Candidate pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-3 py-2">
          <p role="status" className="text-xs text-slate-600">{pageStart + 1}–{pageStart + pageTalents.length} of {filteredTalents.length} candidates</p>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" aria-label="Previous candidate page" disabled={visiblePage === 1}
              onClick={() => setPage(visiblePage - 1)}><ChevronLeft className="size-3.5" /></Button>
            <span className="text-xs text-slate-600">Page {visiblePage} of {pageCount}</span>
            <Button type="button" size="sm" variant="outline" aria-label="Next candidate page" disabled={visiblePage === pageCount}
              onClick={() => setPage(visiblePage + 1)}><ChevronRight className="size-3.5" /></Button>
          </div>
        </nav>}
      </div>

      <Dialog open={selectedCandidate !== null} onOpenChange={(open) => { if (!open) setSelectedCandidate(null); }}>
        {selectedCandidate && <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <div className="space-y-1 pr-8">
            <DialogTitle className="wrap-anywhere">{selectedCandidate.full_name}</DialogTitle>
            <DialogDescription>Candidate details</DialogDescription>
          </div>
          <dl className="space-y-2 wrap-anywhere">
            {([
              ["Mobile", selectedCandidate.mobile],
              ["Email", selectedCandidate.email],
              ["WhatsApp", selectedCandidate.whatsapp],
              ["Qualification", selectedCandidate.education],
              ["Skill category", selectedCandidate.skill_category],
              ["Skills", selectedCandidate.skills],
              ["Experience", selectedCandidate.experience],
              ["Location", selectedCandidate.current_location],
              ["Preferred location", selectedCandidate.preferred_location],
            ] as const).filter(([, value]) => value?.trim()).map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-semibold text-slate-600">{label}</dt>
                <dd className="whitespace-pre-line">{value}</dd>
              </div>
            ))}
          </dl>
        </DialogContent>}
      </Dialog>
    </div>
  );
}
