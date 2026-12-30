"use client";
import {useRef,useState} from "react";
import {formatCurrency} from "@/utils/format";

export type InactivePlan={
  unitPrice?:number|null;restoredQuantity:number;chargeAmount:number;
  sources:{reviewId:string;reason:string;lotWithdrawalVersion?:number;resolutions:{
    action:string;quantity:number;notes:string;additionalComments?:string;financialDisposition:string;
    responsibleUser?:string;responsibleUserName?:string;financialAmount?:number;financialNotes?:string;
  }[]}[];
};
const dispositionLabels:Record<string,string>={notApplicable:"No charge",charge:"Employee charge",writeOff:"Company write-off",other:"Other accounting action"};
export function InactiveResolutionSummary({plan,quantity}:{plan:InactivePlan;quantity:number}){
  const groups=new Map<string,InactivePlan["sources"][number]["resolutions"][number]>();
  for(const source of plan.sources??[])for(const r of source.resolutions){
    const key=JSON.stringify([source.reason,r.action,r.financialDisposition,r.responsibleUser,r.additionalComments,r.financialNotes]);
    const prev=groups.get(key);
    groups.set(key,{...r,quantity:(prev?.quantity??0)+r.quantity,financialAmount:(prev?.financialAmount??0)+(r.financialAmount??0)});
  }
  return <div className="space-y-2">
    <div className="grid grid-cols-3 gap-2 rounded-xl bg-gray-50 p-2 text-xs"><div>Inactive reduction<b className="block text-lg">{quantity}</b></div><div>Restore<b className="block text-lg text-green-700">{plan.restoredQuantity}</b></div><div>Confirmed loss<b className="block text-lg">{quantity-plan.restoredQuantity}</b></div></div>
    {Array.from(groups.entries()).map(([key,r])=><div key={key} className="rounded-xl bg-gray-50 p-3 text-sm"><div className="flex justify-between gap-2"><b>{r.notes}</b><b>{r.quantity} units</b></div><p className="text-xs">{dispositionLabels[r.financialDisposition]??r.financialDisposition}</p>{r.financialDisposition==="charge"&&<p className="text-xs font-semibold">{r.responsibleUserName} · {formatCurrency(r.financialAmount)} ({formatCurrency(plan.unitPrice)} / unit)</p>}{r.additionalComments&&<p className="mt-1 whitespace-pre-wrap break-words text-xs">Comments: {r.additionalComments}</p>}{r.financialNotes&&<p className="text-xs whitespace-pre-wrap break-words">Accounting notes: {r.financialNotes}</p>}</div>)}
    {plan.chargeAmount>0&&<p className="font-bold">Proposed deduction: {formatCurrency(plan.chargeAmount)}</p>}
  </div>;
}
export default function InactiveReconciliationApproval({requestId,plan,quantity,onSuccess}:{requestId:string;plan:InactivePlan;quantity:number;onSuccess:()=>void}){
  const [decision,setDecision]=useState(""),[notes,setNotes]=useState(""),[verified,setVerified]=useState(false),[chargeAuthorized,setChargeAuthorized]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const lock=useRef(false),approve=decision==="approved",charged=plan.chargeAmount>0;
  const valid=decision==="rejected"||approve&&verified&&(!charged||chargeAuthorized);
  async function submit(){
    if(!valid||lock.current)return;
    if(!window.confirm(approve?"Approve this reconciliation and apply its inventory and accounting changes?":"Reject this request without making inventory or payroll changes?"))return;
    lock.current=true;setBusy(true);setError("");
    try{
      const response=await fetch(`/api/inventory-adjustments/${requestId}/approve`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({decision,notes,verified,employeeChargeAuthorized:chargeAuthorized})});
      const result=await response.json();if(!response.ok)throw Error(result.error||"Unable to review request");onSuccess();
    }catch(e){setError(e instanceof Error?e.message:"Approval failed");setVerified(false);setChargeAuthorized(false);}
    finally{lock.current=false;setBusy(false);}
  }
  return <section className="space-y-3 rounded-2xl bg-white p-3">
    <h3 className="text-lg font-bold">Management review · Inactive reconciliation</h3>
    <InactiveResolutionSummary plan={plan} quantity={quantity}/>
    <label className="block text-sm font-bold">Decision<div className="rounded-xl bg-(--secondary) p-2.5"><select className="w-full h-full" disabled={busy} value={decision} onChange={e=>{setDecision(e.target.value);setVerified(false);setChargeAuthorized(false);}}><option value="">Choose decision</option><option value="approved">Approve all</option><option value="rejected">Reject all</option></select></div></label>
    <label className="block text-sm font-bold">Decision reason (optional)<textarea className="w-full rounded-xl bg-(--secondary) p-2.5" disabled={busy} rows={2} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
    {approve&&<><p className="rounded-xl bg-blue-50 p-2 text-xs text-blue-900">Stock and original lot provenance are rechecked at approval. Legacy quantities already represented in lots are never added twice.</p>
      <label className="flex gap-2 text-sm"><input type="checkbox" checked={verified} disabled={busy} onChange={e=>setVerified(e.target.checked)}/>I verified the physical quantities and proposed resolutions.</label>
      {charged&&<label className="flex gap-2 rounded-xl bg-amber-50 p-2 text-sm"><input type="checkbox" checked={chargeAuthorized} disabled={busy} onChange={e=>setChargeAuthorized(e.target.checked)}/>I confirm the employee charges are authorized and may be lawfully included in payroll, including applicable wage and overtime limits.</label>}
    </>}
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-2 text-sm text-red-800">{error}</p>}
    <button type="button" disabled={!valid||busy} className={`w-full rounded-xl p-3 font-bold text-white disabled:opacity-40 ${decision==="rejected"?"bg-red-700":"bg-blue-700"}`} onClick={()=>void submit()}>{busy?"Saving…":decision==="rejected"?"Reject request":approve?"Approve request":"Finalize review"}</button>
  </section>;
}
