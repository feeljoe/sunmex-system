import type { ClientSession } from "mongoose";
import PreOrder from "@/models/PreOrder";
import LoadRequest from "@/models/LoadRequest";
import { getInventoryModel, getInventoryQuery, getInventoryModelName } from "@/utils/inventoryResolver";
import { getInventoryAllocationSnapshot } from "./getInventoryAllocationSnapshot";
import { assertWholeQuantity, InventoryAdjustmentError } from "./validation";

type Snapshot = Awaited<ReturnType<typeof getInventoryAllocationSnapshot>>;
export type HistoricalCandidate = {
  documentId: string; documentNumber: string; documentModel: "PreOrder" | "LoadRequest";
  quantity: number; previousFlagState: "missing";
  affectedProducts: { productId: string; inventoryId: string; preSavedQuantity: number; onRouteQuantity: number }[];
};
const fail = (message: string): never => { throw new InventoryAdjustmentError(message, 409); };
export async function getHistoricalCandidates(snapshot: Snapshot, session: ClientSession, selectedKeys?: Set<string>): Promise<HistoricalCandidate[]> {
  const candidates = snapshot.historicalCandidates.filter(c => !selectedKeys || selectedKeys.has(`${c.documentModel}:${c._id}`));
  if (candidates.length > 100) fail("Too many historical candidates; investigate in smaller batches");
  const location = snapshot.inventoryLocation;
  const InventoryModel = getInventoryModel(location);
  const result: HistoricalCandidate[] = [];
  for (const c of candidates) {
    if (c.documentModel !== "PreOrder" && c.documentModel !== "LoadRequest") fail("Invalid historical source");
    const model = c.documentModel as HistoricalCandidate["documentModel"];
    const filter = { _id: c._id, status: "delivered", warehouseReturnProcessed: { $exists: false } };
    const doc: any = model === "PreOrder" ? await PreOrder.findOne(filter).session(session).lean() : await LoadRequest.findOne(filter).session(session).lean();
    if (!doc) fail(`${c.number}: historical document changed`);
    if (model === "PreOrder" && (doc.inventoryLocation ?? "phoenix") !== location) fail("Historical preorder warehouse mismatch");
    if (model === "LoadRequest" && location !== "phoenix") fail("Historical load request warehouse mismatch");
    const effects = new Map<string, HistoricalCandidate["affectedProducts"][number]>();
    for (const line of doc.products) {
      let presaved = 0, onroute = 0;
      if (model === "PreOrder") {
        if (line.inventoryModel && line.inventoryModel !== getInventoryModelName(location)) fail("Historical inventory model mismatch");
        assertWholeQuantity(line.pickedQuantity, "Historical picked quantity");
        assertWholeQuantity(line.deliveredQuantity, "Historical delivered quantity");
        onroute = line.pickedQuantity - line.deliveredQuantity;
      } else {
        assertWholeQuantity(line.approvedQuantity, "Historical approved quantity");
        assertWholeQuantity(line.assembledQuantity, "Historical assembled quantity");
        assertWholeQuantity(line.deliveredQuantity, "Historical delivered quantity");
        presaved = line.approvedQuantity - line.assembledQuantity;
        onroute = line.assembledQuantity - line.deliveredQuantity;
      }
      if (presaved < 0 || onroute < 0) fail(`${c.number}: invalid outstanding quantities`);
      if (!presaved && !onroute) continue;
      const inventory: any = await InventoryModel.findOne({ ...getInventoryQuery(location), ...(model === "PreOrder" ? { _id: line.productInventory } : { product: line.product }) }).select("_id product").session(session).lean();
      if (!inventory) fail(`${c.number}: missing affected inventory`);
      const id = String(inventory._id);
      const effect = effects.get(id) ?? { productId: String(inventory.product), inventoryId: id, preSavedQuantity: 0, onRouteQuantity: 0 };
      effect.preSavedQuantity += presaved; effect.onRouteQuantity += onroute; effects.set(id, effect);
    }
    const affectedProducts = [...effects.values()].sort((a,b) => a.inventoryId.localeCompare(b.inventoryId));
    const target = effects.get(snapshot.inventoryId);
    if (!target || (snapshot.inventoryField === "preSavedInventory" ? target.preSavedQuantity : target.onRouteQuantity) !== c.quantity) fail(`${c.number}: historical quantity changed`);
    result.push({ documentId: c._id, documentNumber: c.number, documentModel: model, quantity: c.quantity, previousFlagState: "missing", affectedProducts });
  }
  return result;
}
export async function closeHistoricalDocuments(snapshot: Snapshot, stored: any[], keys: string[], quantity: number, session: ClientSession) {
  if (!session.inTransaction() || !snapshot.calculationComplete || snapshot.difference !== -quantity || quantity <= 0) fail("Historical discrepancy changed or verification disabled");
  const selection = new Set(keys);
  if (!keys.length || selection.size !== keys.length || keys.length > 100) fail("Select distinct historical documents");
  const candidates = await getHistoricalCandidates(snapshot, session, selection);
  if (candidates.length !== keys.length || candidates.reduce((n,c) => n+c.quantity,0) !== quantity) fail("Selected documents must exactly match the historical discrepancy");
  const normalize = (d: any) => JSON.stringify({ documentId: String(d.documentId), documentModel: d.documentModel, quantity: d.quantity, affectedProducts: [...d.affectedProducts].map((p: any) => ({productId:String(p.productId), inventoryId:String(p.inventoryId),preSavedQuantity:p.preSavedQuantity,onRouteQuantity:p.onRouteQuantity})).sort((a,b)=>a.inventoryId.localeCompare(b.inventoryId)) });
  const effects = new Map<string, {presaved:number; onroute:number}>();
  for (const c of candidates) {
    const old = stored.find(d => `${d.documentModel}:${d.documentId}` === `${c.documentModel}:${c.documentId}`);
    if (!old || normalize(old) !== normalize(c)) fail(`${c.documentNumber}: document changed since request`);
    for (const p of c.affectedProducts) { const e = effects.get(p.inventoryId) ?? {presaved:0,onroute:0}; e.presaved += p.preSavedQuantity; e.onroute += p.onRouteQuantity; effects.set(p.inventoryId,e); }
  }
  const InventoryModel = getInventoryModel(snapshot.inventoryLocation);
  const checks: {inventoryId:string; inventoryField:"preSavedInventory"|"onRouteInventory"; expected:number; recorded:number}[] = [];
  for (const [id,e] of effects) {
    // Write the inventory document to participate in conflicts with existing movement transactions.
    const lock = await InventoryModel.updateOne({_id:id,...getInventoryQuery(snapshot.inventoryLocation)}, {$currentDate:{updatedAt:true}}, {session,timestamps:false});
    if (lock.matchedCount !== 1) fail("Affected inventory disappeared");
    for (const [field,removed] of [["preSavedInventory",e.presaved],["onRouteInventory",e.onroute]] as const) {
      if (!removed) continue;
      const before = await getInventoryAllocationSnapshot({inventoryId:id,inventoryLocation:snapshot.inventoryLocation,inventoryField:field,session});
      // Conservative rule: closing documents cannot create an excess counter on any affected product.
      if (before.difference >= 0 || removed > -before.difference) fail(`Closure would overcorrect ${id} / ${field}`);
      checks.push({inventoryId:id,inventoryField:field,expected:before.allocatedQuantity-removed,recorded:before.inventoryQuantity});
    }
  }
  for (const c of candidates) {
    const filter = {_id:c.documentId,status:"delivered",warehouseReturnProcessed:{$exists:false}};
    const update = {$set:{warehouseReturnProcessed:true}};
    const result = c.documentModel === "PreOrder" ? await PreOrder.updateOne(filter,update,{session}) : await LoadRequest.updateOne(filter,update,{session});
    if (result.modifiedCount !== 1) fail(`${c.documentNumber}: closure conflict`);
  }
  for (const check of checks) {
    const after = await getInventoryAllocationSnapshot({inventoryId:check.inventoryId,inventoryLocation:snapshot.inventoryLocation,inventoryField:check.inventoryField,session});
    if (after.inventoryQuantity !== check.recorded || after.allocatedQuantity !== check.expected) fail("Historical closure verification failed");
  }
  return selection;
}
