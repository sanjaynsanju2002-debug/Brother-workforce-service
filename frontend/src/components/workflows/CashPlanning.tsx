import { age, bands, total } from "./ageing";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarClock, WalletCards } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DateInput } from "@/components/ui/date-input";
import { Field, Heading, Problem, QueryStatus } from "@/components/operations/Common";
import { apiGet, apiPut } from "@/lib/api";
import { operationError, selectClass } from "@/lib/operations";
import { indiaToday, rupees } from "@/lib/finance";
import { usePending } from "./BusinessWorkflows";
const ROOT = "/admin/cash-planning";
const box = "rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
const plusDays = (day: string, n: number) => { const date = new Date(day + "T12:00:00Z"); date.setUTCDate(date.getUTCDate() + n); return date.toISOString().slice(0, 10); };
type Source = { source: "Invoice" | "Payroll" | "Expense"; id: string; label: string; direction: "In" | "Out"; amount: string; due_date: string | null };
type CashEvent = { id: string; title: string; expected_date: string; direction: "In" | "Out"; source: "Manual" | Source["source"]; source_id: string | null; amount: string | null; notes: string; status: "Open" | "Cancelled"; revision: number | null; effective_amount?: string; source_available?: boolean };
type Scenario = { start_date: string; end_date: string; opening_cash: string; notes: string; revision: number };
type CashData = { today: string; scenario: Scenario | null; sources: Source[]; events: CashEvent[]; needs_rebase: boolean; overdue: CashEvent[]; unscheduled_sources: number; forecast: { days: { date: string; in: string; out: string; balance: string }[]; closing_cash: string; minimum_cash: string; shortfall_date: string | null } | null };
const blankEvent = (): CashEvent => ({ id: crypto.randomUUID(), title: "", expected_date: indiaToday(), direction: "Out", source: "Manual", source_id: null, amount: "", notes: "", status: "Open", revision: null });
export default function CashPlanning({ onPendingChange }: { onPendingChange?: (s: { dirty: boolean; busy: boolean }) => void }) {
  const query = useQuery({ queryKey: ["cash-planning"], queryFn: () => apiGet<CashData>(ROOT) });
  const [date, setDate] = useState(indiaToday()); const [end, setEnd] = useState(plusDays(indiaToday(), 30));
  const [opening, setOpening] = useState(""); const [basis, setBasis] = useState(""); const [baselineDirty, setBaselineDirty] = useState(false);
  const [event, setEvent] = useState(blankEvent); const [eventDirty, setEventDirty] = useState(false); const [problem, setProblem] = useState("");
  const [reminder, setReminder] = useState(""); const [copyStatus, setCopyStatus] = useState(""); const loaded = useRef(false);
  useEffect(() => {
    if (!query.data || loaded.current) return;
    loaded.current = true; const saved = query.data.scenario;
    setDate(query.data.today);
    if (saved?.start_date === query.data.today) { setEnd(saved.end_date); setOpening(saved.opening_cash); setBasis(saved.notes); }
    else setEnd(plusDays(query.data.today, 30));
  }, [query.data]);
  const baseline = useMutation({ mutationFn: () => apiPut(ROOT + "/scenario", { start_date: date, end_date: end, opening_cash: opening, notes: basis, revision: query.data?.scenario?.revision ?? null }), onSuccess: () => { setBaselineDirty(false); setProblem(""); void query.refetch(); }, onError: e => setProblem(operationError(e)) });
  const save = useMutation({ mutationFn: () => { const { id, title, expected_date, direction, source, source_id, amount, notes, status, revision } = event; return apiPut(`${ROOT}/events/${id}`, { title, expected_date, direction, source, source_id, amount: source === "Manual" ? amount : null, notes, status, revision }); }, onSuccess: () => { setEvent(blankEvent()); setEventDirty(false); setProblem(""); void query.refetch(); }, onError: e => setProblem(operationError(e)) });
  const draft = useMutation({ mutationFn: (invoiceId: string) => apiGet<{ text: string }>(`${ROOT}/reminder-draft/${invoiceId}`), onSuccess: value => { setReminder(value.text); setCopyStatus(""); setProblem(""); }, onError: e => setProblem(operationError(e)) });
  const busy = baseline.isPending || save.isPending || draft.isPending;
  usePending(baselineDirty || eventDirty, busy, onPendingChange);
  const editEvent = (change: Partial<CashEvent>) => { setEvent(old => ({ ...old, ...change })); setEventDirty(true); };
  const chooseSource = (value: string) => {
    const source = query.data?.sources.find(s => `${s.source}:${s.id}` === value);
    editEvent(source ? { source: source.source, source_id: source.id, direction: source.direction, amount: null, title: source.label.slice(0, 150) } : { source: "Manual", source_id: null, amount: "" });
  };
  const editSaved = (record: CashEvent) => { if (!eventDirty || window.confirm("Discard unsaved planned-entry edits?")) { setEvent(record); setEventDirty(false); setProblem(""); } };
  const schedule = (source: Source) => {
    if (eventDirty && !window.confirm("Discard unsaved planned-entry edits?")) return;
    const existing = query.data?.events.find(e => e.source === source.source && e.source_id === source.id);
    setEvent(existing ?? { ...blankEvent(), title: source.label.slice(0, 150), source: source.source, source_id: source.id, direction: source.direction, amount: null }); setEventDirty(!existing); setProblem("");
  };
  return <section className="space-y-5" data-testid="cash-planning-panel"><Heading title="Cash planning" text="Plan expected receipts and spending using dates you choose. Forecasts are assumptions, kept separate from recorded transactions."><WalletCards className="size-7 text-orange-700" /></Heading><Problem text={problem} /><QueryStatus pending={query.isPending} error={query.error} retry={() => query.refetch()} />
    {query.data && !query.isError && <Balances data={query.data} schedule={schedule} />}
    <form className={`${box} space-y-4`} onSubmit={e => { e.preventDefault(); baseline.mutate(); }}><h2 className="text-lg font-semibold">Opening available cash and horizon</h2><p className="text-sm text-slate-600">Enter available cash as of the start of today, before the remaining planned items below. Rebase it each day using actual balances. The website does not infer this from profit or unpaid invoices.</p>
      <fieldset disabled={busy || query.isPending || query.isError} className="grid gap-4 sm:grid-cols-3"><Field label="Opening balance date"><Input aria-label="Cash opening date" type="date" value={date} readOnly /></Field><Field label="Forecast through"><DateInput required aria-label="Cash forecast end" value={end} min={date} max={plusDays(date, 180)} onValueChange={v => { setEnd(v); setBaselineDirty(true); }} /></Field><Field label="Opening available cash (₹)"><Input required type="number" step="0.01" aria-label="Cash opening amount" value={opening} onChange={e => { setOpening(e.target.value); setBaselineDirty(true); }} placeholder="Enter the verified balance" /></Field><div className="sm:col-span-3"><Field label="Balance basis / assumptions"><Textarea required minLength={5} maxLength={1000} aria-label="Cash opening basis" value={basis} onChange={e => { setBasis(e.target.value); setBaselineDirty(true); }} placeholder="Which balances did you check, and when?" /></Field></div><div className="flex flex-wrap gap-3 sm:col-span-3"><Button type="submit" disabled={date !== query.data?.today}>{baseline.isPending ? "Saving…" : "Save forecast assumptions"}</Button><Button type="button" variant="outline" onClick={() => { if (!baselineDirty || window.confirm("Discard the current opening-cash edits and rebase to today?")) { setDate(query.data!.today); setOpening(""); setBasis(""); setEnd(plusDays(query.data!.today, 30)); setBaselineDirty(true); } }}>Rebase to today</Button><Button type="button" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh balances</Button></div></fieldset>
    </form>
    {query.data && !query.isError && <><div className={`${box} space-y-3`}><h2 className="text-lg font-semibold">Saved forecast</h2>{query.data.needs_rebase && <p role="status" className="rounded-lg bg-orange-50 p-3 text-sm text-orange-900">The saved opening cash is from an earlier date. Enter today’s actual opening balance to show a current forecast.</p>}{!query.data.scenario && <p className="text-sm text-slate-500">Save an opening available cash balance before generating the forecast.</p>}{baselineDirty && <p className="text-sm text-orange-900">You have unsaved opening-cash assumptions. The figures below use the saved assumptions.</p>}
      <p className="text-sm text-slate-600">{query.data.unscheduled_sources} unpaid source balances are not scheduled within this horizon. {query.data.overdue.length} open planned entries have an earlier date and are excluded; review and reschedule them. A settled linked balance contributes zero.</p>
      {query.data.forecast && <><div className="grid gap-3 sm:grid-cols-3">{[["Projected closing cash", query.data.forecast.closing_cash], ["Lowest projected cash", query.data.forecast.minimum_cash]].map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-4"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-xl font-semibold">{rupees(value)}</p></div>)}<div className={`rounded-lg p-4 ${query.data.forecast.shortfall_date ? "bg-red-50 text-red-800" : "bg-slate-50"}`}><p className="text-sm">First projected shortfall</p><p className="mt-2 text-lg font-semibold">{query.data.forecast.shortfall_date ?? "None in the scheduled plan"}</p></div></div><details className="rounded-lg border border-slate-200 p-3"><summary className="cursor-pointer font-semibold">Review daily cash movements</summary><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm"><thead><tr>{["Date", "Expected in", "Planned out", "Projected cash"].map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{query.data.forecast.days.map(d => <tr key={d.date} className="border-t border-slate-200"><th className="p-2 font-normal">{d.date}</th><td className="p-2">{rupees(d.in)}</td><td className="p-2">{rupees(d.out)}</td><td className={`p-2 ${Number(d.balance) < 0 ? "font-semibold text-red-700" : ""}`}>{rupees(d.balance)}</td></tr>)}</tbody></table></div></details></>}
      <p className="text-sm text-slate-500">Only scheduled, open items enter this projection. It is not a bank reconciliation or a guarantee of payment. Saving a plan never records a receipt, expense or salary payment.</p>
    </div>
    <form className={`${box} space-y-4`} onSubmit={e => { e.preventDefault(); save.mutate(); }}><div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">{event.revision ? "Edit planned entry" : "Add planned entry"}</h2><Button type="button" disabled={busy} variant="outline" onClick={() => { if (!eventDirty || window.confirm("Discard unsaved planned-entry edits?")) { setEvent(blankEvent()); setEventDirty(false); setProblem(""); } }}>New entry</Button></div>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2"><Field label="Source"><select aria-label="Cash event source" className={selectClass} disabled={event.revision !== null} value={event.source === "Manual" ? "Manual" : `${event.source}:${event.source_id}`} onChange={e => chooseSource(e.target.value)}><option value="Manual">Manual planning assumption</option>{query.data.sources.map(s => <option key={`${s.source}:${s.id}`} value={`${s.source}:${s.id}`}>{s.source} · {s.label} · {rupees(s.amount)}</option>)}{event.source !== "Manual" && !query.data.sources.some(s => s.source === event.source && s.id === event.source_id) && <option value={`${event.source}:${event.source_id}`}>{event.title} · no current eligible unpaid balance</option>}</select></Field><Field label="Title"><Input required maxLength={150} aria-label="Cash event title" value={event.title} onChange={e => editEvent({ title: e.target.value })} /></Field><Field label="Expected date"><DateInput required aria-label="Cash event date" value={event.expected_date} onValueChange={v => editEvent({ expected_date: v })} /></Field><Field label="Direction"><select aria-label="Cash event direction" className={selectClass} disabled={event.source !== "Manual"} value={event.direction} onChange={e => editEvent({ direction: e.target.value as "In" | "Out" })}><option value="In">Expected receipt</option><option value="Out">Planned spending</option></select></Field>
        {event.source === "Manual" ? <Field label="Planned amount (₹)"><Input required type="number" min="0.01" max="1000000000" step="0.01" aria-label="Cash event amount" value={event.amount ?? ""} onChange={e => editEvent({ amount: e.target.value })} /></Field> : <p className="text-sm text-slate-600">The current unpaid balance supplies this entry’s amount and updates when payments are recorded. Only one planning entry is allowed per linked source.</p>}
        <Field label="Forecast status"><select aria-label="Cash event status" className={selectClass} value={event.status} onChange={e => editEvent({ status: e.target.value as CashEvent["status"] })}><option value="Open">Open · included when scheduled</option><option value="Cancelled">Cancelled · excluded from forecast</option></select></Field><div className="sm:col-span-2"><Field label="Planning notes"><Textarea maxLength={1000} aria-label="Cash event notes" value={event.notes} onChange={e => editEvent({ notes: e.target.value })} /></Field></div><div><Button type="submit">{save.isPending ? "Saving…" : "Save planned entry"}</Button></div>
      </fieldset>
    </form>
    <div className={`${box} space-y-3`}><h2 className="text-lg font-semibold">Planned entries</h2>{query.data.events.map(e => <article key={e.id} className="space-y-2 rounded-lg border border-slate-200 p-3"><h3 className="font-semibold">{e.title}</h3><p className="text-sm">{e.expected_date} · {e.direction === "In" ? "Expected in" : "Planned out"} {rupees(e.effective_amount ?? "0")} · {e.status} · {e.source}</p>{e.status === "Open" && e.expected_date < query.data!.today && <p className="text-sm text-orange-900">Earlier than today; reschedule or cancel this entry.</p>}<p className="whitespace-pre-wrap text-sm text-slate-600">{e.notes}</p><Button disabled={busy} variant="outline" onClick={() => editSaved(e)}>Review / edit plan</Button></article>)}{!query.data.events.length && <p className="text-sm text-slate-500">No planned entries yet.</p>}</div>
    <details className={`${box} space-y-3`}><summary className="cursor-pointer text-lg font-semibold">Unpaid records available to schedule</summary><p className="mt-3 text-sm text-slate-600">These are current balances, not promises about payment dates. Payroll-generated expenses are excluded to avoid counting wages twice.</p>{query.data.sources.map(s => <article key={`${s.source}:${s.id}`} className="mt-3 rounded-lg border border-slate-200 p-3"><p className="font-semibold">{s.label}</p><p className="mt-1 text-sm">{s.source} · {rupees(s.amount)}{s.due_date ? ` · Due ${s.due_date}` : " · Choose an expected date"}</p><div className="mt-3 flex flex-wrap gap-3"><Button disabled={busy} variant="outline" onClick={() => schedule(s)}><CalendarClock className="size-4" />Schedule / edit plan</Button>{s.source === "Invoice" && <Button disabled={busy} variant="outline" onClick={() => draft.mutate(s.id)}>Prepare payment reminder</Button>}</div></article>)}</details>
    {reminder && <div className={`${box} space-y-3`}><h2 className="text-lg font-semibold">Payment reminder draft</h2><p className="text-sm text-slate-600">Review the wording and current balance before sending it through your usual channel. Nothing has been sent.</p><Textarea aria-label="Payment reminder draft" value={reminder} onChange={e => setReminder(e.target.value)} rows={8} /><Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(reminder); setCopyStatus("Draft copied. Nothing sent."); } catch { setCopyStatus("Copy is unavailable; select and copy the draft manually."); } }}>Copy draft</Button><p role="status" className="text-sm text-slate-500">{copyStatus}</p></div>}
    </>}
  </section>;
}

function Balances({data,schedule}:{data:CashData;schedule:(s:Source)=>void}){
  const invoices=data.sources.filter(s=>s.source==="Invoice");
  const salaries=data.sources.filter(s=>s.source==="Payroll");
  const expenses=data.sources.filter(s=>s.source==="Expense");
  return <section className={box}>
    <h2 className="text-lg font-semibold">Open balances · {data.today}</h2>
    <p className="mt-1 text-sm text-slate-600">All service months. Unpaid invoices are potential receipts. Only scheduled amounts enter the forecast.</p>
    <div className="my-4 grid gap-3 sm:grid-cols-3">
      {([["Invoices outstanding",invoices],["Agency salaries due",salaries],["Tracked expenses due",expenses]] as const).map(([label,rows])=>
        <div className="rounded-lg bg-slate-50 p-3" key={label}><p className="text-xs text-slate-600">{label}</p><strong>{rupees(total(rows))}</strong></div>)}
    </div>
    <h3 className="font-semibold">Invoice ageing by due date</h3>
    {bands.map((band,i)=>{
      const rows=invoices.filter(s=>age(data.today,s.due_date)===i).sort((a,b)=>(a.due_date||"").localeCompare(b.due_date||""));
      return <details key={band} className="border-b py-3 text-sm">
        <summary className="cursor-pointer">{band} ({rows.length}) <strong className="float-right">{rupees(total(rows))}</strong></summary>
        {rows.map(row=><div key={row.id} className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span>{row.label} · {row.due_date || "Due date missing"} · {rupees(row.amount)}</span>
          <Button variant="outline" type="button" onClick={()=>schedule(row)}>Plan receipt</Button>
        </div>)}
      </details>;
    })}
    {!!salaries.length && <details className="mt-4 text-sm"><summary className="cursor-pointer font-semibold">Salary balances by register</summary>
      {salaries.map(s=><div key={s.id} className="mt-3 flex flex-wrap justify-between gap-2"><span>{s.label} · {rupees(s.amount)}</span><Button variant="outline" onClick={()=>schedule(s)}>Plan salary payment</Button></div>)}
    </details>}
  </section>;
}
