// Pure planner used by both the management preview and the approval transaction.
import type { InventoryField } from "@/types/inventoryAdjustment";
import { lotCoverageIssue } from "./lotCoverage";

export type PhysicalPlan = {
  approvedQuantity: number;
  mode: "lots" | "counterOnly";
  snapshotAt: string;
  lots: { lotId: string; quantity: number }[];
  newLot: { quantity: number; unitCost: number; expirationDate: string | null } | null;
};

export type PhysicalPreview = {
  inventoryId: string;
  snapshotAt: string;
  currentInventory: number;
  inactiveInventory: number;
  lotCoveredInactiveQuantity?: number; // historical/unassigned units only
  preSavedInventory: number;
  onRouteInventory: number;
  pendingReviewQuantity: number;
  lots: {
    lotId: string; lotNumber: string; currentQty: number; reservedQty: number;
    unitCost: number | null; receivedAt?: string | null; expirationDate: string | null;
  }[];
};

type Result = { plan: PhysicalPlan; issue?: never } | { plan: null; issue: string };
const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const invalid = (issue: string): Result => ({ plan: null, issue });

export function buildAutomaticPhysicalPlan(
  field: InventoryField,
  delta: number,
  preview: PhysicalPreview,
  reasonCode?: string,
  expirationDate?: string,
): Result {
  if (field !== "currentInventory") return invalid("Use Inactive Inventory Reconciliation for inactive inventory");
  const before = preview[field];
  if (!whole(before) || !Number.isSafeInteger(delta) || delta === 0) return invalid("Invalid recorded balance or request");
  const target = before + delta;
  if (!whole(target)) return invalid("The requested change would make live inventory negative. Verify the count before approving.");
  const counterPlan: PhysicalPlan = {
    approvedQuantity: target, snapshotAt: preview.snapshotAt, mode: "counterOnly", lots: [], newLot: null,
  };
  const coveredInactive=preview.lotCoveredInactiveQuantity??preview.inactiveInventory;
  if (!whole(coveredInactive) || !whole(preview.inactiveInventory) || !whole(preview.preSavedInventory) || preview.lots.some(l => !whole(l.currentQty) || !whole(l.reservedQty) || l.currentQty < l.reservedQty)) {
    return invalid("Lot quantities or reservations need investigation.");
  }
  const free = preview.lots.reduce((sum, l) => sum + l.currentQty - l.reservedQty, 0);
  const floor = target + preview.preSavedInventory;
  if (!whole(free) || !whole(floor)) return invalid("Invalid lot balance");
  const damageOrExpiry = reasonCode === "damagedProduct" || reasonCode === "productExpired";
  if (damageOrExpiry && delta > 0) return invalid("Damaged or expired products must decrease inventory");

  // An increase may be just a corrected counter if existing lots already
  // support the result. Otherwise actual lot/cost information is required.
  if (delta > 0) {
    return free >= floor ? { plan: counterPlan }
      : invalid("Additional units need a verified existing lot or a new lot with cost information.");
  }

  // A physical count can be a counter discrepancy rather than a lot movement.
  // Only use the automatic counter-only path when the corrected balance
  // exactly matches existing unreserved lot coverage.
  if (free < floor) return invalid("The live lots cannot cover current stock and outstanding reservations. Verify lot treatment.");
  const coverage = (lotDelta: number) => lotCoverageIssue({
    freeBefore: free, freeAfter: free + lotDelta, currentBefore: before,
    currentAfter: target, presaved: preview.preSavedInventory,
    inactiveBefore: coveredInactive, inactiveAfter: coveredInactive,
  });
  if (!damageOrExpiry && free === floor && !coverage(0)) return { plan: counterPlan };

  // A physical count can correct both an overstated counter and actual
  // lot units. Never deduct a second time for units already absent.
  const lotUnits = Math.min(-delta, free - floor);
  if (damageOrExpiry && lotUnits !== -delta) return invalid("Some or all of the loss is already absent from lots. Verify actual lot treatment manually.");
  if (coveredInactive > 0 && free < before + preview.preSavedInventory + coveredInactive) {
    return invalid("Inactive stock has incomplete lot attribution. Verify the actual affected lots before approving.");
  }
  if (!lotUnits) return invalid("Verify that the loss is already reflected in lots.");
  const issue = coverage(-lotUnits);
  if (issue) return invalid(issue);
  if (reasonCode === "productExpired" && !expirationDate) return invalid("Missing expiration date. Identify the actual expired lot before approval.");
  const candidates = preview.lots.filter(l => l.currentQty > l.reservedQty &&
    (reasonCode !== "productExpired" || l.expirationDate?.slice(0, 10) === expirationDate))
    .sort((a,b) => {
      const aDate = Date.parse(a.receivedAt ?? "");
      const bDate = Date.parse(b.receivedAt ?? "");
      return (Number.isFinite(aDate) ? aDate : 0) - (Number.isFinite(bDate) ? bDate : 0) || a.lotId.localeCompare(b.lotId);
    });
  let remaining = lotUnits;
  const lots: PhysicalPlan["lots"] = [];
  for (const lot of candidates) {
    if (!remaining) break;
    if (lot.unitCost == null || !Number.isFinite(lot.unitCost) || lot.unitCost < 0) return invalid("A required lot is missing a valid unit cost.");
    const quantity = Math.min(remaining, lot.currentQty - lot.reservedQty);
    lots.push({ lotId: lot.lotId, quantity });
    remaining -= quantity;
  }
  if (remaining) return invalid(reasonCode === "productExpired"
    ? "Insufficient unreserved units in lots with the requested expiration date."
    : "Insufficient unreserved lot units.");
  return { plan: { ...counterPlan, mode: "lots", lots } };
}
