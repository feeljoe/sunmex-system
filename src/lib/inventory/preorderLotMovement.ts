import {validateQuantity as qty} from "./validateQuantity";

function allocationsByLot(values:any[],location:string){
  const map=new Map<string,number>();
  for(const a of values){
    const id=String(a.lotId??"");
    if(!/^[a-f0-9]{24}$/i.test(id)||(a.inventoryLocation&&a.inventoryLocation!==location))
      throw new Error("Missing or mismatched preorder lot allocation");
    map.set(id,(map.get(id)??0)+qty(a.quantity,"Lot allocation quantity",{allowZero:false}));
  }
  return map;
}
const total=(m:Map<string,number>)=>[...m.values()].reduce((a,b)=>a+b,0);
/** Close a preorder's outstanding picked reservations. A cancellation may also
 * restore delivered units only after management verifies physical receipt. */
export function closePreorderLots({inventory,line,location,picked,delivered,settled,restored,cancelDelivered=false,tracked=false}:{
  inventory:any;line:any;location:string;picked:number;delivered:number;settled:boolean;restored:number;cancelDelivered?:boolean;tracked?:boolean;
}){
  const outstanding=settled?0:picked-delivered;
  if(![picked,delivered,restored].every(n=>Number.isSafeInteger(n)&&n>=0)||delivered>picked||restored>outstanding)throw new Error("Invalid preorder return quantities");
  const picks=line.pickedLotAllocations??[],sales=line.lotAllocations??[];
  if(!picks.length){
    // Historical deliveries were explicitly allowed to omit lot IDs. Do
    // not invent or release another document's lot reservations.
    if((tracked&&picked>0)||sales.some((a:any)=>a.lotId))throw new Error("Missing original picked lot allocations");
    if(picked>0)console.warn("LEGACY AGGREGATE-ONLY PREORDER RETURN",String(inventory._id));
    return;
  }
  const pickedByLot=allocationsByLot(picks,location),soldByLot=allocationsByLot(sales,location);
  if(total(pickedByLot)!==picked||total(soldByLot)!==delivered)throw new Error("Preorder lot quantities do not match document quantities");
  for(const [id,n] of soldByLot)if(n>(pickedByLot.get(id)??0))throw new Error("Delivered lots exceed original picked lots");
  const pendingLots=[...pickedByLot].filter(([id,n])=>!settled&&n>(soldByLot.get(id)??0));
  // The existing UI verifies product quantities, not individual lot counts.
  // For ambiguous partial returns don't silently choose which batch was lost.
  if(restored>0&&restored<outstanding&&pendingLots.length>1)
    throw new Error("Partial preorder return spans multiple lots; verify the affected lot quantities before reconciliation");
  const plan:{lot:any;current:number;reserved:number}[]=[];
  let remaining=restored;
  for(const [id,n] of pickedByLot){
    const sold=soldByLot.get(id)??0;
    const pending=settled?0:n-sold;
    if(!pending&&(!cancelDelivered||!sold))continue;
    const lot=inventory.lots.id(id);
    if(!lot)throw new Error(`Original lot ${id} was not found`);
    const current=qty(lot.currentQty,"Lot current quantity"),reserved=qty(lot.onRouteReservedQty??0,"Lot reserved quantity");
    if(reserved>current||pending>reserved)throw new Error(`Insufficient outstanding reservation for lot ${lot.lotNumber??id}`);
    const sellable=Math.min(pending,remaining);remaining-=sellable;
    const newCurrent=current-(pending-sellable)+(cancelDelivered?sold:0);
    const newReserved=reserved-pending;
    if(newCurrent<newReserved)throw new Error("Lot return would consume other reserved units");
    plan.push({lot,current:newCurrent,reserved:newReserved});
  }
  if(remaining)throw new Error("Not all returned units could be assigned");
  const now=new Date();
  for(const {lot,current,reserved} of plan){lot.currentQty=current;lot.onRouteReservedQty=reserved;lot.hasMovement=true;lot.lastMovementAt=now;}
}
