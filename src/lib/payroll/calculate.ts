import { createHash } from "crypto";
import type { ClientSession } from "mongoose";
import User from "@/models/User";
import PreOrder from "@/models/PreOrder";
import DirectSale from "@/models/DirectSale";
import ProductInventory from "@/models/ProductInventory";
import ForeignInventory from "@/models/ForeignInventory";
import Product from "@/models/Product";
import CommissionSettings from "@/models/CommissionSettings";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import { appliesToPeriod } from "./adjustmentSchedule";
import { periodBounds, PayrollError, type Period } from "./calendar";

type AdjustmentDetail={id:string;type:"bonus"|"deduction";amount:number;reason:string;date:string;recurring:boolean;targetPeriodStart:string|null};
export type PayrollEmployee={
  id:string;firstName:string;lastName:string;role:string;baseSalary:number;commission:number;bonuses:number;deductions:number;totalDue:number;
  adjustmentDetails:AdjustmentDetail[];status:"pending"|"paid";paidAt?:Date|null;
};
export const money=(n:number)=> {
  if(!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))) throw new PayrollError("Invalid payroll amount; verify salary, commission and adjustments",409);
  return Math.round((n+Number.EPSILON)*100)/100;
};
const stringId=(id:unknown)=>String(id??"");
const unique=(ids:unknown[])=>[...new Set(ids.map(stringId).filter(Boolean))];

export async function calculatePayroll(period:Period, firstUnprocessed:string, session?:ClientSession) {
  const dbSession=session??null;
  const {startDate,endExclusive}=periodBounds(period);
  const settings=await CommissionSettings.findOne({isSingleton:true}).session(dbSession).lean();
  const defaultRate=settings?.defaultPercentage??1.5;
  const rules=settings?.rules??[];
  const allUsers:any[]=await User.find({}).select("firstName lastName userRole salary payrollEnabled").session(dbSession).lean();
  const users=allUsers.filter(u=>u.payrollEnabled!==false);
  const adjustments:any[]=(await PayrollAdjustment.find({processed:{$ne:true},deletedAt:null})
    .select("user type amount reason date targetPeriodStart recurring recurringEndDate lastAppliedPeriod")
    .sort({_id:1}).session(dbSession).lean()).filter(a=>appliesToPeriod(a,period.start,firstUnprocessed));

  const vendorIds=users.filter(u=>u.userRole==="vendor").map(u=>u._id);
  const match={createdBy:{$in:vendorIds},deliveredAt:{$gte:startDate,$lt:endExclusive},status:"delivered"};
  // Load each sales collection once, avoiding large signatures and per-vendor N+1 queries.
  // All database operations using a transaction session are sequential.
  const orders:any[]=vendorIds.length?await PreOrder.find(match).select("number createdBy products.productInventory products.inventoryModel products.actualCost products.pickedQuantity products.deliveredQuantity").session(dbSession).lean():[];
  const directSales:any[]=vendorIds.length?await DirectSale.find(match).select("number createdBy products.product products.unitPrice products.quantity").session(dbSession).lean():[];
  const poLines=orders.flatMap(o=>o.products??[]);
  const mainIds=unique(poLines.filter(p=>p.inventoryModel!=="ForeignInventory").map(p=>p.productInventory));
  const foreignIds=unique(poLines.filter(p=>p.inventoryModel==="ForeignInventory").map(p=>p.productInventory));
  const mainInv:any[]=mainIds.length?await ProductInventory.find({_id:{$in:mainIds}}).select("product").session(dbSession).lean():[];
  const foreignInv:any[]=foreignIds.length?await ForeignInventory.find({_id:{$in:foreignIds}}).select("product").session(dbSession).lean():[];
  const main=new Map(mainInv.map(i=>[String(i._id),i.product]));
  const foreign=new Map(foreignInv.map(i=>[String(i._id),i.product]));
  const productIds=unique([...mainInv.map(i=>i.product),...foreignInv.map(i=>i.product),...directSales.flatMap(o=>(o.products??[]).map((p:any)=>p.product))]);
  const products:any[]=productIds.length?await Product.find({_id:{$in:productIds}}).select("brand productType").session(dbSession).lean():[];
  const productById=new Map(products.map(p=>[String(p._id),p]));
  const commissions=new Map<string,number>();

  function calculateLineItem(price:number,qty:number,product:any,documentNumber:string) {
    if(!Number.isFinite(price)||!Number.isFinite(qty)) throw new PayrollError(`Invalid commission quantities or price on ${documentNumber}`,409);
    if(qty<=0||price<=0) return 0;
    if(!product) throw new PayrollError(`Missing product reference on ${documentNumber}; verify commission before processing payroll`,409);
    let appliedRate=defaultRate;
    const activeRule=rules.find((r:any)=>r.ruleType==="brand"&&stringId(r.targetId)===stringId(product.brand)) ??
      rules.find((r:any)=>r.ruleType==="category"&&stringId(r.targetId)===stringId(product.productType));
    if(activeRule){
      const tier=activeRule.tiers.find((t:any)=>price>=t.minPrice&&(t.maxPrice===null||price<=t.maxPrice));
      if(tier) appliedRate=tier.percentage;
    }
    return price*qty*(appliedRate/100);
  }
  for(const order of orders){
    let commission=0;
    for(const p of order.products??[]){
      const inventory=(p.inventoryModel==="ForeignInventory"?foreign:main).get(String(p.productInventory));
      commission+=calculateLineItem(p.actualCost??0,p.deliveredQuantity??p.pickedQuantity??0,productById.get(stringId(inventory)),order.number);
    }
    const key=String(order.createdBy);
    commissions.set(key,(commissions.get(key)??0)+commission);
  }
  for(const order of directSales){
    let commission=0;
    for(const p of order.products??[]) commission+=calculateLineItem(p.unitPrice??0,p.quantity??0,productById.get(stringId(p.product)),order.number);
    const key=String(order.createdBy);
    commissions.set(key,(commissions.get(key)??0)+commission);
  }

  const userIds=new Set(users.map(u=>String(u._id)));
  const warnings:string[]=[];
  const excludedIds=new Set(allUsers.filter(u=>u.payrollEnabled===false).map(u=>String(u._id)));
  let excludedAdjustments=0;
  const notices:string[]=[];
  if(excludedIds.size)notices.push(`${excludedIds.size} user(s) excluded from payroll by management.`);
  const byUser=new Map<string,AdjustmentDetail[]>();
  for(const a of adjustments){
    const id=String(a.user);
    if(excludedIds.has(id)){excludedAdjustments++;continue;}
    if(!userIds.has(id)){warnings.push(`Adjustment ${a._id} refers to a missing employee and was not included.`);continue;}
    if(!["bonus","deduction"].includes(a.type)||!Number.isFinite(a.amount)||a.amount<0) throw new PayrollError(`Invalid payroll adjustment ${a._id}`,409);
    const items=byUser.get(id)??[];
    items.push({id:String(a._id),type:a.type,amount:money(a.amount),reason:a.reason??"",date:new Date(a.date).toISOString(),recurring:a.recurring===true,targetPeriodStart:a.targetPeriodStart??null});
    byUser.set(id,items);
  }
  if(excludedAdjustments)notices.push(`${excludedAdjustments} adjustment(s) belong to excluded users. One-time entries remain pending; recurring entries skip this cycle.`);
  const rows:PayrollEmployee[]=users.map(u=>{
    const id=String(u._id), adjustmentDetails=byUser.get(id)??[];
    const baseSalary=money((u.salary??0)*period.businessDays);
    const commission=money(commissions.get(id)??0);
    const bonuses=money(adjustmentDetails.filter(a=>a.type==="bonus").reduce((s,a)=>s+a.amount,0));
    const deductions=money(adjustmentDetails.filter(a=>a.type==="deduction").reduce((s,a)=>s+a.amount,0));
    const totalDue=money(baseSalary+commission+bonuses-deductions);
    if(totalDue<0) warnings.push(`${u.firstName} ${u.lastName} has a negative payroll total. Review deductions before processing.`);
    return {id,firstName:u.firstName||"Unknown",lastName:u.lastName||"",role:u.userRole,baseSalary,commission,bonuses,deductions,totalDue,adjustmentDetails,status:"pending"};
  });
  const rank=(role:string)=>({admin:0,vendor:1,warehouse:2,driver:3}[role]??4);
  rows.sort((a,b)=>rank(a.role)-rank(b.role)||a.firstName.localeCompare(b.firstName)||a.id.localeCompare(b.id));
  const totalDue=money(rows.reduce((s,p)=>s+p.totalDue,0));
  const token=createHash("sha256").update(JSON.stringify({period:{start:period.start,end:period.end,payday:period.payday,frequency:period.frequency,workdays:period.workdays,businessDays:period.businessDays},rows,warnings,notices})).digest("hex");
  return {rows,totalDue,token,warnings,notices};
}
