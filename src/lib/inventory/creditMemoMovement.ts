import mongoose, {type ClientSession} from "mongoose";
import {getInventoryModel,getInventoryQuery,type InventoryLocation} from "@/utils/inventoryResolver";
import Product from "@/models/Product";
import {validateQuantity as qty} from "./validateQuantity";

export function strictLocation(value:unknown):InventoryLocation{
  if(!["phoenix","tucson","yuma","elPaso","lasVegas"].includes(String(value)))throw new Error("Missing or invalid stored inventory location");
  return value as InventoryLocation;
}
export function pickedByProduct(lines:any[]){
  const counts=new Map<string,number>();
  for(const line of lines){
    const id=String(line.product?._id??line.product??"");
    if(!mongoose.isValidObjectId(id))throw new Error("Invalid credit memo product reference");
    const n=qty(line.pickedQuantity??0,"Received quantity");
    counts.set(id,qty((counts.get(id)??0)+n,"Total received quantity"));
  }
  return counts;
}
export function creditMemoUsesWarehouse(memo:any){
  return !memo.directSale && memo.inventoryMovementScope!=="route" && memo.inventoryMovementScope!=="accountingOnly";
}
export async function applyCreditMemoDelta({before,after,location,session}:{before:any[];after:any[];location:InventoryLocation;session:ClientSession}){
  const old=pickedByProduct(before),next=pickedByProduct(after);
  const model=getInventoryModel(location);
  for(const id of new Set([...old.keys(),...next.keys()])){
    const delta=(next.get(id)??0)-(old.get(id)??0);
    if(!delta)continue;
    const filter:any={product:id,...getInventoryQuery(location)};
    if(delta<0)filter.onRouteInventory={$gte:-delta};
    // A foreign inventory record may legitimately not exist before the return.
    const result=await model.updateOne(filter,{$inc:{onRouteInventory:delta}},{
      session,upsert:location!=="phoenix"&&delta>0,setDefaultsOnInsert:true,runValidators:true,
    });
    if(result.matchedCount!==1&&result.upsertedCount!==1)throw new Error(`Unable to update on-route stock for ${id} in ${location}; investigate existing inventory balance`);
  }
}

/** Physically received sellable goods enter a distinct receipt lot. The old
 * customer lot is not assumed to be known. Current product cost is an explicit
 * estimate (fallback); existing sold lots and their COGS stay untouched. */
export async function createReturnLot({inventory,productId,quantity,location,source,expirationDate,session}:{
  inventory:any;productId:string;quantity:number;location:InventoryLocation;source:string;expirationDate?:Date|null;session:ClientSession;
}){
  const count=qty(quantity,"Verified sellable quantity");
  if(!count)return null;
  const product=await Product.findById(productId).select("unitCost").session(session).lean();
  const unitCost=product?.unitCost;
  if(typeof unitCost!=="number"||!Number.isFinite(unitCost)||unitCost<0)throw new Error(`Missing product unit cost for returned product ${productId}`);
  const expiration=expirationDate?new Date(expirationDate):null;
  if(expiration&&!Number.isFinite(expiration.getTime()))throw new Error("Invalid returned product expiration date");
  const lotId=new mongoose.Types.ObjectId(),now=new Date();
  const lotNumber=`RETURN-${source}-${lotId.toString().slice(-8)}`;
  inventory.lots.push({_id:lotId,lotNumber,cost:unitCost,originalQty:count,currentQty:count,onRouteReservedQty:0,receivedAt:now,expirationDate:expiration,hasMovement:true,lastMovementAt:now});
  inventory.currentInventory=qty(inventory.currentInventory??0,"Current inventory")+count;
  return {lotId,lotNumber,quantity:count,unitCost,expirationDate:expiration,inventoryLocation:location,lotMatchMethod:"fallback"};
}
