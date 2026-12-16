import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Bell, CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OPS } from "@/lib/operations";

type Api = Pick<typeof import("@/lib/api"), "apiGet" | "apiPut">;
const shifts = ["General", "Morning", "Afternoon", "Night"] as const;
type Shift = typeof shifts[number];
type Config = {shifts: Record<Shift,{start:string;end:string}>,workdays:number[],holidays:string[],first_after_minutes:number,second_before_minutes:number,allow_self_select:boolean};
type Row = {assignment_id:string;full_name:string;employee_id?:string;default_shift:string;duty:string;status:string;access_enabled:boolean};
const indiaDate = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
export default function ShiftReminders({companyId, api, formatError}:{companyId:string;api:Api;formatError:(e:unknown)=>string}) {
  const root = `${OPS}/attendance/access/schedule`;
  const company = `company_id=${encodeURIComponent(companyId)}`;
  const [day,setDay] = useState(indiaDate);
  const [end,setEnd] = useState(indiaDate);
  const [duty,setDuty] = useState("Morning");
  const [selected,setSelected] = useState<string[]>([]);
  const [config,setConfig] = useState<Config|null>(null);
  const [holiday,setHoliday] = useState("");
  const [filter,setFilter] = useState("");
  const configQuery = useQuery({queryKey:["shift-config",companyId],queryFn:()=>api.apiGet<{configured:boolean;config:Config}>(`${root}/config?${company}`)});
  const roster = useQuery({queryKey:["shift-roster",companyId,day],queryFn:()=>api.apiGet<Row[]>(`${root}/roster?${company}&attendance_date=${day}`),enabled:!!day});
  useEffect(()=>{setConfig(configQuery.data?.config ?? null);setSelected([]);},[companyId,configQuery.data]);
  useEffect(()=>setSelected([]),[companyId,day]);
  const save = useMutation({mutationFn:()=>api.apiPut(`${root}/config?${company}`,config!),onSuccess:async()=>{toast.success("Company shift timings saved");await configQuery.refetch();await roster.refetch();},onError:e=>toast.error(formatError(e))});
  const bulk = useMutation({mutationFn:()=>api.apiPut<{updated:number}>(`${root}/bulk?${company}`,{assignment_ids:selected,start_date:day,end_date:end,duty}),onSuccess:async r=>{toast.success(`${r.updated} scheduled employee-days updated`);await roster.refetch();},onError:e=>toast.error(formatError(e))});
  const remind = useMutation({mutationFn:()=>api.apiPut<{queued:number}>(`${root}/remind?${company}`,{assignment_ids:selected}),onSuccess:r=>toast.success(`${r.queued} pending reminders queued for the next app sync`),onError:e=>toast.error(formatError(e))});
  const busy = save.isPending||bulk.isPending||remind.isPending;
  const rows = roster.data??[], visible=rows.filter(r=>`${r.full_name} ${r.employee_id??""} ${r.duty} ${r.status}`.toLowerCase().includes(filter.toLowerCase()));
  const working=rows.filter(r=>shifts.includes(r.duty as Shift));
  const control="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm";
  if(configQuery.isError) return <div role="alert" className="p-4 text-red-700">{formatError(configQuery.error)} <Button variant="outline" onClick={()=>void configQuery.refetch()}>Retry</Button></div>;
  if(!config) return <p className="p-4 text-sm">Loading shift schedules…</p>;
  return <section className="my-4 space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><CalendarClock className="h-5 w-5 text-orange-600"/> Shift schedules &amp; reminders</h2><p className="mt-1 text-sm text-slate-500">All timings use India time. Enable company timings first; the Android app checks for pending reminders in the background. Delivery may be delayed by the phone.</p></div>
    {!configQuery.data?.configured && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Not enabled for this company. Review the sample shift timings and working days before saving.</p>}
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{shifts.map(s=><div key={s} className="rounded-lg border p-3"><p className="font-medium">{s}</p><label className="mt-2 block text-xs">Start<Input type="time" value={config.shifts[s].start} onChange={e=>setConfig({...config,shifts:{...config.shifts,[s]:{...config.shifts[s],start:e.target.value}}})}/></label><label className="mt-2 block text-xs">End<Input type="time" value={config.shifts[s].end} onChange={e=>setConfig({...config,shifts:{...config.shifts,[s]:{...config.shifts[s],end:e.target.value}}})}/></label></div>)}</div>
    <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">First reminder (minutes after shift start)<Input type="number" min={0} max={180} value={config.first_after_minutes} onChange={e=>setConfig({...config,first_after_minutes:Number(e.target.value)})}/></label><label className="text-sm">Second reminder (minutes before shift end)<Input type="number" min={0} max={180} value={config.second_before_minutes} onChange={e=>setConfig({...config,second_before_minutes:Number(e.target.value)})}/></label></div>
    <div><p className="mb-2 text-sm font-medium">Default working days</p><div className="flex flex-wrap gap-3">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((name,i)=><label key={name} className="flex gap-1 text-sm"><input type="checkbox" checked={config.workdays.includes(i)} onChange={e=>setConfig({...config,workdays:e.target.checked?[...config.workdays,i]:config.workdays.filter(d=>d!==i)})}/>{name}</label>)}</div></div>
    <div className="space-y-2"><p className="text-sm font-medium">Company holidays</p><div className="flex gap-2"><Input type="date" value={holiday} onChange={e=>setHoliday(e.target.value)} aria-label="Holiday date"/><Button variant="outline" disabled={!holiday||config.holidays.includes(holiday)} onClick={()=>{setConfig({...config,holidays:[...config.holidays,holiday].sort()});setHoliday("")}}>Add</Button></div><div className="flex flex-wrap gap-2">{config.holidays.map(h=><Button key={h} variant="outline" size="sm" onClick={()=>setConfig({...config,holidays:config.holidays.filter(x=>x!==h)})}>{h} ×</Button>)}</div></div>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={config.allow_self_select} onChange={e=>setConfig({...config,allow_self_select:e.target.checked})}/> Allow employees to choose their actual shift before marking attendance (manager-assigned rosters and leave/off days remain locked)</label>
    <Button type="button" disabled={busy} onClick={()=>save.mutate()} className="bg-orange-600 text-white">Save company timings</Button>
    <div className="border-t pt-4"><h3 className="font-semibold">Assign shifts &amp; monitor attendance</h3><p className="mt-1 text-sm text-slate-500">Select employees and a date range (up to 7 days), then assign a shift, leave, off day or restore their default. Pending never means absent.</p></div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><label className="text-sm">From/date shown<Input type="date" value={day} onChange={e=>{setDay(e.target.value);setEnd(e.target.value)}}/></label><label className="text-sm">Through<Input type="date" min={day} value={end} onChange={e=>setEnd(e.target.value)}/></label><label className="text-sm">Assignment<select className={control} value={duty} onChange={e=>setDuty(e.target.value)}>{[...shifts,"Off","Leave","Default"].map(s=><option key={s}>{s}</option>)}</select></label><div className="flex items-end"><Button disabled={busy||!selected.length||!configQuery.data?.configured||!day||!end} onClick={()=>bulk.mutate()}>Assign selected</Button></div></div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{[["Scheduled",working.length],["Present",working.filter(r=>r.status==="Present").length],["Absent",working.filter(r=>r.status==="Absent").length],["Half-day",working.filter(r=>r.status==="Half-day").length],["Pending",working.filter(r=>r.status==="Unmarked").length]].map(([n,v])=><div key={n} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{n}</p><p className="text-xl font-semibold">{v}</p></div>)}</div>
    <div className="flex flex-wrap items-center gap-2"><Input className="max-w-xs" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Search employee, shift or status"/><Button variant="outline" onClick={()=>setSelected(visible.slice(0,200).map(r=>r.assignment_id))}>Select visible (max 200)</Button><Button variant="ghost" onClick={()=>setSelected([])}>Clear</Button><Button disabled={busy||!selected.length||day!==indiaDate()} variant="outline" onClick={()=>remind.mutate()}><Bell className="mr-1 h-4 w-4"/> Remind selected</Button><span className="text-sm text-slate-500">{selected.length} selected</span></div>
    {roster.isError ? <p role="alert" className="text-red-600">{formatError(roster.error)}</p> : roster.isPending ? <p>Loading employees…</p> : <div className="max-h-[420px] overflow-auto rounded-lg border"><table className="w-full min-w-[540px] text-left text-sm"><thead className="sticky top-0 bg-slate-100"><tr>{["Select","Employee","Default","Scheduled","Attendance"].map(h=><th className="p-3" key={h}>{h}</th>)}</tr></thead><tbody>{visible.map(r=><tr className="border-t" key={r.assignment_id}><td className="p-3"><input aria-label={`Select ${r.full_name}`} type="checkbox" checked={selected.includes(r.assignment_id)} disabled={selected.length>=200&&!selected.includes(r.assignment_id)} onChange={e=>setSelected(e.target.checked?[...selected,r.assignment_id]:selected.filter(a=>a!==r.assignment_id))}/></td><td className="p-3">{r.full_name}<div className="text-xs text-slate-500">{r.employee_id} {r.access_enabled?"":"· App access disabled"}</div></td><td className="p-3">{r.default_shift}</td><td className="p-3">{r.duty}</td><td className="p-3">{r.status==="Unmarked"?(shifts.includes(r.duty as Shift)?"Pending":"—"):r.status}</td></tr>)}</tbody></table>{!visible.length&&<p className="p-4 text-sm text-slate-500">No employees for this date.</p>}</div>}
  </section>;
}
