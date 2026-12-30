"use client";
import {useEffect,useRef,useState} from "react";
import {formatCurrency} from "@/utils/format";
import {SingleDatePicker} from "../ui/SingleDatePicker";
import type {PeriodSummary} from "@/lib/payroll/calendar";
import { RefreshButton } from "../ui/RefreshButton";

type Employee={_id:string;firstName:string;lastName:string;payrollEnabled?:boolean;isActive?:boolean};
type Adjustment={_id:string;processed?:boolean;priorPayrollAcknowledgedAt?:string;processedAt?:string;user?:Employee;type:"bonus"|"deduction";reason:string;amount:number;date:string;targetPeriodStart?:string|null;recurring?:boolean;recurringEndDate?:string|null;lastAppliedPeriod?:string|null;applicationCount?:number;ended?:boolean;nextPeriod?:{start:string;end:string}|null;stoppedAt?:string|null};
type Targets={pending:PeriodSummary|null;incoming:PeriodSummary|null};
type Form={userId:string;type:"bonus"|"deduction";amount:string;reason:string;recurring:boolean;targetPeriodStart:string;recurringEndDate:string;editReason:string};
const input="w-full rounded-3xl bg-white p-2";
const display=(iso?:string|null)=>iso?new Date(iso.slice(0,10)+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}):"—";
const range=(p?:{start:string;end:string}|null)=>p?`${display(p.start)} – ${display(p.end)}`:"Not scheduled";
const blank=(target:string):Form=>({userId:"",type:"bonus",amount:"",reason:"",recurring:false,targetPeriodStart:target,recurringEndDate:"",editReason:""});
export default function BonusesDeductionsTable(_props:{userId:string}){
  const [items,setItems]=useState<Adjustment[]>([]);
  const [users,setUsers]=useState<Employee[]>([]);
  const [targets,setTargets]=useState<Targets>({pending:null,incoming:null});
  const [configured,setConfigured]=useState(false);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  const [filter,setFilter]=useState("active");
  const [search,setSearch]=useState("");
  const [editing,setEditing]=useState<Adjustment|null>(null);
  const [form,setForm]=useState<Form|null>(null);
  const [ending,setEnding]=useState<Adjustment|null>(null);
  const [stopBefore,setStopBefore]=useState("");
  const lock=useRef(false);
  const activeLoad=useRef<AbortController|null>(null);
  async function refresh(){
    activeLoad.current?.abort();
    const controller=new AbortController();activeLoad.current=controller;
    setLoading(true);setError("");
    try{
      const res=await fetch("/api/payroll/adjustments",{cache:"no-store",signal:controller.signal});
      const data=await res.json();if(!res.ok)throw new Error(data.error||"Unable to load adjustments");
      if(controller.signal.aborted)return;
      setItems(data.items??[]);setUsers(data.users??[]);setTargets(data.targets);setConfigured(data.configured);
    }catch(e){if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Unable to load adjustments");}
    finally{if(!controller.signal.aborted)setLoading(false);}
  }
  useEffect(()=>{void refresh();return()=>activeLoad.current?.abort();},[]);
  const update=(patch:Partial<Form>)=>setForm(old=>old?{...old,...patch}:null);
  const open=(a?:Adjustment)=>{
    setError("");setMessage("");setEditing(a??null);
    setForm(a?{userId:a.user?._id??"",type:a.type,amount:String(a.amount),reason:a.reason,recurring:a.recurring===true,targetPeriodStart:a.targetPeriodStart??(a.processed?"":targets.pending?.start??""),recurringEndDate:a.recurringEndDate??"",editReason:""}:blank(targets.pending?.start??""));
  };
  async function mutate(url:string,method:string,body?:object){
    if(lock.current)return false;
    lock.current=true;setBusy(true);setError("");setMessage("");
    try{
      const res=await fetch(url,{method,headers:{"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||"Unable to save adjustment");
      setForm(null);setEditing(null);setEnding(null);setMessage("Adjustment updated successfully.");
      await refresh();return true;
    }catch(e){setError(e instanceof Error?e.message:"Unable to save adjustment");return false;}
    finally{lock.current=false;setBusy(false);}
  }
  const filtered=items.filter(a=>{
    const q=search.trim().toLowerCase();
    const matches=(!q||[a.reason,a.user?.firstName,a.user?.lastName,`${a.user?.firstName??""} ${a.user?.lastName??""}`].some(v=>v?.toLowerCase().includes(q)));
    return matches&&(filter==="all"||(filter==="active"&&!a.ended&&!a.processed)||(filter==="recurring"&&a.recurring)||(filter==="oneTime"&&!a.recurring)||(filter==="ended"&&a.ended)||(filter==="processed"&&a.processed));
  });
  const historical=editing?.processed===true;
  const used=!!editing?.lastAppliedPeriod||historical;
  const unchangedEnd=!!editing&&form?.targetPeriodStart===editing.targetPeriodStart&&form?.recurringEndDate===editing.recurringEndDate;
  const valid=!!form&&(historical||!!form.userId)&&Number.isFinite(Number(form.amount))&&Number(form.amount)>0&&!!form.reason.trim()&&
    (historical||!!form.targetPeriodStart&&(!form.recurring||!form.recurringEndDate||unchangedEnd||
      form.recurringEndDate>=form.targetPeriodStart&&(!editing?.lastAppliedPeriod||form.recurringEndDate>=editing.lastAppliedPeriod)))&&(!editing||!!form.editReason.trim());
  const options=[targets.pending,targets.incoming].filter((p):p is PeriodSummary=>!!p);
  const formTarget=options.find(p=>p.start===form?.targetPeriodStart);
  const actions=(a:Adjustment)=><div className="flex flex-wrap justify-between">
    {<button type="button" disabled={busy||loading} className="rounded-2xl bg-blue-100 p-2 text-xs font-bold text-blue-800" onClick={()=>open(a)}>
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-6">
        <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
      </svg>  
    </button>}
    {a.recurring&&<button type="button" disabled={busy||loading||!targets.pending||a.processed} className="rounded-lg bg-amber-100 px-3 py-2 text-xs font-bold text-amber-900" onClick={()=>{setError("");setEnding(a);setStopBefore(targets.pending?.start??"");}}>End recurring</button>}
    {<button type="button" disabled={busy||loading} className="rounded-2xl bg-red-100 p-2 text-xs font-bold text-red-800" onClick={()=>{if(window.confirm("Delete this adjustment and cancel any future applications? Previously processed payroll will remain unchanged."))void mutate(`/api/payroll/adjustments/${a._id}`,"DELETE");}}>
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-6">
        <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
      </svg>
    </button>}
  </div>;
  return <div className="flex min-h-0 w-full flex-1 flex-col gap-2 rounded-3xl bg-(--secondary) p-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-lg font-bold">Bonuses & deductions</h2><p className="text-xs text-gray-600">One-time and recurring payroll adjustments</p></div>
      <div className="flex gap-2"><RefreshButton onRefresh={()=> refresh()}/><button type="button" disabled={!configured||loading||busy||!targets.pending} onClick={()=>open()} className="rounded-2xl bg-blue-400 text-blue-800 py-2 px-4 font-bold hover:text-white hover:bg-blue-800 disabled:opacity-50 cursor-pointer transition-colors">+ Log adjustment</button></div>
    </div>
    {!configured&&!loading&&<p className="rounded-lg bg-amber-50 p-3 text-sm">Configure Payroll Settings before logging new adjustments.</p>}
     <div className="flex flex-wrap gap-2">
      <input aria-label="Search adjustments" type="search" placeholder="Search employee or reason…" value={search} onChange={e=>setSearch(e.target.value)} className={input+" flex-1 min-w-40"}/>
      <div className="rounded-3xl bg-white"><select aria-label="Adjustment status" value={filter} onChange={e=>setFilter(e.target.value)} className="w-full h-full"><option value="active">Active / pending</option><option value="oneTime">One-time</option><option value="recurring">Recurring</option><option value="ended">Ended</option><option value="processed">Processed</option><option value="all">All</option></select></div>
    </div>
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="rounded-2xl bg-white p-2"><p className="text-xs text-gray-500">Pending payroll</p><b>{range(targets.pending)}</b></div>
      <div className="rounded-2xl bg-white p-2"><p className="text-xs text-gray-500">Incoming payroll</p><b>{range(targets.incoming)}</b></div>
    </div>
   
    {error&&!form&&!ending&&<p role="alert" className="rounded-xl bg-red-50 p-2 text-red-700">{error}</p>}
    {message&&<p role="status" className="text-sm text-green-700">{message}</p>}
    {loading?<p>Loading adjustments…</p>:!filtered.length?<p className="rounded-xl bg-white p-4 text-center text-gray-500">No matching adjustments.</p>:<div className="min-h-0 flex-1 overflow-auto grid md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
      {filtered.map(a=><article key={a._id} className="space-y-1 min-h-60 max-h-60 rounded-3xl bg-white p-3 flex flex-col justify-between">
        <div className="flex justify-between gap-2"><div className="min-w-0"><b>{a.user?`${a.user.firstName} ${a.user.lastName}`:"Unknown employee"}</b><p className="break-words text-sm text-gray-600">{a.reason?.toUpperCase()}</p></div><div className="text-right md:text-lg lg:text-xl xl:text-2xl"><b className={a.type==="bonus"?"text-green-700":"text-red-700"}>{a.type==="bonus"?"+ ":"− "}{formatCurrency(a.amount)}</b><p className="text-xs uppercase">{a.type}</p></div></div>
        <div className="flex flex-wrap text-sm font-bold"><span className="rounded-full bg-gray-100 px-2 py-1">{a.recurring?"Recurring / each payroll":"One-time"}</span>{a.processed&&<span className="rounded-full bg-blue-100 px-2 py-1 text-blue-800">{a.priorPayrollAcknowledgedAt?"Previously accounted for":"Processed"}</span>}{a.ended&&<span className="rounded-full bg-gray-200 px-2 py-1">Ended</span>}{a.user?.payrollEnabled===false&&<span className="rounded-full bg-amber-100 px-2 py-1 text-amber-900">Employee excluded</span>}</div>
        <div className="grid grid-cols-2 gap-2 text-sm"><div><p className="text-gray-500">Next payroll</p><b>{a.ended||a.processed?"None":range(a.nextPeriod)}</b></div>{a.recurring&&<div><p className="text-gray-500">End date</p><b>{a.recurringEndDate?display(a.recurringEndDate):"No end date"}</b></div>}{a.lastAppliedPeriod&&<div><p className="text-gray-500">Last applied payroll began</p><b>{display(a.lastAppliedPeriod)} · {a.applicationCount??0} cycle(s)</b></div>}</div>
        {actions(a)}
      </article>)}
    </div>}
    {form&&<div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 p-2"><section role="dialog" aria-modal="true" aria-label="Payroll adjustment" className="max-h-[95dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-2xl bg-white p-4">
      <h3 className="text-lg font-bold">{editing?"Edit adjustment":"New adjustment"}</h3>
      <label className="block text-sm font-bold">Employee<select disabled={busy||used} value={form.userId} className={input} onChange={e=>update({userId:e.target.value})}><option value="">Select employee</option>{users.map(u=><option key={u._id} value={u._id}>{u.firstName} {u.lastName}{u.payrollEnabled===false?" (excluded from payroll)":""}</option>)}</select></label>
      <div className="grid grid-cols-2 gap-2"><label className="text-sm font-bold">Type<select disabled={busy||used} className={input} value={form.type} onChange={e=>update({type:e.target.value as Form["type"]})}><option value="bonus">Bonus</option><option value="deduction">Deduction</option></select></label><label className="text-sm font-bold">{historical?"Recorded amount":"Amount per payroll"}<input disabled={busy} className={input} type="number" min="0.01" step="0.01" value={form.amount} onChange={e=>update({amount:e.target.value})}/></label></div>
      <label className="block text-sm font-bold">Reason<input disabled={busy} className={input} value={form.reason} onChange={e=>update({reason:e.target.value})}/></label>
      {!historical&&<>
      <label className="block text-sm font-bold">{form.recurring?"Start with payroll":"Apply to payroll"}<select disabled={busy||used} className={input} value={form.targetPeriodStart} onChange={e=>update({targetPeriodStart:e.target.value})}>
        {form.targetPeriodStart&&!formTarget&&<option value={form.targetPeriodStart}>Original period starting {display(form.targetPeriodStart)}</option>}
        {options.map(p=><option key={p.start} value={p.start}>{p.start===targets.pending?.start?"Pending":"Incoming"} · {range(p)}</option>)}
      </select></label>
      <label className="flex items-center gap-2 rounded-xl bg-gray-50 p-3 font-bold text-sm"><input type="checkbox" disabled={busy||used} checked={form.recurring} onChange={e=>update({recurring:e.target.checked,recurringEndDate:""})}/>Recurring every payroll</label>
      {form.recurring&&<div className="space-y-1"><p className="text-sm font-bold">End date (optional)</p><SingleDatePicker value={form.recurringEndDate} onChange={v=>update({recurringEndDate:v})} reason="payroll" text="Select end date"/>{form.recurringEndDate&&<button type="button" disabled={busy} className="text-xs text-blue-700 underline" onClick={()=>update({recurringEndDate:""})}>Remove end date</button>}<p className="text-xs text-gray-600">Full amount applies once per cycle whose start is on or before the end date. Leave blank to continue until ended.</p></div>}
      </>}
      {editing&&<label className="block text-sm font-bold">Edit reason<input disabled={busy} className={input} value={form.editReason} onChange={e=>update({editReason:e.target.value})}/></label>}
      {historical?<p className="rounded-lg bg-blue-50 p-2 text-xs text-blue-900">This edits the adjustment record only. Its processed payroll keeps the original amount and reason, and it will not be applied again.</p>:used&&<p className="text-xs text-gray-600">Past processed payrolls remain unchanged. Employee, type and first period are locked.</p>}
      {!historical&&editing?.ended&&form.recurring&&<p className="text-xs text-gray-600">Extending or removing the end date can resume this recurrence for eligible unprocessed payrolls only.</p>}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2"><button type="button" disabled={busy} onClick={()=>{setForm(null);setEditing(null);setError("");}} className="flex-1 rounded-lg border p-3 font-bold">Cancel</button><button type="button" disabled={!valid||busy} onClick={()=>void mutate(editing?`/api/payroll/adjustments/${editing._id}`:"/api/payroll/adjustments",editing?"PATCH":"POST",historical?{amount:form.amount,reason:form.reason,editReason:form.editReason,expectedProcessed:true}:{...form,recurringEndDate:form.recurringEndDate||null,...(editing?{expectedProcessed:false}:{})})} className="flex-1 rounded-lg bg-blue-700 p-3 font-bold text-white disabled:opacity-50">{busy?"Saving…":"Save adjustment"}</button></div>
    </section></div>}
    {ending&&<div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 p-2"><section role="dialog" aria-modal="true" aria-label="End recurring adjustment" className="w-full max-w-lg space-y-3 rounded-2xl bg-white p-4">
      <h3 className="font-bold text-lg">End recurring adjustment</h3><p className="text-sm">{ending.reason} · {formatCurrency(ending.amount)}</p>
      <label className="block font-bold text-sm">Stop before<select className={input} value={stopBefore} disabled={busy} onChange={e=>setStopBefore(e.target.value)}>{options.map(p=><option key={p.start} value={p.start}>{p.start===targets.pending?.start?"Pending":"Incoming"} · {range(p)}</option>)}</select></label>
      <p className="text-xs text-gray-600">This period and all later periods will no longer include the adjustment. If the existing end date is earlier, it remains in effect. Already processed payroll stays unchanged.</p>
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2"><button type="button" disabled={busy} className="flex-1 rounded-lg border p-3 font-bold" onClick={()=>{setEnding(null);setError("");}}>Cancel</button><button type="button" disabled={busy||!stopBefore} className="flex-1 rounded-lg bg-amber-700 p-3 font-bold text-white disabled:opacity-50" onClick={()=>void mutate(`/api/payroll/adjustments/${ending._id}`,"PATCH",{action:"endRecurring",stopBeforePeriod:stopBefore})}>End recurrence</button></div>
    </section></div>}
  </div>;
}
