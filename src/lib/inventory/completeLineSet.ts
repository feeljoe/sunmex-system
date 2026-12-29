import {validateQuantity} from "./validateQuantity";

// Preorders use inventory ID as the line key. Only a full, unique set may
// transition an order out of pending/assigned or ready.
export function inventoryLineId(value: any): string {
  return String(value?._id ?? value ?? "");
}
export function validateInventoryLineSet(stored:any[],incoming:any[],complete:boolean) {
  const keys=stored.map(p=>inventoryLineId(p.productInventory));
  const supplied=incoming.map(p=>inventoryLineId(p.productInventory));
  if(!keys.length||keys.some(k=>!/^[a-f0-9]{24}$/i.test(k))||new Set(keys).size!==keys.length)
    throw new Error("Invalid or duplicate stored preorder inventory lines; correct the order before moving stock");
  if(supplied.some(k=>!keys.includes(k))||new Set(supplied).size!==supplied.length)
    throw new Error("Duplicate or unknown product in inventory movement");
  if(complete&&supplied.length!==keys.length)
    throw new Error("All preorder products must be included before completing the movement");
}

/** Delivery is a final report of what was actually handed to the customer.
 * Older clients may omit lines; normalize those safely without removing them
 * from the order or releasing their outstanding route/lot reservations. */
export function normalizeDeliveryCounts(stored:any[], incoming:any[]) {
  validateInventoryLineSet(stored,incoming,false);
  const updates = new Map(incoming.map(p=>[inventoryLineId(p.productInventory),p]));
  const counts = stored.map(line => {
    const inventoryId = inventoryLineId(line.productInventory);
    const picked = validateQuantity(line.pickedQuantity ?? 0,"Picked quantity");
    const update = updates.get(inventoryId);
    const deliveredQuantity = update
      ? validateQuantity(update.deliveredQuantity,"Delivered quantity")
      : 0;
    if(deliveredQuantity>picked)
      throw new Error("Delivered quantity cannot exceed picked quantity");
    // A missing line is not evidence that stock has been physically returned.
    // Keep the difference pending for warehouse verification.
    const deviationReason = deliveredQuantity < picked
      ? (update ? update.deviationReason : "missing")
      : null;
    if(deliveredQuantity<picked && !["damaged","missing","returned"].includes(deviationReason))
      throw new Error("A valid deviation reason is required for undelivered products");
    return {inventoryId,deliveredQuantity,deviationReason,omitted:!update,picked};
  });
  // Do not silently finalize a positive-stock order on an entirely empty
  // request. A complete refusal can be entered with explicit zero counts.
  if(!incoming.length && counts.some(c=>c.picked>0))
    throw new Error("Enter zero delivered quantities and reasons to confirm a completely undelivered order");
  return counts;
}
