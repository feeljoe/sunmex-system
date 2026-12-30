"use client";
import {useEffect,useRef,useState} from "react";
import {reviewActions,reviewReasons,resolutionLabels,type ReviewReason} from "@/utils/inventoryReviews/planning";
import {formatCurrency} from "@/utils/format";

const labels:Record<ReviewReason,string>={productNotAvailable:"Not available",productDamaged:"Damaged",productExpired:"Expired"};
const field="w-full rounded-xl bg-white p-2.5 text-sm";
type Line={key:number;action:string;quantity:string;additionalComments:string;financialDisposition:string;responsibleUser:string;financialNotes:string};
type Person={_id:string;firstName?:string;lastName?:string;userRole?:string};
type Data={
  product:{name:string;sku?:string;unitPrice?:number;brand?:{name:string}};
  inventoryLocation:string;pendingRequest?:{number:string};
  inventory:{currentInventory:number;inactiveInventory:number;snapshotAt:string};
  groups:Record<ReviewReason,number>;reviewSnapshot:string;
  reviews:{_id:string;quantity:number;remainingQuantity:number;differenceReason:ReviewReason;source?:{number?:string};createdAt:string;lotWithdrawalVersion?:number}[];
  users:Person[];
};
const blank=(key:number,quantity:string):Line=>({key,action:"",quantity,additionalComments:"",financialDisposition:"notApplicable",responsibleUser:"",financialNotes:""});
const whole=(v:string)=>/^\d+$/.test(v)&&Number.isSafeInteger(Number(v));
const amount=(v:string)=>whole(v)?Number(v):0;
const sum=(lines:Line[])=>lines.reduce((n,l)=>n+amount(l.quantity),0);
const person=(u:Person)=>[u.firstName,u.lastName].filter(Boolean).join(" ");
const money=(v:number)=>Math.round((v+Number.EPSILON)*100)/100;

export default function InactiveInventoryReconciliationModal({productId,inventoryLocation,onClose,onSuccess}:{productId:string;inventoryLocation:string;onClose:()=>void;onSuccess:()=>void}){
  const [data,setData]=useState<Data|null>(null),[draft,setDraft]=useState<Partial<Record<ReviewReason,Line[]>>>({});
  const [verified,setVerified]=useState(false),[error,setError]=useState(""),[saving,setSaving]=useState(false);
  const lock=useRef(false),nextKey=useRef(0);
  useEffect(()=>{
    const c=new AbortController(),old=document.body.style.overflow;
    document.body.style.overflow="hidden";
    setData(null);setDraft({});setVerified(false);setError("");
    fetch(`/api/inactive-inventory-reconciliation/${productId}?${new URLSearchParams({inventoryLocation})}`,{signal:c.signal,cache:"no-store"})
      .then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error||"Unable to load reviews");if(!c.signal.aborted)setData(d);})
      .catch(e=>{if(!c.signal.aborted)setError(e.message);});
    return()=>{c.abort();document.body.style.overflow=old;};
  },[productId,inventoryLocation]);
  const change=(reason:ReviewReason,key:number,patch:Partial<Line>)=>{
    setDraft(old=>({...old,[reason]:(old[reason]??[]).map(l=>l.key===key?{...l,...patch}:l)}));setVerified(false);
  };
  const add=(reason:ReviewReason)=>{
    if(!data)return;
    const key=++nextKey.current;
    setDraft(old=>{const lines=old[reason]??[],remaining=Math.max(0,data.groups[reason]-sum(lines));return {...old,[reason]:[...lines,blank(key,remaining?String(remaining):"")]};});
    setVerified(false);
  };
  const remove=(reason:ReviewReason,key:number)=>{setDraft(old=>({...old,[reason]:(old[reason]??[]).filter(l=>l.key!==key)}));setVerified(false);};
  const chosen=reviewReasons.map(reason=>({reason,lines:draft[reason]??[]})).filter(g=>g.lines.length);
  const pending=data?reviewReasons.reduce((n,r)=>n+data.groups[r],0):0;
  const total=chosen.reduce((n,g)=>n+sum(g.lines),0);
  const restored=chosen.reduce((n,g)=>n+sum(g.lines.filter(l=>l.action==="restoreToCurrent")),0);
  const charged=chosen.reduce((n,g)=>n+sum(g.lines.filter(l=>l.financialDisposition==="charge")),0);
  const unitPrice=typeof data?.product.unitPrice==="number"&&Number.isFinite(data.product.unitPrice)?money(data.product.unitPrice):0;
  const valid=!!data&&!data.pendingRequest&&total>0&&pending<=data.inventory.inactiveInventory&&chosen.every(({reason,lines})=>
    lines.length<=20&&sum(lines)<=data.groups[reason]&&lines.every(l=>
      (reviewActions[reason] as readonly string[]).includes(l.action)&&whole(l.quantity)&&Number(l.quantity)>0&&
      ["notApplicable","charge","writeOff","other"].includes(l.financialDisposition)&&
      (!["confirmedDamaged","confirmedExpired"].includes(l.action)||l.financialDisposition!=="notApplicable")&&
      (l.financialDisposition!=="charge"||!!l.responsibleUser&&unitPrice>0)&&
      (l.action!=="restoreToCurrent"||l.financialDisposition==="notApplicable")
    ));
  async function submit(){
    if(!data||!valid||!verified||lock.current)return;
    if(!window.confirm("Submit this reconciliation for management approval? No inventory or payroll will change yet."))return;
    lock.current=true;setSaving(true);setError("");
    try{
      const groups=chosen.map(({reason,lines})=>({reason,resolutions:lines.map(({key,...l})=>({...l,quantity:Number(l.quantity)}))}));
      const res=await fetch(`/api/inactive-inventory-reconciliation/${productId}/resolve`,{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({inventoryLocation,snapshotAt:data.inventory.snapshotAt,reviewSnapshot:data.reviewSnapshot,expectedUnitPrice:unitPrice,verified,groups}),
      });
      const result=await res.json();if(!res.ok)throw Error(result.error||"Request failed");
      onSuccess();
    }catch(e){setError(e instanceof Error?e.message:"Request failed");setVerified(false);}
    finally{lock.current=false;setSaving(false);}
  }
  return <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center sm:p-2">
    <section role="dialog" aria-modal="true" aria-label="Request inactive reconciliation" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-(--secondary) shadow-xl sm:h-[92dvh] sm:max-w-3xl sm:rounded-2xl">
      <header className="flex shrink-0 items-center justify-between bg-(--tertiary) p-3"><h2 className="text-lg font-bold">Inactive reconciliation</h2><button type="button" disabled={saving} onClick={onClose} className="rounded-xl bg-red-500 px-3 py-2 font-bold text-white">×</button></header>
      <main className="min-h-0 flex-1 space-y-3 overflow-auto p-3">
        {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">{error}</p>}
        {!data&&!error&&<p>Loading pending quantities…</p>}
        {data&&<>
          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="text-xs text-gray-500">{data.product.brand?.name} · {data.product.sku} · {inventoryLocation}</p>
            <h3 className="text-lg font-bold">{data.product.name}</h3>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div className="rounded-xl bg-blue-50 p-2">Pending units<b className="block text-2xl text-blue-800">{pending}</b></div>
              <div className="rounded-xl bg-gray-50 p-2">Inactive stock<b className="block text-2xl">{data.inventory.inactiveInventory}</b></div>
              <div className="rounded-xl bg-gray-50 p-2">Current stock<b className="block text-2xl">{data.inventory.currentInventory}</b></div>
            </div>
          </div>
          {data.pendingRequest&&<p className="rounded-xl bg-amber-50 p-3 text-sm">Request {data.pendingRequest.number} is awaiting management approval.</p>}
          {pending>data.inventory.inactiveInventory&&<p className="rounded-xl bg-amber-50 p-3 text-sm">Pending reviews exceed inactive stock. Verify the historical discrepancy first.</p>}
          {!pending&&<p className="rounded-xl bg-white p-3 text-sm">No pending quantities.</p>}
          {reviewReasons.filter(r=>data.groups[r]>0).map(reason=>{
            const lines=draft[reason]??[],assigned=sum(lines),remaining=data.groups[reason]-assigned,source=data.reviews.filter(r=>r.differenceReason===reason);
            return <section key={reason} className="space-y-3 rounded-2xl bg-white p-3 shadow-sm">
              <div className="flex items-center justify-between"><h3 className="font-bold">{labels[reason]}</h3><b className="text-xl">{data.groups[reason]} <span className="text-xs font-normal">units</span></b></div>
              <details><summary className="cursor-pointer text-xs font-semibold text-blue-800">View source invoices ({source.length})</summary><div className="mt-2 max-h-40 space-y-1 overflow-auto">{source.map(r=><p key={r._id} className="rounded-xl bg-gray-50 p-2 text-xs">{r.source?.number??"Historical review"} · {r.remainingQuantity} units {r.lotWithdrawalVersion!==1?"· Legacy":""}</p>)}</div></details>
              <fieldset disabled={saving||!!data.pendingRequest||pending>data.inventory.inactiveInventory} className="space-y-3">
                {lines.map((line,index)=><div key={line.key} className="space-y-3 rounded-xl bg-(--secondary) p-3">
                  <div className="flex justify-between gap-2 text-sm"><b>Resolution {index+1}</b><button type="button" className="font-semibold text-red-700" onClick={()=>remove(reason,line.key)}>Remove</button></div>
                  <div className="grid gap-2 sm:grid-cols-[2fr_1fr]">
                    <label className="text-xs font-semibold">Action<div className={field}><select className="w-full h-full" value={line.action} onChange={e=>{const action=e.target.value;change(reason,line.key,{action,financialDisposition:["confirmedDamaged","confirmedExpired"].includes(action)?"":"notApplicable",responsibleUser:"",financialNotes:""});}}><option value="">Select action</option>{reviewActions[reason].map(a=><option key={a} value={a}>{resolutionLabels[a]}</option>)}</select></div></label>
                    <label className="text-xs font-semibold">Units<input className={field} type="number" min="1" step="1" value={line.quantity} onChange={e=>change(reason,line.key,{quantity:e.target.value})}/></label>
                  </div>
                  {line.action&&<>
                    {line.action==="restoreToCurrent"?<p className="rounded-xl bg-green-50 p-2 text-xs text-green-800">Sellable units are restored to available inventory after approval. Lots are handled automatically.</p>:<>
                      <label className="block text-xs font-semibold">Accounting disposition<div className={field}><select className="w-full h-full" value={line.financialDisposition} onChange={e=>change(reason,line.key,{financialDisposition:e.target.value,responsibleUser:"",financialNotes:""})}>
                        <option value="">Select disposition</option>{!["confirmedDamaged","confirmedExpired"].includes(line.action)&&<option value="notApplicable">No charge / not applicable</option>}
                        <option value="charge">Refer for employee charge</option><option value="writeOff">Company write-off</option><option value="other">Other accounting action</option>
                      </select></div></label>
                      {line.financialDisposition==="charge"&&<>
                        <label className="block text-xs font-semibold">Responsible employee<div className={field}><select className="w-full h-full" value={line.responsibleUser} onChange={e=>change(reason,line.key,{responsibleUser:e.target.value})}><option value="">Select employee</option>{data.users.map(u=><option key={u._id} value={u._id}>{person(u)} · {u.userRole}</option>)}</select></div></label>
                        <p className={unitPrice>0?"rounded-xl bg-white p-2 text-sm":"text-xs text-red-700"}>{unitPrice>0?`${amount(line.quantity)} × ${formatCurrency(unitPrice)} = ${formatCurrency(amount(line.quantity)*unitPrice)} proposed deduction`:"A valid product unit price is required before requesting an employee charge."}</p>
                      </>}
                      {line.financialDisposition!=="notApplicable"&&<label className="block text-xs font-semibold">Accounting notes (optional)<textarea className={field} rows={2} maxLength={1000} value={line.financialNotes} onChange={e=>change(reason,line.key,{financialNotes:e.target.value})}/></label>}
                    </>}
                    <label className="block text-xs font-semibold">Additional comments (optional)<textarea className={field} rows={2} maxLength={1000} value={line.additionalComments} onChange={e=>change(reason,line.key,{additionalComments:e.target.value})}/></label>
                  </>}
                </div>)}
                <button type="button" disabled={lines.length>=20||remaining<=0} onClick={()=>add(reason)} className="w-full rounded-xl bg-blue-100 p-2.5 text-sm font-bold text-blue-800 disabled:opacity-40">{lines.length?"+ Split resolution":"+ Add resolution"}</button>
              </fieldset>
              <p className={remaining<0?"text-xs text-red-700":"text-xs text-gray-600"}>{assigned} of {data.groups[reason]} requested · {remaining<0?`${-remaining} over pending`:`${remaining} remain open`}</p>
            </section>;
          })}
        </>}
      </main>
      {data&&<footer className="shrink-0 space-y-2 bg-(--secondary) p-3">
        <div className="grid grid-cols-3 gap-2 rounded-xl bg-white p-2 text-xs"><div>Resolving<b className="block text-lg">{total}</b></div><div>Restore to current<b className="block text-lg text-green-700">{restored}</b></div><div>Remain pending<b className="block text-lg">{pending-total}</b></div></div>
        {charged>0&&<p className="text-xs">Proposed employee deduction: <b>{formatCurrency(charged*unitPrice)}</b> (only after approval)</p>}
        <label className="flex gap-2 text-xs"><input type="checkbox" checked={verified} disabled={!valid||saving} onChange={e=>setVerified(e.target.checked)}/>I verified the physical quantities and proposed resolutions.</label>
        <button disabled={!valid||!verified||saving} onClick={()=>void submit()} className="w-full rounded-xl bg-blue-700 p-3 font-bold text-white disabled:opacity-40">{saving?"Submitting…":"Submit for management approval"}</button>
      </footer>}
    </section>
  </div>;
}
