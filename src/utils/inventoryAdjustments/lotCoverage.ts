// Lot currentQty includes reserved units. Inactive units may or may not
// still be represented in lots (legacy shortages have no lot attribution).
// Do not let a correction create NEW unaccounted lot stock or consume
// unreserved stock required by current/presaved counters.
export function lotCoverageIssue(input: {
  freeBefore: number; freeAfter: number;
  currentBefore: number; currentAfter: number;
  presaved: number; inactiveBefore: number; inactiveAfter: number;
  requireMinimum?: boolean;
}): string | null {
  const { freeBefore, freeAfter, currentBefore, currentAfter, presaved,
    inactiveBefore, inactiveAfter, requireMinimum = true } = input;
  const floorBefore = currentBefore + presaved;
  const floorAfter = currentAfter + presaved;
  const ceilingBefore = floorBefore + inactiveBefore;
  const ceilingAfter = floorAfter + inactiveAfter;
  if ([freeBefore, freeAfter, currentBefore, currentAfter, presaved,
    inactiveBefore, inactiveAfter, ceilingBefore, ceilingAfter]
    .some(n => !Number.isSafeInteger(n) || n < 0)) return "Invalid lot coverage quantities";
  if (freeAfter < floorAfter &&
      (requireMinimum || floorAfter - freeAfter > Math.max(0, floorBefore - freeBefore))) {
    return "Insufficient unreserved lot coverage for current and presaved inventory; investigate lots before resolving";
  }
  if (Math.max(0, freeAfter - ceilingAfter) > Math.max(0, freeBefore - ceilingBefore)) {
    return "This correction would leave unaccounted lot units. Identify and deduct the affected unreserved lots instead of using a counter-only correction.";
  }
  return null;
}

export function unreservedLotQuantity(lots: readonly {currentQty: number; onRouteReservedQty?: number}[]): number {
  let sum = 0;
  for (const lot of lots) {
    const q = lot.currentQty, r = lot.onRouteReservedQty ?? 0;
    if (![q, r].every(n => Number.isSafeInteger(n) && n >= 0) || r > q) {
      throw new Error("Invalid lot quantities or reservations");
    }
    sum += q - r;
    if (!Number.isSafeInteger(sum)) throw new Error("Invalid lot total");
  }
  return sum;
}

// Allocation reconciliation is a counter-only correction. Lot reservations
// can belong to on-route OR historical presaved load requests. Never remove
// them by guessing which document/lot is stale. Reject new inconsistencies.
export function reservedCounterCoverageIssue(input: {
  lots: readonly {currentQty:number;onRouteReservedQty?:number}[];
  current:number;inactive:number;
  presavedBefore:number;presavedAfter:number;
  onRouteBefore:number;onRouteAfter:number;
}): string | null {
  const {lots,current,inactive,presavedBefore,presavedAfter,onRouteBefore,onRouteAfter}=input;
  if (![current,inactive,presavedBefore,presavedAfter,onRouteBefore,onRouteAfter]
    .every(n=>Number.isSafeInteger(n)&&n>=0)) return "Invalid inventory counters";
  let free:number;
  try { free=unreservedLotQuantity(lots); } catch(e) { return "Invalid lot quantities or reservations"; }
  const reserved=lots.reduce((n,l)=>n+(l.onRouteReservedQty??0),0);
  const outstandingBefore=presavedBefore+onRouteBefore;
  const outstandingAfter=presavedAfter+onRouteAfter;
  if (![reserved,outstandingBefore,outstandingAfter,current+inactive+presavedBefore,current+inactive+presavedAfter].every(Number.isSafeInteger)) return "Invalid lot or allocation total";
  if(Math.max(0,reserved-outstandingAfter)>Math.max(0,reserved-outstandingBefore)){
    return "Reserved correction would leave orphaned lot reservations. Verify the original allocation and release its exact lot reservation first.";
  }
  if(Math.max(0,free-current-inactive-presavedAfter)>Math.max(0,free-current-inactive-presavedBefore)){
    return "Reserved correction would leave unaccounted free lot units. Verify those lot quantities before correcting the counter.";
  }
  return null;
}
