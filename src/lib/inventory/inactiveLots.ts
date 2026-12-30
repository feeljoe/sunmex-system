import { validateQuantity } from "./validateQuantity";

export type InactiveLotAllocation = {
  lotId: string;
  lotNumber: string;
  quantity: number;
  unitCost: number;
  expirationDate: Date | null;
  receivedAt: Date | null;
};
const qty = (v: unknown) => validateQuantity(v, "Lot quantity");
const cost = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error("Missing valid lot cost");
  return v;
};
const date = (v: any): Date | null => {
  if (v == null) return null;
  const result = new Date(v);
  if (!Number.isFinite(result.getTime())) throw new Error("Invalid lot date");
  return result;
};
const stamp = (lot: any) => { lot.hasMovement = true; lot.lastMovementAt = new Date(); };
export const expiryDay = (d: any) => date(d)?.toISOString().slice(0,10) ?? null;

// FIFO accounting allocation. Do not touch any other order's on-route reservation.
// Build the complete plan first; insufficient lots must not partially mutate stock.
export function withdrawInactiveLots(lots: any[], quantity: number, expirationCutoff?: string) {
  let remaining = qty(quantity);
  const selected: {lot:any; before:number; allocation:InactiveLotAllocation}[] = [];
  for (const lot of [...lots].sort((a,b) =>
    (date(a.receivedAt)?.getTime()??0)-(date(b.receivedAt)?.getTime()??0)||String(a._id).localeCompare(String(b._id)))) {
    if (!remaining) break;
    const before = qty(lot.currentQty), reserved = qty(lot.onRouteReservedQty ?? 0);
    if (reserved>before) throw new Error("Lot reservation exceeds stock");
    if (expirationCutoff && (!expiryDay(lot.expirationDate) || expiryDay(lot.expirationDate)!>expirationCutoff)) continue;
    const n=Math.min(remaining,before-reserved);
    if (!n) continue;
    selected.push({lot,before,allocation:{lotId:String(lot._id),lotNumber:lot.lotNumber??String(lot._id),quantity:n,
      unitCost:cost(lot.cost),expirationDate:date(lot.expirationDate),receivedAt:date(lot.receivedAt)}});
    remaining-=n;
  }
  if (remaining) throw new Error(`Insufficient unreserved ${expirationCutoff?"expired ":""}lot stock for inactive transfer (${remaining} units missing). Verify stock and lot quantities first.`);
  for (const {lot,before,allocation} of selected) {lot.currentQty=before-allocation.quantity;stamp(lot);}
  return selected.map(({allocation,before,lot})=>({...allocation,quantityBefore:before,quantityAfter:lot.currentQty,difference:-allocation.quantity,
    reservedBefore:lot.onRouteReservedQty??0,reservedAfter:lot.onRouteReservedQty??0,movementType:"decrease" as const}));
}

// A partially resolved review consumes the original withdrawal allocations in
// order, irrespective of disposition. Closed quantities can never be restored again.
export function sliceInactiveLots(allocations:any[], total:number, offset:number, quantity:number):InactiveLotAllocation[] {
  if (qty(offset)+qty(quantity)>qty(total)) throw new Error("Resolution exceeds original inactive quantity");
  if (!Array.isArray(allocations)||allocations.reduce((n,a)=>n+qty(a.quantity),0)!==total) throw new Error("Inactive lot provenance is incomplete");
  let skip=offset,left=quantity;
  const result:InactiveLotAllocation[]=[];
  for (const a of allocations) {
    const size=qty(a.quantity);
    if (skip>=size){skip-=size;continue;}
    const n=Math.min(left,size-skip);skip=0;
    if(n) result.push({lotId:String(a.lotId),lotNumber:a.lotNumber,quantity:n,unitCost:cost(a.unitCost),expirationDate:date(a.expirationDate),receivedAt:date(a.receivedAt)});
    left-=n;if(!left)break;
  }
  if(left)throw new Error("Inactive lot allocation is incomplete");
  return result;
}

// Restore the original batch, including a depleted lot, never an unrelated newer
// lot with a different cost or expiration date.
export function restoreInactiveLots(lots:any[], allocations:InactiveLotAllocation[], today:string) {
  const movements:any[]=[];
  for(const a of allocations){
    const lot=lots.find(l=>String(l._id)===a.lotId);
    if(!lot)throw new Error(`Original inactive lot ${a.lotNumber} is missing. Verify the batch before restoring stock.`);
    if(cost(lot.cost)!==a.unitCost||expiryDay(lot.expirationDate)!==expiryDay(a.expirationDate)||(lot.lotNumber??String(lot._id))!==a.lotNumber)
      throw new Error(`Original inactive lot ${a.lotNumber} changed. Verify cost and expiration before restoring stock.`);
    if(expiryDay(a.expirationDate)&&expiryDay(a.expirationDate)!<today)throw new Error(`Lot ${a.lotNumber} is expired; it cannot be restored as sellable.`);
    const before=qty(lot.currentQty),reserved=qty(lot.onRouteReservedQty??0),after=qty(before+a.quantity);
    if(reserved>before)throw new Error("Invalid original lot reservation");
    lot.currentQty=after;stamp(lot);
    movements.push({...a,quantityBefore:before,quantityAfter:after,difference:a.quantity,reservedBefore:reserved,reservedAfter:reserved,movementType:"increase"});
  }
  return movements;
}
