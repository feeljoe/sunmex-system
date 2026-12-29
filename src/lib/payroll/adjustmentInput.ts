import { PayrollError } from "./calendar";
import { money } from "./calculate";
import User from "@/models/User";
export const validObjectId=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{24}$/i.test(value);
export async function validateAdjustment(body:any){
  if(!body||!validObjectId(body.userId)||!["bonus","deduction"].includes(body.type)||
    !["number","string"].includes(typeof body.amount)||!String(body.amount).trim()||
    typeof body.reason!=="string"||!body.reason.trim()||body.reason.trim().length>1000)throw new PayrollError("Select an employee, adjustment type, amount and reason");
  const amount=Number(body.amount);
  if(!Number.isFinite(amount)||amount<=0||money(amount)<=0)throw new PayrollError("Enter a positive adjustment amount");
  if(!await User.exists({_id:body.userId}))throw new PayrollError("Employee not found",404);
  return {user:body.userId,type:body.type,amount:money(amount),reason:body.reason.trim()};
}
