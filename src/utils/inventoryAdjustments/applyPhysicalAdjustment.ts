import mongoose, { type ClientSession } from "mongoose";
import InventoryReview from "@/models/InventoryReview";
import { inventoryReviewScope, remainingReviewQuantity, withdrawnPendingQuantity } from "@/utils/inventoryReviews/planning";
import { getInventoryModel, getInventoryQuery, type InventoryLocation } from "@/utils/inventoryResolver";
import { assertWholeQuantity, InventoryAdjustmentError } from "./validation";
import { lotCoverageIssue } from "./lotCoverage";
import { buildAutomaticPhysicalPlan, type PhysicalPlan, type PhysicalPreview } from "./planPhysicalAdjustment";
export type { PhysicalPlan } from "./planPhysicalAdjustment";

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
async function getPendingReviewQuantity(productId: unknown, location: InventoryLocation, session: ClientSession) {
  const reviews = await InventoryReview.find({ ...inventoryReviewScope(location), product: productId, status: "pending" }).select("quantity resolvedQuantity lotWithdrawalVersion").session(session).lean();
  let total = 0;
  for (const review of reviews) total = add(total, remainingReviewQuantity(review), "Pending review total");
  return {total,withdrawn:withdrawnPendingQuantity(reviews)};
}

function makePreview(inventory: any, inventoryId: string, pending: {total:number;withdrawn:number}): PhysicalPreview {
  const coveredInactive = inventory.inactiveInventory-pending.withdrawn;
  if (!Number.isSafeInteger(coveredInactive)||coveredInactive<0) fail("Inactive inventory is below tracked shortage quantities");
  return {
    inventoryId, snapshotAt: new Date(inventory.updatedAt).toISOString(),
    currentInventory: inventory.currentInventory, inactiveInventory: inventory.inactiveInventory,
    preSavedInventory: inventory.preSavedInventory, onRouteInventory: inventory.onRouteInventory,
    pendingReviewQuantity:pending.total,
    lotCoveredInactiveQuantity:coveredInactive,
    lots: (inventory.lots ?? []).map((lot: any) => ({
      lotId: String(lot._id), lotNumber: lot.lotNumber ?? "", currentQty: lot.currentQty,
      reservedQty: lot.onRouteReservedQty ?? 0, unitCost: lot.cost ?? null,
      receivedAt: lot.receivedAt ? new Date(lot.receivedAt).toISOString() : null,
      expirationDate: lot.expirationDate ? new Date(lot.expirationDate).toISOString() : null,
    })),
  };
}

export async function getPhysicalPreview(inventoryId: string, productId: string, location: InventoryLocation, session: ClientSession) {
  const Inventory = getInventoryModel(location);
  const inventory: any = await Inventory.findOne({_id: inventoryId, product: productId, ...getInventoryQuery(location)}).session(session).lean();
  if (!inventory) throw new InventoryAdjustmentError("Inventory record not found",404);
  return makePreview(inventory, inventoryId, await getPendingReviewQuantity(inventory.product, location, session));
}

export async function applyPhysicalAdjustment({ inventoryId, productId, inventoryLocation, field, originalQuantity, requestedDifference, requestSnapshotAt, requestReasonCode, requestExpirationDate, plan, adjustmentNumber, adjustmentId, session }: {
  inventoryId: string; productId: string; inventoryLocation: InventoryLocation;
  field: "currentInventory" | "inactiveInventory"; originalQuantity: number;
  requestedDifference: number; requestSnapshotAt: Date; requestReasonCode?: string;
  requestExpirationDate?: string; plan?: unknown; adjustmentNumber: string; adjustmentId: string; session: ClientSession;
}) {
  if (!session.inTransaction()) throw new InventoryAdjustmentError("Transaction required",500);
  if (field !== "currentInventory") throw new InventoryAdjustmentError("Use Inactive Inventory Reconciliation for inactive inventory",400);
  const Inventory = getInventoryModel(inventoryLocation);
  const inventory: any = await Inventory.findOne({_id:inventoryId, product:productId,...getInventoryQuery(inventoryLocation)}).session(session);
  if (!inventory) throw new InventoryAdjustmentError("Inventory record not found",404);
  const before = quantity(inventory[field],"Recorded inventory");
  const updatedAt = new Date(inventory.updatedAt).getTime();
  // Apply the immutable requested DIFFERENCE to the latest balance.
  // A movement after counting is not itself a reason to block the review.
  const delta = requestedDifference;
  if (!Number.isSafeInteger(delta) || !delta) throw new InventoryAdjustmentError("Invalid requested difference",400);
  const target = before + delta;
  if (!Number.isSafeInteger(target) || target < 0) fail("The requested correction would make live inventory negative. Verify the count before approval.");
  const conflict = before !== originalQuantity || updatedAt !== new Date(requestSnapshotAt).getTime();
  const presaved = quantity(inventory.preSavedInventory,"Presaved inventory");
  quantity(inventory.currentInventory,"Current inventory");
  quantity(inventory.onRouteInventory,"On Route inventory");
  quantity(inventory.inactiveInventory,"Inactive inventory");
  const pending = await getPendingReviewQuantity(inventory.product,inventoryLocation,session);
  if ((requestReasonCode === "damagedProduct" || requestReasonCode === "productExpired") && delta >= 0) fail("Damage and expiration require an inventory decrease");
  let p: PhysicalPlan;
  if (plan == null) {
    const automatic = buildAutomaticPhysicalPlan(field, delta, makePreview(inventory, inventoryId, pending), requestReasonCode, requestExpirationDate);
    if (!automatic.plan) fail(automatic.issue ?? "Verify lot treatment before approval");
    p = automatic.plan!;
  } else {
    p = plan as PhysicalPlan;
    if (typeof p !== "object" || !["lots","counterOnly"].includes(p.mode) || !Array.isArray(p.lots) || p.lots.length > 500 || typeof p.snapshotAt !== "string" || !Number.isFinite(Date.parse(p.snapshotAt))) {
      throw new InventoryAdjustmentError("Invalid physical adjustment plan",400);
    }
    // A manual override specifies lots, not a stale target or a different delta.
    // Each selected lot is checked against the live balance below.
  }
  const lotAdjustments: any[] = [];
  let costImpact = 0;
  let freeBefore = 0;
  let lotQuantityDelta = 0;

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
      if (requestReasonCode === "productExpired") {
        const recordedExpiry = lot.expirationDate ? new Date(lot.expirationDate).toISOString().slice(0, 10) : null;
        if (!requestExpirationDate || recordedExpiry !== requestExpirationDate) fail("Selected lot does not match the reported expiration date");
      }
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
    if (allocated <= 0 || allocated > Math.abs(delta) || (delta > 0 && allocated !== delta)) fail("Lot movements must be positive and cannot exceed the authorized change; increases must match it exactly");
    lotQuantityDelta = Math.sign(delta) * allocated;
    if (!Number.isFinite(costImpact)) fail("Lot cost impact is invalid");
  }
  // Conservative: presaved may include already lot-reserved Load Requests.
  // Requiring the full presaved amount as well can block a valid adjustment,
  // but never treats pending preorder inventory as free for removal.
  if (field === "currentInventory") {
    const freeAfter = freeBefore + lotQuantityDelta;
    const issue = lotCoverageIssue({
      freeBefore, freeAfter, currentBefore: before, currentAfter: target, presaved,
      inactiveBefore: inventory.inactiveInventory-pending.withdrawn, inactiveAfter: inventory.inactiveInventory-pending.withdrawn,
    });
    if (issue) fail(issue);
  }
  inventory[field]=target;
  await inventory.save({session});
  return {approvedQuantity:target,approvedDifference:delta,inventoryBeforeAdjustment:before,inventoryAfterAdjustment:target,lotAdjustments,actualCostImpact:p.mode === "lots" ? Math.round(costImpact*100)/100 : null,inventoryConflictAcknowledged:conflict || updatedAt !== Date.parse(p.snapshotAt)};
}
