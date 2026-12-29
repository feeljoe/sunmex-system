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
