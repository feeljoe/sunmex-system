import mongoose from "mongoose";
import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { getPhysicalPreview } from "@/utils/inventoryAdjustments/applyPhysicalAdjustment";
import { prepareReservedCounterAdjustment } from "@/utils/inventoryAdjustments/applyReservedCounterAdjustment";
import { loadAllocationInputs } from "@/utils/inventoryAdjustments/loadAllocationInputs";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { getInventoryModel, getInventoryQuery } from "@/utils/inventoryResolver";
import { isReservedInventoryField } from "@/types/inventoryAdjustment";

export async function GET(_req: Request, {params}: {params: Promise<{id:string}>}) {
  try {
    const user=await getInventoryAdjustmentUser(true);
    const {id}=await params;
    if(!/^[a-f0-9]{24}$/i.test(id)) throw new InventoryAdjustmentError("Invalid request ID",400);
    const session=await mongoose.startSession();
    try {
      let result: any;
      await session.withTransaction(async()=>{
        const doc:any=await InventoryAdjustment.findById(id).session(session).lean();
        if(!doc||doc.status!=="pending") throw new InventoryAdjustmentError("Pending request not found",404);
        const location=resolveAdjustmentLocation(user,doc.inventoryLocation);
        const items: Awaited<ReturnType<typeof getPhysicalPreview>>[]=[];
        const physicalErrors: Record<string,string> = {};
        for(const p of doc.products) {
          if (!p.adjustments.some((a:any)=>a.adjustmentType==="physicalCount")) continue;
          try { items.push(await getPhysicalPreview(String(p.productInventory),String(p.product),location,session)); }
          catch(error) {
            if (!(error instanceof InventoryAdjustmentError)) throw error;
            physicalErrors[String(p.productInventory)] = error.message;
          }
        }
        const reservedLines = doc.products.flatMap((p:any)=>p.adjustments.filter((a:any)=>a.adjustmentType==="allocationReconciliation").map((a:any)=>({p,a})));
        const reservedIds = [...new Set(reservedLines.map(({p}:any)=>String(p.productInventory)))];
        const inventoryModel = getInventoryModel(location);
        const inventories: any[] = reservedIds.length ? await inventoryModel.find({
          _id:{ $in:reservedIds },...getInventoryQuery(location),
        }).select("_id product preSavedInventory onRouteInventory updatedAt").session(session).lean() : [];
        const byId = new Map(inventories.map(i=>[String(i._id),i]));
        const getInputs = inventories.length ? await loadAllocationInputs(location,inventories,session) : null;
        const reserved: Record<string,{before:number;after:number;difference:number;allocated:number;issue?:never}|{issue:string}> = {};
        for (const {p,a} of reservedLines) {
          const key=String(a._id);
          try {
            const inventory=byId.get(String(p.productInventory));
            if (!inventory || String(inventory.product)!==String(p.product) || !isReservedInventoryField(a.inventoryField)) throw new InventoryAdjustmentError("Invalid reserved inventory record",409);
            const plan=await prepareReservedCounterAdjustment({
              inventoryId:String(p.productInventory), inventoryLocation:location, inventoryField:a.inventoryField,
              approvedDifference:a.requestedDifference, session, preloaded:getInputs!(inventory), allowRebase:true,
            });
            reserved[key]={
              before:plan.applied.inventoryBeforeAdjustment,after:plan.applied.inventoryAfterAdjustment,
              difference:plan.applied.approvedDifference,allocated:plan.applied.approvalAllocationSnapshot.locatedQuantity,
            };
          } catch(error) {
            if (!(error instanceof InventoryAdjustmentError)) throw error;
            reserved[key]={issue:error.message};
          }
        }
        result={items,physicalErrors,reserved};
      });
      return NextResponse.json(result,{headers:{"Cache-Control":"no-store"}});
    } finally {await session.endSession();}
  } catch(error) {
    if(error instanceof InventoryAdjustmentError) return NextResponse.json({error:error.message},{status:error.status});
    console.error("INVENTORY REVIEW PREVIEW ERROR",error);return NextResponse.json({error:"Unable to load current inventory and lot preview"},{status:500});
  }
}
