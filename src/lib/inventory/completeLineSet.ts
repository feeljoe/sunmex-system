import {validateQuantity} from "./validateQuantity";

// Preorders use inventory ID as the line key. Only a full, unique set may
// transition an order out of pending/assigned or ready.
export function inventoryLineId(value: any): string {
  return String(value?._id ?? value ?? "");
}
export function validateInventoryLineSet(stored:any[],incoming:any[],complete:boolean) {
  const keys=stored.map(p=>inventoryLineId(p?.productInventory));
  const supplied=incoming.map(p=>inventoryLineId(p?.productInventory));
  const duplicates=(ids:string[])=>[...new Set(ids.filter((key,i)=>ids.indexOf(key)!==i))];
  const bad=keys.filter(k=>!/^[a-f0-9]{24}$/i.test(k));
  const repeatedStored=duplicates(keys);
  if(!keys.length||bad.length||repeatedStored.length)
    throw new Error(`Invalid or duplicate stored preorder inventory lines; correct the order before moving stock. ${!keys.length?"No stored products.":""} ${bad.length?`Invalid inventory ID(s): ${bad.map(k=>k||"(missing)").join(", ")}. `:""}${repeatedStored.length?`Duplicate stored inventory ID(s): ${repeatedStored.join(", ")}.`:""}`);
  const unknown=supplied.filter(k=>!keys.includes(k)),repeated=duplicates(supplied);
  if(unknown.length||repeated.length)
    throw new Error(`Duplicate or unknown product in inventory movement. ${repeated.length?`Duplicate submitted inventory ID(s): ${repeated.map(k=>k||"(missing)").join(", ")}. `:""}${unknown.length?`Unknown inventory ID(s): ${[...new Set(unknown)].map(k=>k||"(missing)").join(", ")}.`:""}`);
  const missing=keys.filter(k=>!supplied.includes(k));
  if(complete&&missing.length)
    throw new Error(`All preorder products must be included before completing the movement. Missing inventory ID(s): ${missing.join(", ")}.`);
}

/** Delivery is a final report of what was actually handed to the customer.
 * Older clients may omit lines; normalize those safely without removing them
 * from the order or releasing their outstanding route/lot reservations. */
export function normalizeDeliveryCounts(stored:any[], incoming:any[]) {
  validateInventoryLineSet(stored,incoming,false);
  const updates = new Map(incoming.map(p=>[inventoryLineId(p.productInventory),p]));
  const counts = stored.map(line => {
    const inventoryId = inventoryLineId(line.productInventory);
    const picked = validateQuantity(line.pickedQuantity ?? 0,`Picked quantity (inventory ${inventoryId})`);
    const update = updates.get(inventoryId);
    const deliveredQuantity = update
      ? validateQuantity(update.deliveredQuantity,`Delivered quantity (inventory ${inventoryId})`)
      : 0;
    if(deliveredQuantity>picked)
      throw new Error(`Delivered quantity cannot exceed picked quantity (inventory ${inventoryId})`);
    // A missing line is not evidence that stock has been physically returned.
    // Keep the difference pending for warehouse verification.
    const deviationReason = deliveredQuantity < picked
      ? (update ? update.deviationReason : "missing")
      : null;
    if(deliveredQuantity<picked && !["damaged","missing","returned"].includes(deviationReason))
      throw new Error(`A valid deviation reason is required for undelivered products (inventory ${inventoryId})`);
    return {inventoryId,deliveredQuantity,deviationReason,omitted:!update,picked};
  });
  // Do not silently finalize a positive-stock order on an entirely empty
  // request. A complete refusal can be entered with explicit zero counts.
  if(!incoming.length && counts.some(c=>c.picked>0))
    throw new Error("Enter zero delivered quantities and reasons to confirm a completely undelivered order");
  return counts;
}
