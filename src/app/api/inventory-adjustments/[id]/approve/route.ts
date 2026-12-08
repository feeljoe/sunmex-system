import mongoose from "mongoose";
import { applyPhysicalAdjustment } from "@/utils/inventoryAdjustments/applyPhysicalAdjustment";
import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { isReservedInventoryField, type InventoryField } from "@/types/inventoryAdjustment";
import { getInventoryAllocationSnapshot } from "@/utils/inventoryAdjustments/getInventoryAllocationSnapshot";
import { applyReservedCounterAdjustment } from "@/utils/inventoryAdjustments/applyReservedCounterAdjustment";
import { toAllocationSnapshot } from "@/utils/inventoryAdjustments/toAllocationSnapshot";
import { getInventoryModelName } from "@/utils/inventoryResolver";
import { closeHistoricalDocuments } from "@/utils/inventoryAdjustments/historicalDocuments";
const fail = (message:string,status=409):never => {throw new InventoryAdjustmentError(message,status);};
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}) {
  try {
    const user = await getInventoryAdjustmentUser(true);
    const {id} = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) fail("Invalid request ID",400);
    const body = await req.json().catch(()=>null);
    if (!body || !Array.isArray(body.decisions) || !body.decisions.length || body.decisions.length>800 || typeof body.notes!=="string" || body.notes.trim().length>1000) fail("Invalid review",400);
    const decisions = new Map<string,any>();
    for (const d of body.decisions) {
      if (!d || typeof d.id!=="string" || decisions.has(d.id) || !["approved","rejected"].includes(d.decision) || typeof d.notes!=="string" || !d.notes.trim() || d.notes.trim().length>1000) fail("Every line needs a decision and reason",400);
      decisions.set(d.id,d);
    }
    const session=await mongoose.startSession();
    try {
      let result: any;
      await session.withTransaction(async()=>{
        const doc:any=await InventoryAdjustment.findById(id).session(session);
        if (!doc || doc.status!=="pending") fail("Request is missing or already finalized");
        const location=resolveAdjustmentLocation(user,doc.inventoryLocation);
        const lines=doc.products.flatMap((p:any)=>p.adjustments.map((a:any)=>({p,a})));
        if (lines.length!==decisions.size || lines.some(({a}:any)=>!decisions.has(String(a._id)) || a.lineStatus!=="pending")) fail("Review must cover every pending line");
        const approved=lines.filter(({a}:any)=>decisions.get(String(a._id)).decision==="approved");
        const historical=approved.filter(({a}:any)=>a.adjustmentType==="historicalDocumentReconciliation");
        if (historical.length && approved.length!==1) fail("For this test stage, approve historical closure separately from other adjustments");
        if (approved.length && process.env.NODE_ENV!=="development") throw new InventoryAdjustmentError("Inventory adjustment approvals are currently only enabled in development mode",403);
        for (const {p,a} of approved) if (a.adjustmentType==="physicalCount" && approved.filter((x:any)=>String(x.p.productInventory)===String(p.productInventory)).length!==1) fail("Approve physical adjustments separately from other approved adjustments on the same inventory record");
        if (approved.length && body.verified!==true) fail("Confirm independent verification of inventory, documents and lot reservations",400);
        const now=new Date(); const changes:any[]=[];
        for (const {p,a} of lines) {
          const d=decisions.get(String(a._id));
          a.reviewedBy=user.id; a.reviewedAt=now; a.reviewNotes=d.notes.trim();
          if (d.decision==="rejected") {a.lineStatus="rejected";}
          else {
            if(p.inventoryModel!==getInventoryModelName(location)) fail("Inventory model mismatch");
            const field=a.inventoryField as InventoryField;
            
            if (!["notApplicable","charge","writeOff","other"].includes(d.disposition)) fail("Select a financial disposition",400);
            if (a.adjustmentType==="physicalCount") {
              if (field!=="currentInventory" && field!=="inactiveInventory") throw new InventoryAdjustmentError("Invalid physical inventory field",409);
              if (d.physicalVerified!==true) fail("Confirm the physical count and selected lot treatment",400);
              const applied=await applyPhysicalAdjustment({inventoryId:String(p.productInventory),productId:String(p.product),inventoryLocation:location,field,originalQuantity:a.originalQuantity,requestSnapshotAt:a.inventorySnapshotAt,plan:d.physical,adjustmentNumber:doc.number,adjustmentId:String(a._id),session});
              Object.assign(a,applied);
              if (a.approvedQuantity!==a.requestedQuantity) changes.push({productId:p.product,adjustmentId:a._id,inventoryField:field,field:"authorizedQuantity",previousValue:a.requestedQuantity,newValue:a.approvedQuantity});
              changes.push({productId:p.product,adjustmentId:a._id,inventoryField:field,field:"physicalAdjustmentMode",previousValue:null,newValue:d.physical.mode});
            } else if (a.adjustmentType==="allocationReconciliation") {
              if (!isReservedInventoryField(field)) throw new InventoryAdjustmentError("Invalid reserved inventory field",409);
              const applied=await applyReservedCounterAdjustment({inventoryId:String(p.productInventory),inventoryLocation:location,inventoryField:field,approvedDifference:a.requestedDifference,session});
              Object.assign(a,applied); a.approvedQuantity=applied.inventoryAfterAdjustment;
            } else if (a.adjustmentType==="historicalDocumentReconciliation") {
              if (!isReservedInventoryField(field)) throw new InventoryAdjustmentError("Invalid reserved inventory field",409);
              if (!Array.isArray(d.documentKeys) || d.documentKeys.some((k:unknown)=>typeof k!=="string")) fail("Select historical documents",400);
              const snapshot=await getInventoryAllocationSnapshot({inventoryId:String(p.productInventory),inventoryLocation:location,inventoryField:field,session});
              const selected=await closeHistoricalDocuments(snapshot,a.historicalDocuments,d.documentKeys,a.requestedReconciliationQuantity,session);
              for (const candidate of a.historicalDocuments) if(selected.has(`${candidate.documentModel}:${candidate.documentId}`)){candidate.approved=true;candidate.processedAt=now;}
              a.approvedReconciliationQuantity=a.requestedReconciliationQuantity; a.approvedDifference=0; a.approvedQuantity=snapshot.inventoryQuantity; a.inventoryBeforeAdjustment=snapshot.inventoryQuantity; a.inventoryAfterAdjustment=snapshot.inventoryQuantity; a.approvalAllocationSnapshot=toAllocationSnapshot(snapshot);
            } else fail("Unsupported approval type");
            a.lineStatus="approved"; a.financialDisposition=d.disposition; a.financialDispositionNotes=d.notes.trim();
          }
          changes.push({productId:p.product,adjustmentId:a._id,inventoryField:a.inventoryField,field:"lineStatus",previousValue:"pending",newValue:a.lineStatus});
          if(a.lineStatus==="approved") changes.push({productId:p.product,adjustmentId:a._id,inventoryField:a.inventoryField,field:"inventoryQuantity",previousValue:a.inventoryBeforeAdjustment,newValue:a.inventoryAfterAdjustment});
        }
        doc.status=approved.length===0?"rejected":approved.length===lines.length?"approved":"partiallyApproved";
        doc.reviewedBy=user.id;doc.reviewedAt=now;doc.reviewNotes=body.notes.trim();
        if(approved.length){doc.approvedBy=user.id;doc.approvedByName=user.name;doc.approvedAt=now;doc.appliedAt=now;}
        else {doc.rejectedBy=user.id;doc.rejectedAt=now;doc.rejectionReason=body.notes.trim()||"All adjustment lines rejected";}
        const appliedLines=approved.map(({a}:any)=>a);
        doc.totalCostImpact=appliedLines.length && appliedLines.every((a:any)=>typeof a.actualCostImpact==="number" && Number.isFinite(a.actualCostImpact)) ? Math.round(appliedLines.reduce((sum:number,a:any)=>sum+a.actualCostImpact,0)*100)/100 : null;
        doc.history.push({action:approved.length?"approved":"rejected",performedBy:user.id,performedByName:user.name,performedAt:now,notes:body.notes.trim(),changes});
        await doc.save({session});result={success:true,status:doc.status,number:doc.number};
      });
      return NextResponse.json(result);
    } finally {await session.endSession();}
  } catch(error:any) {if(error instanceof InventoryAdjustmentError)return NextResponse.json({error:error.message},{status:error.status}); console.error("INVENTORY REVIEW ERROR",error);return NextResponse.json({error:"Review failed; refresh and verify request status before retrying"},{status:500});}
}
