import { NextResponse } from "next/server";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import User from "@/models/User";
import { errorResponse,requirePayrollAdmin,payrollTransaction,lockPayrollSettings,readCalendar } from "@/lib/payroll/server";
import { validateAdjustment } from "@/lib/payroll/adjustmentInput";
import { adjustmentTargets,appliesToPeriod,timingInput } from "@/lib/payroll/adjustmentSchedule";

export async function GET(){
  try{
    await requirePayrollAdmin();
    const calendar=await readCalendar();
    const targets=adjustmentTargets(calendar.periods,calendar.today);
    const adjustments:any[]=await PayrollAdjustment.find({deletedAt:null})
      .select("-editHistory")
      .populate("user","firstName lastName payrollEnabled isActive")
      .populate("createdBy","firstName lastName")
      .sort({createdAt:-1}).lean();
    const users=await User.find({}).select("firstName lastName payrollEnabled isActive").sort({firstName:1,lastName:1}).lean();
    const items=adjustments.map(a=>{
      const next=calendar.periods.find(p=>!p.run&&appliesToPeriod(a,p.start,targets.pending?.start??""));
      return {...a,nextPeriod:next?{start:next.start,end:next.end}:null,
        ended:a.recurring===true&&!!a.recurringEndDate&&(a.recurringEndDate<a.targetPeriodStart||!!targets.pending&&a.recurringEndDate<targets.pending.start)};
    });
    return NextResponse.json({items,users,targets,configured:calendar.schedules.length>0});
  }catch(e){return errorResponse(e);}
}
export async function POST(req:Request){
  try{
    const admin=await requirePayrollAdmin();
    const body=await req.json();
    const data=await validateAdjustment(body);
    const adjustment=await payrollTransaction(async session=>{
      const settings=await lockPayrollSettings(session);
      const calendar=await readCalendar(session,settings);
      const timing=timingInput(body,calendar.periods,calendar.today);
      const [created]=await PayrollAdjustment.create([{...data,...timing,date:new Date(),processed:false,createdBy:admin.id}],{session});
      return created;
    });
    return NextResponse.json(adjustment,{status:201});
  }catch(e){return errorResponse(e);}
}
