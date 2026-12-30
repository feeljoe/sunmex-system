import {NextResponse} from "next/server";
import {getInventoryAdjustmentUser,resolveAdjustmentLocation} from "@/utils/inventoryAdjustments/auth";
import {InventoryAdjustmentError} from "@/utils/inventoryAdjustments/validation";
import {requestInactiveReconciliation,id} from "@/utils/inventoryReviews/service";
export async function POST(req:Request,{params}:{params:Promise<{productId:string}>}){
  try{
    const user=await getInventoryAdjustmentUser();
    const body=await req.json();
    const location=resolveAdjustmentLocation(user,body.inventoryLocation);
    return NextResponse.json(await requestInactiveReconciliation(id((await params).productId),body,user,location),{status:201});
  }catch(e){if(e instanceof InventoryAdjustmentError)return NextResponse.json({error:e.message},{status:e.status});
    console.error(e);return NextResponse.json({error:"Unable to submit reconciliation request; no inventory changes committed"},{status:500});}
}
