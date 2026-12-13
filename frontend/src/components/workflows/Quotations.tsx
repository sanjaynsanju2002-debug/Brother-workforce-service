import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { Field, Heading, Problem, QueryStatus } from "@/components/operations/Common";
import type { InvoiceDraftSeed } from "@/components/site/Invoices";
import { apiGet, apiPost, apiPut } from "@/lib/api";
import { refreshCompanyQueries } from "@/lib/companyQueries";
import { indiaToday, previousMonth, rupees } from "@/lib/finance";
import { getCompanies, operationError, selectClass } from "@/lib/operations";
import { usePending, type Pending } from "./BusinessWorkflows";

const ROOT = "/admin/workflows/quotations";
const panel = "min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
const grid = "grid gap-4 sm:grid-cols-2";
const serviceNames = {
  managed_staffing: "Managed Staffing Services",
  one_time_recruitment: "One-Time Recruitment & Placement",
} as const;
type ServiceType = keyof typeof serviceNames;
type QuoteLine = { description: string; unit: string; quantity: string; rate: string };
type QuoteForm = {
  company_id: string;
  title: string;
  status: string;
  quote_date: string;
  valid_until: string;
  contract_start: string | null;
  contract_end: string | null;
  payment_days: number;
  service_type?: ServiceType | null;
  billing_mode: "managed_services" | "services_only";
  contact_name?: string;
  worksite?: string;
  scope?: string;
  service_fee_per_worker?: string | null;
  lines: QuoteLine[];
  service_percentage: string;
  esi_percentage: string;
  pf_percentage: string;
  cgst_percentage: string;
  sgst_percentage: string;
  terms: string;
  revision: number | null;
};
type Quote = QuoteForm & { id: string; number: string; company_name: string; updated_at: string; created_at: string };
type Estimate = {
  base_amount: string; service_charge: string; esi_amount: string; pf_amount: string;
  subtotal: string; cgst_amount: string; sgst_amount: string; total: string;
};

const unitFor = (type?: ServiceType | null) => type === "one_time_recruitment" ? "Placement" : "Person / month";
const blankLine = (type?: ServiceType | null): QuoteLine => ({ description: "", unit: unitFor(type), quantity: "1", rate: "" });

function blankQuote(): QuoteForm {
  const issueDate = indiaToday();
  const validUntil = new Date(issueDate);
  validUntil.setUTCDate(validUntil.getUTCDate() + 30);
  return {
    company_id: "", title: "Workforce services quotation", status: "Draft",
    quote_date: issueDate, valid_until: validUntil.toISOString().slice(0, 10),
    contract_start: null, contract_end: null, payment_days: 30, service_type: "managed_staffing",
    billing_mode: "managed_services", worksite: "Mysuru, Karnataka",
    lines: [blankLine("managed_staffing")], service_fee_per_worker: null,
    service_percentage: "0", esi_percentage: "0", pf_percentage: "0", cgst_percentage: "0",
    sgst_percentage: "0", terms: "", revision: null,
  };
}

export function Quotations({ onInvoiceDraft, onPendingChange }: {
  onInvoiceDraft: (seed: InvoiceDraftSeed) => void;
  onPendingChange?: (state: Pending) => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState(blankQuote);
  const [id, setId] = useState<string>(() => crypto.randomUUID());
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState("");
  const [month, setMonth] = useState(previousMonth(indiaToday()));
  const [addingCompany, setAddingCompany] = useState(false);
  const [companyName, setCompanyName] = useState("");
  const [notice, setNotice] = useState("");
  const companies = useQuery({ queryKey: ["ops", "companies"], queryFn: getCompanies });
  const quotes = useQuery({ queryKey: ["workflows", "quotations"], queryFn: () => apiGet<Quote[]>(ROOT) });
  const onError = (error: unknown) => setProblem(operationError(error));

  const preview = useMutation({ mutationFn: () => apiPost<Estimate>(ROOT + "/preview", form), onError });
  const loadQuote = ({ id: nextId, number: _n, company_name: _c, created_at: _a, updated_at: _b, ...input }: Quote) => {
    setId(nextId);
    setForm(input);
    setDirty(false);
    setProblem("");
    setAddingCompany(false);
    setCompanyName("");
    preview.reset();
  };
  const save = useMutation({
    mutationFn: () => apiPut<Quote>(`${ROOT}/${id}`, form),
    onSuccess: data => {
      loadQuote(data);
      setNotice("Quotation saved.");
      void quotes.refetch();
    },
    onError,
  });
  const prepare = useMutation({
    mutationFn: (quote: Quote) => apiGet<InvoiceDraftSeed>(`${ROOT}/${quote.id}/invoice-draft?month=${month}`),
    onSuccess: seed => {
      setDirty(false);
      setCompanyName("");
      setProblem("");
      onInvoiceDraft(seed);
    },
    onError,
  });
  const addCompany = useMutation({
    mutationFn: () => apiPost<{ id: string; name: string }>("/admin/invoices/companies", { name: companyName.trim() }),
    onSuccess: company => {
      qc.setQueryData<Awaited<ReturnType<typeof getCompanies>>>(["ops", "companies"], current =>
        current?.some(item => item.id === company.id) ? current : [...(current ?? []), company].sort((a, b) => a.name.localeCompare(b.name)),
      );
      refreshCompanyQueries(qc);
      edit({ company_id: company.id });
      setAddingCompany(false);
      setCompanyName("");
      setNotice(`${company.name} added to the company directory.`);
    },
    onError,
  });

  const busy = save.isPending || prepare.isPending || preview.isPending || addCompany.isPending;
  const unsaved = dirty || Boolean(companyName.trim());
  usePending(unsaved, busy, onPendingChange);

  const edit = (change: Partial<QuoteForm>) => {
    setForm(old => ({ ...old, ...change, status: change.status ?? (old.status === "Approved" ? "Draft" : old.status) }));
    setDirty(true);
    setProblem("");
    setNotice("");
    preview.reset();
  };
  const editLine = (index: number, change: Partial<QuoteLine>) =>
    edit({ lines: form.lines.map((line, i) => i === index ? { ...line, ...change } : line) });
  const chooseService = (service_type: ServiceType) => {
    if (form.service_type === service_type) return;
    edit({
      service_type, billing_mode: "managed_services",
      lines: form.lines.map(line => ({
        ...line, unit: unitFor(service_type), rate: "",
        quantity: Number.isInteger(Number(line.quantity)) && Number(line.quantity) > 0 ? line.quantity : "1",
      })),
      service_fee_per_worker: null, service_percentage: "0", esi_percentage: "0", pf_percentage: "0",
    });
  };
  const confirmDiscard = () => !unsaved || window.confirm("Discard unsaved quotation changes?");
  const reset = () => {
    if (!confirmDiscard()) return;
    setForm(blankQuote());
    setId(crypto.randomUUID());
    setDirty(false);
    setProblem("");
    setNotice("");
    setAddingCompany(false);
    setCompanyName("");
    preview.reset();
  };

  const placement = form.service_type === "one_time_recruitment";
  const managed = form.service_type === "managed_staffing";
  const legacy = !form.service_type;
  const referenceOnly = legacy && form.billing_mode === "services_only";
  const fixed = managed && form.service_fee_per_worker != null;
  const headcount = form.lines.reduce((total, line) => total + (Number(line.quantity) || 0), 0);
  const estimate = preview.data;
  const estimateRows = estimate ? [
    ...(placement ? [] : [[referenceOnly ? "Wage reference subtotal" : "Staffing charges", estimate.base_amount]]),
    ...(!placement && !referenceOnly ? [["ESI", estimate.esi_amount], ["PF", estimate.pf_amount]] : []),
    [placement ? "Placement fees" : "Service charge", estimate.service_charge],
    ["Subtotal before GST", estimate.subtotal], ["CGST", estimate.cgst_amount], ["SGST", estimate.sgst_amount],
    [managed ? "Estimated monthly total" : "Estimated total", estimate.total],
  ] : [];

  return <section className="space-y-5" data-testid="quotations-panel">
    <Heading title="Quotations & commercial terms" text="Set client rates, download a quotation PDF, or use an approved quotation to prepare an invoice.">
      <Button disabled={busy} variant="outline" onClick={reset}><Plus className="size-4" />New quotation</Button>
    </Heading>

    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      setProblem("");
      setNotice("");
      if (form.status === "Approved" && !window.confirm("Record this quotation as approved for invoice drafting?")) return;
      save.mutate();
    }}>
      <Problem text={problem} />
      <fieldset disabled={busy} className={panel}>
        <h2 className="text-lg font-semibold">Company and requirements</h2>
        <div className={grid}>
          <Field label="Company name">
            <div className="flex flex-wrap items-center gap-2">
              <select required aria-label="Quotation company" className={`${selectClass} min-w-44 flex-1`} value={form.company_id} onChange={e => edit({ company_id: e.target.value })}>
                <option value="">Select company</option>
                {companies.data?.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
              </select>
              <Button type="button" variant="outline" onClick={() => {
                setAddingCompany(!addingCompany);
                setCompanyName("");
                setProblem("");
              }}>{addingCompany ? "Cancel" : "Add company"}</Button>
            </div>
          </Field>
          <Field label="Contact person (optional)"><Input maxLength={150} aria-label="Quotation contact person" value={form.contact_name ?? ""} onChange={e => edit({ contact_name: e.target.value })} /></Field>
          {addingCompany && <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <Field label="New company name"><Input maxLength={150} aria-label="New company name" value={companyName} onChange={e => setCompanyName(e.target.value)} onKeyDown={e => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (companyName.trim()) addCompany.mutate();
              }
            }} /></Field>
            <Button type="button" variant="outline" disabled={!companyName.trim()} onClick={() => addCompany.mutate()}>{addCompany.isPending ? "Adding…" : "Save company"}</Button>
          </div>}
        </div>
        <QueryStatus pending={companies.isPending} error={companies.error} retry={() => companies.refetch()} />
        <div className={grid}>
          <Field label="Quotation title"><Input required maxLength={150} aria-label="Quotation title" value={form.title} onChange={e => edit({ title: e.target.value })} /></Field>
          <Field label="Worksite"><Input maxLength={200} aria-label="Quotation worksite" value={form.worksite ?? ""} onChange={e => edit({ worksite: e.target.value })} /></Field>
        </div>
        <fieldset className="space-y-2">
          <legend className="pb-2 text-sm font-medium">Service type</legend>
          <div className={grid}>
            {(["managed_staffing", "one_time_recruitment"] as const).map(type => (
              <label key={type} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${form.service_type === type ? "border-orange-600 bg-orange-50" : "border-slate-200"}`}>
                <input type="radio" name="quotation-service-type" className="mt-1 accent-orange-700" checked={form.service_type === type} onChange={() => chooseService(type)} />
                <span><span className="block text-sm font-semibold">{serviceNames[type]}</span>
                  <span className="text-sm text-slate-600">{type === "managed_staffing" ? "Monthly staffing, payroll and service charges." : "One fee for each successful placement."}</span>
                </span>
              </label>
            ))}
          </div>
          {legacy && <Field label="Saved billing model">
            <select aria-label="Quotation billing model" className={selectClass} value={form.billing_mode} onChange={e => edit({ billing_mode: e.target.value as QuoteForm["billing_mode"] })}>
              <option value="managed_services">Managed services · wages and charges</option>
              <option value="services_only">Services only · service charges</option>
            </select>
          </Field>}
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Role requirements</h3>
          {!legacy && <p className="text-sm text-slate-700"><strong>{headcount}</strong> {placement ? "expected placements" : "workers required"}</p>}
        </div>
        {form.lines.map((line, index) => <div key={index} className={`grid items-end gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 ${legacy ? "xl:grid-cols-5" : "xl:grid-cols-4"}`}>
          <Field label="Role / service"><Input required maxLength={300} aria-label={`Quotation item ${index + 1} description`} value={line.description} onChange={e => editLine(index, { description: e.target.value })} /></Field>
          {legacy && <Field label="Unit">
            <select aria-label={`Quotation item ${index + 1} unit`} className={selectClass} value={line.unit} onChange={e => editLine(index, { unit: e.target.value })}>
              {["Person / month", "Person / day", "Hour", "Fixed amount"].map(unit => <option key={unit}>{unit}</option>)}
            </select>
          </Field>}
          <Field label={legacy ? "Quantity" : "Workers required"}>
            <Input required type="number" step={legacy ? "0.01" : "1"} min={legacy ? "0.01" : "1"} max="1000000" aria-label={`Quotation item ${index + 1} quantity`} value={line.quantity} onChange={e => editLine(index, { quantity: e.target.value })} />
          </Field>
          <Field label={placement ? "Fee per placement (₹)" : managed ? "Wage per worker per month (₹)" : "Rate (₹)"}>
            <Input required type="number" step="0.01" min="0.01" max="1000000000" aria-label={`Quotation item ${index + 1} rate`} value={line.rate} onChange={e => editLine(index, { rate: e.target.value })} />
          </Field>
          {form.lines.length > 1 && <Button type="button" variant="outline" onClick={() => edit({ lines: form.lines.filter((_, i) => i !== index) })}>Remove role {index + 1}</Button>}
        </div>)}
        <Button type="button" variant="outline" disabled={form.lines.length >= 30} onClick={() => edit({ lines: [...form.lines, blankLine(form.service_type)] })}><Plus className="size-4" />Add role</Button>
        <Field label="Scope and shifts (optional)"><Textarea maxLength={1000} aria-label="Quotation scope and shifts" value={form.scope ?? ""} onChange={e => edit({ scope: e.target.value })} placeholder="Duties, shift timings and any client-provided facilities." /></Field>
      </fieldset>

      <fieldset disabled={busy} className={panel}>
        <h2 className="text-lg font-semibold">Service charges and tax</h2>
        {placement ? <p className="text-sm text-slate-600">The estimate uses the expected headcount. Enter the agreed fee per successful placement on each role above.</p> :
          <div className={grid}>
            {managed && <Field label="Service charge method">
              <select aria-label="Service charge method" className={selectClass} value={fixed ? "fixed" : "percentage"} onChange={e => edit({ service_fee_per_worker: e.target.value === "fixed" ? "0" : null, service_percentage: "0" })}>
                <option value="percentage">Percentage of wages</option>
                <option value="fixed">Fixed fee per worker per month</option>
              </select>
            </Field>}
            {fixed ? <Field label="Fee per worker per month (₹)"><Input required type="number" min="0" max="1000000000" step="0.01" aria-label="Fee per worker per month" value={form.service_fee_per_worker ?? ""} onChange={e => edit({ service_fee_per_worker: e.target.value })} /></Field>
              : <Field label="Service charge (%)"><Input required type="number" min="0" max="100" step="0.01" aria-label="Quotation Service charge (%)" value={form.service_percentage} onChange={e => edit({ service_percentage: e.target.value })} /></Field>}
          </div>}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {([["esi_percentage", "ESI charge (%)"], ["pf_percentage", "PF charge (%)"], ["cgst_percentage", "CGST (%)"], ["sgst_percentage", "SGST (%)"]] as const)
            .filter(([key]) => (!placement && !referenceOnly) || key === "cgst_percentage" || key === "sgst_percentage")
            .map(([key, label]) => <Field key={key} label={label}><Input required type="number" min="0" max="100" step="0.01" aria-label={`Quotation ${label}`} value={form[key]} onChange={e => edit({ [key]: e.target.value })} /></Field>)}
        </div>
      </fieldset>

      <fieldset disabled={busy} className={panel}>
        <h2 className="text-lg font-semibold">Dates and payment terms</h2>
        <div className={grid}>
          <Field label="Issue date"><DateInput required aria-label="Quotation date" value={form.quote_date} onValueChange={v => edit({ quote_date: v })} /></Field>
          <Field label="Valid until"><DateInput required aria-label="Quotation valid until" value={form.valid_until} min={form.quote_date} onValueChange={v => edit({ valid_until: v })} /></Field>
          <Field label="Service starts (optional)"><DateInput aria-label="Quotation service start" value={form.contract_start ?? ""} onValueChange={v => edit({ contract_start: v || null })} /></Field>
          <Field label="Service ends (optional)"><DateInput aria-label="Quotation service end" value={form.contract_end ?? ""} min={form.contract_start ?? undefined} onValueChange={v => edit({ contract_end: v || null })} /></Field>
          <Field label="Payment due after invoice (days)"><Input required type="number" min="0" max="365" step="1" aria-label="Quotation payment days" value={form.payment_days} onChange={e => edit({ payment_days: Number(e.target.value) })} /></Field>
          <Field label="Recorded status"><select aria-label="Quotation status" className={selectClass} value={form.status} onChange={e => edit({ status: e.target.value })}>
            {["Draft", "Sent", "Approved", "Declined"].map(status => <option key={status}>{status}</option>)}
          </select></Field>
        </div>
        <Field label="Commercial terms"><Textarea maxLength={1000} aria-label="Quotation terms" value={form.terms} onChange={e => edit({ terms: e.target.value })} placeholder={placement ? "When the placement fee is due and any replacement terms." : "Overtime, partial months and responsibilities agreed with the client."} /></Field>
        <div aria-live="polite" className="space-y-2">
          {estimate && <dl className="max-w-xl space-y-2 rounded-lg bg-slate-50 p-4">
            {estimateRows.map(([label, amount], index) => <div className={`flex justify-between gap-3 text-sm ${index === estimateRows.length - 1 ? "border-t pt-2 font-bold" : ""}`} key={label}><dt>{label}</dt><dd>{rupees(amount)}</dd></div>)}
          </dl>}
          {notice && <p className="text-sm text-green-800">{notice}</p>}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={companies.isError || companies.isPending}>{save.isPending ? "Saving…" : "Save quotation"}</Button>
          <Button type="button" variant="outline" disabled={companies.isError || companies.isPending} onClick={event => {
            if (!event.currentTarget.form?.reportValidity()) return;
            setProblem("");
            setNotice("");
            preview.mutate();
          }}>{preview.isPending ? "Calculating…" : "Calculate estimate"}</Button>
        </div>
      </fieldset>
    </form>

    <div className={panel}>
      <h2 className="text-lg font-semibold">Saved quotations</h2>
      {quotes.data?.some(quote => quote.status === "Approved") && <div className="max-w-xs"><Field label="Service month for invoice draft">
        <DateInput required type="month" aria-label="Quotation invoice service month" value={month} disabled={busy} onValueChange={v => { if (v) setMonth(v); }} />
      </Field></div>}
      <QueryStatus pending={quotes.isPending} error={quotes.error} retry={() => quotes.refetch()} />
      {quotes.data?.map(quote => <article key={quote.id} className="space-y-3 rounded-lg border border-slate-200 p-4">
        <h3 className="font-semibold">{quote.company_name} · {quote.title}</h3>
        <p className="break-all text-xs text-slate-500">{quote.number}</p>
        <p className="text-sm text-slate-600">{quote.status} · Valid until {quote.valid_until}{quote.service_type && ` · ${serviceNames[quote.service_type]}`}</p>
        <ul className="space-y-1 text-sm">{quote.lines.map((line, index) => <li key={index}>{line.description} · {line.quantity} × {rupees(line.rate)} per {line.unit.toLowerCase()}</li>)}</ul>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" disabled={busy} onClick={() => {
            if (confirmDiscard()) {
              loadQuote(quote);
              setNotice("");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }
          }}>Review / edit</Button>
          <a className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold" href={`/api${ROOT}/${quote.id}/download/pdf`} target="_blank" rel="noopener noreferrer"><FileText className="size-4" />Download quotation</a>
          <Button disabled={busy || quote.status !== "Approved" || quote.valid_until < indiaToday()} onClick={() => {
            if (confirmDiscard()) prepare.mutate(quote);
          }}>Prepare invoice draft</Button>
        </div>
      </article>)}
      {quotes.data?.length === 0 && <p className="text-sm text-slate-500">No quotations saved yet.</p>}
    </div>
  </section>;
}
