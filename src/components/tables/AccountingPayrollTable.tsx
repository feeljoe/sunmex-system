"use client";
import { useRef,useState } from "react";
import Link from "next/link";
import { formatCurrency } from "@/utils/format";
import { useList } from "@/utils/useList";
import type { PeriodSummary } from "@/lib/payroll/calendar";
import type { PayrollEmployee } from "@/lib/payroll/calculate";
import { RefreshButton } from "../ui/RefreshButton";

const labels:Record<string,string>={upcoming:"Upcoming",inProgress:"In progress",ready:"Ready to process",overdue:"Overdue",processed:"Processed — awaiting payment",paid:"Paid"};
const date=(d:string)=>d ? new Date(d.substring(0,10)+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}) : "—";
const fmt=(n:number)=>formatCurrency(n??0);
function Status({period}:{period:PeriodSummary}){
  return <span className={`rounded-full px-3 py-1 text-xs font-bold ${period.status==="paid"?"bg-green-100 text-green-800":period.overdue?"bg-red-100 text-red-800":period.status==="processed"?"bg-blue-100 text-blue-800":"bg-amber-100 text-amber-900"}`}>{period.overdue&&period.status==="processed"?"Payment overdue":labels[period.status]}</span>;
}
function EmployeeStatus({employee,processed}:{employee:PayrollEmployee;processed:boolean}){
  return <span className={`rounded-full px-2 py-1 text-xs font-bold ${processed&&employee.status==="paid"?"bg-green-100 text-green-800":"bg-gray-100 text-gray-700"}`}>{processed?(employee.totalDue===0?"No payment due":employee.status==="paid"?"Paid":"Unpaid"):"Draft"}</span>;
}
function Adjustments({employee}:{employee:PayrollEmployee}){
  if(!employee.adjustmentDetails?.length)return <span className="text-gray-400">—</span>;
  return <details className="text-sm"><summary className="cursor-pointer text-blue-700">{employee.bonuses>0&&<span className="text-green-700">+{fmt(employee.bonuses)} </span>}{employee.deductions>0&&<span className="text-red-700">−{fmt(employee.deductions)}</span>}</summary>
    {employee.adjustmentDetails.map(a=><p key={a.id} className="mt-1 text-xs break-words">{a.reason}{a.recurring?" (recurring)":""}: <b>{a.type==="bonus"?"+":"−"}{fmt(a.amount)}</b></p>)}</details>;
}
export default function AccountingPayrollTable(){
  const [selected,setSelected]=useState<string|undefined>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [actionError,setActionError]=useState("");
  const lock=useRef(false);
  const {items,meta,loading,error,reload}=useList<PayrollEmployee>("/api/payroll",selected?{period:selected}:{});
  const period:PeriodSummary|undefined=meta.period;
  const periods:PeriodSummary[]=meta.periods??[];
  const processed=!!meta.run;
  const paid=processed&&meta.run.status==="paid";
  const warnings:string[]=meta.warnings??[];
  const notices:string[]=meta.notices??[];
  const obsolete=selected&&period?.start!==selected;
  const disabled=busy||loading||!!obsolete||!!error;
  const due=periods.filter(p=>p.end<=meta.today&&p.status!=="paid");
  const overdue=due.filter(p=>p.overdue);
  const paidCount=processed?items.filter(p=>p.status==="paid").length:0;
  const dueAmount=Math.round(((meta.totalDue??0)-(meta.paidAmount??0))*100)/100;
  const base=items.reduce((s,p)=>s+p.baseSalary,0);
  const commission=items.reduce((s,p)=>s+p.commission,0);
  const bonuses=items.reduce((s,p)=>s+p.bonuses,0);
  const deductions=items.reduce((s,p)=>s+p.deductions,0);

  function choose(start?:string){setSelected(start);setMessage("");setActionError("");}
  async function action(type:"process"|"pay",employee?:PayrollEmployee){
    if(disabled||!period||lock.current)return;
    const finalDay=period.end===meta.today;
    const confirmText=type==="process"?
      `Process payroll for ${date(period.start)} – ${date(period.end)}? This freezes employee amounts and applies the included bonuses/deductions to this payroll.${finalDay?" Confirm all work and deliveries for today are recorded.":""}`:
      employee?`Confirm ${employee.firstName} ${employee.lastName} actually received ${fmt(employee.totalDue)}?`:`Confirm every remaining employee has actually been paid? Outstanding total: ${fmt(dueAmount)}.`;
    if(!window.confirm(confirmText))return;
    lock.current=true;setBusy(true);setMessage("");setActionError("");
    try{
      const res=await fetch("/api/payroll",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:type,period:period.start,...(type==="process"?{previewToken:meta.previewToken,confirmFinalDay:finalDay}:{employeeId:employee?.id,confirmPaid:true})})});
      const data=await res.json();if(!res.ok)throw new Error(data.error||"Unable to update payroll");
      setSelected(period.start);
      setMessage(type==="process"?"Payroll processed. Amounts are now saved.":"Payment recorded.");
      if(selected) await reload();
    }catch(e){setActionError(e instanceof Error?e.message:"Unable to update payroll");await reload();}
    finally{lock.current=false;setBusy(false);}
  }
  const employeeButton=(p:PayrollEmployee)=>processed&&p.status==="pending"?<button type="button" onClick={()=>void action("pay",p)} disabled={disabled} className="rounded-lg bg-blue-100 px-2 py-2 text-xs font-bold text-blue-800 disabled:opacity-50">Record payment</button>:null;
  return <div className="flex min-h-0 w-full flex-1 flex-col gap-3 rounded-3xl bg-(--secondary) p-1">
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}
    {!loading&&!error&&meta.configured===false&&<section className="rounded-xl bg-white p-5"><h2 className="text-xl font-bold">Set up payroll</h2><p className="my-2 text-sm text-gray-600">Choose your first unpaid payroll period, frequency, payday and paid workdays once. The ERP will track all following periods automatically.</p><Link className="inline-block rounded-xl bg-blue-700 p-3 font-bold text-white" href="/pages/management/company">Open Company Settings</Link></section>}
    {loading&&!period&&<p className="p-4 text-center">Loading payroll…</p>}
    {period&&<>
      <section className="space-y-2 rounded-3xl bg-blue-50 p-2 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="text-sm font-semibold text-gray-600">{period.frequency==="weekly"?"Weekly":"Biweekly"} payroll · {period.businessDays} paid workdays</p><h2 className="text-xl font-bold">{date(period.start)} – {date(period.end)}</h2><p className="text-sm text-gray-600">Payday: {date(period.payday)}</p></div><Status period={period}/>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex whitespace-nowrap flex-1 flex-col gap-1 text-sm font-bold">Payroll period:</label>
            <div className="w-full rounded-3xl bg-white p-2">
              <select className="w-full h-full" disabled={disabled} value={period.start} onChange={e=>choose(e.target.value)}>
                {[...periods].reverse().map(p=><option key={p.start} value={p.start}>{date(p.start)} – {date(p.end)} · {p.overdue&&p.status==="processed"?"Payment overdue":labels[p.status]}</option>)}
              </select>
            </div>
          <RefreshButton
            onRefresh={() => reload()}
          />
        </div>
        {overdue.length>0&&<div className="rounded-xl bg-red-50 p-3 text-sm text-red-900"><b>{overdue.length} overdue payroll{overdue.length===1?"":"s"}</b><div className="mt-1 flex flex-wrap gap-2">{overdue.map(p=><button type="button" disabled={disabled} key={p.start} onClick={()=>choose(p.start)} className="rounded-lg bg-white px-2 py-1 font-semibold underline">{date(p.start)} – {date(p.end)}</button>)}</div></div>}
        {due.length>0&&<p className="text-sm text-gray-600">{due.length} completed period{due.length===1?"":"s"} waiting to be processed or paid.</p>}
        <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
          {[["Employees",String(items.length)],["Payroll total",fmt(meta.totalDue)],["Recorded payments",fmt(meta.paidAmount)],["Remaining",fmt(dueAmount)]].map(([label,value])=><div key={label} className="rounded-2xl bg-gray-50 p-2"><p className="text-xs text-gray-600">{label}</p><p className="break-words text-lg font-black sm:text-xl">{value}</p></div>)}
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-gray-600"><span>Salary <b>{fmt(base)}</b></span><span>Commission <b>{fmt(commission)}</b></span><span>Bonuses <b>{fmt(bonuses)}</b></span><span>Deductions <b>{fmt(deductions)}</b></span></div>
        {processed?<div className="rounded-lg bg-gray-50 p-2 text-sm"><b>{paidCount}/{items.length} employees settled</b><p>Processed by {meta.run.processedByName} · {date(meta.run.processedAt)}</p>{paid&&<p>Closed by {meta.run.paidByName} · {date(meta.run.paidAt)}</p>}</div>:<p className="text-sm text-gray-600">{period.status==="upcoming"||period.status==="inProgress"?"Estimated payroll until the period ends.":"Review the amounts before processing payroll."} One-time adjustments apply to their selected payroll; recurring adjustments apply once per cycle.</p>}
        {notices.map(n=><p key={n} className="rounded-lg bg-blue-50 p-2 text-sm text-blue-900">{n}</p>)}
        {warnings.map(w=><p key={w} className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{w}</p>)}
        {message&&<p role="status" className="text-sm text-green-700">{message}</p>}
        {actionError&&<p role="alert" className="text-sm text-red-700">{actionError}</p>}
        {!processed&&meta.canProcess&&<button type="button" disabled={disabled||!!warnings.length} onClick={()=>void action("process")} className="w-full rounded-xl bg-blue-700 p-3 font-bold text-white disabled:opacity-50">{busy?"Processing…":"Process payroll"}</button>}
        {!processed&&!meta.canProcess&&period.end<=meta.today&&<p className="text-sm text-amber-800">Process the earlier unprocessed payroll first.</p>}
        {processed&&!paid&&<button type="button" disabled={disabled} onClick={()=>void action("pay")} className="w-full rounded-xl bg-green-700 p-3 font-bold text-white disabled:opacity-50">{busy?"Saving…":"Record all remaining payments"}</button>}
      </section>
      {loading?<p className="text-center">Calculating payroll…</p>:<>
        <div className="hidden min-h-0 flex-1 overflow-auto rounded-3xl bg-white md:block">
          <table className="w-full text-sm text-left"><thead className="sticky top-0 bg-(--tertiary)"><tr>{["Employee","Salary","Commission","Adjustments","Total due","Status",""].map((h,i)=><th key={i} className="p-3">{h}</th>)}</tr></thead><tbody>
            {items.map(p=><tr key={p.id} className="border-b"><td className="p-3"><b>{p.firstName} {p.lastName}</b><p className="text-xs capitalize text-gray-500">{p.role}</p></td><td className="p-3">{fmt(p.baseSalary)}</td><td className="p-3">{fmt(p.commission)}</td><td className="p-3"><Adjustments employee={p}/></td><td className="p-3 font-bold">{fmt(p.totalDue)}</td><td className="p-3"><EmployeeStatus employee={p} processed={processed}/></td><td className="p-3">{employeeButton(p)}</td></tr>)}
          </tbody></table>
        </div>
        <div className="space-y-2 md:hidden">{items.map(p=><article key={p.id} className="space-y-2 rounded-3xl bg-white p-2"><div className="flex items-start justify-between gap-2"><div><b>{p.firstName} {p.lastName}</b><p className="text-xs capitalize text-gray-500">{p.role}</p></div><EmployeeStatus employee={p} processed={processed}/></div><div className="grid grid-cols-3 gap-2 text-xs"><div>Salary<b className="block">{fmt(p.baseSalary)}</b></div><div>Commission<b className="block">{fmt(p.commission)}</b></div><div>Total due<b className="block">{fmt(p.totalDue)}</b></div></div><Adjustments employee={p}/>{employeeButton(p)}</article>)}</div>
      </>}
      <details className="rounded-3xl bg-white p-2"><summary className="cursor-pointer font-bold">Payroll tracking information</summary><p className="mt-2">Prior payroll acknowledged through {date(meta.priorPayrollThrough)}. No fabricated historical payments were created. Payment buttons only record completed payments; they do not transfer money.</p></details>
    </>}
  </div>;
}
