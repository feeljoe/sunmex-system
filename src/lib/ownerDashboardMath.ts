export type CostQuality = { fallbackLines: number; missingCostLines: number };
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
export const validCost = (v: unknown): v is number => finite(v) && v >= 0;
export const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function lineCost(qty: unknown, allocations: unknown, fallback: unknown, quality: CostQuality): number {
  if (!finite(qty) || qty < 0) { quality.missingCostLines++; return 0; }
  if (qty === 0) return 0;
  const lots = (Array.isArray(allocations) ? allocations : []).filter(lot => lot && validCost(lot.unitCost));
  const explicit = lots.filter(lot => finite(lot.quantity) && lot.quantity > 0);
  const allocated = explicit.reduce((sum, lot) => sum + lot.quantity, 0);
  let cost = 0, remaining = qty;
  if (lots.length === 1 && explicit.length === 0 && lots[0].quantity == null) {
    if (lots[0].lotMatchMethod === "fallback") quality.fallbackLines++;
    return qty * lots[0].unitCost;
  }
  if (allocated <= qty + 0.000001) {
    cost = explicit.reduce((sum, lot) => sum + lot.quantity * lot.unitCost, 0);
    remaining = Math.max(0, qty - allocated);
    if (explicit.some(lot => lot.lotMatchMethod === "fallback")) quality.fallbackLines++;
  }
  // Do not assume missing historical costs are zero. Caller suppresses margin if any are unknown.
  if (remaining > 0.000001) {
    if (validCost(fallback)) { quality.fallbackLines++; cost += remaining * fallback; }
    else quality.missingCostLines++;
  }
  return cost;
}
