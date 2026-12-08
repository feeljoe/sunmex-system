import {
    getInventoryAllocationSnapshot,
  } from "./getInventoryAllocationSnapshot";
  
  type RawAllocationSnapshot = Awaited<
    ReturnType<typeof getInventoryAllocationSnapshot>
  >;
  
  export function toAllocationSnapshot(
    snapshot: RawAllocationSnapshot
  ) {
    return {
      recordedQuantity:
        snapshot.inventoryQuantity,
  
      locatedQuantity:
        snapshot.allocatedQuantity,
  
      unlocatedQuantity:
        snapshot.difference,
  
      calculatedAt:
        snapshot.calculatedAt,
  
      calculationComplete:
        snapshot.calculationComplete,
  
      reconciliationAllowed:
        snapshot.reconciliationAllowed,
  
      allocations: snapshot.items.map((item) => ({
        documentId: item._id,
        documentNumber: item.number,
        documentModel: item.documentModel,
        status: item.status,
        quantity: item.quantity,
      })),
    };
  }