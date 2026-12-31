import Compliance, { Alerts } from "@/components/workflows/Compliance";
import type { Cycle } from "@/components/dashboard/MonthSummary";
import { TaskLinks } from "@/components/dashboard/TaskLinks";
import WorkforceMetrics from "@/components/site/WorkforceMetrics";
import JourneyCounts from "@/components/site/JourneyCounts";
import { allowedTab } from "@/lib/adminNavigation";
import { DashboardTheme, DashboardThemeToggle } from "@/components/dashboard/DashboardTheme";
import AdminNotificationCenter from "@/components/dashboard/AdminNotificationCenter";
import { DailyWork, MonthlyReview } from "@/components/workflows/BusinessWorkflows";
import type { InvoiceDraftSeed } from "@/components/site/Invoices";
import ArnaChat from "@/components/dashboard/ArnaChat";
import { jobSaveError } from "@/lib/jobValidation";
import { JobSearchVerification } from "@/components/site/JobReadiness";
import { indiaToday } from "@/lib/finance";
import { formatIndianDate } from "@/lib/calendarDate";
import { lazy, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Briefcase, Building2, Download, Eye, FileText, Loader2, Lock, MailWarning, MessageSquare, Plus, Trash2, TrendingUp, Users } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AdminNavigation, AdminSection } from "@/components/dashboard/AdminNavigation";
import EnquiryFollowUp, { enquiryEmailLabel } from "@/components/site/EnquiryFollowUp";
import CompanyForm from "@/components/site/CompanyForm";
import WorkforceManager, { type DeploymentDraft } from "@/components/site/WorkforceManager";
import TrafficChart from "@/components/site/TrafficChart";
import WorkforcePhase2, { ClientAttendance } from "@/components/operations/WorkforcePhase2";
import SalaryPayments from "@/components/operations/Payments";
import BusinessOverview from "@/components/operations/BusinessOverview";
import { waLink, workerMessage, companyMessage } from "@/lib/wa";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ApiError, apiDelete, apiGet, apiPatch, apiPost, apiPut } from "@/lib/api";
import { BRAND, SKILL_CATEGORIES } from "@/lib/brand";
import type { AdminStats, AdminCompanyRequest, EnquiryAging, Job, JobApplicationCount, JobCreate, Ok, Shortlist, TrafficStats, Worker, WorkerFilters } from "@/types";

const EMPTY_FILTERS = { skill_category: "", location: "", availability: "", status: "", q: "" };
const EMPTY_JOB: JobCreate = { title: "", location: "Mysore, Karnataka", skill_category: "Skilled", openings: 1 };

const Quotations = lazy(() => import("@/components/workflows/Quotations").then(m=>({default:m.Quotations})));
const CashPlanning = lazy(() => import("@/components/workflows/CashPlanning"));
const EmployeeServicesAdmin = lazy(() => import("@/components/workflows/EmployeeServices"));
const EmailSettings = lazy(() => import("@/components/site/EmailSettings"));
const ClientsManager = lazy(() => import("@/components/site/ClientsManager"));
const Security = lazy(() => import("@/components/site/Security"));
const Shortlists = lazy(() => import("@/components/site/Shortlists"));
const JobMatches = lazy(() => import("@/components/site/JobMatches"));
const TalentBank = lazy(() => import("@/components/site/TalentBank"));
const Invoices = lazy(() => import("@/components/site/Invoices"));
const Expenses = lazy(() => import("@/components/site/Expenses"));
const ProfitLoss = lazy(() => import("@/components/site/ProfitLoss"));
const Banking = lazy(() => import("@/components/site/Banking"));
const BalanceSheet = lazy(() => import("@/components/site/BalanceSheet"));
const Accounting = lazy(() => import("@/components/site/Accounting"));
const SalarySlips = lazy(() => import("@/components/operations/SalarySlips"));
const Payroll = lazy(() => import("@/components/site/Payroll"));
const Staffing = lazy(() => import("@/components/operations/Staffing"));
const Attendance = lazy(() => import("@/components/operations/Attendance"));
const EmployeeAccessManager = lazy(() => import("@/components/operations/EmployeeAccessManager"));
const Recruitment = lazy(() => import("@/components/operations/Recruitment"));
const Documents = lazy(() => import("@/components/operations/Documents"));
const CompanyProfitability = lazy(() => import("@/components/operations/CompanyProfitability"));
const ActivityHistory = lazy(() => import("@/components/operations/ActivityHistory"));

const WORKER_STATUS = ["New", "Contacted", "Deployed", "Archived"];
type EnquiryView = "all" | "pending" | "follow-ups";
const REQUEST_STATUS = ["Pending", "Quote Sent", "In Progress", "Closed"];
export default function Admin() {
  return <DashboardTheme><AdminPage /></DashboardTheme>;
}

function AdminPage() {
  useEffect(() => {
    const previousTitle = document.title;
    const existingRobots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previousRobots = existingRobots?.content;
    const robots = existingRobots ?? document.createElement("meta");

    if (!existingRobots) {
      robots.name = "robots";
      document.head.appendChild(robots);
    }

    document.title = "Admin | Brothers Workforce Solutions";
    robots.content = "noindex, nofollow, noarchive";

    return () => {
      document.title = previousTitle;
      if (existingRobots && previousRobots !== undefined) {
        existingRobots.content = previousRobots;
      } else if (!existingRobots) {
        robots.remove();
      }
    };
  }, []);

  const [pin, setPin] = useState("");
  const [factor,setFactor] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [username, setUsername] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const qc = useQueryClient();
  const session = useQuery({
    queryKey: ["admin-me"],
    queryFn: () => apiGet<Ok>("/admin/me"),
    retry: false,
  });

  const login = useMutation({
    mutationFn: (p: string) => apiPost<Ok>("/admin/login", { pin: p, ...(factor ? {code:factor.trim()} : {}), username: username.trim() || null }),
    onSuccess: () => {
      setPin("");
      setFactor("");
      qc.clear();
      setLoggedOut(false);
      setAuthenticated(true);
      toast.success("Signed in");
    },
    onError: (error) => toast.error(error instanceof ApiError && error.status === 429 ? "Too many attempts. Try again in 15 minutes." : "Check your account, PIN and authenticator code if enabled"),
  });

  if (session.isPending && !authenticated) {
    return <div className="flex min-h-screen items-center justify-center bg-[#0F2444] text-white"><Loader2 className="h-7 w-7 animate-spin" /></div>;
  }

  if (!authenticated && (loggedOut || !session.isSuccess)) {
    return (
      <div className="relative flex min-h-screen items-center justify-center bg-[#0F2444] px-6 py-24">
        <div className="absolute top-4 right-4 sm:top-6 sm:right-6"><DashboardThemeToggle /></div>
        <Card className="w-full max-w-sm border-slate-200 bg-white" data-testid="admin-login-card">
          <CardContent className="p-8">
            <img src={BRAND.logo} alt="" className="dashboard-brand-logo mx-auto mb-4 h-16 w-16 object-contain" />
            <h1 className="text-center text-xl font-bold text-[#0F2444]">Admin Access</h1>
            <p className="mt-1 text-center text-sm text-slate-500">Enter your security PIN to continue</p>
            <form
              className="mt-6 space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                setShowPin(false);
                login.mutate(pin);
              }}
            >
              <details><summary className="cursor-pointer text-sm text-slate-600">Staff account sign-in</summary><Label htmlFor="admin-username" className="mt-3 mb-2 block text-sm">Account name (leave blank for owner)</Label><Input id="admin-username" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></details>
              <div>
                <Label htmlFor="admin-security-pin" className="mb-2 block text-sm">Security PIN</Label>
                <div className="flex gap-2">
                  <Input
                    id="admin-security-pin"
                    type={showPin ? "text" : "password"}
                    autoComplete="current-password"
                    inputMode="numeric"
                    spellCheck={false}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="••••••"
                    data-testid="admin-pin-input"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    aria-controls="admin-security-pin"
                    aria-label={showPin ? "Hide security PIN" : "Show security PIN"}
                    onClick={() => setShowPin((visible) => !visible)}
                  >
                    {showPin ? "Hide" : "Show"}
                  </Button>
                </div>
              </div>
              {!username.trim() && <Input type="password" autoComplete="one-time-code" aria-label="Authenticator or recovery code if enabled" placeholder="Authenticator or recovery code if enabled" value={factor} onChange={e=>setFactor(e.target.value)}/>}
              <Button
                type="submit"
                disabled={login.isPending}
                className="w-full bg-[#C2410C] text-white hover:bg-[#9A3412]"
                data-testid="admin-pin-submit"
              >
                {login.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                Unlock Dashboard
              </Button>
            </form>
            <Link to="/" className="mt-6 flex items-center justify-center gap-2 text-sm text-slate-500 hover:text-[#0F2444]">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to website
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <Dashboard
      pin="session"
      onLogout={async () => {
        try { await apiPost<Ok>("/admin/logout"); } finally {
          qc.clear();
          setLoggedOut(true);
          setAuthenticated(false);
        }
      }}
      onPinChanged={() => {
        qc.clear();
        setLoggedOut(true);
        setAuthenticated(false);
      }}
    />
  );
}

function Dashboard({
  pin,
  onLogout,
  onPinChanged,
}: {
  pin: string;
  onLogout: () => void;
  onPinChanged: () => void;
}) {
  const qc = useQueryClient();
  const account = useQuery({ queryKey: ["admin-me"], queryFn: () => apiGet<{ name: string; role: string }>("/admin/me") });
  const q = "";
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [workerPage, setWorkerPage] = useState(1);
  const [requestSearch, setRequestSearch] = useState("");
  const [requestView, setRequestView] = useState<EnquiryView>("all");
  const [deployment, setDeployment] = useState<DeploymentDraft>();
  const [attendanceAccessTarget, setAttendanceAccessTarget] = useState<{ companyId: string; assignmentId?: string }>();
  const [requestPage, setRequestPage] = useState(1);
  useEffect(() => { setWorkerPage(1); }, [filters]);
  const [matchJobId, setMatchJobId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return requested === "arna" ? "overview" : requested || "daily-work";
  });

  const [arnaOpen, setArnaOpen] = useState(() => new URLSearchParams(window.location.search).get("tab") === "arna");

  useEffect(() => {
    if (account.data && !allowedTab(account.data.role, activeTab)) {
      setActiveTab(account.data.role === "client" ? "client-attendance" : account.data.role === "finance" ? "invoices" : account.data.role === "attendance" ? "attendance" : "workers");
    }
  }, [account.data, activeTab]);
  const attendancePending = useRef({ dirty: false, busy: false });
  const capitalPending = useRef({ dirty: false, busy: false });
  const bankPending = useRef({ dirty: false, busy: false });
  const expensePending = useRef({ dirty: false, busy: false });
  const accountingPending = useRef({ dirty: false, busy: false });
  const balancePending = useRef({ dirty: false, busy: false });
  const workflowPending = useRef({ dirty: false, busy: false });
  const invoicePending = useRef({ dirty: false, busy: false });
  const payrollPending = useRef({ dirty: false, busy: false });
  const [payrollSeed, setPayrollSeed] = useState<{ companyId: string; month: string }>();
  const [invoiceSeed, setInvoiceSeed] = useState<InvoiceDraftSeed>();
  const arnaPending = useRef({ dirty: false, busy: false });
  const recruitmentGuard = useRef<(() => boolean) | null>(null);
  const leaveAttendance = () => {
    if (activeTab === "recruitment" || activeTab === "requirements") return recruitmentGuard.current?.() ?? true;
    if (!["attendance", "profit-loss", "accounting", "balance-sheet", "banking", "expenses", "daily-work", "monthly-review", "quotations", "invoices", "cash-planning", "employee-services", "payroll", "workforce-operations", "client-attendance"].includes(activeTab)) return true;
    const pending = activeTab === "payroll" ? payrollPending.current : ["workforce-operations", "client-attendance"].includes(activeTab) ? workflowPending.current : activeTab === "accounting" ? accountingPending.current : ["daily-work", "monthly-review", "quotations", "cash-planning", "employee-services"].includes(activeTab) ? workflowPending.current : activeTab === "invoices" ? invoicePending.current : activeTab === "banking" ? bankPending.current : activeTab === "expenses" ? expensePending.current : activeTab === "attendance" ? attendancePending.current : activeTab === "balance-sheet" ? balancePending.current : capitalPending.current;
    if (pending.busy) { toast.info("Wait for the current save to finish before leaving."); return false; }
    return !pending.dirty || window.confirm("Discard unsaved changes before leaving this section?");
  };
  const leaveDashboard = () => {
    if (arnaPending.current.busy) { toast.info("Wait for Arna’s current save to finish before leaving."); return false; }
    if (arnaPending.current.dirty && !window.confirm("Discard unsaved changes in Arna before leaving the dashboard?")) return false;
    return leaveAttendance();
  };
  const [cycle, setCycle] = useState<Cycle>();
  const navigateSection = (tab: string, action?: string, nextCycle?: Cycle) => {
    if (tab === "arna") { if (account.data?.role === "owner") setArnaOpen(true); return; }
    if (tab !== activeTab && !leaveAttendance()) return;
    if (tab !== activeTab) setCycle(nextCycle);
    if (tab !== "requirements") setRequirementSeed(undefined);
    if (tab !== "payroll") setPayrollSeed(undefined);
    if (tab !== "workforce") setDeployment(undefined);
    if (tab !== "attendance-access") setAttendanceAccessTarget(undefined);
    if (action === "new-applications") {
      setFilters({ ...EMPTY_FILTERS, status: "New" });
      setWorkerPage(1);
    }
    if (action === "pending-enquiries" || action === "enquiry-callbacks") {
      setRequestSearch("");
      setRequestPage(1);
      setRequestView(action === "enquiry-callbacks" ? "follow-ups" : "pending");
    }
    setActiveTab(tab);
    return true;
  };
  const sectionEnabled = (...tabs: string[]) => !!account.data && allowedTab(account.data.role, activeTab) && tabs.includes(activeTab);

  const shortlists = useQuery({
    queryKey: ["admin-shortlists", pin],
    enabled: sectionEnabled("workers", "shortlists"),
    queryFn: () => apiGet<Shortlist[]>(`/admin/shortlists${q}`),
  });

  const addToShortlist = useMutation({
    mutationFn: (v: { slId: string; workerId: string }) =>
      apiPost<Shortlist>(`/admin/shortlists/${v.slId}/workers${q}`, { worker_id: v.workerId }),
    onSuccess: (sl) => {
      qc.invalidateQueries({ queryKey: ["admin-shortlists", pin] });
      qc.invalidateQueries({ queryKey: ["shortlist-members", pin] });
      toast.success(`Added to "${sl.name}"`);
    },
    onError: () => toast.error("Could not add to shortlist"),
  });

  const stats = useQuery({ queryKey: ["admin-stats", pin], enabled: sectionEnabled("overview"), queryFn: () => apiGet<AdminStats>(`/admin/stats${q}`) });
  const trafficQ = useQuery({
    queryKey: ["admin-traffic", pin],
    enabled: sectionEnabled("overview"), queryFn: () => apiGet<TrafficStats>(`/admin/traffic${q}`),
  });
  const workers = useQuery({
    queryKey: ["admin-workers", pin, filters, workerPage],
    enabled: sectionEnabled("workers"), queryFn: () => {
      const p = new URLSearchParams({ page: String(workerPage) });
      if (filters.skill_category) p.set("skill_category", filters.skill_category);
      if (filters.location) p.set("location", filters.location);
      if (filters.availability) p.set("availability", filters.availability);
      if (filters.status) p.set("status", filters.status);
      if (filters.q) p.set("q", filters.q);
      return apiGet<{ items: Worker[]; total: number }>(`/admin/workers?${p.toString()}`);
    },
  });
  const filterOptions = useQuery({
    queryKey: ["admin-worker-filters", pin],
    enabled: sectionEnabled("workers"), queryFn: () => apiGet<WorkerFilters>(`/admin/worker-filters${q}`),
  });
  const requests = useQuery({
    queryKey: ["admin-requests", pin, requestPage, requestSearch, requestView],
    enabled: sectionEnabled("requests"), queryFn: () => apiGet<{ items: AdminCompanyRequest[]; total: number }>(`/admin/company-requests?page=${requestPage}&view=${requestView}&q=${encodeURIComponent(requestSearch.trim())}`),
    refetchInterval: query => query.state.data?.items.some(item => item.acknowledgement_status === "queued" &&
      Date.now() - Date.parse(item.created_at) < 5 * 60 * 1000) ? 15000 : false,
  });
  useEffect(() => {
    if (requestPage > 1 && requests.data?.items.length === 0) {
      setRequestPage(Math.max(1, Math.ceil(requests.data.total / 50)));
    }
  }, [requestPage, requests.data]);
  const jobs = useQuery({ queryKey: ["admin-jobs", pin], enabled: sectionEnabled("jobs", "workers"), queryFn: () => apiGet<Job[]>(`/admin/jobs${q}`) });
  const applicationsByJob = useQuery({
    queryKey: ["admin-job-applications", pin],
    enabled: sectionEnabled("overview"), queryFn: () => apiGet<JobApplicationCount[]>("/admin/job-applications"),
  });
  const enquiryAging = useQuery({
    queryKey: ["admin-enquiry-aging", pin],
    enabled: sectionEnabled("overview"), queryFn: () => apiGet<EnquiryAging>("/admin/enquiry-aging"),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-stats", pin] });
    qc.invalidateQueries({ queryKey: ["admin-jobs", pin] });
    qc.invalidateQueries({ queryKey: ["admin-job-applications", pin] });
    qc.invalidateQueries({ queryKey: ["jobs"] });
  };

  const workerStatus = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      apiPatch<Worker>(`/admin/workers/${v.id}${q}`, { status: v.status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-workers", pin] });
      qc.invalidateQueries({ queryKey: ["workflows", "daily"] });
      toast.success("Status updated");
    },
  });

  const removeWorker = useMutation({
    mutationFn: (id: string) => apiPatch<Worker>(`/admin/workers/${id}${q}`,{status:"Archived"}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin-workers", pin] });
      qc.invalidateQueries({ queryKey: ["admin-worker-filters", pin] });
      qc.invalidateQueries({ queryKey: ["admin-stats", pin] });
      qc.invalidateQueries({ queryKey: ["admin-job-applications", pin] });
      qc.invalidateQueries({ queryKey: ["admin-traffic", pin] });
      qc.invalidateQueries({ queryKey: ["admin-shortlists", pin] });
      qc.invalidateQueries({ queryKey: ["shortlist-members", pin] });
      qc.invalidateQueries({ queryKey: ["workflows", "daily"] });
      toast.success("Application archived");
    },
    onError: (e) => toast.error(e instanceof ApiError && typeof (e.body as { detail?: string })?.detail === "string" ? (e.body as { detail: string }).detail : "Could not delete application"),
  });

  const refreshEnquiries = () => {
    qc.invalidateQueries({ queryKey: ["admin-requests", pin] });
    qc.invalidateQueries({ queryKey: ["workflows", "daily"] });
  };

  const requestStatus = useMutation({
    mutationFn: (v: { id: string; status: string }) =>
      apiPatch<AdminCompanyRequest>(`/admin/company-requests/${v.id}${q}`, { status: v.status }),
    onSuccess: () => {
      refreshEnquiries();
      qc.invalidateQueries({ queryKey: ["admin-stats", pin] });
      qc.invalidateQueries({ queryKey: ["admin-enquiry-aging", pin] });
      toast.success("Status updated");
    },
    onError: () => toast.error("Could not update enquiry status"),
  });

  const shortenReference = useMutation({
    mutationFn: (id: string) => apiPost<AdminCompanyRequest>(`/admin/company-requests/${id}/short-reference`),
    onSuccess: (saved) => {
      refreshEnquiries();
      toast.success(`Enquiry reference updated to ${saved.reference}`);
    },
    onError: () => toast.error("Could not update enquiry reference"),
  });

  const removeRequest = useMutation({
    mutationFn: (id: string) => apiPost<Ok>(`/admin/system/bin/company_requests/${id}`,{}),
    onSuccess: () => {
      refreshEnquiries();
      qc.invalidateQueries({ queryKey: ["admin-stats", pin] });
      qc.invalidateQueries({ queryKey: ["admin-traffic", pin] });
      qc.invalidateQueries({ queryKey: ["admin-enquiry-aging", pin] });
      toast.success("Company enquiry moved to the recycle bin");
    },
    onError: () => toast.error("Could not delete company enquiry"),
  });

  const [jobProblem, setJobProblem] = useState("");
  const showJobError = (error: unknown) => {
    const message = jobSaveError(error);
    setJobProblem(message); toast.error(message);
  };
  const createJob = useMutation({
    mutationFn: (payload: JobCreate) => apiPost<Job>(`/admin/jobs${q}`, payload),
    onSuccess: () => {
      invalidate();
      setJobProblem("");
      toast.success("Job draft saved. Select Activate to publish it.");
    },
    onError: showJobError,
  });

  const toggleJob = useMutation({
    mutationFn: (v: { id: string; active: boolean }) =>
      apiPatch<Job>(`/admin/jobs/${v.id}${q}`, { active: v.active }),
    onSuccess: (saved) => {
      invalidate();
      setJobProblem("");
      toast.success(saved.active ? "Job published on your website" : "Job deactivated");
    },
    onError: showJobError,
  });

  const removeJob = useMutation({
    mutationFn: (id: string) => apiDelete<Ok>(`/admin/jobs/${id}${q}`),
    onSuccess: () => {
      invalidate();
      toast.success("Job archived. Applications and history are preserved.");
    },
  });

  const [requirementSeed, setRequirementSeed] = useState<AdminCompanyRequest>();
  const [job, setJob] = useState<JobCreate>(EMPTY_JOB);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const editJob = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: JobCreate }) => apiPut<Job>(`/admin/jobs/${id}`, payload),
    onSuccess: () => {
      invalidate();
      setJobProblem("");
      setEditingJobId(null);
      setJob(EMPTY_JOB);
      toast.success("Job updated");
    },
    onError: showJobError,
  });

  const s = stats.data;
  const t = trafficQ.data;
  const jobDate = indiaToday();

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="border-b border-slate-200 bg-white">
        <div className="flex w-full flex-wrap items-center gap-3 px-4 py-3 sm:flex-nowrap sm:px-6 sm:py-4">
          <img src={BRAND.logo} alt="" className="dashboard-brand-logo h-10 w-10 object-contain" />
          <div>
            <p className="font-[family-name:var(--font-heading)] text-sm font-bold text-[#0F2444]">
              ADMIN DASHBOARD
            </p>
            <p className="text-xs text-slate-500">{account.data ? `${account.data.name} · ${account.data.role === "viewer" ? "View only" : account.data.role}` : "Brothers Workforce Solutions"}</p>
          </div>
          <div className="ml-auto flex w-full gap-2 sm:w-auto">
            {account.data?.role === "owner" && <AdminNotificationCenter onNavigate={navigateSection} accountKey={account.data.name} />}
            <DashboardThemeToggle />
            <Link to="/" onClick={event => { if (!leaveDashboard()) event.preventDefault(); }} className="bws-btn-soft-lift flex-1 rounded-md border border-slate-200 px-3 py-2 text-center text-sm text-slate-600 hover:text-[#0F2444] sm:flex-none sm:px-4">
              View Site
            </Link>
            <Button variant="outline" onClick={() => { if (leaveDashboard()) onLogout(); }} className="flex-1 sm:flex-none" data-testid="admin-logout">
              Lock
            </Button>
          </div>
        </div>
      </header>

      {account.data?.role === "owner" && <ArnaChat onNavigate={tab => { setArnaOpen(false); navigateSection(tab); }} open={arnaOpen} onOpenChange={setArnaOpen} onPendingChange={state => { arnaPending.current = state; }} />}
      <main className="w-full px-3 py-5 sm:px-6 sm:py-6" data-testid="admin-workspace">
        <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[224px_minmax(0,1fr)]">
          <AdminNavigation role={account.data?.role} activeTab={activeTab} onNavigate={navigateSection} />
          <div className="min-w-0">
            <TaskLinks role={account.data?.role} active={activeTab} navigate={navigateSection} openCycle={(tab, next) => navigateSection(tab, undefined, next)} />
            <AdminSection activeTab={activeTab} value="cash-planning" className="mt-0">{account.data?.role === "owner" && <CashPlanning onPendingChange={s => { workflowPending.current = s; }} />}</AdminSection>
            <AdminSection activeTab={activeTab} value="employee-services" className="mt-0">{account.data?.role === "owner" && <EmployeeServicesAdmin onNavigate={navigateSection} onPendingChange={s => { workflowPending.current = s; }} />}</AdminSection>
            <AdminSection activeTab={activeTab} value="daily-work" className="mt-0">{account.data?.role === "owner" && <><Alerts/><DailyWork onNavigate={navigateSection} onPendingChange={state => { workflowPending.current = state; }} /><BusinessOverview onNavigate={navigateSection} /></>}</AdminSection>
            <AdminSection activeTab={activeTab} value="monthly-review" className="mt-0">{account.data?.role === "owner" && <><Compliance/><MonthlyReview onNavigate={navigateSection} onPendingChange={state => { workflowPending.current = state; }} /></>}</AdminSection>
            <AdminSection activeTab={activeTab} value="quotations" className="mt-0">{account.data?.role === "owner" && <Quotations onInvoiceDraft={seed => { workflowPending.current = { dirty: false, busy: false }; setInvoiceSeed(seed); setActiveTab("invoices"); }} onPendingChange={state => { workflowPending.current = state; }} />}</AdminSection>
            <AdminSection activeTab={activeTab} value="overview" className="mt-0">
            {account.data?.role === "owner" && <><JourneyCounts /><WorkforceMetrics /></>}
              <div className="mb-5">
                <h1 className="text-2xl font-bold text-[#0F2444]">Overview</h1>
                <div className="mt-6"><BusinessOverview onNavigate={navigateSection} /></div>
                <p className="mt-1 text-sm text-slate-500">Key totals and website activity in one place.</p>
              </div>

              {!s ? <p role="status">{stats.isError ? "Overview totals unavailable." : "Loading overview totals…"}</p> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="admin-stats">
                <Stat icon={Users} label="Worker Applications" value={s?.workers ?? 0} testid="stat-workers" />
                <Stat icon={FileText} label="Company Enquiries" value={s?.requests ?? 0} testid="stat-requests" />
                <Stat icon={FileText} label="Pending Enquiries" value={s?.open_requests ?? 0} testid="stat-open-requests" />
                <Stat icon={Briefcase} label="Active Jobs" value={s?.active_jobs ?? 0} testid="stat-active-jobs" />
              </div>}

              <div className="mt-6 rounded-lg border border-slate-200 bg-white p-4 sm:p-6" data-testid="admin-traffic">
                <h2 className="flex items-center gap-2 text-base font-semibold text-[#0F2444]">
                  <TrendingUp className="h-4 w-4 text-[#C2410C]" /> Website Activity
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Anonymous visit counts — one per visitor session. No personal data is tracked.
                </p>
                {!t ? <p role="status">{trafficQ.isError ? "Activity totals unavailable." : "Loading activity totals…"}</p> : <div className="mt-5 grid gap-4 sm:grid-cols-3">
                  <Funnel
                    icon={Eye}
                    label="People Visited"
                    total={t?.visits_total ?? 0}
                    today={t?.visits_today ?? 0}
                    week={t?.visits_week}
                    testid="funnel-visits"
                  />
                  <Funnel
                    icon={Users}
                    label="Registered for Work"
                    total={t?.workers_total ?? 0}
                    today={t?.workers_today ?? 0}
                    testid="funnel-applications"
                  />
                  <Funnel
                    icon={Building2}
                    label="Requested Manpower"
                    total={t?.requests_total ?? 0}
                    today={t?.requests_today ?? 0}
                    testid="funnel-requests"
                  />
                </div>}
              </div>

              <TrafficChart pin={pin} />
              <div className="mt-6 grid gap-4 md:grid-cols-2" data-testid="admin-action-metrics">
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <h2 className="font-semibold text-[#0F2444]">Pending enquiry follow-up</h2>
                  <p className="mt-3 text-3xl font-bold text-[#C2410C]">{enquiryAging.data?.older_than_2_days ?? (enquiryAging.isError ? "Unavailable" : "Loading…")}</p>
                  <p className="text-sm text-slate-600">Pending for more than 2 days</p>
                  {enquiryAging.data && <p className="mt-2 text-xs text-slate-500">{enquiryAging.data?.pending_total ?? 0} pending total · oldest {enquiryAging.data?.oldest_days ?? 0} days</p>}
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <h2 className="font-semibold text-[#0F2444]">Applications by job</h2>
                  <div className="mt-3 max-h-44 space-y-2 overflow-auto text-sm">
                    {applicationsByJob.isPending && <p>Loading job totals…</p>}
                    {applicationsByJob.isError && <p>Job totals unavailable.</p>}
                    {applicationsByJob.isSuccess && applicationsByJob.data.length === 0 && <p className="text-slate-500">No posted jobs yet.</p>}
                    {(applicationsByJob.data ?? []).map((item) => (
                      <div key={item.job_id} className="flex justify-between gap-4 border-b pb-2">
                        <span className="truncate">{item.title}</span><strong>{item.applications}</strong>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Counts applications linked to each listed role; general registrations are separate.</p>
                </div>
              </div>

              {s && !s.email_configured && (
                <div
                  className="mt-4 flex items-start gap-3 rounded-md border border-amber-200 bg-amber-50 p-4"
                  data-testid="admin-email-warning"
                >
                  <MailWarning className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  <div className="text-sm text-amber-900">
                    <strong>Email alerts are not active yet.</strong> Submissions are still saved and shown here.
                    Add your Resend API key as <code className="rounded bg-amber-100 px-1">RESEND_API_KEY</code> in
                    the backend environment, then use the <strong>Email Settings</strong> tab to send a test.
                  </div>
                </div>
              )}
            </AdminSection>
          <AdminSection activeTab={activeTab} value="workers" className="mt-6">
            <div className="mb-4 rounded-lg border border-slate-200 bg-white p-4" data-testid="worker-filters">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full min-w-0 flex-1 sm:min-w-[200px]">
                  <Label className="mb-1.5 block text-xs text-slate-500">Search name, phone or skill</Label>
                  <Input
                    placeholder="e.g. welder, 98765…"
                    value={filters.q}
                    onChange={(e) => setFilters({ ...filters, q: e.target.value })}
                    data-testid="worker-filter-search"
                  />
                </div>
                <FilterSelect
                  label="Skill Category"
                  value={filters.skill_category}
                  options={filterOptions.data?.skill_categories ?? []}
                  onChange={(v) => setFilters({ ...filters, skill_category: v })}
                  testid="worker-filter-skill"
                />
                <FilterSelect
                  label="Location"
                  value={filters.location}
                  options={filterOptions.data?.locations ?? []}
                  onChange={(v) => setFilters({ ...filters, location: v })}
                  testid="worker-filter-location"
                />
                <FilterSelect
                  label="Availability"
                  value={filters.availability}
                  options={filterOptions.data?.availabilities ?? []}
                  onChange={(v) => setFilters({ ...filters, availability: v })}
                  testid="worker-filter-availability"
                />
                <FilterSelect
                  label="Status"
                  value={filters.status}
                  options={WORKER_STATUS}
                  onChange={(v) => setFilters({ ...filters, status: v })}
                  testid="worker-filter-status"
                />
                <Button
                  variant="outline"
                  onClick={() => setFilters(EMPTY_FILTERS)}
                  data-testid="worker-filter-clear"
                >
                  Clear
                </Button>
              </div>
              <p className="mt-3 text-xs text-slate-500" data-testid="worker-filter-count">
                Showing {(workers.data?.items ?? []).length} candidate
                {(workers.data?.items ?? []).length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="mb-4 flex justify-end">
              <a
                href={`/api/admin/export/workers.csv${q}`}
                className="bws-btn-soft-lift inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#0F2444] px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#0A172C] active:scale-98 sm:w-auto"
                data-testid="admin-export-workers"
              >
                <Download className="h-4 w-4" /> Download Spreadsheet
              </a>
            </div>
            <Card className="border-slate-200 bg-white">
              <CardContent className="p-0">
                <Table data-testid="admin-workers-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Mobile</TableHead>
                      <TableHead>Applied For</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Location</TableHead>
                      <TableHead>Resume</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(workers.data?.items ?? []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="py-10 text-center text-slate-500">
                          No worker applications yet.
                        </TableCell>
                      </TableRow>
                    )}
                    {(workers.data?.items ?? []).map((w) => (
                      <TableRow key={w.id} data-testid={`admin-worker-row-${w.id}`}>
                        <TableCell className="font-medium text-[#0F2444]">{w.full_name}</TableCell>
                        <TableCell>{w.mobile}</TableCell>
                        <TableCell>{w.job_title || "General registration"}</TableCell>
                        <TableCell>{w.skill_category}</TableCell>
                        <TableCell>{w.current_location}</TableCell>
                        <TableCell>
                          {w.resume_filename ? (
                            <a
                              href={`/api/workers/${w.id}/resume${q}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#C2410C] underline"
                            >
                              Download
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Select
                            value={w.status}
                            onValueChange={(v: string) => workerStatus.mutate({ id: w.id, status: v })}
                          >
                            <SelectTrigger size="sm" data-testid={`admin-worker-status-${w.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {WORKER_STATUS.map((st) => (
                                <SelectItem key={st} value={st}>
                                  {st}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <a
                              href={waLink(w.whatsapp || w.mobile, workerMessage(w.full_name))}
                              target="_blank"
                              rel="noreferrer"
                              className="bws-btn-soft-lift inline-flex items-center gap-1.5 rounded-md bg-[#16A34A] px-2.5 py-1.5 text-xs font-semibold text-white transition-transform duration-150 hover:bg-[#15803D] active:scale-98"
                              data-testid={`admin-worker-whatsapp-${w.id}`}
                            >
                              <MessageSquare className="h-3.5 w-3.5" /> WhatsApp
                            </a>
                            {(shortlists.data ?? []).length > 0 && (
                              <Select
                                value=""
                                onValueChange={(slId: string) =>
                                  addToShortlist.mutate({ slId, workerId: w.id })
                                }
                              >
                                <SelectTrigger size="sm" data-testid={`worker-shortlist-add-${w.id}`}>
                                  <SelectValue placeholder="Shortlist">{() => "Shortlist"}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  {(shortlists.data ?? []).map((sl) => (
                                    <SelectItem key={sl.id} value={sl.id}>
                                      {sl.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="destructive"
                              disabled={removeWorker.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Archive this application and keep the resume? Restore by changing its status.`
                                  )
                                ) {
                                  removeWorker.mutate(w.id);
                                }
                              }}
                              aria-label={`Archive ${w.full_name}'s application`}
                              title="Archive application"
                              data-testid={`admin-worker-delete-${w.id}`}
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
          <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="outline" disabled={workerPage === 1 || workers.isFetching} onClick={() => setWorkerPage((n) => n - 1)}>Previous</Button><span className="text-sm">Page {workerPage} · {workers.data?.total ?? 0} records</span><Button variant="outline" disabled={workers.isFetching || workerPage * 50 >= (workers.data?.total ?? 0)} onClick={() => setWorkerPage((n) => n + 1)}>Next</Button></div>
          </AdminSection>

          <AdminSection activeTab={activeTab} value="talents" className="mt-0">
            <TalentBank pin={pin} />
          </AdminSection>

          <AdminSection activeTab={activeTab} value="requests" className="mt-6">
            {activeTab === "requests" && account.data?.role === "owner" && <details className="mb-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
              <summary className="cursor-pointer font-semibold">Add company enquiry</summary>
              <div className="mt-4">
                <p className="mb-4 text-sm text-slate-600">Record a request received by phone or message. An email address is optional.</p>
                <CompanyForm internal onSaved={(saved) => {
                  setRequestView("all");
                  setRequestPage(1);
                  setRequestSearch(saved.reference || saved.id);
                  refreshEnquiries();
                }} />
              </div>
            </details>}
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <label className="grid gap-1 text-sm font-medium">Show enquiries
                <select className="h-9 rounded-md border border-slate-300 bg-white px-2" value={requestView}
                  onChange={event => { setRequestView(event.target.value as EnquiryView); setRequestPage(1); }}>
                  <option value="all">All enquiries</option><option value="pending">Pending</option><option value="follow-ups">Follow-ups due or overdue</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm font-medium">Search enquiries
                <Input placeholder="Company, phone, worksite or reference" maxLength={150} value={requestSearch}
                  onChange={e => { setRequestSearch(e.target.value); setRequestPage(1); }} />
              </label>
              <a
                href={`/api/admin/export/company-requests.csv${q}`}
                className="bws-btn-soft-lift inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#0F2444] px-4 py-2 text-sm font-semibold text-white transition-transform duration-150 hover:bg-[#0A172C] active:scale-98 sm:w-auto"
                data-testid="admin-export-requests"
              >
                <Download className="h-4 w-4" /> Download Spreadsheet
              </a>
            </div>
            <Card className="border-slate-200 bg-white">
              <CardContent className="p-0">
                <Table data-testid="admin-requests-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Company</TableHead>
                      <TableHead>Contact</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Count</TableHead>
                      <TableHead>Worksite</TableHead>
                      <TableHead>Industry</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Follow up on</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requests.isPending && (
                      <TableRow><TableCell colSpan={9} role="status">Loading company enquiries…</TableCell></TableRow>
                    )}
                    {requests.isError && (
                      <TableRow><TableCell colSpan={9}>
                        <span role="alert">Could not load company enquiries. </span>
                        <Button type="button" variant="outline" size="sm" disabled={requests.isFetching} onClick={() => void requests.refetch()}>Try again</Button>
                      </TableCell></TableRow>
                    )}
                    {requests.isSuccess && requests.data.items.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={9} className="py-10 text-center text-slate-500">
                          {requestSearch.trim() || requestView !== "all" ? "No matching enquiries." : requestPage === 1 ? "No company enquiries yet." : "No enquiries on this page."}
                        </TableCell>
                      </TableRow>
                    )}
                    {(requests.data?.items ?? []).map((r) => (
                      <TableRow key={r.id} data-testid={`admin-request-row-${r.id}`}>
                        <TableCell className="font-medium text-[#0F2444]">
                          {r.company_name}
                          <span className="block text-xs text-slate-500">{r.reference || r.id}</span>
                          {account.data?.role === "owner" && !r.reference_number && <Button
                            type="button" variant="ghost" size="xs" className="mt-1" disabled={shortenReference.isPending}
                            onClick={() => shortenReference.mutate(r.id)}
                          >Shorten reference</Button>}
                        </TableCell>
                        <TableCell>
                          {r.contact_person}
                          <span className="block text-xs text-slate-500">{r.mobile}</span>
                          {r.email && <span className="block break-all text-xs text-slate-500">{r.email}</span>}
                          <span className="mt-1 block whitespace-normal text-xs text-slate-600">Thank-you email · {r.acknowledgement_status ? enquiryEmailLabel[r.acknowledgement_status] : "Status unavailable"}</span>
                        </TableCell>
                        <TableCell>
                          {r.job_role}
                          {["owner", "operator", "recruiter"].includes(account.data?.role || "") &&
                            <Button type="button" size="sm" variant="outline" className="mt-2 block"
                              onClick={() => { setRequirementSeed(r); navigateSection("requirements"); }}>Prepare requirement</Button>}
                          {["owner", "operator", "recruiter"].includes(account.data?.role || "") &&
                            <Button type="button" size="sm" variant="outline" className="mt-2 block"
                              disabled={createJob.isPending || editJob.isPending}
                              onClick={() => {
                                if (editingJobId || job !== EMPTY_JOB) {
                                  toast.error("Finish or clear the current job draft before starting another.");
                                  navigateSection("jobs");
                                  return;
                                }
                                setJob({ ...EMPTY_JOB, title: r.job_role, location: r.work_location || r.company_location,
                                  openings: Number(r.worker_count) || 1, shift: r.shift_details || "" });
                                setJobProblem("");
                                navigateSection("jobs");
                                toast.success("Review job details and category before saving the draft.");
                              }}>Prepare job draft</Button>}
                          {(r.shift_details || r.joining_date || r.description) && <details className="mt-1 min-w-36 whitespace-normal text-xs text-slate-600">
                            <summary className="cursor-pointer font-medium">View requirement details</summary>
                            {r.shift_details && <p className="mt-2">Working hours {r.shift_details}</p>}
                            {r.joining_date && <p className="mt-1">Expected joining date {formatIndianDate(r.joining_date) || r.joining_date}</p>}
                            {r.description && <p className="mt-2 whitespace-pre-line">{r.description}</p>}
                          </details>}
                        </TableCell>
                        <TableCell>{r.worker_count}</TableCell>
                        <TableCell>
                          {r.work_location?.trim() || "Worksite not provided"}
                          {r.company_location?.trim() && <span className="block text-xs text-slate-500">Office: {r.company_location}</span>}
                        </TableCell>
                        <TableCell>{r.industry}</TableCell>
                        <TableCell>
                          <Select
                            value={r.status}
                            onValueChange={(v: string) => requestStatus.mutate({ id: r.id, status: v })}
                          >
                            <SelectTrigger size="sm" data-testid={`admin-request-status-${r.id}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {REQUEST_STATUS.map((st) => (
                                <SelectItem key={st} value={st}>
                                  {st}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell><EnquiryFollowUp enquiry={r} canEdit={account.data?.role !== "viewer"} onSaved={refreshEnquiries} /></TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <a
                              href={waLink(r.mobile, companyMessage(r.company_name, r.job_role, r.worker_count))}
                              target="_blank"
                              rel="noreferrer"
                              className="bws-btn-soft-lift inline-flex items-center gap-1.5 rounded-md bg-[#16A34A] px-2.5 py-1.5 text-xs font-semibold text-white transition-transform duration-150 hover:bg-[#15803D] active:scale-98"
                              data-testid={`admin-request-whatsapp-${r.id}`}
                            >
                              <MessageSquare className="h-3.5 w-3.5" /> WhatsApp
                            </a>
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="destructive"
                              disabled={removeRequest.isPending}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Move the enquiry from ${r.company_name} to the recycle bin for 30 days?`
                                  )
                                ) {
                                  removeRequest.mutate(r.id);
                                }
                              }}
                              aria-label={`Delete ${r.company_name} enquiry`}
                              title="Move enquiry to recycle bin"
                              data-testid={`admin-request-delete-${r.id}`}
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
          <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="outline" disabled={requestPage === 1 || requests.isFetching} onClick={() => setRequestPage((n) => n - 1)}>Previous</Button><span className="text-sm">Page {requestPage} · {requests.data?.total ?? 0} records</span><Button variant="outline" disabled={requests.isFetching || requestPage * 50 >= (requests.data?.total ?? 0)} onClick={() => setRequestPage((n) => n + 1)}>Next</Button></div>
          </AdminSection>

          <AdminSection activeTab={activeTab} value="jobs" className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.4fr]">
            <Card className="border-slate-200 bg-white">
              <CardContent className="p-4 sm:p-6">
                <h3 className="mb-4 text-lg font-semibold text-[#0F2444]">{editingJobId ? "Edit Job" : "Post a New Job"}</h3>
                <p className="mb-4 text-sm text-slate-600">All fields are optional. Blank title, location and openings use “Job opening”, Mysore, Karnataka and 1 opening.</p>
                <form
                  className="space-y-3"
                  data-testid="admin-job-form"
                  onChange={() => { if (jobProblem) setJobProblem(""); }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    setJobProblem("");
                    const payload = { ...job, openings: job.openings || 1 };
                    if (editingJobId) {
                      editJob.mutate({ id: editingJobId, payload });
                      return;
                    }
                    createJob.mutate(payload, { onSuccess: () => setJob(EMPTY_JOB) });
                  }}
                >
                  <Input
                    placeholder="Job title"
                    value={job.title}
                    onChange={(e) => setJob({ ...job, title: e.target.value })}
                    data-testid="admin-job-title"
                  />
                  <Input
                    aria-label="Worksite in Mysore" placeholder="Area in Mysore, Karnataka"
                    value={job.location}
                    onChange={(e) => setJob({ ...job, location: e.target.value })}
                    data-testid="admin-job-location"
                  />
                  <Select
                    value={job.skill_category}
                    onValueChange={(v: string) => setJob({ ...job, skill_category: v })}
                  >
                    <SelectTrigger data-testid="admin-job-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SKILL_CATEGORIES.map((c) => (
                        <SelectItem key={c} value={c}>
                          {c}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="Experience"
                    value={job.experience ?? ""}
                    onChange={(e) => setJob({ ...job, experience: e.target.value })}
                    data-testid="admin-job-experience"
                  />
                  <Input
                    placeholder="Salary (optional)"
                    value={job.salary ?? ""}
                    onChange={(e) => setJob({ ...job, salary: e.target.value })}
                    data-testid="admin-job-salary"
                  />
                  <Input
                    placeholder="Shift"
                    value={job.shift ?? ""}
                    onChange={(e) => setJob({ ...job, shift: e.target.value })}
                    data-testid="admin-job-shift"
                  />
                  <div>
                  <Label htmlFor="admin-job-employer" className="mb-2 block text-sm">Hiring company</Label>
                  <Input id="admin-job-employer"
                    placeholder="Leave blank if confidential"
                    value={job.employer_name ?? ""}
                    onChange={(e) => setJob({ ...job, employer_name: e.target.value })}
                    data-testid="admin-job-employer"
                  />
                  </div>
                  <div>
                    <Label htmlFor="admin-job-closing-date" className="mb-2 block text-sm">Application closing date (optional)</Label>
                    <DateInput
                      id="admin-job-closing-date"
                      value={job.closing_date ?? ""}
                      onValueChange={(value) => setJob({ ...job, closing_date: value })}
                      data-testid="admin-job-closing-date"
                    />
                    <p className="mt-1 text-xs text-slate-500">Applications close after this date. Activating a closed job clears its expired date.</p>
                  </div>
                  <div>
                    <Label htmlFor="admin-job-openings" className="mb-2 block text-sm">Number of openings</Label>
                    <Input
                      id="admin-job-openings"
                      type="number"
                      min={1}
                      step={1}
                      inputMode="numeric"
                      placeholder="e.g. 10"
                      value={job.openings || ""}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        const value = e.target.value;
                        setJob({ ...job, openings: value === "" ? 0 : Number(value) });
                      }}
                      data-testid="admin-job-openings"
                    />
                  </div>
                  <div>
                    <Label htmlFor="admin-job-description" className="mb-2 block text-sm">Job description</Label>
                    <Textarea
                      id="admin-job-description"
                      rows={7}
                      placeholder={"Responsibilities:\nQualifications and skills:\nWorking hours and shift:\nEducation and experience:\nWork location:"}
                      value={job.description ?? ""}
                      onChange={(e) => setJob({ ...job, description: e.target.value })}
                      data-testid="admin-job-description"
                    />
                  </div>
                  <div>
                    <Label htmlFor="admin-job-description-kn" className="mb-2 block text-sm">Kannada job description (optional)</Label>
                    <Textarea
                      id="admin-job-description-kn"
                      rows={5}
                      placeholder="ಕನ್ನಡದಲ್ಲಿ ಉದ್ಯೋಗದ ವಿವರಗಳು"
                      value={job.description_kn ?? ""}
                      onChange={(e) => setJob({ ...job, description_kn: e.target.value })}
                      data-testid="admin-job-description-kn"
                    />
                  </div>
                  <div><Label htmlFor="job-salary-basis">Salary basis</Label><select id="job-salary-basis" className="h-11 w-full rounded-lg border px-3" value={job.salary_basis || ""} onChange={(e) => setJob({ ...job, salary_basis: e.target.value })}><option value="">Not yet confirmed</option>{["Gross monthly", "Take-home monthly", "Daily", "Hourly"].map((v) => <option key={v}>{v}</option>)}</select></div>
                  {([['qualification', 'Qualification / eligibility'], ['working_hours', 'Working hours / days'], ['benefits', 'Benefits / deductions']] as const).map(([key, label]) => <div key={key}><Label htmlFor={`job-${key}`}>{label}</Label><Textarea id={`job-${key}`} maxLength={4000} value={job[key] || ""} onChange={(e) => setJob({ ...job, [key]: e.target.value })} />{key === "working_hours" && <p className="mt-1 text-xs text-slate-500">Enter actual hours and days, for example 8 hours/day, 6 days/week. Enter General or Rotational in the Shift field.</p>}</div>)}
                  <details className="rounded-lg border p-3"><summary className="cursor-pointer font-medium">Kannada role details</summary><div className="mt-3 grid gap-3">{([['title_kn', 'Job title'], ['location_kn', 'Location'], ['experience_kn', 'Experience'], ['shift_kn', 'Shift'], ['qualification_kn', 'Qualification'], ['working_hours_kn', 'Working hours'], ['benefits_kn', 'Benefits']] as const).map(([key, label]) => <div key={key}><Label htmlFor={`job-${key}`}>{label} in Kannada</Label><Textarea id={`job-${key}`} maxLength={4000} value={job[key] || ""} onChange={(e) => setJob({ ...job, [key]: e.target.value })} /></div>)}</div></details>
                  <JobSearchVerification job={job} onChange={(checked) => { setJob({ ...job, schema_ready: checked }); setJobProblem(""); }} />
                  {jobProblem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="job-save-error">{jobProblem}</p>}
                  <Button
                    type="submit"
                    disabled={createJob.isPending || editJob.isPending}
                    className="w-full bg-[#C2410C] text-white hover:bg-[#9A3412]"
                    data-testid="admin-job-submit"
                  >
                    <Plus className="mr-2 h-4 w-4" /> {editingJobId ? "Save Changes" : "Save Job Draft"}
                  </Button>
                  {!editingJobId && job !== EMPTY_JOB && <Button type="button" variant="outline" disabled={createJob.isPending}
                    onClick={() => { if (window.confirm("Discard this unsaved job draft?")) { setJob(EMPTY_JOB); setJobProblem(""); } }}>Clear draft</Button>}
                  {editingJobId && (
                    <Button type="button" variant="outline" className="w-full" onClick={() => {
                      setJobProblem("");
                      setEditingJobId(null);
                      setJob(EMPTY_JOB);
                    }}>Cancel edit</Button>
                  )}
                </form>
              </CardContent>
            </Card>

            <Card className="border-slate-200 bg-white">
              <CardContent className="p-0">
                <Table data-testid="admin-jobs-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Title</TableHead>
                      <TableHead>Location</TableHead>
                      <TableHead>Openings</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(jobs.data ?? []).length === 0 && (
                      <TableRow>
                        <TableCell colSpan={5} className="py-10 text-center text-slate-500">
                          No jobs posted yet.
                        </TableCell>
                      </TableRow>
                    )}
                    {(jobs.data ?? []).map((j) => {
                      const expired = !!j.closing_date && j.closing_date < jobDate;
                      const published = j.active && !expired;
                      return (
                      <TableRow key={j.id} data-testid={`admin-job-row-${j.id}`}>
                        <TableCell className="font-medium text-[#0F2444]">{j.title}</TableCell>
                        <TableCell>{j.location}</TableCell>
                        <TableCell>{j.openings}</TableCell>
                        <TableCell>
                          <Badge variant={published ? "default" : "secondary"}>
                            {published ? "Active" : expired && j.active ? "Closed" : "Inactive"}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-2">
                            <Button size="xs" variant="outline" onClick={() => {
                              setJobProblem("");
                              setEditingJobId(j.id);
                              setJob({ ...j, title: j.title, location: j.location, skill_category: j.skill_category, experience: j.experience ?? "", salary: j.salary ?? "", shift: j.shift ?? "", openings: j.openings, description: j.description ?? "", description_kn: j.description_kn ?? "", closing_date: j.closing_date ?? "", employer_name: j.employer_name ?? "" });
                            }} data-testid={`admin-job-edit-${j.id}`}>Edit</Button>
                            <Link to={`/jobs/${j.id}`} target="_blank" className="bws-btn-soft-lift inline-flex items-center rounded-md border border-slate-200 px-2.5 text-xs font-medium">View</Link>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => setMatchJobId(matchJobId === j.id ? null : j.id)}
                              data-testid={`admin-job-matches-${j.id}`}
                            >
                              {matchJobId === j.id ? "Hide" : "Alerts"}
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => toggleJob.mutate({ id: j.id, active: !published })}
                              disabled={toggleJob.isPending}
                              data-testid={`admin-job-toggle-${j.id}`}
                            >
                              {published ? "Deactivate" : "Activate"}
                            </Button>
                            <Button
                              size="icon-xs"
                              variant="destructive"
                              aria-label={`Archive ${j.title}`}
                              onClick={() => { if (window.confirm(`Archive ${j.title}? Applications and history will be kept.`)) removeJob.mutate(j.id); }}
                              data-testid={`admin-job-delete-${j.id}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                {matchJobId && (jobs.data ?? []).some((j) => j.id === matchJobId) && (
                  <div className="p-4 pt-0">
                    <JobMatches pin={pin} job={(jobs.data ?? []).find((j) => j.id === matchJobId)!} />
                  </div>
                )}
              </CardContent>
            </Card>
          </AdminSection>

          <AdminSection activeTab={activeTab} value="email" className="mt-6">
            {account.data?.role === "owner" ? <EmailSettings pin={pin} /> : <p className="rounded-xl border bg-white p-6">Email settings are managed by the owner.</p>}
          </AdminSection>

          <AdminSection activeTab={activeTab} value="invoices" className="mt-0">
            <Invoices initialDraft={invoiceSeed} onInitialDraftUsed={() => setInvoiceSeed(undefined)} onPendingChange={state => { invoicePending.current = state; }} />
          </AdminSection>
          <AdminSection activeTab={activeTab} value="expenses" className="mt-0"><Expenses onPendingChange={state => { expensePending.current = state; }} /></AdminSection>
          <AdminSection activeTab={activeTab} value="banking" className="mt-0"><Banking onPendingChange={state => { bankPending.current = state; }} /></AdminSection>
          <AdminSection activeTab={activeTab} value="accounting" className="mt-0">{account.data?.role === "owner" && <Accounting onPendingChange={state => { accountingPending.current = state; }} />}</AdminSection>
          <AdminSection activeTab={activeTab} value="balance-sheet" className="mt-0"><BalanceSheet onPendingChange={state => { balancePending.current = state; }} /></AdminSection>
          <AdminSection activeTab={activeTab} value="profit-loss" className="mt-0"><ProfitLoss canManageCapital={account.data?.role === "owner"} onPendingChange={state => { capitalPending.current = state; }} /></AdminSection>
          <AdminSection activeTab={activeTab} value="payroll" className="mt-0"><Payroll key={payrollSeed ? payrollSeed.companyId+payrollSeed.month : "regular"} initialCompanyId={payrollSeed?.companyId} initialMonth={payrollSeed?.month} guided={!!payrollSeed} lockedDraft={!!payrollSeed} onPendingChange={state => {payrollPending.current = state;}} /></AdminSection>
          <AdminSection activeTab={activeTab} value="workforce-operations" className="mt-0">{account.data?.role==="owner" && <WorkforcePhase2 initial={cycle} onPendingChange={s=>{workflowPending.current=s;}} onPayroll={(companyId,month)=>{setPayrollSeed({companyId,month});setActiveTab("payroll");}} onInvoice={seed=>{setInvoiceSeed(seed);setActiveTab("invoices");}} onNavigate={navigateSection}/>}</AdminSection>
          <AdminSection activeTab={activeTab} value="client-attendance" className="mt-0">{account.data?.role==="client" && <ClientAttendance onPendingChange={s=>{workflowPending.current=s;}}/>}</AdminSection>
          <AdminSection activeTab={activeTab} value="attendance" className="mt-0">
            <Attendance canManage={account.data?.role === "owner"} onPendingChange={state => { attendancePending.current = state; }} />
          </AdminSection>
          <AdminSection activeTab={activeTab} value="attendance-access" className="mt-0">
            {account.data?.role === "owner" && <EmployeeAccessManager initialCompanyId={attendanceAccessTarget?.companyId} initialAssignmentId={attendanceAccessTarget?.assignmentId} />}
          </AdminSection>
          <AdminSection activeTab={activeTab} value="requirements" className="mt-0"><Staffing guard={recruitmentGuard} initial={requirementSeed} /></AdminSection>
          <AdminSection activeTab={activeTab} value="recruitment" className="mt-0"><Recruitment guard={recruitmentGuard} prepare={["owner", "operator"].includes(account.data?.role ?? "") ? draft => { if (navigateSection("workforce")) setDeployment(draft); } : undefined} /></AdminSection>
          <AdminSection activeTab={activeTab} value="salary-slips" className="mt-0">{allowedTab(account.data?.role, "salary-slips") && <SalarySlips />}</AdminSection>
          <AdminSection activeTab={activeTab} value="salary-payments" className="mt-0"><SalaryPayments initial={cycle} /></AdminSection>
          <AdminSection activeTab={activeTab} value="documents" className="mt-0"><Documents isOwner={account.data?.role === "owner"} /></AdminSection>
          <AdminSection activeTab={activeTab} value="business-documents" className="mt-0">{account.data?.role === "owner" && <Documents isOwner internalOnly />}</AdminSection>
          <AdminSection activeTab={activeTab} value="company-profitability" className="mt-0"><CompanyProfitability initialMonth={cycle?.month} /></AdminSection>
          <AdminSection activeTab={activeTab} value="activity" className="mt-0">{account.data?.role === "owner" && <ActivityHistory />}</AdminSection>
          <AdminSection activeTab={activeTab} value="workforce" className="mt-6">
            <WorkforceManager pin={pin} draft={deployment} onOpenAttendanceAccess={account.data?.role === "owner" ? (companyId, assignmentId) => { setAttendanceAccessTarget({ companyId, assignmentId }); navigateSection("attendance-access"); } : undefined} />
          </AdminSection>

          <AdminSection activeTab={activeTab} value="clients" className="mt-6">
            <ClientsManager pin={pin} />
          </AdminSection>

          <AdminSection activeTab={activeTab} value="security" className="mt-6">
            <Security pin={pin} onPinChanged={onPinChanged} />
          </AdminSection>

          <AdminSection activeTab={activeTab} value="shortlists" className="mt-6">
            <Shortlists pin={pin} />
          </AdminSection>

          </div>
        </div>
      </main>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
  testid,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
  testid: string;
}) {
  return (
    <div className="w-full sm:w-auto sm:min-w-[150px]">
      <Label className="mb-1.5 block text-xs text-slate-500">{label}</Label>
      <Select value={value || "__all"} onValueChange={(v: string) => onChange(v === "__all" ? "" : v)}>
        <SelectTrigger data-testid={testid}>
          <SelectValue>{(v) => (v === "__all" || !v ? "All" : String(v))}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all">All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Funnel({
  icon: Icon,
  label,
  total,
  today,
  week,
  testid,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  total: number;
  today: number;
  week?: number;
  testid: string;
}) {
  return (
    <div className="rounded-md border border-slate-200 bg-[#F8FAFC] p-4 sm:p-5" data-testid={testid}>
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-[#C2410C]" />
        <p className="text-xs font-bold uppercase tracking-widest text-slate-500">{label}</p>
      </div>
      <p className="mt-3 text-3xl font-bold text-[#0F2444]" data-testid={`${testid}-total`}>
        {total}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        <span className="font-semibold text-[#C2410C]" data-testid={`${testid}-today`}>
          {today}
        </span>{" "}
        today
        {week !== undefined && <> · {week} in last 7 days</>}
      </p>
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  testid,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  testid: string;
}) {
  return (
    <Card className="border-slate-200 bg-white" data-testid={testid}>
      <CardContent className="flex items-center gap-3 p-4 sm:gap-4 sm:p-5">
        <div className="rounded-md bg-[#0F2444] p-3">
          <Icon className="h-5 w-5 text-[#FB923C]" />
        </div>
        <div>
          <p className="text-2xl font-bold text-[#0F2444]">{value}</p>
          <p className="text-xs text-slate-500">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}
