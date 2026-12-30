import type {ClientSession} from "mongoose";
import CompanySettings from "@/models/CompanySettings";

// Shared by payroll processors and external transactional deduction writers.
export async function lockPayrollSettings(session:ClientSession){
  const settings:any=await CompanySettings.findOneAndUpdate({key:"main"},{$inc:{payrollRevision:1},$setOnInsert:{key:"main"}},{upsert:true,new:true,session,setDefaultsOnInsert:true}).lean();
  return settings;
}
