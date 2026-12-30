"use client";
import type { InventoryField } from "@/types/inventoryAdjustment";
import { lotCoverageIssue } from "@/utils/inventoryAdjustments/lotCoverage";
import type { PhysicalPreview } from "@/utils/inventoryAdjustments/planPhysicalAdjustment";
export type Preview = PhysicalPreview;
export type PlanDraft = { target: string; mode: "" | "lots" | "counterOnly"; quantities: Record<string, string>; newQty: string; newCost: string; expiration: string; verified: boolean };
export const blankPlan = (
  target: number,
  field?: InventoryField
): PlanDraft => ({
  target: String(target),

  mode:
    field === "inactiveInventory"
      ? "counterOnly"
      : "",

  quantities: {},
  newQty: "",
  newCost: "",
  expiration: "",
  verified: false,
});
const whole = (v: string) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v));
const cost = (v: string) => /^\d+(\.\d+)?$/.test(v) && Number.isFinite(Number(v));
export function preparePhysicalPlan(field: InventoryField, original: number, requestSnapshotAt: string, preview: Preview | undefined, draft: PlanDraft | undefined) {
  if (!preview || !draft || !draft.verified || !whole(draft.target) || !draft.mode || (field !== "currentInventory" && field !== "inactiveInventory")) return null;
  const target = Number(draft.target), delta = target - original;
  if (!delta || preview[field] !== original || Date.parse(preview.snapshotAt) !== Date.parse(requestSnapshotAt)) return null;
  // Inactive Inventory is a counter-only correction.
  // No lot validation is necessary for this operation.

  if (field === "inactiveInventory") {
    if (
      draft.mode !== "counterOnly" ||
      target < preview.pendingReviewQuantity
    ) {
      return null;
    }

    return {
      approvedQuantity: target,
      mode: draft.mode,
      snapshotAt: preview.snapshotAt,
      lots: [],
      newLot: null,
    };
  }

  const free = preview.lots.reduce((sum, l) => sum + l.currentQty - l.reservedQty, 0);
  if (preview.lots.some(l => !Number.isSafeInteger(l.currentQty) || !Number.isSafeInteger(l.reservedQty) || l.currentQty < l.reservedQty || l.reservedQty < 0)) return null;
  const lots: { lotId: string; quantity: number }[] = [];
  let newLot: { quantity: number; unitCost: number; expirationDate: string | null } | null = null;
  if (draft.mode === "lots") {
    for (const [lotId, raw] of Object.entries(draft.quantities)) {
      if (raw === "" || raw === "0") continue;
      const l = preview.lots.find(x => x.lotId === lotId);
      if (!l || !whole(raw) || Number(raw) <= 0 || l.unitCost == null || !Number.isFinite(l.unitCost) || l.unitCost < 0 || (delta < 0 && Number(raw) > l.currentQty - l.reservedQty)) return null;
      lots.push({ lotId, quantity: Number(raw) });
    }
    if (draft.newQty !== "" && draft.newQty !== "0") {
      if (delta < 0 || !whole(draft.newQty) || Number(draft.newQty) <= 0 || !cost(draft.newCost)) return null;
      newLot = { quantity: Number(draft.newQty), unitCost: Number(draft.newCost), expirationDate: draft.expiration || null };
    }
    const total = lots.reduce((s, l) => s + l.quantity, 0) + (newLot?.quantity ?? 0);
    if (total <= 0 || total > Math.abs(delta) || (delta > 0 && total !== delta)) return null;
  }
  const moved = lots.reduce((s, l) => s + l.quantity, 0) + (newLot?.quantity ?? 0);
  if (lotCoverageIssue({freeBefore:free,freeAfter:free+Math.sign(delta)*moved,
    currentBefore:original,currentAfter:target,presaved:preview.preSavedInventory,
    inactiveBefore:preview.lotCoveredInactiveQuantity??preview.inactiveInventory,inactiveAfter:preview.lotCoveredInactiveQuantity??preview.inactiveInventory})) return null;
  return { approvedQuantity: target, mode: draft.mode, snapshotAt: preview.snapshotAt, lots, newLot };
}
const inputClass = "w-full rounded-lg border bg-white p-2 text-sm";
export default function PhysicalAdjustmentPlan({ field, original, requested, requestSnapshotAt, preview, draft, onChange, disabled, lockTarget = false }: { field: InventoryField; original: number; requested: number; requestSnapshotAt: string; preview?: Preview; draft: PlanDraft; onChange: (v: PlanDraft) => void; disabled: boolean; lockTarget?: boolean }) {
  const change = (patch: Partial<PlanDraft>) => onChange({ ...draft, ...patch, verified: false });
  if (!preview) return <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Inventory preview unavailable. Reload this request before approving.</p>;
  if (Date.parse(preview.snapshotAt) !== Date.parse(requestSnapshotAt) || (field !== "currentInventory" && field !== "inactiveInventory") || preview[field] !== original) return <p className="rounded-lg bg-red-50 p-2 text-xs text-red-800">Inventory changed since the count. Submit a fresh request after recounting.</p>;
  const delta = whole(draft.target) ? Number(draft.target) - original : 0;
  const total = Object.values(draft.quantities).reduce((s, v) => s + (whole(v) ? Number(v) : 0), 0) + (whole(draft.newQty) ? Number(draft.newQty) : 0);
  const free = preview.lots.reduce((s, l) => s + l.currentQty - l.reservedQty, 0);
  const coverageIssue = field === "currentInventory" && draft.mode && whole(draft.target) ? lotCoverageIssue({
    freeBefore:free,freeAfter:free+(draft.mode==="lots"?Math.sign(delta)*total:0),
    currentBefore:original,currentAfter:Number(draft.target),presaved:preview.preSavedInventory,
    inactiveBefore:preview.lotCoveredInactiveQuantity??preview.inactiveInventory,inactiveAfter:preview.lotCoveredInactiveQuantity??preview.inactiveInventory,
  }) : null;
  return <section className="space-y-3 rounded-xl border bg-gray-50 p-3">
    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3"><div>Recorded<b className="block text-lg">{original}</b></div><div>Requested<b className="block text-lg">{requested}</b></div><div>Pending inactive reviews<b className="block text-lg">{preview.pendingReviewQuantity}</b></div></div>
    <label className="block text-sm font-bold">Live balance after requested change<input readOnly={lockTarget} disabled={disabled} inputMode="numeric" value={draft.target} className={inputClass} onChange={e => change({ target: e.target.value, quantities: {}, newQty: "" })} /></label>
    <p className="text-sm">Authorized change: <b>{delta > 0 ? "+" : ""}{delta}</b></p>
    <label className="block text-sm font-bold">Lot treatment<select disabled={disabled} className={inputClass} value={draft.mode} onChange={e => change({ mode: e.target.value as PlanDraft["mode"], quantities: {}, newQty: "" })}><option value="">Choose treatment</option>{field === "currentInventory" && <option value="lots">Apply change to identified lots</option>}<option value="counterOnly">Counter correction only — lots already correct</option></select></label>
    {field === "inactiveInventory" && <p className="text-xs text-amber-800">Only counter corrections are supported for inactive stock. Disposal and restoration require a separate lot-aware workflow. Pending review units cannot be removed.</p>}
    {field === "inactiveInventory" && whole(draft.target) && Number(draft.target) < preview.pendingReviewQuantity && <p className="text-xs text-red-700">Cannot reduce inactive inventory below {preview.pendingReviewQuantity} pending units.</p>}
    {field === "currentInventory" && <div className="grid grid-cols-2 gap-2 text-xs"><div>Unreserved lot units<b className="block">{free}</b></div><div>Presaved balance<b className="block">{preview.preSavedInventory}</b></div></div>}
    {draft.mode === "lots" && <><p className="text-xs">Identify the actual lots. Enter positive quantities; the authorized change determines whether to add or subtract.</p>{preview.lots.map(l => <div key={l.lotId} className="grid grid-cols-2 gap-2 rounded-lg border bg-white p-2 sm:grid-cols-4"><div className="col-span-2"><b className="break-all">{l.lotNumber || l.lotId}</b><p className="text-xs">Expires: {l.expirationDate?.slice(0, 10) ?? "Not recorded"} · Cost: {l.unitCost ?? "Unknown"}</p></div><div className="text-xs">Lot: {l.currentQty}<br />Reserved: {l.reservedQty}<br />Free: {l.currentQty - l.reservedQty}</div><label className="text-xs">Units<input disabled={disabled} inputMode="numeric" className={inputClass} value={draft.quantities[l.lotId] ?? ""} onChange={e => change({ quantities: { ...draft.quantities, [l.lotId]: e.target.value } })} /></label></div>)}{delta > 0 && <div className="space-y-2 rounded-lg border bg-white p-2"><b>Optional new adjustment lot</b><div className="grid gap-2 sm:grid-cols-3"><label className="text-xs">Quantity<input disabled={disabled} inputMode="numeric" className={inputClass} value={draft.newQty} onChange={e => change({ newQty: e.target.value })} /></label><label className="text-xs">Unit cost<input disabled={disabled} inputMode="decimal" className={inputClass} value={draft.newCost} onChange={e => change({ newCost: e.target.value })} /></label><label className="text-xs">Expiration (blank if unknown)<input disabled={disabled} type="date" className={inputClass} value={draft.expiration} onChange={e => change({ expiration: e.target.value })} /></label></div></div>}<p className={(delta < 0 ? total > 0 && total <= -delta : total === delta) && !coverageIssue ? "font-bold text-green-700" : "font-bold text-red-700"}>Assigned to lots: {total} / {Math.abs(delta)}{delta < 0 && total < -delta ? ` · ${-delta-total} already absent (verify)` : ""}</p></>}
    {coverageIssue && <p className="text-xs text-red-700">{coverageIssue}</p>}
    {draft.mode && <label className="flex gap-2 text-sm"><input disabled={disabled} type="checkbox" checked={draft.verified} onChange={e => onChange({ ...draft, verified: e.target.checked })} />{draft.mode === "counterOnly" ? "I verified the physical count and that the existing lot quantities are already correct; no lot movement is needed." : "I verified the physical count, selected lots, quantities and costs."}</label>}
  </section>;
}
