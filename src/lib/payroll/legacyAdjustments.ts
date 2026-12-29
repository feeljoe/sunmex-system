import {createHash} from "crypto";
import type {ClientSession} from "mongoose";
import User from "@/models/User";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import {periodBounds} from "./calendar";
export async function readLegacyAdjustments(start:string,session?:ClientSession){
  const {startDate}=periodBounds({start,end:start});
  const records:any[]=await PayrollAdjustment.find({processed:{$ne:true},deletedAt:null,date:{$lt:startDate}}).select("user type amount reason date updatedAt").sort({_id:1}).session(session??null).lean();
  const items=records.map(a=>({id:String(a._id),employeeId:String(a.user),type:a.type,amount:a.amount,reason:a.reason,date:new Date(a.date).toISOString(),updatedAt:a.updatedAt??null}));
  const token=createHash("sha256").update(JSON.stringify(items)).digest("hex");
  const users:any[]=items.length?await User.find({_id:{$in:[...new Set(items.map(a=>a.employeeId))]}}).select("firstName lastName").session(session??null).lean():[];
  const names=new Map(users.map(u=>[String(u._id),`${u.firstName??""} ${u.lastName??""}`.trim()]));
  return {items:items.map(a=>({...a,employeeName:names.get(a.employeeId)||`Unknown employee (${a.employeeId})`})),token};
}
