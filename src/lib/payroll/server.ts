import mongoose, {type ClientSession} from "mongoose";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";
import CompanySettings from "@/models/CompanySettings";
import PayrollRun from "@/models/PayrollRun";
import { NextResponse } from "next/server";
import {makePeriods, summarizePeriods, todayISO, type Schedule, type RunSummary, PayrollError} from "./calendar";

export async function requirePayrollAdmin() {
  const session=await getServerSession(authOptions);
  if(!session?.user?.id) throw new PayrollError("Unauthorized",401);
  if(session.user.role!=="admin") throw new PayrollError("Admin access required",403);
  await connectToDatabase();
  const user=await User.findById(session.user.id).select("userRole firstName lastName isActive").lean();
  if(!user || user.isActive===false || user.userRole!=="admin") throw new PayrollError("Admin access required",403);
  return {id:String(user._id),name:[user.firstName,user.lastName].filter(Boolean).join(" ")};
}
export function errorResponse(error:unknown) {
  if(error instanceof PayrollError) return NextResponse.json({error:error.message},{status:error.status});
  console.error("PAYROLL ERROR",error);
  return NextResponse.json({error:"Payroll operation failed. Refresh and verify the current payroll before retrying."},{status:500});
}
export async function payrollTransaction<T>(fn:(session:ClientSession)=>Promise<T>):Promise<T> {
  // Ensure the collection and unique period index exist before transactions.
  await PayrollRun.init();
  const session=await mongoose.startSession();
  try {
    let value!:T;
    await session.withTransaction(async()=>{value=await fn(session)});
    return value;
  } finally {await session.endSession();}
}
export async function lockPayrollSettings(session:ClientSession) {
  const settings:any=await CompanySettings.findOneAndUpdate({key:"main"},{$inc:{payrollRevision:1},$setOnInsert:{key:"main"}},{upsert:true,new:true,session,setDefaultsOnInsert:true}).lean();
  return settings;
}
export async function readCalendar(session?:ClientSession, settingsArg?:any) {
  const settings=settingsArg??await CompanySettings.findOne({key:"main"}).select("payrollSchedules").session(session??null).lean();
  const schedules:Schedule[]=(settings?.payrollSchedules??[]).map((s:any)=>({start:s.start,firstEnd:s.firstEnd,frequency:s.frequency,workdays:s.workdays,daysUntilPayday:s.daysUntilPayday}));
  const today=todayISO();
  const periods=makePeriods(schedules,today);
  const runs:RunSummary[]=await PayrollRun.find({}).select("start status totalDue paidAmount employeeCount paidCount -_id").session(session??null).lean();
  return {today,schedules,periods:summarizePeriods(periods,runs,today)};
}
