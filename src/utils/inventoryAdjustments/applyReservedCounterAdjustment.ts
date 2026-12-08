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
  validateApprovedReconciliation,
} from "./validation";

import {
  getInventoryAllocationSnapshot,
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
}

export async function applyReservedCounterAdjustment({
  inventoryId,
  inventoryLocation,
  inventoryField,
  approvedDifference,
  session,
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
    });

  // 2. Verify that the calculation is complete.

  assertReconciliationAvailable(snapshot);

  // 3. Verify the authorized reduction still
  // matches the exact current discrepancy.

  const reconciliation =
    validateApprovedReconciliation({
      inventoryField,

      currentQuantity:
        snapshot.inventoryQuantity,

      locatedQuantity:
        snapshot.allocatedQuantity,

      approvedDifference,
    });

  const InventoryModel =
    getInventoryModel(inventoryLocation);

  // 4. Apply the counter correction using
  // an exact balance condition.

  const result = await InventoryModel.updateOne(
    {
      _id: inventoryId,

      ...getInventoryQuery(inventoryLocation),

      [inventoryField]:
        reconciliation.currentQuantity,
    },
    {
      $inc: {
        [inventoryField]:
          reconciliation.approvedDifference,
      },
    },
    {
      session,
    }
  );

  if (
    result.matchedCount !== 1 ||
    result.modifiedCount !== 1
  ) {
    throw new InventoryAdjustmentError(
      "Inventory changed during reconciliation",
      409
    );
  }

  return {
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
}