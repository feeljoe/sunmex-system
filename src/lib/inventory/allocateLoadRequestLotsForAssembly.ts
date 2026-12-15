import {
    reserveLoadRequestLots
  } from "@/lib/inventory/reserveLoadRequestLots";
  
  export function allocateLoadRequestLotsForAssembly(
    inventory: any,
    assembledQuantity: number
  ) {
    if (
      !Number.isSafeInteger(assembledQuantity) ||
      assembledQuantity < 0
    ) {
      throw new Error("Invalid assembled quantity");
    }
  
    if (assembledQuantity === 0) return [];
  
    // Reserve only the units physically assembled.
    // The existing helper distributes quantities using FIFO.
    const allocations = reserveLoadRequestLots(
      inventory,
      assembledQuantity
    );
  
    const totalAllocated = allocations.reduce(
      (sum, allocation) => sum + allocation.quantity,
      0
    );
  
    if (totalAllocated !== assembledQuantity) {
      throw new Error(
        `Assembly allocation mismatch. ` +
        `Required: ${assembledQuantity}, ` +
        `allocated: ${totalAllocated}`
      );
    }
  
    const movementDate = new Date();
  
    for (const allocation of allocations) {
      const lot = inventory.lots.id(allocation.lotId);
  
      if (!lot) {
        throw new Error(
          `Allocated lot not found: ${allocation.lotId}`
        );
      }
  
      lot.hasMovement = true;
      lot.lastMovementAt = movementDate;
    }
  
    return allocations;
  }