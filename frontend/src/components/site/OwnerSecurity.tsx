import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {apiGet,apiPost} from "@/lib/api";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";

type Setup = {secret:string;codes:string[]};
type State = {enabled:boolean;remaining:number;sessions:{created:string;current:boolean;scope:string}[]};
export default function OwnerSecurity(){
  const url="/admin/system/security";
  const state=useQuery({queryKey:["owner-security"],queryFn:()=>apiGet<State>(url),retry:false});
  const [setup,setSetup]=useState<Setup>();
  const [code,setCode]=useState("");
  const [replacement,setReplacement]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  async function change(action:string){
    setBusy(true);
    setMessage("");
    try{
      if(action==="begin")setSetup(await apiPost<Setup>(url+"/begin",{}));
      else if(action==="rotate"){
        setReplacement((await apiPost<{codes:string[]}>(url+"/rotate",{code})).codes);
        setCode("");
        await state.refetch();
      }
      else{
        await apiPost(url+"/"+action,{code});
        setSetup(undefined);
        setCode("");
        setMessage(action==="confirm"?"Two-factor sign-in enabled. Use a fresh code at the next sign-in.":"Other owner sessions signed out.");
        await state.refetch();
      }
    }catch(error){setMessage(error instanceof Error?error.message:"Unable to update security.");}
    finally{setBusy(false);}
  }
  const data=state.data;
  return <section className="space-y-3 rounded-xl border bg-white p-5 text-sm">
    <h3 className="text-lg font-semibold">Owner sign-in</h3>
    <p>Dashboard sessions lock after 45 minutes without requests. Sign in again before changing security if more than 10 minutes have passed.</p>
    {state.isError && <p>Unable to load security settings.</p>}
    {data && <>
      {data.enabled?<p>Authenticator enabled · {data.remaining} recovery codes left</p>:!setup &&
        <Button disabled={busy} onClick={()=>change("begin")}>Set up two-factor sign-in</Button>}
      {data.enabled && !replacement.length && <details>
        <summary className="cursor-pointer">Replace recovery codes</summary>
        <p>All existing recovery codes will stop working. Use a fresh code from your authenticator.</p>
        <Input aria-label="Fresh authenticator code" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)}/>
        <Button disabled={busy||!/^\d{6}$/.test(code)} onClick={()=>{if(window.confirm("Invalidate all previous recovery codes now?")) void change("rotate");}}>Replace all codes</Button>
      </details>}
      {replacement.length>0 && <div><p>Save these new single-use codes offline now.</p>
        {replacement.map(c=><code key={c} className="block">{c}</code>)}
        <Button onClick={()=>setReplacement([])}>Saved · hide codes</Button></div>}
      {setup && <div className="space-y-3">
        <p>In your authenticator, add BWS using this time-based setup key. Keep it private.</p>
        <code className="break-all">{setup.secret}</code>
        <p>Save these single-use recovery codes offline before confirming. Each works with your PIN in place of a six-digit code. This will sign out other owner sessions.</p>
        <div className="grid gap-1 md:grid-cols-2">{setup.codes.map(c=><code key={c}>{c}</code>)}</div>
        <Input aria-label="Six-digit confirmation code" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)} placeholder="Six-digit confirmation code"/>
        <Button disabled={busy||!/^\d{6}$/.test(code)} onClick={()=>change("confirm")}>I saved my codes · Enable</Button>
        <Button variant="outline" disabled={busy} onClick={()=>setSetup(undefined)}>Cancel</Button>
      </div>}
      <h4 className="font-semibold">Owner sessions</h4>
      {data.sessions.map((s,i)=><p key={i}>{s.current?"This browser":s.scope==="attendance"?"Attendance":"Dashboard"} · {new Date(s.created).toLocaleString("en-IN")}</p>)}
      <Button variant="outline" disabled={busy} onClick={()=>change("revoke")}>Sign out other owner sessions</Button>
    </>}
    <p role="status">{message}</p>
  </section>;
}
