import { NextResponse } from "next/server";
import CompanySettings from "@/models/CompanySettings";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import {readLegacyAdjustments} from "@/lib/payroll/legacyAdjustments";
import { addDays, interval, isISODate, nextScheduleStart, PayrollError, validateSchedule } from "@/lib/payroll/calendar";
import { errorResponse, lockPayrollSettings, payrollTransaction, readCalendar, requirePayrollAdmin } from "@/lib/payroll/server";

export async function GET(req:Request) {
  try {
    await requirePayrollAdmin();
    const calendar=await readCalendar();
    const start=new URL(req.url).searchParams.get("start");
    const legacy=!calendar.schedules.length&&isISODate(start)?await readLegacyAdjustments(start):undefined;
    return NextResponse.json({schedules:calendar.schedules,today:calendar.today,nextChangeDate:nextScheduleStart(calendar.periods,calendar.today),legacy});
  } catch(e){return errorResponse(e);}
}
export async function PUT(req:Request) {
  try {
    const admin=await requirePayrollAdmin();
    const body=await req.json();
    if(!body||typeof body!=="object"||Array.isArray(body))throw new PayrollError("Invalid payroll settings");
    const result=await payrollTransaction(async session=>{
      const settings=await lockPayrollSettings(session);
      const calendar=await readCalendar(session,settings);
      const initial=!calendar.schedules.length;
      const start=initial?body.start:nextScheduleStart(calendar.periods,calendar.today);
      if(!start) throw new PayrollError("Unable to determine the next payroll boundary",409);
      if(!initial && body.effectiveStart!==start) throw new PayrollError("Payroll calendar changed. Reload the settings.",409);
      if(initial && body.confirmPriorPaid!==true) throw new PayrollError("Confirm that payroll before the first period is already accounted for");
      if(initial && (typeof start!=="string" || start>calendar.today)) throw new PayrollError("First payroll must start today or earlier");
      const schedule=validateSchedule({...body,start,firstEnd:initial?body.firstEnd:addDays(start,interval(body.frequency)-1)});
      if(initial){
        const legacy=await readLegacyAdjustments(schedule.start,session);
        if(legacy.items.length){
          if(body.legacyToken!==legacy.token || !["archive","carryForward","selected"].includes(body.legacyPolicy)){
            throw new PayrollError("Review the earlier pending bonuses/deductions before activating payroll. Reload the preview if anything changed.",409);
          }
          const available=new Set(legacy.items.map(a=>a.id));
          const archiveIds=body.legacyPolicy==="archive"?[...available]:body.legacyPolicy==="selected"?body.legacyArchiveIds:[];
          if(!Array.isArray(archiveIds)||archiveIds.some(id=>typeof id!=="string"||!available.has(id))||new Set(archiveIds).size!==archiveIds.length)throw new PayrollError("Invalid selection of prior adjustments");
          if(archiveIds.length){
            const result=await PayrollAdjustment.updateMany({_id:{$in:archiveIds},processed:{$ne:true},deletedAt:null},{$set:{processed:true,priorPayrollAcknowledgedAt:new Date(),priorPayrollAcknowledgedBy:admin.id}},{session});
            if(result.modifiedCount!==archiveIds.length)throw new PayrollError("An earlier adjustment changed. Review it again.",409);
          }
        }
      }
      // Retain all historical rules, replacing only an unstarted future rule.
      const rules=(settings.payrollSchedules??[]).filter((s:any)=>s.start<start);
      const result=await CompanySettings.updateOne({key:"main"},{$set:{payrollSchedules:[...rules,{...schedule,configuredAt:new Date(),configuredBy:admin.id}]}},{session,runValidators:true});
      if(result.matchedCount!==1) throw new PayrollError("Company settings changed",409);
      return {success:true,start,priorPayrollThrough:addDays((initial?schedule.start:calendar.schedules[0].start),-1)};
    });
    return NextResponse.json(result);
  } catch(e){return errorResponse(e);}
}
