import mongoose from "mongoose";
import { NextResponse } from "next/server";
import InventoryReview from "@/models/InventoryReview";
import ProductInventory from "@/models/ProductInventory";
import InactiveLegacyReconciliation from "@/models/InactiveLegacyReconciliation";
import { getInventoryAdjustmentUser } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { scope, id, fail, reviewSnapshot,pendingInactiveRequest } from "@/utils/inventoryReviews/service";
import { lotCoverageIssue, unreservedLotQuantity } from "@/utils/inventoryAdjustments/lotCoverage";
import { remainingReviewQuantity } from "@/utils/inventoryReviews/planning";
function quantity(n: unknown): number { if(typeof n!=="number"||!Number.isSafeInteger(n)||n<0) throw new InventoryAdjustmentError("Invalid inventory or review quantity",409); return n; }
export async function POST(req: Request, {params}: {params: Promise<{productId:string}>}) {
 try {
  const actor=await getInventoryAdjustmentUser(true);
  const productId=id((await params).productId), body=await req.json();
  if(body?.verified!==true||typeof body.notes!=="string"||!body.notes.trim()||body.notes.length>1000) fail("Verification and a reason are required",400);
  if(!Array.isArray(body.reviewIds)||body.reviewIds.length>100) fail("Select at most 100 reviews",400);
  const ids: string[]=body.reviewIds.map(id); if(new Set(ids).size!==ids.length) fail("Duplicate review",400);
  const session=await mongoose.startSession();
  try {
   let result: any;
   await session.withTransaction(async()=>{
    const inv:any=await ProductInventory.findOne({product:productId}).session(session).lean();
    if(!inv) throw new InventoryAdjustmentError("Inventory not found",404);
    if(await pendingInactiveRequest(inv._id,"phoenix",session))fail("A reconciliation request is awaiting management approval");
    if(typeof body.snapshotAt!=="string"||Date.parse(body.snapshotAt)!==new Date(inv.updatedAt).getTime()) fail("Inventory changed; reopen the review");
    const all:any[]=await InventoryReview.find({...scope,product:productId,status:"pending"}).session(session).lean();
    if(body.reviewSnapshot!==reviewSnapshot(all)) fail("Pending reviews changed; reopen the review");
    const pending=all.reduce((s,r)=>quantity(s+remainingReviewQuantity(r)),0), inactive=quantity(inv.inactiveInventory);
    if(body.pending!==pending||body.inactive!==inactive) fail("Balances changed; reopen the review");
    const difference=inactive-pending;
    if(!difference) fail("No legacy discrepancy remains");
    let reduction=0, historical=0, selected:any[]=[];
    if(difference>0){
     if(ids.length) fail("Do not select reviews for an excess counter correction",400);
     reduction=difference;
    }else{
     selected=ids.map(k=>all.find(r=>String(r._id)===k));
     if(selected.some(r=>r?.lotWithdrawalVersion===1))fail("New lot-tracked reviews cannot be closed as historical discrepancies");
     if(!selected.length||selected.some(r=>!r)) fail("Select pending historical reviews",400);
     historical=selected.reduce((s,r)=>quantity(s+remainingReviewQuantity(r)),0);
     if(!historical||historical> -difference) fail("Selected reviews exceed the undocumented deficit; select fewer reviews",409);
    }
    const after=inactive-reduction, pendingAfter=pending-historical;
    if(reduction){
     let free:number;
     try { free=unreservedLotQuantity(inv.lots??[]); }
     catch(e) { fail(e instanceof Error?e.message:"Invalid lot balance"); }
     const issue=lotCoverageIssue({freeBefore:free,freeAfter:free,currentBefore:inv.currentInventory,currentAfter:inv.currentInventory,
      presaved:inv.preSavedInventory,inactiveBefore:inactive,inactiveAfter:after,requireMinimum:false});
     if(issue)fail("Legacy counter correction blocked: "+issue);
    }
    const [audit]=await InactiveLegacyReconciliation.create([{product:productId,inventoryId:inv._id,inventoryLocation:"phoenix",mode:difference>0?"removeUnassignedInactive":"closeHistoricalReviews",pendingBefore:pending,pendingAfter,inactiveBefore:inactive,inactiveAfter:after,currentInventory:quantity(inv.currentInventory),counterReduction:reduction,historicalQuantity:historical,reviews:selected.map(r=>({reviewId:r._id,source:r.source,quantity:remainingReviewQuantity(r),differenceReason:r.differenceReason,generatedBy:r.generatedBy})),notes:body.notes.trim(),authorizedBy:actor.id,authorizedByName:actor.name}],{session});
    for(const r of selected){
     const updated=await InventoryReview.updateOne({_id:r._id,product:productId,status:"pending",...scope},{$set:{status:"reviewed",inventoryLocation:"phoenix",resolvedBy:actor.id,resolvedByName:actor.name,resolvedAt:new Date(),resolvedQuantity:r.quantity,resolutionNotes:`Legacy closure (no physical movement): ${body.notes.trim()}`,reconciliationBatchId:audit._id,inventoryBeforeResolution:{currentInventory:inv.currentInventory,inactiveInventory:inactive},inventoryAfterResolution:{currentInventory:inv.currentInventory,inactiveInventory:after}}},{session,runValidators:true,strict:"throw"});
     if(updated.modifiedCount!==1) fail("Review changed during reconciliation");
    }
    // Write the inventory document even for document-only closure, to serialize with normal picking/resolution writes.
    const updated=await ProductInventory.updateOne({_id:inv._id,inactiveInventory:inactive,updatedAt:inv.updatedAt},{$set:{inactiveInventory:after},$inc:{__v:1}},{session,runValidators:true});
    if(updated.matchedCount!==1) fail("Inventory changed during reconciliation");
    result={success:true,auditId:String(audit._id),inactiveBefore:inactive,inactiveAfter:after,pendingBefore:pending,pendingAfter};
   });
   return NextResponse.json(result);
  }finally{await session.endSession();}
 }catch(e){if(e instanceof InventoryAdjustmentError)return NextResponse.json({error:e.message},{status:e.status}); console.error("LEGACY RECONCILIATION",e);return NextResponse.json({error:"Unable to complete legacy reconciliation"},{status:500});}
}
