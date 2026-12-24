import {useQuery,useMutation,useQueryClient} from "@tanstack/react-query";
import {apiGet,apiPost} from "@/lib/api";
import {Button} from "@/components/ui/button";
import {toast} from "sonner";
type Item={id:string;label:string;kind:string;expires:string};
export function RecoveryBin(){
 const qc=useQueryClient();
 const q=useQuery({queryKey:["recovery-bin"],queryFn:()=>apiGet<Item[]>("/admin/system/bin"),gcTime:0});
 const restore=useMutation({mutationFn:(id:string)=>apiPost("/admin/system/bin/restore/"+id,{}),
 onSuccess:()=>{toast.success("Restored. Re-enable attendance access separately if needed.");void qc.invalidateQueries();},
 onError:e=>toast.error(e instanceof Error?e.message:"Unable to restore.")});
 return <details className="rounded-xl border bg-white p-5"><summary className="cursor-pointer font-semibold">Recycle bin · 30 days</summary>
 <p className="my-3 text-sm">Recover enquiries, unused assignments, documents, shortlists, quotations, expenses, invoices and payroll here. Check totals after restoring. Applications use Archived status. Restored assignments require a new attendance PIN.</p>
 {q.isError?<p role="alert">Unable to load removed records.</p>:q.data?.length===0?<p>No records to restore.</p>:q.data?.map(r=><div key={r.id} className="flex flex-wrap justify-between gap-2 border-t py-3">
 <span>{r.label} · {r.kind==="company_requests"?"Enquiry":r.kind} · expires {new Date(r.expires).toLocaleDateString("en-IN")}</span>
 <Button disabled={restore.isPending} onClick={()=>{if(confirm("Restore "+r.label+"?"))restore.mutate(r.id)}}>Restore</Button></div>)}
 </details>
}
