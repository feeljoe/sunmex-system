import mongoose, { type ClientSession } from "mongoose";
import InventoryReview from "@/models/InventoryReview";
import { getInventoryModel, getInventoryQuery, type InventoryLocation } from "@/utils/inventoryResolver";
import { assertWholeQuantity, InventoryAdjustmentError } from "./validation";

const fail = (message: string): never => { throw new InventoryAdjustmentError(message, 409); };
const quantity = (value: unknown, label: string): number => {
  assertWholeQuantity(value, label);
  return value;
};
const add = (a: number, b: number, label: string) => quantity(a + b, label);
const objectId = (s: unknown): s is string => typeof s === "string" && /^[a-f0-9]{24}$/i.test(s);
const costOf = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new InventoryAdjustmentError("Invalid lot unit cost", 400);
  return v;
};
const dateOf = (v: unknown): Date | null => {
  if (v === null) return null;
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new InventoryAdjustmentError("Expiration date must be YYYY-MM-DD or null", 400);
  const d = new Date(`${v}T12:00:00.000Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== v) throw new InventoryAdjustmentError("Invalid expiration date", 400);
  return d;
};
export type PhysicalPlan = {
  approvedQuantity: number;
  mode: "lots" | "counterOnly";
  snapshotAt: string;
  lots: {lotId: string; quantity: number}[];
  newLot: {quantity: number; unitCost: number; expirationDate: string | null} | null;
};

async function getPendingReviewQuantity(productId: unknown, location: InventoryLocation, session: ClientSession) {
  // The supplied picking API generates InventoryReview only for Phoenix.
  if (location !== "phoenix") return 0;
  const reviews = await InventoryReview.find({ product: productId, status: "pending" }).select("quantity").session(session).lean();
  let total = 0;
  for (const review of reviews) total = add(total, quantity(review.quantity, "Pending review quantity"), "Pending review total");
  return total;
}

export async function getPhysicalPreview(inventoryId: string, productId: string, location: InventoryLocation, session: ClientSession) {
  const Inventory = getInventoryModel(location);
  const inventory: any = await Inventory.findOne({_id: inventoryId, product: productId, ...getInventoryQuery(location)}).session(session).lean();
  if (!inventory) throw new InventoryAdjustmentError("Inventory record not found",404);
  const lots = (inventory.lots ?? []).map((lot: any) => ({
    lotId: String(lot._id), lotNumber: lot.lotNumber ?? "", currentQty: lot.currentQty,
    reservedQty: lot.onRouteReservedQty ?? 0, unitCost: lot.cost ?? null,
    expirationDate: lot.expirationDate ?? null,
  }));
  return {inventoryId, snapshotAt: new Date(inventory.updatedAt).toISOString(),
    currentInventory: inventory.currentInventory, inactiveInventory: inventory.inactiveInventory,
    preSavedInventory: inventory.preSavedInventory, onRouteInventory: inventory.onRouteInventory,
    pendingReviewQuantity: await getPendingReviewQuantity(inventory.product,location,session), lots};
}

export async function applyPhysicalAdjustment({ inventoryId, productId, inventoryLocation, field, originalQuantity, requestSnapshotAt, plan, adjustmentNumber, adjustmentId, session }: {
  inventoryId: string; productId: string; inventoryLocation: InventoryLocation;
  field: "currentInventory" | "inactiveInventory"; originalQuantity: number;
  requestSnapshotAt: Date; plan: unknown; adjustmentNumber: string; adjustmentId: string; session: ClientSession;
}) {
  if (!session.inTransaction()) throw new InventoryAdjustmentError("Transaction required",500);
  if (field !== "currentInventory" && field !== "inactiveInventory") throw new InventoryAdjustmentError("Invalid physical inventory field",400);
  const p = plan as PhysicalPlan | null;
  if (!p || typeof p !== "object" || !["lots","counterOnly"].includes(p.mode) || !Array.isArray(p.lots) || p.lots.length > 500 || typeof p.snapshotAt !== "string") throw new InventoryAdjustmentError("Invalid physical adjustment plan",400);
  const target = quantity(p.approvedQuantity,"Approved quantity");
  const Inventory = getInventoryModel(inventoryLocation);
  const inventory: any = await Inventory.findOne({_id:inventoryId, product:productId,...getInventoryQuery(inventoryLocation)}).session(session);
  if (!inventory) throw new InventoryAdjustmentError("Inventory record not found",404);
  const before = quantity(inventory[field],"Recorded inventory");
  const updatedAt = new Date(inventory.updatedAt).getTime();
  if (before !== originalQuantity || updatedAt !== new Date(requestSnapshotAt).getTime() || updatedAt !== Date.parse(p.snapshotAt)) fail("Inventory changed since the physical count. Obtain a fresh count and request before approval.");
  const delta = target-before;
  if (!delta) throw new InventoryAdjustmentError("Approved quantity must change the inventory balance",400);
  const presaved = quantity(inventory.preSavedInventory,"Presaved inventory");
  quantity(inventory.currentInventory,"Current inventory");
  quantity(inventory.onRouteInventory,"On Route inventory");
  quantity(inventory.inactiveInventory,"Inactive inventory");
  const pending = await getPendingReviewQuantity(inventory.product,inventoryLocation,session);
  if (field === "inactiveInventory") {
    if (p.mode !== "counterOnly") fail("Inactive inventory has no lot attribution; only verified counter corrections are enabled");
    if (target < pending) fail(`Inactive inventory cannot fall below ${pending} units in pending InventoryReview records`);
  }
  const lotAdjustments: any[] = [];
  let costImpact = 0;
  let freeBefore = 0;

// Only Current Inventory adjustments require
// validation of existing lot quantities.

if (field === "currentInventory") {
  for (const lot of inventory.lots ?? []) {
    const q = quantity(
      lot.currentQty,
      "Lot current quantity"
    );

    const r = quantity(
      lot.onRouteReservedQty ?? 0,
      "Lot reserved quantity"
    );

    if (r > q) {
      fail(
        `Lot ${lot.lotNumber}: ` +
        `reservation exceeds lot quantity`
      );
    }

    freeBefore = add(
      freeBefore,
      q - r,
      "Unreserved lot total"
    );
  }
}
  const now = new Date();
  if (p.mode === "counterOnly") {
    if (p.lots.length || p.newLot != null) throw new InventoryAdjustmentError("Counter correction must not include lot movements",400);
  } else {
    if (field !== "currentInventory") fail("Lot movements are only enabled for Current Inventory");
    let allocated = 0;
    const seen = new Set<string>();
    for (const item of p.lots) {
      if (!item || !objectId(item.lotId) || seen.has(item.lotId.toLowerCase())) throw new InventoryAdjustmentError("Invalid or duplicate lot ID",400);
      seen.add(item.lotId.toLowerCase());
      const units = quantity(item.quantity,"Lot adjustment quantity");
      if (!units) throw new InventoryAdjustmentError("Lot adjustment quantity must be positive",400);
      allocated = add(allocated,units,"Total lot adjustment");
      const lot = inventory.lots.id(item.lotId);
      if (!lot) fail("Selected lot no longer exists");
      const q = quantity(lot.currentQty,"Lot quantity");
      const r = quantity(lot.onRouteReservedQty ?? 0,"Lot reserved quantity");
      const lotDelta = Math.sign(delta)*units;
      const next = quantity(q+lotDelta,"Resulting lot quantity");
      if (next < r) fail(`Lot ${lot.lotNumber}: adjustment would remove reserved stock`);
      const unitCost = costOf(lot.cost);
      lot.currentQty=next;lot.hasMovement=true;lot.lastMovementAt=now;
      lotAdjustments.push({lotId:lot._id,lotNumber:lot.lotNumber,quantityBefore:q,quantityAfter:next,difference:lotDelta,reservedBefore:r,reservedAfter:r,unitCost,expirationDate:lot.expirationDate??null,movementType:delta>0?"increase":"decrease"});
      costImpact += lotDelta*unitCost;
    }
    if (p.newLot != null) {
      if (delta < 0 || typeof p.newLot !== "object") throw new InventoryAdjustmentError("New lots are only allowed for stock increases",400);
      const units = quantity(p.newLot.quantity,"New lot quantity");
      if (!units) throw new InventoryAdjustmentError("New lot quantity must be positive",400);
      allocated = add(allocated,units,"Total lot adjustment");
      const unitCost=costOf(p.newLot.unitCost), expirationDate=dateOf(p.newLot.expirationDate);
      const lotId=new mongoose.Types.ObjectId();
      const lotNumber=`ADJ-${adjustmentNumber}-${adjustmentId}`;
      inventory.lots.push({_id:lotId,lotNumber,cost:unitCost,originalQty:units,currentQty:units,onRouteReservedQty:0,receivedAt:now,expirationDate,hasMovement:true,lastMovementAt:now});
      lotAdjustments.push({lotId,lotNumber,quantityBefore:0,quantityAfter:units,difference:units,reservedBefore:0,reservedAfter:0,unitCost,expirationDate,movementType:"newLot"});
      costImpact += units*unitCost;
    }
    if (allocated !== Math.abs(delta)) fail(`Lot movements must total exactly ${Math.abs(delta)} units`);
    if (!Number.isFinite(costImpact)) fail("Lot cost impact is invalid");
  }
  // Conservative: presaved may include already lot-reserved Load Requests.
  // Requiring the full presaved amount as well can block a valid adjustment,
  // but never treats pending preorder inventory as free for removal.
  if (field === "currentInventory") {
    const freeAfter = freeBefore + (p.mode === "lots" ? delta : 0);
    const floor = add(target,presaved,"Required unreserved stock");
    if (!Number.isSafeInteger(freeAfter) || freeAfter < floor) fail(`Insufficient unreserved lot stock after correction (${freeAfter}); conservative minimum is ${floor} (current + presaved). Reconcile lot balances or outstanding reservations first.`);
  }
  inventory[field]=target;
  await inventory.save({session});
  return {approvedQuantity:target,approvedDifference:delta,inventoryBeforeAdjustment:before,inventoryAfterAdjustment:target,lotAdjustments,actualCostImpact:p.mode === "lots" ? Math.round(costImpact*100)/100 : null,inventoryConflictAcknowledged:false};
}
