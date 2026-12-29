import { NextResponse } from "next/server";
import PayrollRun from "@/models/PayrollRun";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import { addDays, defaultPeriod, PayrollError } from "@/lib/payroll/calendar";
import { calculatePayroll, money } from "@/lib/payroll/calculate";
import { errorResponse, lockPayrollSettings, payrollTransaction, readCalendar, requirePayrollAdmin } from "@/lib/payroll/server";

export async function GET(req:Request) {
  try {
    await requirePayrollAdmin();
    const {today,schedules,periods}=await readCalendar();
    if(!schedules.length) return NextResponse.json({items:[],configured:false,periods:[]});
    const {searchParams}=new URL(req.url);
    const from=searchParams.get("period")??searchParams.get("from");
    const chosen=from?periods.find(p=>p.start===from):defaultPeriod(periods,today);
    if(!chosen || (searchParams.get("to")&&searchParams.get("to")!==chosen.end)) throw new PayrollError("Select a scheduled payroll period",404);
    const run:any=await PayrollRun.findOne({start:chosen.start}).lean();
    const earliest=periods.find(p=>p.end<=today&&!p.run);
    const common={configured:true,today,period:chosen,periods,priorPayrollThrough:addDays(schedules[0].start,-1),canProcess:!run&&earliest?.start===chosen.start};
    if(run) return NextResponse.json({...common,items:run.employees,totalDue:run.totalDue,paidAmount:run.paidAmount,run:{_id:run._id,status:run.status,processedAt:run.processedAt,processedByName:run.processedByName,paidAt:run.paidAt,paidByName:run.paidByName}});
    const preview=await calculatePayroll(chosen,periods.find(p=>!p.run)?.start??chosen.start);
    return NextResponse.json({...common,items:preview.rows,totalDue:preview.totalDue,paidAmount:0,previewToken:preview.token,warnings:preview.warnings,notices:preview.notices});
  } catch(e){return errorResponse(e);}
}

export async function POST(req:Request) {
  try {
    const admin=await requirePayrollAdmin();
    const body=await req.json();
    if(!body||typeof body.period!=="string"||!["process","pay"].includes(body.action)) throw new PayrollError("Select a payroll action and period");
    const result=await payrollTransaction(async session=>{
      const settings=await lockPayrollSettings(session);
      const {today,periods}=await readCalendar(session,settings);
      const period=periods.find(p=>p.start===body.period);
      if(!period) throw new PayrollError("Payroll period not found",404);
      const existing:any=await PayrollRun.findOne({start:period.start}).session(session);
      if(body.action==="process"){
        if(existing) throw new PayrollError("This payroll has already been processed. Reload to view it.",409);
        const earliest=periods.find(p=>p.end<=today&&!p.run);
        if(!earliest||earliest.start!==period.start) throw new PayrollError("Process the earliest completed, unprocessed payroll first",409);
        if(period.end===today&&body.confirmFinalDay!==true) throw new PayrollError("Confirm that all work and deliveries for today have been recorded",409);
        const calc=await calculatePayroll(period,period.start,session);
        if(calc.warnings.length) throw new PayrollError(calc.warnings[0],409);
        if(typeof body.previewToken!=="string"||body.previewToken!==calc.token) throw new PayrollError("Payroll amounts changed since review. Refresh and verify the updated amounts.",409);
        const now=new Date();
        const employees=calc.rows.map(p=>({...p,status:p.totalDue===0?"paid":"pending"}));
        const paidCount=employees.filter(p=>p.status==="paid").length;
        const allSettled=paidCount===employees.length;
        const run:any=new PayrollRun({
          start:period.start,end:period.end,payday:period.payday,frequency:period.frequency,workdays:period.workdays,businessDays:period.businessDays,
          employees,totalDue:calc.totalDue,paidAmount:0,employeeCount:employees.length,paidCount,
          status:allSettled?"paid":"processed",processedAt:now,processedBy:admin.id,processedByName:admin.name,
          ...(allSettled?{paidAt:now,paidBy:admin.id,paidByName:admin.name}:{}),
        });
        const details=calc.rows.flatMap(p=>p.adjustmentDetails);
        const ids=details.filter(a=>!a.recurring).map(a=>a.id);
        const recurringIds=details.filter(a=>a.recurring).map(a=>a.id);
        if(ids.length){
          const updated=await PayrollAdjustment.updateMany({_id:{$in:ids},processed:{$ne:true},deletedAt:null},{$set:{processed:true,payrollRun:run._id,processedAt:now}},{session});
          if(updated.modifiedCount!==ids.length) throw new PayrollError("A bonus or deduction changed. Reload payroll and try again.",409);
        }
        if(recurringIds.length){
          const updated=await PayrollAdjustment.updateMany({_id:{$in:recurringIds},processed:{$ne:true},deletedAt:null,recurring:true,$or:[{lastAppliedPeriod:null},{lastAppliedPeriod:{$lt:period.start}}]},{$set:{lastAppliedPeriod:period.start,lastAppliedPayrollRun:run._id},$inc:{applicationCount:1}},{session});
          if(updated.modifiedCount!==recurringIds.length)throw new PayrollError("A recurring adjustment changed. Reload payroll and try again.",409);
        }
        await run.save({session});
        return {success:true,status:run.status};
      }
      if(!existing) throw new PayrollError("Process payroll before recording payment",409);
      if(body.confirmPaid!==true) throw new PayrollError("Confirm that payment has actually been made");
      if(body.employeeId!==undefined && typeof body.employeeId!=="string") throw new PayrollError("Invalid employee");
      if(body.employeeId && !existing.employees.some((p:any)=>p.id===body.employeeId)) throw new PayrollError("Employee is not on this payroll",404);
      // Idempotent: never overwrite an already recorded payment timestamp.
      const selected=existing.employees.filter((p:any)=>p.status==="pending"&&(!body.employeeId||p.id===body.employeeId));
      if(!selected.length) return {success:true,status:existing.status};
      const now=new Date();
      for(const employee of selected){
        employee.status="paid";employee.paidAt=now;employee.paidBy=admin.id;
      }
      existing.paidCount=existing.employees.filter((p:any)=>p.status==="paid").length;
      existing.paidAmount=money(existing.employees.filter((p:any)=>p.status==="paid").reduce((sum:number,p:any)=>sum+p.totalDue,0));
      if(existing.paidCount===existing.employeeCount){
        existing.status="paid";existing.paidAt=now;existing.paidBy=admin.id;existing.paidByName=admin.name;
      }
      await existing.save({session});
      return {success:true,status:existing.status};
    });
    return NextResponse.json(result);
  } catch(e){return errorResponse(e);}
}
