import {NextResponse} from "next/server";
import {getInventoryAdjustmentUser,resolveAdjustmentLocation} from "@/utils/inventoryAdjustments/auth";
import {InventoryAdjustmentError} from "@/utils/inventoryAdjustments/validation";
import {detail,id} from "@/utils/inventoryReviews/service";
export async function GET(req:Request,{params}:{params:Promise<{productId:string}>}){
  try{
    const user=await getInventoryAdjustmentUser();
    const location=resolveAdjustmentLocation(user,new URL(req.url).searchParams.get("inventoryLocation"));
    return NextResponse.json(await detail(id((await params).productId),location));
  }catch(e){if(e instanceof InventoryAdjustmentError)return NextResponse.json({error:e.message},{status:e.status});console.error(e);
    return NextResponse.json({error:"Unable to load product reviews"},{status:500});}
}
