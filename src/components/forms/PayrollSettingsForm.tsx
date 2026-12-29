"use client";

import { useEffect,useState } from "react";
import { SingleDatePicker } from "../ui/SingleDatePicker";
import { addDays,countDays,daysBetween,interval,isISODate,type Frequency,type Schedule } from "@/lib/payroll/calendar";

const weekdays=[{id:1,label:"Mon"},{id:2,label:"Tue"},{id:3,label:"Wed"},{id:4,label:"Thu"},{id:5,label:"Fri"},{id:6,label:"Sat"},{id:0,label:"Sun"}];
const field="w-full rounded-3xl bg-white p-2";
export default function PayrollSettingsForm(){
  const [schedules,setSchedules]=useState<Schedule[]>([]);
  const [nextStart,setNextStart]=useState("");
  const [today,setToday]=useState("");
  const [frequency,setFrequency]=useState<Frequency>("biweekly");
  const [start,setStart]=useState("");
  const [end,setEnd]=useState("");
  const [workdays,setWorkdays]=useState([1,2,3,4,5]);
  const [offset,setOffset]=useState("");
  const [payday,setPayday]=useState("");
  const [legacy,setLegacy]=useState<{items:{id:string;employeeId:string;employeeName:string;type:string;amount:number;reason:string;date:string}[];token:string}|null>(null);
  const [legacyPolicy,setLegacyPolicy]=useState("");
  const [archiveIds,setArchiveIds]=useState<string[]>([]);
  const [legacyError,setLegacyError]=useState("");
  const [legacyLoading,setLegacyLoading]=useState(false);
  const [legacyRefresh,setLegacyRefresh]=useState(0);
  const [ack,setAck]=useState(false);
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState("");
  const [error,setError]=useState("");
  async function load(){
    setLoading(true);setError("");
    try{
      const res=await fetch("/api/payroll/settings",{cache:"no-store"});const data=await res.json();
      if(!res.ok)throw new Error(data.error||"Unable to load payroll settings");
      const rules:Schedule[]=data.schedules??[];
      setSchedules(rules);setNextStart(data.nextChangeDate??"");setToday(data.today);
      const latest=rules[rules.length-1];
      if(latest){setFrequency(latest.frequency);setWorkdays(latest.workdays);setOffset(String(latest.daysUntilPayday));}
    }catch(e){setError(e instanceof Error?e.message:"Unable to load payroll settings");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  const initial=!schedules.length;
  const first=initial?start:nextStart;
  const last=initial?end:isISODate(first)?addDays(first,interval(frequency)-1):"";
  const dateValid=isISODate(first)&&isISODate(last)&&last>=first&&last<=addDays(first,interval(frequency)-1)&&(!initial||first<=today);
  const paydayOffset=initial&&isISODate(last)&&isISODate(payday)?daysBetween(last,payday):initial?NaN:Number(offset);
  const offsetValid=(initial?!!payday:offset!=="")&&Number.isInteger(paydayOffset)&&paydayOffset>=0&&paydayOffset<=30;
  useEffect(()=>{
    setLegacy(null);setLegacyPolicy("");setArchiveIds([]);setLegacyError("");
    if(!initial||!isISODate(start))return;
    const controller=new AbortController();
    setLegacyLoading(true);
    fetch(`/api/payroll/settings?start=${encodeURIComponent(start)}`,{signal:controller.signal,cache:"no-store"})
      .then(async res=>{const data=await res.json();if(!res.ok)throw new Error(data.error||"Unable to review earlier adjustments");if(!controller.signal.aborted)setLegacy(data.legacy??null);})
      .catch(e=>{if(!controller.signal.aborted)setLegacyError(e.message);})
      .finally(()=>{if(!controller.signal.aborted)setLegacyLoading(false);});
    return ()=>controller.abort();
  },[initial,start,legacyRefresh]);
  const legacyValid=!initial||!!legacy&&(!legacy.items.length||!!legacyPolicy);
  async function save(e:React.FormEvent){
    e.preventDefault();
    if(!dateValid||!offsetValid||!workdays.length||(initial&&!ack)||!legacyValid||saving)return;
    if(!window.confirm(initial?`Start payroll tracking on ${first}? All periods before that date will be treated as already accounted for, without creating historical payment records.`:`Apply the new payroll settings starting ${first}? Earlier periods will keep their original settings.`))return;
    setSaving(true);setError("");setMessage("");
    try{
      const res=await fetch("/api/payroll/settings",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({frequency,start:first,firstEnd:last,workdays,daysUntilPayday:paydayOffset,confirmPriorPaid:ack,effectiveStart:nextStart,legacyPolicy,legacyArchiveIds:archiveIds,legacyToken:legacy?.token})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||"Unable to save payroll settings");
      setMessage("Payroll settings saved.");await load();
    }catch(e){setError(e instanceof Error?e.message:"Unable to save payroll settings");}
    finally{setSaving(false);}
  }
  return <form onSubmit={save} className="mx-auto w-full space-y-1 rounded-3xl bg-(--secondary) p-1 shadow-xl">
    {loading?<p>Loading payroll schedule…</p>:<>
      {!initial&&<div className="rounded-3xl bg-blue-50 p-3 text-blue-900">
        <p><b>Tracking since:</b> {schedules[0].start}</p>
        <p>Earlier payroll is acknowledged as already accounted for through {addDays(schedules[0].start,-1)}.</p>
        <p className="mt-1">Changes will apply to the next period starting <b>{nextStart}</b>. Earlier and current periods keep their saved schedules.</p>
      </div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block font-bold">Pay frequency
          <div className={field}>
            <select className={`w-full h-full`} value={frequency} onChange={e=>{const f=e.target.value as Frequency;setFrequency(f);if(initial&&isISODate(start))setEnd(addDays(start,interval(f)-1));}} disabled={saving}><option value="weekly">Weekly (7 days)</option><option value="biweekly">Biweekly (14 days)</option></select>
          </div>
        </label>
        {initial?<div><p className="mb-1 font-bold">First payday</p><SingleDatePicker value={payday} onChange={setPayday} reason="payroll" text="Select actual payday"/><p className="mt-1 text-xs text-gray-600">The same offset from the end of each future period will repeat.</p></div>:<label className="block font-bold">Payday
          <div className={field}>
          <select className={`w-full h-full`} value={offset} onChange={e=>setOffset(e.target.value)} disabled={saving}>
            <option value="">Select when payroll is due</option>
            {Array.from({length:31},(_,i)=><option key={i} value={i}>{i===0?"Last day of period":`${i} calendar day${i===1?"":"s"} after period ends`}</option>)}
          </select>
          </div>
        </label>}
      </div>
      {initial&&<div className="space-y-2 rounded-xl border bg-white p-3">
        <b>First unpaid payroll period</b>
        <p className="text-sm text-gray-600">Set this once. A shorter first period is allowed; the following periods use the normal frequency.</p>
        <div className="grid gap-3 sm:grid-cols-2"><div><p className="mb-1 text-sm font-semibold">First date</p><SingleDatePicker value={start} onChange={v=>{setStart(v);if(isISODate(v))setEnd(addDays(v,interval(frequency)-1));}} reason="payroll" text="First payroll date"/></div><div><p className="mb-1 text-sm font-semibold">Last date (inclusive)</p><SingleDatePicker value={end} onChange={setEnd} reason="payroll" text="Last payroll date"/></div></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ack} onChange={e=>setAck(e.target.checked)} className="mt-1"/>I confirm payroll before {start||"the selected first date"} is already accounted for and should not be flagged as overdue.</label>
      </div>}
      {initial&&start&&<section className="rounded-xl border bg-white p-3 text-sm space-y-2">
        <div className="flex items-center justify-between gap-2"><b>Earlier pending bonuses and deductions</b><button type="button" disabled={legacyLoading||saving} className="text-blue-700 underline" onClick={()=>setLegacyRefresh(n=>n+1)}>Refresh</button></div>
        {legacyLoading&&<p>Checking adjustments before {start}…</p>}
        {legacyError&&<p role="alert" className="text-red-700">{legacyError}</p>}
        {legacy&&!legacy.items.length&&<p className="text-green-700">No older pending adjustments found.</p>}
        {!!legacy?.items.length&&<>
          <p>{legacy.items.length} adjustment(s) dated before {start} are still marked pending. Confirm whether they were already included in previous payroll.</p>
          <details><summary className="cursor-pointer font-semibold text-blue-700">View earlier adjustments</summary>{legacy.items.map(a=><p key={a.id} className="mt-1 break-words">{a.date.slice(0,10)} · {a.type} · ${a.amount.toFixed(2)} · {a.reason} · {a.employeeName}</p>)}</details>
          <label className="flex gap-2"><input type="radio" name="legacyPayroll" checked={legacyPolicy==="archive"} onChange={()=>setLegacyPolicy("archive")}/>Already accounted for — acknowledge these without creating a new payment</label>
          <label className="flex gap-2"><input type="radio" name="legacyPayroll" checked={legacyPolicy==="carryForward"} onChange={()=>setLegacyPolicy("carryForward")}/>Still outstanding — carry them into the first tracked payroll</label>
          <label className="flex gap-2"><input type="radio" name="legacyPayroll" checked={legacyPolicy==="selected"} onChange={()=>setLegacyPolicy("selected")}/>Some were accounted for — select those below</label>
          {legacyPolicy==="selected"&&<div className="max-h-64 space-y-2 overflow-auto rounded-xl bg-gray-50 p-2">{legacy.items.map(a=><label key={a.id} className="flex gap-2"><input type="checkbox" checked={archiveIds.includes(a.id)} onChange={e=>setArchiveIds(old=>e.target.checked?[...old,a.id]:old.filter(id=>id!==a.id))}/><span>{a.employeeName} · {a.type} · ${a.amount.toFixed(2)} · {a.reason}</span></label>)}<p className="text-xs text-gray-600">{archiveIds.length} accounted for; {legacy.items.length-archiveIds.length} will carry forward.</p></div>}

        </>}
      </section>}
      <div>
        <p className="font-bold">Paid workdays</p>
        <p className="mb-2 text-sm text-gray-600">Daily salary is multiplied by these days within each period.</p>
        <div className="flex w-full gap-1">
          {weekdays.map(day=><button type="button" key={day.id} disabled={saving} aria-pressed={workdays.includes(day.id)} onClick={()=>setWorkdays(old=>old.includes(day.id)?old.filter(d=>d!==day.id):[...old,day.id])} className={`rounded-3xl p-1 font-bold w-20 ${workdays.includes(day.id)?"bg-blue-700 text-white":"bg-white text-gray-600"}`}>{day.label}</button>)}
        </div>
      </div>
      {dateValid&&<div className="rounded-xl bg-white p-3 mt-2">
        <b>Period preview</b><p>{first} → {last}</p><p>{countDays(first,last,workdays)} paid workdays</p>
        {offsetValid&&<p>Payday: {addDays(last,paydayOffset)}</p>}
        <p className="mt-1 text-gray-600">Following period starts {addDays(last,1)}.</p>
      </div>}
      {!dateValid&&first&&last&&<p className="text-sm text-red-700">The first period must fit within the selected frequency and start today or earlier.</p>}
      {message&&<p role="status" className="font-semibold text-green-700">{message}</p>}
      <button type="submit" disabled={saving||!dateValid||!offsetValid||!workdays.length||(initial&&!ack)||!legacyValid} className="w-full mt-1 rounded-3xl bg-blue-700 p-2 font-bold text-white disabled:opacity-50 sm:w-auto">{saving?"Saving…":initial?"Activate payroll schedule":"Save future payroll settings"}</button>
    </>}
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  </form>;
}
