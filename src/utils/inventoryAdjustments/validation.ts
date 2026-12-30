import {
    INVENTORY_FIELDS,
    InventoryField,
    REQUESTABLE_INVENTORY_FIELDS,
    RequestableInventoryField,
    isReservedInventoryField,
    getAdjustmentType,
  } from "@/types/inventoryAdjustment";
  
  export class InventoryAdjustmentError extends Error {
    status: number;
  
    constructor(message: string, status = 400) {
      super(message);
      this.name = "InventoryAdjustmentError";
      this.status = status;
    }
  }
  
  export function assertWholeQuantity(
    value: unknown,
    label: string
  ): asserts value is number {
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      throw new InventoryAdjustmentError(
        `${label} must be a non-negative whole number`
      );
    }
  }
  
  export function assertInventoryField(
    field: unknown
  ): asserts field is InventoryField {
    if (
      typeof field !== "string" ||
      !INVENTORY_FIELDS.includes(
        field as InventoryField
      )
    ) {
      throw new InventoryAdjustmentError(
        "Invalid inventory field"
      );
    }
  }
  
  export function assertRequestableInventoryField(
    field: unknown
  ): asserts field is RequestableInventoryField {
    assertInventoryField(field);
    if (!REQUESTABLE_INVENTORY_FIELDS.includes(field as RequestableInventoryField)) {
      throw new InventoryAdjustmentError("Use Inactive Inventory Reconciliation for inactive inventory.");
    }
  }

  export function validateRequestedAdjustment({
    inventoryField,
    originalQuantity,
    requestedQuantity,
    locatedQuantity,
  }: {
    inventoryField: InventoryField;
    originalQuantity: number;
    requestedQuantity: number;
    locatedQuantity?: number;
  }) {
    assertRequestableInventoryField(inventoryField);
  
    assertWholeQuantity(
      originalQuantity,
      "Original quantity"
    );
  
    assertWholeQuantity(
      requestedQuantity,
      "Requested quantity"
    );
  
    const requestedDifference =
      requestedQuantity - originalQuantity;
  
    if (requestedDifference === 0) {
      throw new InventoryAdjustmentError(
        "There is no inventory difference to adjust"
      );
    }
  
    if (isReservedInventoryField(inventoryField)) {
      assertWholeQuantity(
        locatedQuantity,
        "Located quantity"
      );
  
      const unlocatedQuantity =
        originalQuantity - locatedQuantity;
  
      if (unlocatedQuantity <= 0) {
        throw new InventoryAdjustmentError(
          "There is no positive unlocated inventory to reconcile",
          409
        );
      }
  
      if (requestedDifference >= 0) {
        throw new InventoryAdjustmentError(
          "Reserved inventory cannot be increased manually"
        );
      }
  
      if (
        Math.abs(requestedDifference) !==
        unlocatedQuantity
      ) {
        throw new InventoryAdjustmentError(
          `The requested reduction must exactly match ` +
            `the unlocated quantity of ${unlocatedQuantity}`,
          409
        );
      }
  
      if (requestedQuantity !== locatedQuantity) {
        throw new InventoryAdjustmentError(
          "The resulting inventory must match located inventory",
          409
        );
      }
    }
  
    return {
      adjustmentType:
        getAdjustmentType(inventoryField),
  
      requestedDifference,
    };
  }

  export function validateApprovedReconciliation({
    inventoryField,
    currentQuantity,
    locatedQuantity,
    approvedDifference,
  }: {
    inventoryField: InventoryField;
    currentQuantity: number;
    locatedQuantity: number;
    approvedDifference: number;
  }) {
    if (!isReservedInventoryField(inventoryField)) {
      throw new InventoryAdjustmentError(
        "Invalid reconciliation inventory field"
      );
    }
  
    assertWholeQuantity(
      currentQuantity,
      "Current inventory quantity"
    );
  
    assertWholeQuantity(
      locatedQuantity,
      "Located inventory quantity"
    );
  
    if (
      !Number.isSafeInteger(approvedDifference) ||
      approvedDifference >= 0
    ) {
      throw new InventoryAdjustmentError(
        "Reconciliation must be a negative whole number"
      );
    }
  
    const unlocatedQuantity =
      currentQuantity - locatedQuantity;
  
    if (unlocatedQuantity <= 0) {
      throw new InventoryAdjustmentError(
        "There is no longer any unlocated inventory",
        409
      );
    }
  
    if (
      Math.abs(approvedDifference) !==
      unlocatedQuantity
    ) {
      throw new InventoryAdjustmentError(
        `Inventory allocations have changed. ` +
          `The current unlocated quantity is ` +
          `${unlocatedQuantity}. ` +
          `Review the adjustment before approving.`,
        409
      );
    }
  
    const resultingQuantity =
      currentQuantity + approvedDifference;
  
    if (resultingQuantity !== locatedQuantity) {
      throw new InventoryAdjustmentError(
        "Adjustment would affect allocated inventory",
        409
      );
    }
  
    return {
      currentQuantity,
      locatedQuantity,
      unlocatedQuantity,
      approvedDifference,
      resultingQuantity,
    };
  }

  export function assertReconciliationAvailable(
    snapshot: {
      calculationComplete: boolean;
      reconciliationAllowed: boolean;
      difference: number;
    }
  ) {
    if (!snapshot.calculationComplete) {
      throw new InventoryAdjustmentError(
        "Allocation verification is incomplete. " +
          "Reconciliation is not available.",
        409
      );
    }
  
    if (
      !snapshot.reconciliationAllowed ||
      !Number.isSafeInteger(snapshot.difference) ||
      snapshot.difference <= 0
    ) {
      throw new InventoryAdjustmentError(
        "No valid unallocated inventory " +
          "is available for reconciliation.",
        409
      );
    }
  }

  export function assertReconciliationRequestAvailable(
    snapshot: {
      inventoryQuantity: number;
      allocatedQuantity: number;
      difference: number;
    }
  ) {
    assertWholeQuantity(
      snapshot.inventoryQuantity,
      "Recorded inventory quantity"
    );
  
    assertWholeQuantity(
      snapshot.allocatedQuantity,
      "Located inventory quantity"
    );
  
    if (
      !Number.isSafeInteger(snapshot.difference) ||
      snapshot.difference <= 0
    ) {
      throw new InventoryAdjustmentError(
        "No positive inventory discrepancy is available",
        409
      );
    }
  
    if (
      snapshot.inventoryQuantity -
        snapshot.allocatedQuantity !==
      snapshot.difference
    ) {
      throw new InventoryAdjustmentError(
        "Inventory discrepancy calculation is invalid",
        409
      );
    }
  }