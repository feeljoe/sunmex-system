// Compatibility endpoint: individual returns must obey the same scope,
// quantities, lot movements and transaction guards as bulk reconciliation.
import {PATCH as completeBulk} from "../bulk-complete/route";
import {getWarehouseReturnsAccess} from "@/lib/warehouse/returnsAccess";
import {validateQuantity} from "@/lib/inventory/validateQuantity";
import {NextResponse} from "next/server";

export async function PATCH(req:Request){
  try{
    const access=await getWarehouseReturnsAccess();
    if(!access.ok)return access.response;
    const body=await req.json();
    if(!Array.isArray(body.products)||!body.products.length)throw new Error("Products are required");
    const groups=new Map<string,any>();
    for(const line of body.products){
      const qty=validateQuantity(line.pickedQuantity,"Picked quantity");
      const verified=validateQuantity(line.warehouseVerifiedQuantity,"Verified quantity");
      if(verified>qty||!["good return","credit memo"].includes(line.returnReason))throw new Error("Invalid return quantities or reason");
      if(!qty)continue;
      const key=`${line.productId}::${line.returnReason}`;
      if(groups.has(key))throw new Error("Duplicate product; use the grouped warehouse returns screen");
      groups.set(key,{sourceType:"creditMemo",inventoryLocation:access.inventoryLocation,productId:line.productId,originalReason:line.returnReason,newReason:line.returnReason,totalPicked:qty,verifiedQuantity:verified});
    }
    return completeBulk(new Request(req.url,{method:"PATCH",headers:req.headers,body:JSON.stringify({creditMemoIds:[body.creditMemoId],aggregatedProducts:[...groups.values()],driverSignature:body.driverSignature,warehouseSignature:body.warehouseSignature})}));
  }catch(e:any){return NextResponse.json({error:e.message??"Unable to complete return"},{status:400});}
}
