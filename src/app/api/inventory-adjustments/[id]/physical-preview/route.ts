import mongoose from "mongoose";
import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { getPhysicalPreview } from "@/utils/inventoryAdjustments/applyPhysicalAdjustment";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
export async function GET(_req: Request, {params}: {params: Promise<{id:string}>}) {
  try {
    const user=await getInventoryAdjustmentUser(true);
    const {id}=await params;
    if(!/^[a-f0-9]{24}$/i.test(id)) throw new InventoryAdjustmentError("Invalid request ID",400);
    const session=await mongoose.startSession();
    try {
      let items: Awaited<ReturnType<typeof getPhysicalPreview>>[]=[];
      await session.withTransaction(async()=>{
        const doc:any=await InventoryAdjustment.findById(id).session(session).lean();
        if(!doc||doc.status!=="pending") throw new InventoryAdjustmentError("Pending request not found",404);
        const location=resolveAdjustmentLocation(user,doc.inventoryLocation);
        const next: typeof items=[];
        for(const p of doc.products) if(p.adjustments.some((a:any)=>a.adjustmentType==="physicalCount")) next.push(await getPhysicalPreview(String(p.productInventory),String(p.product),location,session));
        items=next;
      });
      return NextResponse.json({items});
    } finally {await session.endSession();}
  } catch(error) {
    if(error instanceof InventoryAdjustmentError) return NextResponse.json({error:error.message},{status:error.status});
    console.error("PHYSICAL PREVIEW ERROR",error);return NextResponse.json({error:"Unable to load inventory lots"},{status:500});
  }
}
