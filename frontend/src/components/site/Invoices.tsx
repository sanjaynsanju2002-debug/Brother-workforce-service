import CompanyDirectory from "./CompanyDirectory";
import { InvoicePayments } from "@/components/operations/Payments";
import { invoiceBalance, type PaymentEntry } from "@/lib/operations";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Download, FileText, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import { formatIndianDate } from "@/lib/calendarDate";
import { indiaToday, monthLabel, previousMonth } from "@/lib/finance";
import { refreshCompanyQueries } from "@/lib/companyQueries";
import { INVOICE_BILLING_OPTIONS, createInvoiceItem, editableInvoiceItems, invoiceBillingLabel, type InvoiceBillingMode, type InvoiceItem } from "@/lib/invoice";

type Profile = { name: string; address: string; phone: string; email: string; website: string; gstin: string; payment_details: string };
type CompanyInput = { name: string; address: string; gstin: string };
type Company = CompanyInput & { id: string; created_at: string };
type PaymentStatus = "Pending" | "Partially Paid" | "Paid";
type Line = InvoiceItem;
type Form = { locked_attendance_refs?: Record<string,number>; billing_mode: InvoiceBillingMode; company_id: string | null; invoice_number: string; client_name: string; client_address: string; client_gstin: string; invoice_date: string; due_date: string; service_month: string; billing_period: string; supplier: Profile; lines: Line[]; service_percentage: string; fixed_service_charge: string | null; esi_percentage: string; pf_percentage: string; cgst_percentage: string | null; sgst_percentage: string | null; gst_amount: string; notes: string };
export type InvoiceDraftSeed = Partial<Form>;
type Totals = { line_amounts: Record<string, string>; base_amount: string; service_charge: string; esi_amount: string; pf_amount: string; subtotal: string; cgst_amount: string; sgst_amount: string; gst_amount: string; total: string };
type Invoice = Omit<Form, "due_date" | "service_month"> & { due_date: string | null; service_month: string | null; id: string; invoice_number: string; revision: number; totals: Totals; payment_status: PaymentStatus; opening_paid_amount?: string | null; payments?: PaymentEntry[]; follow_up_date?: string | null; created_at: string; updated_at: string };
type InvoicePage = { items: Invoice[]; total: number; page: number; page_size: number };

const DEFAULT_PROFILE: Profile = { name: BRAND.name, address: BRAND.officeAddress, phone: BRAND.phone, email: BRAND.email, website: "brothersworkforcesolutions.in", gstin: BRAND.gst, payment_details: "" };
const money = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(Number(value));
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const selectStyle = "h-10 w-full rounded-md border border-slate-200 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#EA580C] disabled:opacity-50";
const normalizedName = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

function emptyForm(supplier: Profile, company?: Company, billingMode: InvoiceBillingMode = "managed_services"): Form {
  const invoiceDate = today();
  const serviceMonth = previousMonth(invoiceDate);
  return { billing_mode: billingMode, company_id: company?.id || null, invoice_number: "", client_name: company?.name || "", client_address: company?.address || "", client_gstin: company?.gstin || "", invoice_date: invoiceDate, due_date: "", service_month: serviceMonth, billing_period: monthLabel(serviceMonth), supplier: { ...supplier }, lines: [createInvoiceItem()], service_percentage: "", fixed_service_charge: null, esi_percentage: "", pf_percentage: "", cgst_percentage: "", sgst_percentage: "", gst_amount: "0", notes: "" };
}

function formData(form: Form) {
  return { ...form, due_date: form.due_date || null, service_month: form.service_month || null, service_percentage: form.service_percentage || "0", fixed_service_charge: form.fixed_service_charge === "" ? "0" : form.fixed_service_charge, esi_percentage: form.esi_percentage || "0", pf_percentage: form.pf_percentage || "0", cgst_percentage: form.cgst_percentage === null ? null : form.cgst_percentage || "0", sgst_percentage: form.sgst_percentage === null ? null : form.sgst_percentage || "0", gst_amount: form.gst_amount || "0", lines: form.lines.map((line) => ({ ...line, quantity: line.quantity || "0", rate: line.rate || "0", amount: line.amount === "" ? "0" : line.amount })) };
}

function fromInvoice(invoice: Invoice): Form {
  const { company_id, invoice_number, client_name, client_address, client_gstin, invoice_date, due_date, service_month, billing_period, supplier, lines, service_percentage, fixed_service_charge = null, esi_percentage = "0", pf_percentage = "0", cgst_percentage, sgst_percentage, gst_amount, notes } = invoice;
  return { locked_attendance_refs:invoice.locked_attendance_refs, billing_mode: invoice.billing_mode || "managed_services", company_id: company_id || null, invoice_number, client_name, client_address, client_gstin, invoice_date, due_date: due_date || "", service_month: service_month || "", billing_period, supplier: { ...supplier }, lines: editableInvoiceItems(lines, invoice.totals.line_amounts), service_percentage, fixed_service_charge, esi_percentage, pf_percentage, cgst_percentage: cgst_percentage ?? null, sgst_percentage: sgst_percentage ?? null, gst_amount, notes };
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const body = error.body as { detail?: string | { msg?: string; loc?: (string | number)[] }[] } | null;
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail)) return body.detail[0]?.msg || "Check the invoice inputs";
    if (error.status === 401) return "Your session expired. Sign in again.";
  }
  return "Could not complete the invoice request. Please try again.";
}

async function download(invoice: Invoice, format: "pdf" | "xlsx") {
  const response = await fetch(`/api/admin/invoices/${invoice.id}/download/${format}`);
  if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null));
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${invoice.invoice_number.replaceAll("/", "-")}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export default function Invoices({ initialDraft, onInitialDraftUsed, onPendingChange }: { initialDraft?: InvoiceDraftSeed; onInitialDraftUsed?: () => void; onPendingChange?: (state: { dirty: boolean; busy: boolean }) => void } = {}) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => ({ ...emptyForm(DEFAULT_PROFILE), ...initialDraft }));
  const [saved, setSaved] = useState<Invoice | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [dirty, setDirty] = useState(!!initialDraft);
  const [search, setSearch] = useState("");
  const [companyId, setCompanyId] = useState(initialDraft?.company_id ?? "");
  const [billingMode, setBillingMode] = useState<InvoiceBillingMode | "">(initialDraft?.billing_mode ?? "");
  const [showCompanyForm, setShowCompanyForm] = useState(false);
  const [companyForm, setCompanyForm] = useState<CompanyInput>({ name: "", address: "", gstin: "" });
  const [companyProblem, setCompanyProblem] = useState("");
  const [statusFilter, setStatusFilter] = useState<PaymentStatus | "">("");
  const [page, setPage] = useState(1);
  const [problem, setProblem] = useState("");
  const [previewInput, setPreviewInput] = useState(() => formData(form));
  const formRef = useRef<HTMLFormElement>(null);
  const profileApplied = useRef(false);
  const profile = useQuery({ queryKey: ["invoice-profile"], queryFn: () => apiGet<Profile>("/admin/invoices/profile"), staleTime: Infinity });
  const companies = useQuery({ queryKey: ["invoice-companies"], queryFn: () => apiGet<Company[]>("/admin/invoices/companies") });
  const selectedCompany = companies.data?.find((company) => company.id === companyId);
  const needsDraftCompany = !form.company_id && !saved && Boolean(form.client_name);
  const showInvoice = Boolean(selectedCompany || saved || needsDraftCompany);
  const history = useQuery({ queryKey: ["invoices", billingMode, companyId, search, statusFilter, page], queryFn: () => apiGet<InvoicePage>(`/admin/invoices?page=${page}&q=${encodeURIComponent(search)}${billingMode ? `&billing_mode=${billingMode}` : ""}${companyId ? `&company_id=${companyId}` : ""}${statusFilter ? `&payment_status=${statusFilter}` : ""}`) });

  useEffect(() => {
    if (profile.data && !profileApplied.current) {
      profileApplied.current = true;
      setForm((current) => ({ ...current, supplier: profile.data }));
    }
  }, [profile.data]);
  useEffect(() => {
    if (companyId && companies.data && !companies.isFetching && !companies.data.some((company) => company.id === companyId)) {
      setCompanyId("");
    }
  }, [companyId, companies.data, companies.isFetching]);
  useEffect(() => {
    const timer = window.setTimeout(() => setPreviewInput(formData(form)), 250);
    return () => window.clearTimeout(timer);
  }, [form]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const preview = useQuery({ queryKey: ["invoice-preview", previewInput], queryFn: () => apiPost<Totals>("/admin/invoices/preview", previewInput), retry: false, enabled: showInvoice });
  const previewCurrent = JSON.stringify(previewInput) === JSON.stringify(formData(form));
  const totals = previewCurrent ? preview.data : undefined;
  const edit = (change: Partial<Form>) => { setForm((current) => ({ ...current, ...change })); setDirty(true); setProblem(""); };
  const legacyGst = form.cgst_percentage === null && form.sgst_percentage === null;
  const servicesOnly = form.billing_mode === "services_only";
  const placement = form.billing_mode === "placement_services";
  const editTax = (key: "cgst_percentage" | "sgst_percentage", value: string) => edit({ cgst_percentage: form.cgst_percentage ?? "0", sgst_percentage: form.sgst_percentage ?? "0", gst_amount: "0", [key]: value });
  const editLine = (key: string, field: Exclude<keyof Line, "key">, value: string) => edit({ lines: form.lines.map((line) => line.key === key ? { ...line, [field]: value, ...(field === "quantity" || field === "rate" ? { amount: null } : {}) } : line) });
  const editSupplier = (key: keyof Profile, value: string) => edit({ supplier: { ...form.supplier, [key]: value } });

  const save = useMutation({
    mutationFn: async (format?: "pdf" | "xlsx") => {
      if (format && saved && !dirty && saved.lines.every((line) => line.key.startsWith("item_"))) { await download(saved, format); return { invoice: saved, format }; }
      const body = formData(form);
      const invoice = saved
        ? await apiPut<Invoice>(`/admin/invoices/${saved.id}`, { ...body, revision: saved.revision })
        : await apiPost<Invoice>("/admin/invoices", { ...body, request_id: requestId });
      setSaved(invoice);
      setForm(fromInvoice(invoice));
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["invoices"] });
      qc.invalidateQueries({ queryKey: ["admin-profit-loss"] });
      void qc.invalidateQueries({ queryKey: ["balance-sheet"] });
      qc.invalidateQueries({ queryKey: ["ops", "profitability"] });
      if (format) await download(invoice, format);
      return { invoice, format };
    },
    onSuccess: ({ invoice, format }) => { setProblem(""); toast.success(format ? `${invoice.invoice_number} saved. Download started.` : `${invoice.invoice_number} saved`); },
    onError: (error) => { const message = errorMessage(error); setProblem(message); toast.error(message); },
  });
  const pendingListener = useRef(onPendingChange); pendingListener.current = onPendingChange;
  useEffect(() => { pendingListener.current?.({ dirty, busy: save.isPending }); }, [dirty, save.isPending]);
  const initialDraftUsed = useRef(onInitialDraftUsed);
  useEffect(() => { if (initialDraft) initialDraftUsed.current?.(); return () => pendingListener.current?.({ dirty: false, busy: false }); }, []);
  const saveDefaults = useMutation({
    mutationFn: () => apiPut<Profile>("/admin/invoices/profile", form.supplier),
    onSuccess: (data) => { qc.setQueryData(["invoice-profile"], data); toast.success("Business and payment details saved for new invoices"); },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const addCompany = useMutation({
    mutationFn: () => apiPost<Company>("/admin/invoices/companies", companyForm),
    onSuccess: (company) => {
      qc.setQueryData<Company[]>(["invoice-companies"], (current) => [...(current || []), company].sort((a, b) => a.name.localeCompare(b.name)));
      refreshCompanyQueries(qc);
      if (needsDraftCompany) linkDraftCompany(company);
      else startForCompany(company);
      setShowCompanyForm(false);
      setCompanyForm({ name: "", address: "", gstin: "" });
      setCompanyProblem("");
      toast.success(`${company.name} added.`);
    },
    onError: (error) => { const message = errorMessage(error); setCompanyProblem(message); toast.error(message); },
  });
  const remove = useMutation({
    mutationFn: (invoice: Invoice) => apiDelete<void>(`/admin/invoices/${invoice.id}?revision=${invoice.revision}`),
    onSuccess: (_, invoice) => {
      if (saved?.id === invoice.id) {
        setSaved(null);
        setForm(emptyForm(profile.data || DEFAULT_PROFILE, selectedCompany, form.billing_mode));
        setRequestId(crypto.randomUUID());
        setDirty(false);
        setProblem("");
      }
      if (page > 1 && history.data?.items.length === 1 && history.data.items[0].id === invoice.id) setPage(page - 1);
      qc.invalidateQueries({ queryKey: ["invoices"] });
      qc.invalidateQueries({ queryKey: ["admin-profit-loss"] });
      void qc.invalidateQueries({ queryKey: ["balance-sheet"] });
      qc.invalidateQueries({ queryKey: ["ops", "profitability"] });
      toast.success(`${invoice.invoice_number} moved to the recycle bin`);
    },
    onError: (error) => { qc.invalidateQueries({ queryKey: ["invoices"] }); toast.error(errorMessage(error)); },
  });
  const removeCompany = useMutation({
    mutationFn: (company: Company) => apiDelete(`/admin/invoices/companies/${company.id}`),
    onSuccess: () => { startForCompany(); refreshCompanyQueries(qc); toast.success("Company removed from active lists. You can restore it below."); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const busy = removeCompany.isPending || save.isPending || addCompany.isPending || remove.isPending;
  const confirmDelete = (invoice: Invoice) => {
    const unsaved = saved?.id === invoice.id && dirty ? " Unsaved changes to this invoice will also be discarded." : "";
    if (window.confirm(`Move to the 30-day recycle bin · invoice ${invoice.invoice_number} for ${invoice.client_name}?${unsaved}`)) remove.mutate(invoice);
  };
  const discardChanges = () => !dirty || window.confirm("Discard the unsaved changes to this invoice?");
  function startForCompany(company?: Company, mode: InvoiceBillingMode = form.billing_mode) {
    setBillingMode(mode);
    setCompanyId(company?.id || "");
    setSaved(null);
    setForm(emptyForm(profile.data || DEFAULT_PROFILE, company, mode));
    setRequestId(crypto.randomUUID());
    setDirty(false);
    setProblem("");
    setSearch("");
    setStatusFilter("");
    setPage(1);
  }
  function linkDraftCompany(company: Company) {
    setCompanyId(company.id);
    setPage(1);
    edit({ company_id: company.id, client_name: company.name, client_address: company.address, client_gstin: company.gstin });
  }
  const saveAs = (format?: "pdf" | "xlsx") => {
    if (needsDraftCompany) return;
    if (!(format && saved && !dirty) && !formRef.current?.reportValidity()) return;
    if (form.locked_attendance_refs && Object.keys(form.locked_attendance_refs).length && !(format && saved && !dirty) && !window.confirm("Approve and save this attendance-based invoice with the displayed amounts and taxes?")) return;
    setProblem("");
    save.mutate(format);
  };
  const changeInvoice = (invoice?: Invoice) => {
    if (!discardChanges()) return;
    if (!invoice) { startForCompany(selectedCompany); return; }
    const company = companies.data?.find((item) => item.id === invoice.company_id || (!invoice.company_id && normalizedName(item.name) === normalizedName(invoice.client_name)));
    setCompanyId(company?.id || "");
    setPage(1);
    setSaved(invoice);
    setBillingMode(invoice.billing_mode || "managed_services");
    setForm({ ...fromInvoice(invoice), company_id: invoice.company_id || company?.id || null });
    setRequestId(crypto.randomUUID());
    setDirty(false);
    setProblem("");
  };

  if (profile.isPending || companies.isPending) return <p className="flex items-center gap-2 p-5"><Loader2 className="h-4 w-4 animate-spin" /> Loading companies and invoice details...</p>;
  if (profile.isError || companies.isError) return <div role="alert" className="rounded-lg border border-red-200 bg-white p-5"><p>Could not load your companies or invoice details.</p><Button variant="outline" className="mt-3" onClick={() => { profile.refetch(); companies.refetch(); }}>Try again</Button></div>;

  return (
    <section className="space-y-6" data-testid="invoice-manager">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-2xl font-bold text-[#0F2444]">Invoices</h1><p className="mt-1 text-sm text-slate-500">Choose a service type, then select a company. All amounts are in INR.</p></div>
        <Button type="button" variant="outline" onClick={() => changeInvoice()} disabled={busy || !selectedCompany} data-testid="invoice-new"><Plus className="mr-2 h-4 w-4" /> New invoice</Button>
      </div>
      <fieldset disabled={busy} className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6" data-testid="invoice-billing-mode">
        <legend className="px-2 font-semibold text-[#0F2444]">1. Choose service type</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {INVOICE_BILLING_OPTIONS.map((option) => <label key={option.value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 ${billingMode === option.value ? "border-orange-600 bg-orange-50" : "border-slate-200"}`}>
            <input className="mt-1 h-4 w-4 shrink-0 accent-orange-700" type="radio" name="invoice-billing-mode" value={option.value} checked={billingMode === option.value} data-testid={`invoice-mode-${option.value}`} onChange={() => { if (discardChanges()) { startForCompany(undefined, option.value); setShowCompanyForm(false); } }} />
            <span><span className="block font-semibold text-[#0F2444]">{option.label}</span><span className="mt-1 block text-sm text-slate-600">{option.description}</span></span>
          </label>)}
        </div>
      </fieldset>
      {!!billingMode && <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <h2 className="mb-4 font-semibold text-[#0F2444]">2. Select company for {invoiceBillingLabel(billingMode).toLowerCase()}</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-64"><Label htmlFor="invoice-company" className="mb-2 flex items-center gap-2 font-semibold text-[#0F2444]"><Building2 className="h-4 w-4 text-[#C2410C]" /> Company</Label><select id="invoice-company" className={selectStyle} value={companyId} disabled={busy} data-testid="invoice-company" onChange={(event) => {
            const company = companies.data?.find((item) => item.id === event.target.value);
            if (needsDraftCompany) {
              if (company) linkDraftCompany(company);
              return;
            }
            if (discardChanges()) startForCompany(company);
          }}><option value="">Select a company</option>{companies.data.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</select></div>
          <Button type="button" variant="outline" disabled={busy} onClick={() => {
            if (!showCompanyForm && needsDraftCompany) setCompanyForm(current => ({ ...current, name: current.name || form.client_name }));
            setShowCompanyForm(!showCompanyForm);
            setCompanyProblem("");
          }} data-testid="invoice-add-company"><Plus className="mr-2 h-4 w-4" /> Add company</Button>
          <Button type="button" variant="outline" disabled={busy || !selectedCompany} className="border-red-200 text-red-700" data-testid="invoice-delete-company" onClick={() => {
            if (selectedCompany && discardChanges() && window.confirm(`Delete ${selectedCompany.name} from the active Workforce, Payroll and Invoice company lists? Saved invoices, payroll, employee profiles and assignments are kept. You can restore this company below.`)) removeCompany.mutate(selectedCompany);
          }}><Trash2 className="mr-2 h-4 w-4" /> Delete company</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">Companies are shared with Company Workforce and Payroll. Selecting a company fills its billing details and shows its saved invoices below.</p>
        {needsDraftCompany && <p className="mt-2 text-sm text-slate-700">Select or add a company to save this invoice draft for <strong>{form.client_name}</strong>.</p>}
        {showCompanyForm && <form className="mt-5 space-y-4 border-t border-slate-200 pt-5" onSubmit={(event) => { event.preventDefault(); if (needsDraftCompany || discardChanges()) addCompany.mutate(); }} data-testid="invoice-company-form">
          <fieldset disabled={busy} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div><Label htmlFor="invoice-company-name" className="mb-2 block">Company name *</Label><Input id="invoice-company-name" required maxLength={150} value={companyForm.name} onChange={(event) => setCompanyForm({ ...companyForm, name: event.target.value })} /></div>
            <div><Label htmlFor="invoice-company-gstin" className="mb-2 block">Company GSTIN</Label><Input id="invoice-company-gstin" maxLength={30} value={companyForm.gstin} onChange={(event) => setCompanyForm({ ...companyForm, gstin: event.target.value })} /></div>
            <div className="sm:col-span-2"><Label htmlFor="invoice-company-address" className="mb-2 block">Billing address</Label><Textarea id="invoice-company-address" maxLength={500} value={companyForm.address} onChange={(event) => setCompanyForm({ ...companyForm, address: event.target.value })} /></div>
            {companyProblem && <p role="alert" className="text-sm text-red-700 sm:col-span-2">{companyProblem}</p>}
            <div className="flex flex-wrap gap-3 sm:col-span-2"><Button type="submit" className="bg-[#C2410C] text-white hover:bg-[#9A3412]">{addCompany.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save company</Button><Button type="button" variant="outline" onClick={() => setShowCompanyForm(false)}>Cancel</Button></div>
          </fieldset>
        </form>}
      </div>}
      {!!billingMode && <CompanyDirectory />}
      {!showInvoice && <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">{!billingMode ? "Choose Managed services or Services only above to select a company." : companies.data.length ? "Select a company above to open the invoice template." : "Add your first company above, then enter quantities, wages and percentages in its invoice template."}</div>}
      {showInvoice && <form ref={formRef} onSubmit={(event) => { event.preventDefault(); saveAs(); }} className="space-y-6">
        <fieldset disabled={busy} className="min-w-0 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <h2 className="mb-2 flex items-center justify-center gap-2 text-center font-semibold text-[#0F2444]" data-testid="invoice-heading"><FileText className="h-4 w-4 shrink-0 text-[#C2410C]" /><span className="min-w-0 break-words">{form.invoice_number || "New invoice"}</span></h2>
            <p className="mb-2 text-center text-sm font-semibold text-[#C2410C]" data-testid="invoice-mode-label">{invoiceBillingLabel(form.billing_mode)}</p>
            <p className="mb-4 text-center text-xs text-slate-500">{saved ? `Payment status: ${saved.payment_status}` : "New invoices are saved as Pending."}{dirty && <span className="ml-2 text-amber-700">Unsaved changes</span>}</p>
            {saved?.lines.some((line) => !line.key.startsWith("item_")) && <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">This saved invoice has been opened as editable items with its recorded row amounts. Review the descriptions. Saving or downloading applies the new item layout.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="invoice-number" className="mb-2 block">Invoice number *</Label><Input id="invoice-number" required maxLength={16} pattern={"[A-Za-z0-9\\/\\-]+"} value={form.invoice_number} onChange={(e) => edit({ invoice_number: e.target.value })} aria-describedby="invoice-number-help" data-testid="invoice-number" /><p id="invoice-number-help" className="mt-1 text-xs text-slate-500">Enter your own invoice number. Use up to 16 letters, numbers, / or -.</p></div>
              <div><Label htmlFor="invoice-client" className="mb-2 block">Client / company name *</Label><Input id="invoice-client" value={form.client_name} readOnly={!!form.company_id || needsDraftCompany} required maxLength={150} onChange={(e) => edit({ client_name: e.target.value })} data-testid="invoice-client" /></div>
              <div><Label htmlFor="invoice-service-month" className="mb-2 block">Service month *</Label><DateInput id="invoice-service-month" type="month" required value={form.service_month} onValueChange={(value) => edit({ service_month: value, billing_period: value ? monthLabel(value) : "" })} data-testid="invoice-service-month" /><p className="mt-1 text-xs text-slate-500">Choose the month the work was done. October services billed in November count as October revenue.</p></div>
              <div><Label htmlFor="invoice-date" className="mb-2 block">Invoice date *</Label><DateInput id="invoice-date" required value={form.invoice_date} onValueChange={(invoiceDate) => {
                if (!saved && invoiceDate && form.service_month === previousMonth(form.invoice_date)) { const serviceMonth = previousMonth(invoiceDate); edit({ invoice_date: invoiceDate, service_month: serviceMonth, billing_period: monthLabel(serviceMonth) }); }
                else edit({ invoice_date: invoiceDate });
              }} /><p className="mt-1 text-xs text-slate-500">{saved ? "Correct the invoice date here, then save changes." : "New invoices start with the previous service month. You can change it above."}</p></div>
              <div><Label htmlFor="invoice-due" className="mb-2 block">Payment due date</Label><DateInput id="invoice-due" min={form.invoice_date || undefined} value={form.due_date} onValueChange={(value) => edit({ due_date: value })} /></div>
              <div><Label htmlFor="invoice-address" className="mb-2 block">Client address</Label><Textarea id="invoice-address" value={form.client_address} maxLength={500} onChange={(e) => edit({ client_address: e.target.value })} /></div>
              <div><Label htmlFor="invoice-gstin" className="mb-2 block">Client GSTIN</Label><Input id="invoice-gstin" value={form.client_gstin} maxLength={30} onChange={(e) => edit({ client_gstin: e.target.value })} /></div>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold text-[#0F2444]">Invoice items</h2><Button type="button" variant="outline" size="sm" disabled={form.lines.length >= 50} onClick={() => edit({ lines: [...form.lines, createInvoiceItem()] })} data-testid="invoice-add-item"><Plus className="h-4 w-4" />Add item</Button></div>
            <p className="mb-4 mt-1 text-sm text-slate-500">Enter your own category and description. Amount = quantity × rate. You can enter an amount manually; changing quantity or rate calculates it again. All amounts are in INR.</p>
            {servicesOnly && <p className="mb-4 text-xs text-slate-500">Item amounts are wage references. Only service charges and GST are billed.</p>}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm" data-testid="invoice-lines"><thead className="bg-slate-50 text-left text-slate-600"><tr><th scope="col" className="w-44 p-2">Category</th><th scope="col" className="p-2">Description</th><th scope="col" className="w-24 p-2 text-center">Quantity</th><th scope="col" className="w-28 p-2 text-center">Rate</th><th scope="col" className="w-32 p-2 text-center">Amount</th></tr></thead>
                <tbody>{form.lines.map((line, index) => { const key = line.key; return <tr key={key} className="border-b border-slate-100 align-top" data-testid={`invoice-item-${index}`}>
                  <td className="p-2"><Input required maxLength={150} placeholder="Enter category" value={line.category} aria-label={`Category for item ${index + 1}`} onChange={(e) => editLine(key, "category", e.target.value)} /><Button type="button" variant="ghost" size="sm" className="mt-1 text-xs text-slate-500" disabled={form.lines.length === 1} aria-label={`Remove invoice item ${index + 1}`} onClick={() => edit({ lines: form.lines.filter((item) => item.key !== key) })}><Trash2 className="h-3 w-3" />Remove</Button></td>
                  <td className="p-2"><Textarea required maxLength={1000} placeholder="Enter description" className="min-h-20" value={line.description} aria-label={`Description for item ${index + 1}`} onChange={(e) => editLine(key, "description", e.target.value)} /></td>
                  <td className="p-2"><Input required className="text-center tabular-nums" type="number" inputMode="decimal" min="1" max="1000000" step="1" value={line.quantity} aria-label={`Quantity for item ${index + 1}`} onChange={(e) => editLine(key, "quantity", e.target.value)} /></td>
                  <td className="p-2"><Input className="text-center tabular-nums" type="number" inputMode="decimal" min="0" max="1000000000" step="0.01" value={line.rate} aria-label={`Rate for item ${index + 1}`} onChange={(e) => editLine(key, "rate", e.target.value)} /></td>
                  <td className="p-2"><Input required={line.amount !== null} className="text-center tabular-nums" type="number" inputMode="decimal" min="0" max="1000000000000000" step="0.01" value={line.amount ?? totals?.line_amounts[key] ?? ""} aria-label={`Amount for item ${index + 1}`} onChange={(e) => editLine(key, "amount", e.target.value)} />{line.amount !== null && <div className="mt-2 space-y-1 text-center text-xs text-slate-500"><p>Manual total</p><button type="button" className="underline underline-offset-2" onClick={() => edit({ lines: form.lines.map((item) => item.key === key ? { ...item, amount: null } : item) })}>Use quantity × rate</button></div>}</td>
                </tr>; })}</tbody>
              </table>
            </div>
            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              <div className="space-y-4">
                {!placement && (form.fixed_service_charge !== null ? (
                  <div>
                    <Label htmlFor="invoice-fixed-fee" className="mb-2 block">Fixed service charge (₹)</Label>
                    <Input required className="text-center tabular-nums" id="invoice-fixed-fee" type="number" inputMode="decimal" min="0" max="1000000000000000" step="0.01" value={form.fixed_service_charge} onChange={(e) => edit({ fixed_service_charge: e.target.value })} />
                    <p className="mt-1 text-xs text-slate-500">Update this fee if the actual headcount or terms change.</p>
                  </div>
                ) : (
                  <div><Label htmlFor="invoice-service" className="mb-2 block">Service charge (%)</Label><Input className="text-center tabular-nums" id="invoice-service" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.service_percentage} onChange={(e) => edit({ service_percentage: e.target.value })} data-testid="invoice-service" /><p className="mt-1 text-xs text-slate-500">{servicesOnly ? "Enter 10 for 10%. Applied to the wage reference subtotal." : "Enter 10 for 10%. Applied to the item subtotal before GST."}</p></div>
                ))}
                {!servicesOnly && !placement && <div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label htmlFor="invoice-esi" className="mb-2 block">ESI (%)</Label><Input className="text-center tabular-nums" id="invoice-esi" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.esi_percentage} onChange={(e) => edit({ esi_percentage: e.target.value })} data-testid="invoice-esi" aria-describedby="invoice-statutory-help" /></div>
                    <div><Label htmlFor="invoice-pf" className="mb-2 block">PF (%)</Label><Input className="text-center tabular-nums" id="invoice-pf" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.pf_percentage} onChange={(e) => edit({ pf_percentage: e.target.value })} data-testid="invoice-pf" aria-describedby="invoice-statutory-help" /></div>
                  </div>
                  <p id="invoice-statutory-help" className="mt-2 text-xs text-slate-500">Enter the ESI and PF rates agreed for this invoice. Each percentage is applied to charges before the service fee, then included in the GST subtotal.</p>
                </div>}
                <div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label htmlFor="invoice-cgst" className="mb-2 block">CGST (%)</Label><Input className="text-center tabular-nums" id="invoice-cgst" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.cgst_percentage ?? ""} onChange={(e) => editTax("cgst_percentage", e.target.value)} data-testid="invoice-cgst" aria-describedby="invoice-tax-help" /></div>
                    <div><Label htmlFor="invoice-sgst" className="mb-2 block">SGST (%)</Label><Input className="text-center tabular-nums" id="invoice-sgst" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.sgst_percentage ?? ""} onChange={(e) => editTax("sgst_percentage", e.target.value)} data-testid="invoice-sgst" aria-describedby="invoice-tax-help" /></div>
                  </div>
                  <p id="invoice-tax-help" className="mt-2 text-xs text-slate-500">{servicesOnly ? "Each tax applies only to service charges. Wages are excluded from GST and the invoice total." : placement ? "Each tax applies to the placement fees." : "Enter 9 for 9%. Each tax applies to the subtotal after adding service charges."}</p>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => edit({cgst_percentage:"9",sgst_percentage:"9",gst_amount:"0"})}>Apply local GST · 9% CGST + 9% SGST</Button>
                  {legacyGst && <p className="mt-2 text-xs text-amber-700">This saved invoice has a recorded GST amount of {money(form.gst_amount)}. Enter CGST and SGST percentages to recalculate it.</p>}
                </div>
              </div>
              <div className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm" aria-live="polite" data-testid="invoice-totals">
                {!totals && <p className="text-slate-500">{preview.isError && previewCurrent ? errorMessage(preview.error) : "Calculating totals..."}</p>}
                {([
                  ...(!placement ? [[servicesOnly ? "Wage subtotal (reference only)" : "Charges before ESI, PF and service fee", "base_amount"] as const] : []),
                  ...(!servicesOnly && !placement ? [[`ESI (${form.esi_percentage || "0"}%)`, "esi_amount"] as const, [`PF (${form.pf_percentage || "0"}%)`, "pf_amount"] as const] : []),
                  [placement ? "Placement fees before GST" : "Service charge → Profit & Loss", "service_charge"], ...(!servicesOnly && !placement ? [["Subtotal before GST", "subtotal"] as const] : []),
                  ...(legacyGst ? [["GST (recorded amount)", "gst_amount"] as const] : [[`CGST (${form.cgst_percentage || "0"}%)`, "cgst_amount"] as const, [`SGST (${form.sgst_percentage || "0"}%)`, "sgst_amount"] as const]),
                  ["Total", "total"],
                ] as const).map(([label, key]) => <div key={key} className={`grid grid-cols-[minmax(0,1fr)_minmax(7rem,auto)] items-center gap-3 ${key === "total" ? "border-t border-slate-200 pt-3 text-lg font-bold text-[#0F2444]" : ""}`}><span>{label}</span><span className="text-center tabular-nums" data-testid={`invoice-${key}`}>{totals ? money(totals[key]) : "—"}</span></div>)}
                <p className="border-t pt-3 text-xs text-slate-600">Saving this invoice includes its service charge in Profit &amp; Loss for the selected Service month. Later changes update the saved amount automatically.</p>
              </div>
            </div>
          </div>
          <details className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
            <summary className="cursor-pointer font-semibold text-[#0F2444]">Business and payment details</summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {([ ["name", "Business name"], ["phone", "Phone"], ["email", "Email"], ["website", "Website"], ["gstin", "Business GSTIN"] ] as const).map(([key, label]) => <div key={key}><Label htmlFor={`invoice-supplier-${key}`} className="mb-2 block">{label}</Label><Input id={`invoice-supplier-${key}`} value={form.supplier[key]} required={key === "name"} maxLength={key === "gstin" ? 30 : key === "phone" ? 40 : 150} onChange={(e) => editSupplier(key, e.target.value)} /></div>)}
              <div><Label htmlFor="invoice-supplier-address" className="mb-2 block">Business address</Label><Textarea id="invoice-supplier-address" value={form.supplier.address} maxLength={500} onChange={(e) => editSupplier("address", e.target.value)} /></div>
              <div className="sm:col-span-2"><Label htmlFor="invoice-payment" className="mb-2 block">Payment details</Label><Textarea id="invoice-payment" value={form.supplier.payment_details} maxLength={800} placeholder="Account name, bank, account number, IFSC or UPI" onChange={(e) => editSupplier("payment_details", e.target.value)} /></div>
              <div className="sm:col-span-2"><Button type="button" variant="outline" disabled={saveDefaults.isPending} onClick={() => saveDefaults.mutate()}>Save these details for new invoices</Button><p className="mt-2 text-xs text-slate-500">Saved invoices retain their own business and payment details.</p></div>
            </div>
          </details>
          <div><Label htmlFor="invoice-notes" className="mb-2 block">Notes / payment terms</Label><Textarea id="invoice-notes" value={form.notes} maxLength={1000} onChange={(e) => edit({ notes: e.target.value })} /></div>
          {problem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{problem}</p>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" className="bg-[#C2410C] text-white hover:bg-[#9A3412]" disabled={needsDraftCompany} data-testid="invoice-save">{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />} Save invoice</Button>
            <Button type="button" variant="outline" onClick={() => saveAs("pdf")} disabled={needsDraftCompany} data-testid="invoice-download-pdf"><Download className="mr-2 h-4 w-4" /> Download PDF</Button>
            <Button type="button" variant="outline" onClick={() => saveAs("xlsx")} disabled={needsDraftCompany} data-testid="invoice-download-xlsx"><Download className="mr-2 h-4 w-4" /> Download Excel</Button>
            {saved && <Button type="button" variant="outline" className="border-red-200 text-red-700 hover:bg-red-50" onClick={() => confirmDelete(saved)} data-testid="invoice-delete-current"><Trash2 className="mr-2 h-4 w-4" /> Delete invoice</Button>}
          </div>
          <p className="text-xs text-slate-500">Downloads use the saved invoice and save any changes first. Excel keeps editable formulas and your original template.</p>
        </fieldset>
      </form>}
      {saved && <InvoicePayments key={saved.id} invoice={saved} disabled={dirty || busy} onUpdated={(invoice) => { setSaved(invoice); if (!dirty) setForm(fromInvoice(invoice)); }} />}

      <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="min-w-0 break-words font-semibold text-[#0F2444]" data-testid="invoice-history-heading">{selectedCompany ? `${selectedCompany.name} — Saved invoices` : "Saved invoices — all companies"}</h2><div className="flex w-full flex-wrap gap-3 sm:w-auto"><Input className="min-w-0 flex-1 sm:w-60" aria-label="Search saved invoices" placeholder="Search invoice number or company" value={search} maxLength={150} onChange={(e) => { setSearch(e.target.value); setPage(1); }} /><select className={`${selectStyle} w-auto`} aria-label="Filter invoices by payment status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value as PaymentStatus | ""); setPage(1); }}><option value="">All statuses</option><option value="Pending">Pending</option><option value="Partially Paid">Partially Paid</option><option value="Paid">Paid</option></select></div></div>
        {history.isPending && <p className="text-sm text-slate-500">Loading invoices...</p>}
        {history.isError && <p role="alert" className="text-sm text-red-700">Could not load saved invoices. <button type="button" className="underline" onClick={() => history.refetch()}>Try again</button></p>}
        {history.data?.items.length === 0 && <p className="text-sm text-slate-500">No invoices found.</p>}
        <div className="space-y-3" data-testid="invoice-history">{history.data?.items.map((invoice) => <div key={invoice.id} className="grid items-center gap-4 rounded-lg border border-slate-200 p-4 text-center sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(7rem,auto)_8rem_10rem]" data-testid={`invoice-row-${invoice.id}`}>
          <div className="min-w-0"><p className="break-words text-center font-medium text-[#0F2444]" data-testid={`invoice-number-${invoice.id}`}>{invoice.invoice_number}</p><p className="mt-1 break-words text-xs text-slate-500">{invoice.client_name}</p><p className="mt-1 text-xs font-medium text-[#C2410C]">{invoiceBillingLabel(invoice.billing_mode)}</p><p className="mt-1 text-xs text-slate-500">{formatIndianDate(invoice.invoice_date)}{invoice.service_month ? ` · Services: ${monthLabel(invoice.service_month)}` : invoice.billing_period && ` · ${invoice.billing_period}`}</p>{!invoice.service_month && <p className="mt-1 text-xs font-medium text-amber-700">Open this invoice to set its service month.</p>}</div>
          <div><p className="mb-1 text-xs text-slate-500">Total</p><p className="text-center text-sm font-semibold tabular-nums">{money(invoice.totals.total)}</p></div>
          <div><Label htmlFor={`invoice-status-${invoice.id}`} className="mb-1 block text-xs text-slate-500">Payment status</Label><p id={`invoice-status-${invoice.id}`} className="font-semibold" data-testid={`invoice-status-${invoice.id}`}>{invoice.payment_status}</p><p className="mt-1 text-xs text-slate-500">Balance {money(invoiceBalance(invoice))}</p>
            {invoice.due_date && Number(invoiceBalance(invoice)) > 0 && <p className="text-sm font-medium">
              {invoice.due_date < indiaToday() ? "Overdue since" : "Due"} {invoice.due_date}
            </p>}</div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => changeInvoice(invoice)} data-testid={`invoice-open-${invoice.id}`}>Open / payments</Button>
            <Button type="button" variant="outline" size="sm" className="border-red-200 text-red-700 hover:bg-red-50" disabled={busy} aria-label={`Delete invoice ${invoice.invoice_number}`} onClick={() => confirmDelete(invoice)} data-testid={`invoice-delete-${invoice.id}`}><Trash2 className="mr-1 h-4 w-4" /> Delete</Button>
          </div>
        </div>)}</div>
        {!!history.data?.total && <div className="mt-4 flex items-center justify-between gap-3 text-sm"><span>Page {page} of {Math.ceil(history.data.total / 50)} · {history.data.total} invoices</span><div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button type="button" variant="outline" size="sm" disabled={page * 50 >= history.data.total} onClick={() => setPage(page + 1)}>Next</Button></div></div>}
      </div>
    </section>
  );
}
