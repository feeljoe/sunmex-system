import mongoose from "mongoose";
import { applyPhysicalAdjustment } from "@/utils/inventoryAdjustments/applyPhysicalAdjustment";
import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { isReservedInventoryField, type InventoryField } from "@/types/inventoryAdjustment";
import { getInventoryAllocationSnapshot } from "@/utils/inventoryAdjustments/getInventoryAllocationSnapshot";
import { loadAllocationInputs } from "@/utils/inventoryAdjustments/loadAllocationInputs";
import { prepareReservedCounterAdjustment } from "@/utils/inventoryAdjustments/applyReservedCounterAdjustment";
import { toAllocationSnapshot } from "@/utils/inventoryAdjustments/toAllocationSnapshot";
import { getInventoryModel, getInventoryModelName, getInventoryQuery } from "@/utils/inventoryResolver";
import { closeHistoricalDocuments } from "@/utils/inventoryAdjustments/historicalDocuments";
const fail = (message:string,status=409):never => {throw new InventoryAdjustmentError(message,status);};
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}) {
  try {
    const user = await getInventoryAdjustmentUser(true);
    const {id} = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) fail("Invalid request ID",400);
    const body = await req.json().catch(()=>null);
    if (!body || typeof body !== "object") fail("Invalid review",400);
    const notes = body.notes ?? "";
    if (typeof notes !== "string" || notes.trim().length > 1000) fail("Invalid review notes",400);
    const globalDecision = body.decision;
    const useGlobal = globalDecision === "approved" || globalDecision === "rejected";
    if (body.decision !== undefined && !useGlobal) fail("Select approve or reject",400);
    const disposition = body.disposition ?? "notApplicable";
    if (useGlobal && !["notApplicable","charge","writeOff","other"].includes(disposition)) fail("Invalid financial disposition",400);
    const validMap = (value: unknown) => value != null && typeof value === "object" && !Array.isArray(value);
    if (useGlobal && ((body.physicalPlans != null && !validMap(body.physicalPlans)) ||
      (body.historicalSelections != null && !validMap(body.historicalSelections)))) fail("Invalid review details",400);

    // Retain the old request contract for deployed clients, but new clients
    // send one decision; the server expands it over the stored request.
    const legacyDecisions = new Map<string,any>();
    if (!useGlobal) {
      if (!Array.isArray(body.decisions) || !body.decisions.length) fail("Invalid review",400);
      for (const d of body.decisions) {
        const reason = d?.notes ?? "";
        if (!d || typeof d.id!=="string" || legacyDecisions.has(d.id) || !["approved","rejected"].includes(d.decision) || typeof reason!=="string" || reason.trim().length>1000) fail("Invalid line decision",400);
        legacyDecisions.set(d.id,{...d,notes:reason,disposition:d.disposition ?? "notApplicable"});
      }
    }
    const session=await mongoose.startSession();
    try {
      let result: any;
      await session.withTransaction(async()=>{
        const doc:any=await InventoryAdjustment.findById(id).session(session);
        if (!doc || doc.status!=="pending") fail("Request is missing or already finalized");
        const location=resolveAdjustmentLocation(user,doc.inventoryLocation);
        const lines=doc.products.flatMap((p:any)=>p.adjustments.map((a:any)=>({p,a})));
        const decisions = new Map(legacyDecisions);
        if (useGlobal) {
          for (const {a} of lines) {
            const key = String(a._id);
            const override = body.physicalPlans?.[key];
            if (globalDecision === "approved" && override != null && (a.adjustmentType !== "physicalCount" || override.verified !== true || !validMap(override.plan))) fail("Invalid manual lot plan",400);
            decisions.set(key, {
              decision: globalDecision, notes: notes.trim(), disposition,
              physical: globalDecision === "approved" ? override?.plan : undefined,
              physicalVerified: body.verified === true,
              documentKeys: globalDecision === "approved" ? body.historicalSelections?.[key] : undefined,
            });
          }
          if (globalDecision === "approved") {
            for (const key of [...Object.keys(body.physicalPlans ?? {}), ...Object.keys(body.historicalSelections ?? {})]) {
              if (!decisions.has(key)) fail("Review includes an unknown product adjustment",400);
            }
          }
        }
        if (!lines.length || lines.length!==decisions.size || lines.some(({a}:any)=>!decisions.has(String(a._id)) || a.lineStatus!=="pending")) fail("Review must cover every pending line");
        const approved=lines.filter(({a}:any)=>decisions.get(String(a._id)).decision==="approved");
        const historical=approved.filter(({a}:any)=>a.adjustmentType==="historicalDocumentReconciliation");
        if (historical.length && approved.length!==1) fail("For this test stage, approve historical closure separately from other adjustments");
        if (approved.length && process.env.NODE_ENV!=="development") throw new InventoryAdjustmentError("Inventory adjustment approvals are currently only enabled in development mode",403);
        for (const {p,a} of approved) if (a.adjustmentType==="physicalCount" && approved.filter((x:any)=>String(x.p.productInventory)===String(p.productInventory)).length!==1) fail("Approve physical adjustments separately from other approved adjustments on the same inventory record");
        if (approved.length && body.verified!==true) fail("Confirm independent verification of inventory, documents and lot reservations",400);
        // Read fresh reserved balances and documents once in this transaction.
        // Physical plans and historical closures retain their existing write paths.
        const reserved = approved.filter(({a}:any) => a.adjustmentType === "allocationReconciliation");
        const InventoryModel = getInventoryModel(location);
        const reservedIds = [...new Set(reserved.map(({p}:any) => String(p.productInventory)))];
        const inventories: any[] = reservedIds.length ? await InventoryModel.find({
          _id: { $in: reservedIds }, ...getInventoryQuery(location),
        }).select("_id product preSavedInventory onRouteInventory updatedAt").session(session).lean() : [];
        const byId = new Map(inventories.map(i => [String(i._id), i]));
        const getInputs = inventories.length ? await loadAllocationInputs(location, inventories, session) : null;
        const reservedWrites: any[] = [];
        const now=new Date(); const changes:any[]=[];
        for (const {p,a} of lines) {
          const d=decisions.get(String(a._id));
          a.reviewedBy=user.id; a.reviewedAt=now; a.reviewNotes=d.notes.trim();
          if (d.decision==="rejected") {a.lineStatus="rejected"; a.financialDisposition="notApplicable"; a.financialDispositionNotes="";}
          else {
            if(p.inventoryModel!==getInventoryModelName(location)) fail("Inventory model mismatch");
            const field=a.inventoryField as InventoryField;
            
            if (!["notApplicable","charge","writeOff","other"].includes(d.disposition)) fail("Select a financial disposition",400);
            if (a.adjustmentType==="physicalCount") {
              if (field!=="currentInventory" && field!=="inactiveInventory") throw new InventoryAdjustmentError("Invalid physical inventory field",409);
              if (d.physicalVerified!==true) fail("Confirm the physical count and selected lot treatment",400);
              let applied: Awaited<ReturnType<typeof applyPhysicalAdjustment>>;
              try {
                applied=await applyPhysicalAdjustment({
                  inventoryId:String(p.productInventory),productId:String(p.product),inventoryLocation:location,
                  field,originalQuantity:a.originalQuantity,requestedDifference:a.requestedDifference,
                  requestSnapshotAt:a.inventorySnapshotAt, requestReasonCode:a.requestReasonCode,
                  requestExpirationDate:a.requestExpirationDate, plan:d.physical,adjustmentNumber:doc.number,
                  adjustmentId:String(a._id),session,
                });
              } catch (error) {
                if (error instanceof InventoryAdjustmentError) fail(`${p.productSnapshot?.sku ?? p.product}: ${error.message}`, error.status);
                throw error;
              }
              Object.assign(a,applied);
              changes.push({productId:p.product,adjustmentId:a._id,inventoryField:field,field:"physicalAdjustmentMode",previousValue:null,newValue:d.physical?.mode ?? (applied.lotAdjustments.length ? "automaticLots" : "automaticCounterOnly")});
            } else if (a.adjustmentType==="allocationReconciliation") {
              if (!isReservedInventoryField(field)) throw new InventoryAdjustmentError("Invalid reserved inventory field",409);
              const inventory = byId.get(String(p.productInventory));
              if (!inventory || String(inventory.product) !== String(p.product)) fail("Reserved inventory record missing or product mismatch");
              const plan = await prepareReservedCounterAdjustment({
                inventoryId:String(p.productInventory), inventoryLocation:location,
                inventoryField:field, approvedDifference:a.requestedDifference,
                session, preloaded:getInputs!(inventory), allowRebase:true,
              });
              if (plan.applied.approvedDifference) reservedWrites.push({ updateOne: { filter:plan.filter, update:plan.update } });
              Object.assign(a,plan.applied); a.approvedQuantity=plan.applied.inventoryAfterAdjustment;
              a.inventoryConflictAcknowledged = plan.applied.approvedDifference !== a.requestedDifference ||
                plan.applied.inventoryBeforeAdjustment !== a.originalQuantity ||
                new Date(inventory.updatedAt).getTime() !== new Date(a.inventorySnapshotAt).getTime();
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
          if(a.lineStatus==="approved") {
            changes.push({productId:p.product,adjustmentId:a._id,inventoryField:a.inventoryField,field:"inventoryQuantity",previousValue:a.inventoryBeforeAdjustment,newValue:a.inventoryAfterAdjustment});
            if (a.approvedDifference !== a.requestedDifference || a.inventoryConflictAcknowledged) {
              changes.push({productId:p.product,adjustmentId:a._id,inventoryField:a.inventoryField,field:"requestedVsAppliedDifference",previousValue:a.requestedDifference,newValue:a.approvedDifference});
            }
          }
        }
        if (reservedWrites.length) {
          const result = await InventoryModel.bulkWrite(reservedWrites, { session, ordered: true });
          if (result.matchedCount !== reservedWrites.length || result.modifiedCount !== reservedWrites.length) {
            fail("Inventory changed during reconciliation; no changes were committed");
          }
        }
        doc.status=approved.length===0?"rejected":approved.length===lines.length?"approved":"partiallyApproved";
        doc.reviewedBy=user.id;doc.reviewedAt=now;doc.reviewNotes=notes.trim();
        if(approved.length){doc.approvedBy=user.id;doc.approvedByName=user.name;doc.approvedAt=now;doc.appliedAt=now;}
        else {doc.rejectedBy=user.id;doc.rejectedAt=now;doc.rejectionReason=notes.trim()||"All adjustment lines rejected";}
        const appliedLines=approved.map(({a}:any)=>a);
        doc.totalCostImpact=appliedLines.length && appliedLines.every((a:any)=>typeof a.actualCostImpact==="number" && Number.isFinite(a.actualCostImpact)) ? Math.round(appliedLines.reduce((sum:number,a:any)=>sum+a.actualCostImpact,0)*100)/100 : null;
        doc.history.push({action:approved.length?"approved":"rejected",performedBy:user.id,performedByName:user.name,performedAt:now,notes:notes.trim(),changes});
        await doc.save({session});result={success:true,status:doc.status,number:doc.number};
      });
      return NextResponse.json(result);
    } finally {await session.endSession();}
  } catch(error:any) {if(error instanceof InventoryAdjustmentError)return NextResponse.json({error:error.message},{status:error.status}); console.error("INVENTORY REVIEW ERROR",error);return NextResponse.json({error:"Review failed; refresh and verify request status before retrying"},{status:500});}
}
