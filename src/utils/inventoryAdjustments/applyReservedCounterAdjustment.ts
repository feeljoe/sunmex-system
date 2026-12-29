import { ClientSession } from "mongoose";

import {
  InventoryLocation,
  getInventoryModel,
  getInventoryQuery,
} from "@/utils/inventoryResolver";

import {
  ReservedInventoryField,
} from "@/types/inventoryAdjustment";

import {
  InventoryAdjustmentError,
  assertReconciliationAvailable,
  assertWholeQuantity,
  validateApprovedReconciliation,
} from "./validation";

import {
  getInventoryAllocationSnapshot,
  type PreloadedAllocationData,
} from "./getInventoryAllocationSnapshot";

import {
  toAllocationSnapshot,
} from "./toAllocationSnapshot";

interface Params {
  inventoryId: string;

  inventoryLocation: InventoryLocation;

  inventoryField: ReservedInventoryField;

  approvedDifference: number;

  session: ClientSession;
  preloaded?: PreloadedAllocationData;
  allowRebase?: boolean;
}

export async function prepareReservedCounterAdjustment({
  inventoryId,
  inventoryLocation,
  inventoryField,
  approvedDifference,
  session,
  preloaded,
  allowRebase = false,
}: Params) {

  if (!session.inTransaction()) {
    throw new InventoryAdjustmentError(
      "An active transaction is required",
      500
    );
  }

  // 1. Recalculate outstanding allocations.

  const snapshot =
    await getInventoryAllocationSnapshot({
      inventoryId,
      inventoryLocation,
      inventoryField,
      session,
      preloaded,
    });

  // Never authorize changes from an incomplete allocation calculation.
  // Ordinary movements may change the recorded balance or the excess since request.
  if (!snapshot.calculationComplete) throw new InventoryAdjustmentError("Allocation verification is incomplete", 409);
  assertWholeQuantity(snapshot.inventoryQuantity, "Recorded inventory quantity");
  assertWholeQuantity(snapshot.allocatedQuantity, "Allocated inventory quantity");
  if (!Number.isSafeInteger(approvedDifference) || approvedDifference >= 0) {
    throw new InventoryAdjustmentError("Invalid requested reserved reduction", 409);
  }

  let reconciliation;
  if (allowRebase) {
    const excess = Math.max(0, snapshot.inventoryQuantity - snapshot.allocatedQuantity);
    if (excess > 0) assertReconciliationAvailable(snapshot);
    // A manager authorizes at most the originally requested reduction.
    // If the excess shrank or went away, apply less or record a no-op.
    const actual = -Math.min(-approvedDifference, excess);
    reconciliation = {
      currentQuantity: snapshot.inventoryQuantity,
      resultingQuantity: snapshot.inventoryQuantity + actual,
      approvedDifference: actual || 0,
    };
  } else {
    assertReconciliationAvailable(snapshot);
    reconciliation = validateApprovedReconciliation({
      inventoryField,
      currentQuantity: snapshot.inventoryQuantity,
      locatedQuantity: snapshot.allocatedQuantity,
      approvedDifference,
    });
  }

  // Build an exact-balance update. The caller must apply it in the same
  // transaction and check every matched/modified result before committing.
  const filter = {
    _id: inventoryId,
    ...getInventoryQuery(inventoryLocation),
    [inventoryField]: reconciliation.currentQuantity,
  };
  const update = {
    $inc: { [inventoryField]: reconciliation.approvedDifference },
  };

  const applied = {
    inventoryBeforeAdjustment:
      reconciliation.currentQuantity,

    inventoryAfterAdjustment:
      reconciliation.resultingQuantity,

    approvedDifference:
      reconciliation.approvedDifference,

    approvalAllocationSnapshot:
      toAllocationSnapshot(snapshot),

    lotAdjustments: [],

    actualCostImpact: null,
  };
  return { filter, update, applied };
}

// Preserve the existing single-line API for other code paths.
export async function applyReservedCounterAdjustment(params: Params) {
  const { filter, update, applied } = await prepareReservedCounterAdjustment(params);
  if (!applied.approvedDifference) return applied;
  const InventoryModel = getInventoryModel(params.inventoryLocation);
  const result = await InventoryModel.updateOne(filter, update, { session: params.session });
  if (result.matchedCount !== 1 || result.modifiedCount !== 1) {
    throw new InventoryAdjustmentError("Inventory changed during reconciliation", 409);
  }
  return applied;
}