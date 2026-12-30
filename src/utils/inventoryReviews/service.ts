import mongoose, {type ClientSession} from "mongoose";
import { createHash } from "node:crypto";
import InventoryReview from "@/models/InventoryReview";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import CounterInventoryAdjustment from "@/models/CounterInventoryAdjustment";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import Product from "@/models/Product";
import User from "@/models/User";
import "@/models/Brand";
import PreOrder from "@/models/PreOrder";
import { getInventoryModel,getInventoryModelName,getInventoryQuery,type InventoryLocation } from "@/utils/inventoryResolver";
import { lotCoverageIssue,unreservedLotQuantity } from "@/utils/inventoryAdjustments/lotCoverage";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { phoenixReviewScope,inventoryReviewScope,remainingReviewQuantity,reviewTotals,wholeReviewQuantity as qty,planGroupedResolutions,withdrawnPendingQuantity,optionalComment,reviewActions,type ReviewReason,resolutionLabels } from "./planning";
import { restoreInactiveLots,sliceInactiveLots,withdrawInactiveLots } from "@/lib/inventory/inactiveLots";
import { lockPayrollSettings } from "@/lib/payroll/lock";
import { money } from "@/lib/payroll/calculate";
import { DateTime } from "luxon";

export const scope=phoenixReviewScope;
export function fail(message:string,status=409):never { throw new InventoryAdjustmentError(message,status); }
export function id(value:unknown):string {
  if(typeof value!=="string"||!/^[a-f0-9]{24}$/i.test(value))fail("Invalid ID",400);
  return value.toLowerCase();
}
export function reviewSnapshot(reviews:any[]) {
  return createHash("sha256").update(JSON.stringify(reviews.map(r=>[
    String(r._id),r.quantity,r.resolvedQuantity??0,r.differenceReason,r.lotWithdrawalVersion??0,new Date(r.createdAt??0).getTime(),
  ]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))).digest("hex");
}
const pendingQuery=(inventoryId:any,location:InventoryLocation)=>({inventoryLocation:location,status:"pending",
  "products":{$elemMatch:{productInventory:inventoryId,"adjustments":{$elemMatch:{inventoryField:"inactiveInventory",lineStatus:"pending"}}}}});
export const pendingInactiveRequest=(inventoryId:any,location:InventoryLocation,session?:ClientSession)=>InventoryAdjustment.findOne(pendingQuery(inventoryId,location)).select("_id number").session(session??null).lean();
const warehouseFilter=(location:InventoryLocation,productId:string)=>({product:productId,...getInventoryQuery(location)});
const employeeFilter={payrollEnabled:{$ne:false},isActive:{$ne:false}};
type Actor={id:unknown;name:string};
const validPrice=(v:unknown):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>0&&money(v)>0;

export async function detail(productId:string,location:InventoryLocation="phoenix") {
  const product=await Product.findById(productId).select("name sku upc unitCost unitPrice brand").populate("brand","name").lean();
  const inventory:any=await getInventoryModel(location).findOne(warehouseFilter(location,productId)).lean();
  if(!product||!inventory)fail("Product or warehouse inventory not found",404);
  const reviews=await InventoryReview.find({...inventoryReviewScope(location),product:productId,status:"pending"})
    .select("quantity resolvedQuantity differenceReason source generatedBy authorizedBy createdAt lotWithdrawalVersion")
    .populate("generatedBy","firstName lastName").populate("authorizedBy","firstName lastName")
    .populate({path:"source",model:PreOrder,select:"number"}).sort({createdAt:1,_id:1}).lean();
  const users=await User.find(employeeFilter).select("firstName lastName userRole location").sort({firstName:1,lastName:1}).lean();
  const pendingRequest=await pendingInactiveRequest(inventory._id,location);
  return {product,inventoryLocation:location,pendingRequest,inventory:{
    currentInventory:inventory.currentInventory,preSavedInventory:inventory.preSavedInventory,inactiveInventory:inventory.inactiveInventory,snapshotAt:inventory.updatedAt,
    lots:(inventory.lots??[]).map((l:any)=>({_id:l._id,lotNumber:l.lotNumber,currentQty:l.currentQty,onRouteReservedQty:l.onRouteReservedQty??0,cost:l.cost,expirationDate:l.expirationDate})),
  },reviews:reviews.map(r=>({...r,remainingQuantity:remainingReviewQuantity(r)})),groups:reviewTotals(reviews),reviewSnapshot:reviewSnapshot(reviews),users};
}

// Submission reserves the request, not physical stock. No review resolution,
// counter/lot movement or deduction is made until an admin approves.
export async function requestInactiveReconciliation(productId:string,body:any,actor:Actor,location:InventoryLocation="phoenix") {
  if(body?.verified!==true)fail("Confirm physical verification first",400);
  const Inventory=getInventoryModel(location);
  const session=await mongoose.startSession();
  try {
    let result:any;
    await session.withTransaction(async()=>{
      const inventory:any=await Inventory.findOne(warehouseFilter(location,productId)).session(session).lean();
      if(!inventory)fail("Warehouse inventory not found",404);
      if(await pendingInactiveRequest(inventory._id,location,session))fail("An inactive reconciliation request is already pending for this product");
      const all:any[]=await InventoryReview.find({...inventoryReviewScope(location),product:productId,status:"pending"}).session(session).lean();
      if(body.reviewSnapshot!==reviewSnapshot(all))fail("Pending reviews changed; reopen the reconciliation");
      if(typeof body.snapshotAt!=="string"||Date.parse(body.snapshotAt)!==new Date(inventory.updatedAt).getTime())fail("Inventory changed; refresh and verify again");
      const pending=all.reduce((n,r)=>qty(n+remainingReviewQuantity(r)),0),inactive=qty(inventory.inactiveInventory);
      if(inactive<pending)fail("Inactive balance is below pending review quantities; investigate before requesting");
      const plan=planGroupedResolutions(all,body.groups);
      const product:any=await Product.findById(productId).select("name sku upc brand unitCost unitPrice weight unit caseSize vendorSku").populate("brand","name").session(session).lean();
      if(!product)fail("Product not found",404);
      const lines=plan.flatMap(s=>s.resolutions);
      const total=lines.reduce((n,r)=>qty(n+r.quantity),0),restoredQuantity=lines.filter(r=>r.action==="restoreToCurrent").reduce((n,r)=>qty(n+r.quantity),0);
      if(!total||total>pending||total>inactive)fail("Invalid resolution quantity");
      const charged=lines.filter(r=>r.financialDisposition==="charge");
      const unitPrice=validPrice(product.unitPrice)?money(product.unitPrice):null;
      if(charged.length&&unitPrice===null)fail("Set a valid product unit price before requesting an employee deduction");
      if(charged.length&&body.expectedUnitPrice!==unitPrice)fail("Product unit price changed; reopen the request to verify the deduction");
      const userIds=[...new Set(charged.map(r=>r.responsibleUser!))];
      const users:any[]=userIds.length?await User.find({_id:{$in:userIds},...employeeFilter}).select("firstName lastName").session(session).lean():[];
      const names=new Map(users.map(u=>[String(u._id),[u.firstName,u.lastName].filter(Boolean).join(" ")]));
      for(const r of charged){
        if(!names.has(r.responsibleUser!))fail("The selected employee is no longer active or included in payroll");
        r.responsibleUserName=names.get(r.responsibleUser!);
        r.financialAmount=money(unitPrice!*r.quantity);
        if(!Number.isFinite(r.financialAmount)||r.financialAmount<=0)fail("Invalid employee deduction amount");
      }
      const chargeAmount=money(charged.reduce((n,r)=>n+(r.financialAmount??0),0));
      // Serialize competing requests and legacy reconciliation with the same
      // inventory document. Do not alter counts or its last movement timestamp.
      const lock=await Inventory.updateOne({_id:inventory._id,...getInventoryQuery(location),updatedAt:inventory.updatedAt},{$inc:{__v:1}},{session,timestamps:false});
      if(lock.matchedCount!==1)fail("Inventory changed; refresh and verify again");
      const counter=await CounterInventoryAdjustment.findOneAndUpdate({name:"inventoryAdjustment"},{$inc:{seq:1}},{new:true,upsert:true,session,setDefaultsOnInsert:true});
      if(!counter)throw new Error("Counter unavailable");
      const now=new Date(), requestNotes=optionalComment(body.requestNotes);
      const [created]=await InventoryAdjustment.create([{
        number:`IA-${String(counter.seq).padStart(6,"0")}`,inventoryLocation:location,status:"pending",
        products:[{product:productId,productInventory:inventory._id,inventoryModel:getInventoryModelName(location),
          productSnapshot:{name:product.name,sku:product.sku,upc:product.upc,brand:product.brand?.name,unitCost:product.unitCost,weight:product.weight,unit:product.unit,caseSize:product.caseSize,vendorSku:product.vendorSku},
          adjustments:[{inventoryField:"inactiveInventory",adjustmentType:"inactiveReconciliation",originalQuantity:inactive,requestedQuantity:inactive-total,
            requestedDifference:-total,inventorySnapshotAt:inventory.updatedAt,requestReason:"Inactive inventory reconciliation",
            inactiveReconciliation:{unitPrice,restoredQuantity,chargeAmount,sources:plan}}]}],
        requestedBy:actor.id,requestedByName:actor.name,requestedAt:now,requestNotes,
        history:[{action:"created",performedBy:actor.id,performedByName:actor.name,performedAt:now,notes:requestNotes}],
      }],{session});
      result={success:true,id:String(created._id),number:created.number,status:"pending",requestedQuantity:total};
    });
    return result;
  }finally{await session.endSession();}
}

const today=()=>DateTime.now().setZone("America/Phoenix").toISODate()!;
// All writes are part of the approval transaction owned by the adjustment API.
export async function applyInactiveReconciliation({doc,product,line,location,actor,session,chargeAuthorized}:{
  doc:any;product:any;line:any;location:InventoryLocation;actor:Actor;session:ClientSession;chargeAuthorized:boolean;
}) {
  if(!session.inTransaction())fail("An active transaction is required",500);
  const saved=line.inactiveReconciliation;
  if(!saved||!Array.isArray(saved.sources)||!saved.sources.length)fail("Inactive request details are missing");
  const Inventory=getInventoryModel(location);
  const inventory:any=await Inventory.findOne({_id:product.productInventory,...warehouseFilter(location,String(product.product))}).session(session);
  if(!inventory)fail("Inventory record not found",404);
  const reviews:any[]=await InventoryReview.find({...inventoryReviewScope(location),product:product.product,status:"pending"}).session(session).lean();
  const allPending=reviews.reduce((n,r)=>qty(n+remainingReviewQuantity(r)),0), legacyBefore=allPending-withdrawnPendingQuantity(reviews);
  const inactiveBefore=qty(inventory.inactiveInventory),currentBefore=qty(inventory.currentInventory),presaved=qty(inventory.preSavedInventory);
  if(inactiveBefore<allPending)fail("Inactive balance is below pending reviews; reconcile historical discrepancies first");
  const total=-line.requestedDifference;
  if(!Number.isSafeInteger(total)||total<=0||total>inactiveBefore)fail("Inactive balance no longer covers the approved quantity");
  const extraInactive=inactiveBefore-allPending;
  const byId=new Map(reviews.map(r=>[String(r._id),r]));
  const requestedLines:any[]=saved.sources.flatMap((x:any)=>x.resolutions);
  const charged=requestedLines.filter(r=>r.financialDisposition==="charge");
  if(charged.length&&!chargeAuthorized)fail("Confirm that the employee charges are authorized before approving",400);
  const employees=new Map<string,{amount:number;quantity:number}>();
  for(const r of charged){
    const key=id(String(r.responsibleUser));
    if(!validPrice(saved.unitPrice)||money(saved.unitPrice*qty(r.quantity))!==r.financialAmount)fail("Employee charge amount does not match the saved product unit price");
    const previous=employees.get(key)??{amount:0,quantity:0};
    employees.set(key,{amount:money(previous.amount+r.financialAmount),quantity:qty(previous.quantity+r.quantity)});
  }
  const payrollIds=new Map<string,any>();
  if(employees.size){
    // Same lock as payroll processing, so approved deductions cannot slip
    // into a payroll run that has already been finalized.
    await lockPayrollSettings(session);
    const eligible=await User.find({_id:{$in:[...employees.keys()]},...employeeFilter}).select("_id").session(session).lean();
    if(eligible.length!==employees.size)fail("An employee selected for a charge is no longer active or payroll-enabled");
    for(const [employee,charge] of employees){
      const [deduction]=await PayrollAdjustment.create([{user:employee,type:"deduction",amount:charge.amount,
        reason:`Inactive inventory ${doc.number}: ${product.productSnapshot?.sku??product.product} (${charge.quantity} units × $${saved.unitPrice.toFixed(2)})`,
        date:new Date(),processed:false,recurring:false,targetPeriodStart:null,createdBy:actor.id,sourceInventoryAdjustment:doc._id}],{session});
      payrollIds.set(employee,deduction._id);
    }
  }
  let freeBefore:number;
  try{freeBefore=unreservedLotQuantity(inventory.lots??[]);}catch(e){fail(e instanceof Error?e.message:"Invalid lot stock");}
  const movements:any[]=[],seen=new Set<string>();
  let resolved=0,restored=0,legacyResolved=0,impact=0;
  const now=new Date();
  for(const source of saved.sources){
    const key=String(source.reviewId),review=byId.get(key);
    if(seen.has(key)||!review||qty(review.resolvedQuantity??0)!==source.expectedResolved||review.differenceReason!==source.reason||
      (review.lotWithdrawalVersion??0)!==(source.lotWithdrawalVersion??0))fail("A source review changed since this request was submitted. Reject and request again.");
    seen.add(key);
    const initial=qty(review.resolvedQuantity??0),priorRestored=qty(review.restoredQuantity??0),priorLoss=qty(review.confirmedLossQuantity??0);
    if(initial!==priorRestored+priorLoss)fail("Historical resolution quantities do not match");
    const remaining=remainingReviewQuantity(review);
    const tracked=review.lotWithdrawalVersion===1;
    let count=0,found=0;
    const resolutions:any[]=[];
    const before={currentInventory:inventory.currentInventory,inactiveInventory:inventory.inactiveInventory};
    for(const r of source.resolutions){
      const n=qty(r.quantity);
      if(!n||count+n>remaining||!(reviewActions[source.reason as ReviewReason] as readonly string[]|undefined)?.includes(r.action))fail("Invalid stored resolution");
      if(!["notApplicable","charge","writeOff","other"].includes(r.financialDisposition)||(r.action==="restoreToCurrent"&&r.financialDisposition!=="notApplicable")||
        (["confirmedDamaged","confirmedExpired"].includes(r.action)&&r.financialDisposition==="notApplicable"))fail("Invalid stored financial disposition");
      const restore=r.action==="restoreToCurrent", previousOffset=initial+count;
      let lotAdjustments:any[]=[],withdrawn:any[]=[],treatment="unchanged";
      try{
        if(tracked){
          withdrawn=sliceInactiveLots(review.inactiveLotAllocations,review.quantity,previousOffset,n);
          if(restore){lotAdjustments=restoreInactiveLots(inventory.lots??[],withdrawn,today());treatment="restoreLots";}
        }else if(!restore){
          // Confirmed by owner: legacy units remained in lots. Remove only
          // now, using unreserved FIFO; never deduct a new tracked loss twice.
          lotAdjustments=withdrawInactiveLots(inventory.lots??[],n);treatment="deductLots";
        }
      }catch(e){fail(e instanceof Error?e.message:"Inactive lot movement failed");}
      const actualCost=lotAdjustments.reduce((s,l)=>s+l.difference*l.unitCost,0);
      if(!Number.isFinite(actualCost))fail("Invalid lot cost impact");
      movements.push(...lotAdjustments);impact+=actualCost;
      count=qty(count+n);if(restore)found=qty(found+n);
      const accounting=r.financialDisposition!=="notApplicable",charge=r.financialDisposition==="charge";
      const financialAmount=charge?r.financialAmount:accounting?money((tracked?withdrawn:lotAdjustments).reduce((s,l)=>s+l.quantity*l.unitCost,0)):null;
      if(accounting&&(!Number.isFinite(financialAmount)||financialAmount<0))fail("Invalid financial amount");
      resolutions.push({action:r.action,quantity:n,notes:resolutionLabels[r.action],additionalComments:r.additionalComments??"",
        lotTreatment:treatment,lotAdjustments,actualCostImpact:money(actualCost),financialDisposition:r.financialDisposition,
        responsibleUser:charge?r.responsibleUser:null,responsibleUserName:charge?r.responsibleUserName:"",
        financialAmount,costBasis:charge?"productUnitPrice":accounting?"lotCost":"notApplicable",financialNotes:r.financialNotes??"",
        accountingStatus:charge?"processed":accounting?"pending":"notRequired",payrollAdjustment:charge?payrollIds.get(String(r.responsibleUser)):null,
        accountingProcessedBy:charge?actor.id:null,accountingProcessedAt:charge?now:null,
        reconciliationBatchId:doc._id,resolvedBy:actor.id,resolvedByName:actor.name,resolvedAt:now});
    }
    if(!count)fail("No source resolution quantities");
    if(!tracked)legacyResolved=qty(legacyResolved+count);
    resolved=qty(resolved+count);restored=qty(restored+found);
    inventory.inactiveInventory=qty(inventory.inactiveInventory-count);
    inventory.currentInventory=qty(inventory.currentInventory+found);
    const update=await InventoryReview.updateOne({_id:review._id,product:product.product,status:"pending",...inventoryReviewScope(location)},{
      $push:{resolutions:{$each:resolutions}},
      $set:{inventoryLocation:location,status:count===remaining?"reviewed":"pending",resolvedQuantity:initial+count,restoredQuantity:priorRestored+found,
        confirmedLossQuantity:priorLoss+count-found,resolvedBy:actor.id,resolvedByName:actor.name,resolvedAt:now,reconciliationBatchId:doc._id,
        inventoryBeforeResolution:before,inventoryAfterResolution:{currentInventory:inventory.currentInventory,inactiveInventory:inventory.inactiveInventory}},
    },{session,runValidators:true,strict:"throw"});
    if(update.modifiedCount!==1)fail("Review changed during reconciliation");
  }
  if(resolved!==total||restored!==saved.restoredQuantity)fail("Stored request totals do not match");
  let freeAfter:number;
  try{freeAfter=unreservedLotQuantity(inventory.lots??[]);}catch(e){fail(e instanceof Error?e.message:"Invalid lot stock");}
  // The user confirmed historical review units remain represented in lots.
  // Preserve coverage for the unresolved legacy units too.
  const legacyAfter=legacyBefore-legacyResolved;
  if(freeAfter<inventory.currentInventory+presaved+legacyAfter)fail("Insufficient lot coverage for available, presaved and remaining legacy inactive stock. Verify the lot balances first.");
  const issue=lotCoverageIssue({freeBefore,freeAfter,currentBefore,currentAfter:inventory.currentInventory,presaved,
    inactiveBefore:legacyBefore+extraInactive,inactiveAfter:legacyAfter+extraInactive});
  if(issue)fail(issue);
  const inventoryConflictAcknowledged=inactiveBefore!==line.originalQuantity||new Date(inventory.updatedAt).getTime()!==new Date(line.inventorySnapshotAt).getTime();
  await inventory.save({session});
  return {approvedQuantity:inventory.inactiveInventory,approvedDifference:-resolved,inventoryBeforeAdjustment:inactiveBefore,
    inventoryAfterAdjustment:inventory.inactiveInventory,actualCostImpact:money(impact),lotAdjustments:movements,
    inventoryConflictAcknowledged,
    restoredQuantity:restored,payrollAdjustmentIds:[...payrollIds.values()]};
}
