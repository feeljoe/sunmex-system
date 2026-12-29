import { NextResponse } from "next/server";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import { errorResponse,requirePayrollAdmin,payrollTransaction,lockPayrollSettings,readCalendar } from "@/lib/payroll/server";
import { validateAdjustment,validObjectId } from "@/lib/payroll/adjustmentInput";
import { timingInput,stopRecurrence } from "@/lib/payroll/adjustmentSchedule";
import { PayrollError } from "@/lib/payroll/calendar";
import { money } from "@/lib/payroll/calculate";

function history(existing:any,adminId:string,action:"edit"|"endRecurring"|"delete",reason:string){
  return {
    editedAt:new Date(),editedBy:adminId,action,reason,
    previousAmount:existing.amount,previousUser:existing.user,previousType:existing.type,
    previousReason:existing.reason,previousRecurring:existing.recurring??false,
    previousTargetPeriodStart:existing.targetPeriodStart,previousRecurringEndDate:existing.recurringEndDate,
    previousStoppedAt:existing.stoppedAt,previousStoppedBy:existing.stoppedBy,
  };
}

export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const admin=await requirePayrollAdmin();
    const {id}=await params;
    if(!validObjectId(id))throw new PayrollError("Invalid adjustment ID");
    const body=await req.json();
    if(!body||typeof body!=="object"||Array.isArray(body))throw new PayrollError("Invalid adjustment");
    const isEnding=body.action==="endRecurring";
    if(!isEnding&&(typeof body.editReason!=="string"||!body.editReason.trim()||body.editReason.trim().length>1000))throw new PayrollError("An edit reason is required");
    const updated=await payrollTransaction(async session=>{
      const settings=await lockPayrollSettings(session);
      const existing:any=await PayrollAdjustment.findById(id).session(session);
      if(!existing||existing.deletedAt)throw new PayrollError("Adjustment not found",404);
      if(body.expectedProcessed!==undefined&&body.expectedProcessed!==(existing.processed===true))
        throw new PayrollError("This adjustment was processed since you opened it. Refresh and try again.",409);
      const audit=history(existing,admin.id,isEnding?"endRecurring":"edit",isEnding?"Recurring adjustment ended by management":body.editReason.trim());
      if(isEnding){
        const calendar=await readCalendar(session,settings);
        const end=stopRecurrence(existing,body.stopBeforePeriod,calendar.periods,calendar.today);
        existing.recurringEndDate=end;existing.stoppedAt=new Date();existing.stoppedBy=admin.id;
      }else if(existing.processed){
        // Editing the source record for an applied one-time adjustment does
        // not rewrite the payroll snapshot or make the adjustment payable again.
        if((body.userId!==undefined&&body.userId!==String(existing.user))||
          (body.type!==undefined&&body.type!==existing.type)||
          (body.recurring!==undefined&&body.recurring!==(existing.recurring===true))||
          (body.targetPeriodStart!==undefined&&(body.targetPeriodStart??null)!==(existing.targetPeriodStart??null))||
          (body.recurringEndDate!==undefined&&(body.recurringEndDate??null)!==(existing.recurringEndDate??null)))
          throw new PayrollError("A processed adjustment must keep its employee, type and schedule",409);
        const amount=Number(body.amount);
        if(!["number","string"].includes(typeof body.amount)||!String(body.amount).trim()||!Number.isFinite(amount)||amount<=0||money(amount)<=0||
          typeof body.reason!=="string"||!body.reason.trim()||body.reason.trim().length>1000)
          throw new PayrollError("Enter a positive amount and a reason");
        existing.set({amount:money(amount),reason:body.reason.trim()});
      }else{
        const data=await validateAdjustment(body);
        const calendar=await readCalendar(session,settings);
        if(existing.lastAppliedPeriod&&(String(existing.user)!==data.user||existing.type!==data.type))
          throw new PayrollError("An already-applied recurring adjustment must keep the same employee and type",409);
        const timing=timingInput(body,calendar.periods,calendar.today,existing);
        // Extending/removing an old stop resumes only eligible unprocessed
        // periods. Previously saved runs still use their original amounts.
        if(existing.stoppedAt&&(!timing.recurring||!timing.recurringEndDate||timing.recurringEndDate>existing.recurringEndDate)){
          existing.stoppedAt=null;existing.stoppedBy=null;
        }
        existing.set({...data,...timing});
      }
      existing.editHistory.push(audit);
      await existing.save({session});
      return existing;
    });
    return NextResponse.json(updated);
  }catch(e){return errorResponse(e);}
}

export async function DELETE(_req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const admin=await requirePayrollAdmin();
    const {id}=await params;
    if(!validObjectId(id))throw new PayrollError("Invalid adjustment ID");
    await payrollTransaction(async session=>{
      await lockPayrollSettings(session);
      const existing:any=await PayrollAdjustment.findById(id).session(session);
      if(!existing||existing.deletedAt)throw new PayrollError("Adjustment not found",404);
      existing.editHistory.push(history(existing,admin.id,"delete","Adjustment deleted by management"));
      existing.deletedAt=new Date();existing.deletedBy=admin.id;
      await existing.save({session});
    });
    return NextResponse.json({message:"Adjustment successfully deleted"});
  }catch(e){return errorResponse(e);}
}
