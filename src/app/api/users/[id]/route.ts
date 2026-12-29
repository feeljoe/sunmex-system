import { NextResponse } from "next/server";
import User from "@/models/User";
import bcrypt from "bcryptjs";
import {requirePayrollAdmin,payrollTransaction,lockPayrollSettings,errorResponse} from "@/lib/payroll/server";
import {PayrollError} from "@/lib/payroll/calendar";
import {validObjectId} from "@/lib/payroll/adjustmentInput";

const locations=["phoenix","yuma","tucson","elPaso","lasVegas"];
// Preserve referenced employee, sales, route and payroll records.
export async function DELETE(){
  try{
    await requirePayrollAdmin();
    return NextResponse.json({error:"Deactivate the user instead of deleting their history."},{status:405});
  }catch(e){return errorResponse(e);}
}
export async function PUT(){
  return NextResponse.json({error:"Use PATCH to update a user."},{status:405});
}
export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
  try{
    const admin=await requirePayrollAdmin();
    const {id}=await params;
    if(!validObjectId(id))throw new PayrollError("Invalid user ID");
    const body=await req.json();
    if(!body||typeof body!=="object"||Array.isArray(body))throw new PayrollError("Invalid user settings");
    for(const field of ["isActive","payrollEnabled"]){
      if(body[field]!==undefined&&typeof body[field]!=="boolean")throw new PayrollError(`Invalid ${field}`);
    }
    if(body.location!==undefined&&!locations.includes(body.location))throw new PayrollError("Invalid user location");
    if(body.userRole!==undefined&&!["admin","owner","vendor","driver","warehouse","onRoute"].includes(body.userRole))throw new PayrollError("Invalid user role");
    if(body.salary!==undefined&&(!["number","string"].includes(typeof body.salary)||!Number.isFinite(Number(body.salary))||Number(body.salary)<0))throw new PayrollError("Invalid daily salary");
    if(body.password!==undefined&&typeof body.password!=="string")throw new PayrollError("Invalid password");
    if(id===admin.id&&(body.isActive===false||(body.userRole!==undefined&&body.userRole!=="admin")))throw new PayrollError("You cannot deactivate or demote your own administrator account",409);
    const update:Record<string,unknown>={};
    for(const field of ["firstName","lastName","username","email","phoneNumber","userRole","location","isActive","payrollEnabled"]){
      if(body[field]!==undefined)update[field]=body[field];
    }
    if(typeof update.username==="string")update.username=update.username.trim().toLowerCase();
    if(body.salary!==undefined)update.salary=Number(body.salary);
    if(body.password?.trim())update.password=await bcrypt.hash(body.password,10);

    const updated=await payrollTransaction(async session=>{
      // Serialize payroll eligibility changes with payroll processing and
      // administrator-access changes with each other.
      await lockPayrollSettings(session);
      const actor=await User.findById(admin.id).select("isActive userRole").session(session).lean();
      if(!actor||actor.isActive===false||actor.userRole!=="admin")throw new PayrollError("Admin access required",403);
      const existing=await User.findById(id).session(session);
      if(!existing)throw new PayrollError("User not found",404);
      const activeChanged=body.isActive!==undefined&&body.isActive!==(existing.isActive!==false);
      const roleChanged=body.userRole!==undefined&&body.userRole!==existing.userRole;
      const payrollChanged=body.payrollEnabled!==undefined&&body.payrollEnabled!==(existing.payrollEnabled!==false);
      const revoke=activeChanged||roleChanged||!!update.password;
      const changes={...update,...(activeChanged||roleChanged||payrollChanged?{accessUpdatedAt:new Date(),accessUpdatedBy:admin.id}:{})};
      // Advance authVersion on deactivation AND reactivation so old JWTs
      // cannot become valid again. Legacy missing authVersion starts at zero.
      const result=await User.findByIdAndUpdate(id,{$set:changes,...(revoke?{$inc:{authVersion:1}}:{})},{new:true,runValidators:true,session}).select("-password -authVersion");
      if(!result)throw new PayrollError("User not found",404);
      return result;
    });
    return NextResponse.json(updated);
  }catch(e){return errorResponse(e);}
}
