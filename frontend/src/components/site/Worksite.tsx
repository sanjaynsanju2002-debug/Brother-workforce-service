import {useState} from "react";
import {apiPut} from "@/lib/api";
import {Button} from "@/components/ui/button";
import {toast} from "sonner";
export function Worksite({companies}:{companies:{id:string;name:string}[]}){
 const [company,select]=useState("");
 const [busy,setBusy]=useState(false);
 async function update(data:FormData|null){
   if(!company||!confirm((data?"Set":"Disable")+" the optional worksite check for "+companies.find(c=>c.id===company)?.name+"?"))return;
   setBusy(true);
   try{
     await apiPut("/admin/system/worksite/"+encodeURIComponent(company),data?{latitude:Number(data.get("lat")),longitude:Number(data.get("lng")),radius:Number(data.get("radius"))}:null);
     toast.success("Worksite updated");
   }catch{toast.error("Could not update worksite");}finally{setBusy(false);}
 }
 return <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Optional attendance location check</summary>
 <p className="my-3 text-sm">Only configure a shared worksite with an approved location policy. Employees choose whether to check. Their location stays on their device and never affects pay.</p>
 <form key={company} onSubmit={e=>{e.preventDefault();void update(new FormData(e.currentTarget))}} className="flex flex-wrap gap-3">
 <select className="max-w-full border p-2" required aria-label="Worksite company" value={company} onChange={e=>select(e.target.value)}><option value="">Choose company</option>{companies.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
 <Button type="button" variant="outline" disabled={!company||busy} onClick={e=>{
   const form=e.currentTarget.form;
   if(!form||!navigator.geolocation)return toast.error("Location unavailable. Enter coordinates manually.");
   setBusy(true);
   navigator.geolocation.getCurrentPosition(({coords})=>{
     setBusy(false);
     if(!form.isConnected)return;
     if(coords.accuracy>50)return toast.error("Accuracy exceeds 50 m. Enter verified coordinates instead.");
     (form.elements.namedItem("lat") as HTMLInputElement).value=coords.latitude.toFixed(6);
     (form.elements.namedItem("lng") as HTMLInputElement).value=coords.longitude.toFixed(6);
     toast.success("Position filled. Verify coordinates and radius before saving.");
   },()=>{setBusy(false);toast.error("Enter coordinates manually.")},{enableHighAccuracy:true,timeout:12000});
 }}>Use my position at the site</Button>
 <input className="border p-2" name="lat" type="number" step="any" min="-90" max="90" placeholder="Latitude" aria-label="Latitude" required/>
 <input className="border p-2" name="lng" type="number" step="any" min="-180" max="180" placeholder="Longitude" aria-label="Longitude" required/>
 <input className="border p-2" name="radius" type="number" min="50" max="5000" placeholder="Radius in metres" aria-label="Radius in metres" required/>
 <Button disabled={busy}>Save site</Button><Button disabled={!company||busy} variant="outline" type="button" onClick={()=>void update(null)}>Disable check</Button></form></details>;
}
