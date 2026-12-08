"use client";
import { useState, useRef, useEffect } from "react";
import PhysicalAdjustmentPlan, { blankPlan, preparePhysicalPlan, type Preview, type PlanDraft } from "./PhysicalAdjustmentPlan";
import { INVENTORY_FIELD_LABELS, type InventoryField } from "@/types/inventoryAdjustment";
type Candidate = { documentId: string; documentModel: string; documentNumber: string; quantity: number; affectedProducts: { productId: string; inventoryId: string; preSavedQuantity: number; onRouteQuantity: number }[] };
type Line = { _id: string; inventoryField: InventoryField; adjustmentType?: string; requestedDifference: number; originalQuantity: number; requestedQuantity: number; inventorySnapshotAt: string; requestedReconciliationQuantity?: number; historicalDocuments?: Candidate[] };
type ReviewDoc = { _id: string; products: { productInventory: string; productSnapshot: { name: string; brand: string; sku: string }; adjustments: Line[] }[] };
type Decision = { decision: string; notes: string; disposition: string; documentKeys: string[] };
const blank = (): Decision => ({ decision: "", notes: "", disposition: "notApplicable", documentKeys: [] });
export default function InventoryAdjustmentReview({ detail, onSuccess }: { detail: ReviewDoc; onSuccess: () => void }) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({}); const [notes, setNotes] = useState(""); const [verified, setVerified] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const lock = useRef(false);
  const [previews, setPreviews] = useState<Record<string, Preview>>({}); const [plans, setPlans] = useState<Record<string, PlanDraft>>({}); const [previewError, setPreviewError] = useState("");
  useEffect(() => { const controller = new AbortController(); if (!detail.products.some(p => p.adjustments.some(a => a.adjustmentType === "physicalCount"))) return; fetch(`/api/inventory-adjustments/${detail._id}/physical-preview`, { signal: controller.signal, cache: "no-store" }).then(async res => { const data = await res.json(); if (!res.ok) throw new Error(data.error || "Unable to load lots"); if (!controller.signal.aborted) setPreviews(Object.fromEntries((data.items as Preview[]).map(p => [p.inventoryId, p]))); }).catch(e => { if (!controller.signal.aborted) setPreviewError(e.message); }); return () => controller.abort(); }, [detail._id, detail.products]);
  const physicalPlan = (
    p: ReviewDoc["products"][number],
    a: Line
  ) =>
    preparePhysicalPlan(
      a.inventoryField,
      a.originalQuantity,
      a.inventorySnapshotAt,
      previews[p.productInventory],
      plans[a._id] ??
      blankPlan(
        a.requestedQuantity,
        a.inventoryField
      )
    );
  const lines = detail.products.flatMap(p => p.adjustments.map(a => ({ p, a })));
  const update = (id: string, patch: Partial<Decision>) => { setDecisions(old => ({ ...old, [id]: { ...(old[id] ?? blank()), ...patch } })); setVerified(false); };
  const approved = lines.filter(({ a }) => decisions[a._id]?.decision === "approved");
  const historical = approved.filter(({ a }) => a.adjustmentType === "historicalDocumentReconciliation");
  const selectedTotal = (a: Line, d: Decision) => (a.historicalDocuments ?? []).filter(c => d.documentKeys.includes(`${c.documentModel}:${c.documentId}`)).reduce((s, c) => s + c.quantity, 0);
  const conflictingPhysical = approved.some(({ p, a }) => a.adjustmentType === "physicalCount" && approved.filter(x => x.p.productInventory === p.productInventory).length !== 1);
  const valid = !conflictingPhysical && lines.every(({ p, a }) => { const d = decisions[a._id]; return !!d?.decision && !!d.notes.trim() && (d.decision !== "approved" || a.adjustmentType !== "physicalCount" || !!physicalPlan(p, a)) && (d.decision !== "approved" || a.adjustmentType !== "historicalDocumentReconciliation" || selectedTotal(a, d) === a.requestedReconciliationQuantity); }) && (!historical.length || approved.length === 1) && (!approved.length || verified);
  async function submit() { if (!valid || lock.current) return; if (!window.confirm("Finalize this review? Approved changes will be applied immediately to the selected warehouse inventory.")) return; lock.current = true; setBusy(true); setError(""); try { const res = await fetch(`/api/inventory-adjustments/${detail._id}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ notes, verified, decisions: lines.map(({ p, a }) => ({ id: a._id, ...decisions[a._id], ...(a.adjustmentType === "physicalCount" && decisions[a._id].decision === "approved" ? { physical: physicalPlan(p, a), physicalVerified: plans[a._id]?.verified === true } : {}) })) }) }); const data = await res.json(); if (!res.ok) throw new Error(data.error || "Review failed"); onSuccess(); } catch (e) { setError(e instanceof Error ? e.message : "Review failed"); setVerified(false); } finally { lock.current = false; setBusy(false); } }
  return (
    <section className="space-y-3 rounded-xl border border-blue-200 bg-white p-3">
      <h3 className="text-lg font-bold">Management review</h3>
      <p className="text-xs text-amber-800">Approvals are enabled in development. Reserved corrections leave lots unchanged; Current Inventory may change verified lots. No payroll or accounting records are created.</p>
      {lines.map(({ p, a }) => {
        const d = decisions[a._id] ?? blank();
        const hist = a.adjustmentType === "historicalDocumentReconciliation";
        const physical = a.adjustmentType === "physicalCount";
        const allowed = hist || physical || a.adjustmentType === "allocationReconciliation";
        return (
          <article
            key={a._id}
            className="space-y-2 rounded-xl border p-3 text-sm">
            <b>{p.productSnapshot.brand} · {p.productSnapshot.name}</b>
            <p>{INVENTORY_FIELD_LABELS[a.inventoryField]} · {hist ? `Historical closure: ${a.requestedReconciliationQuantity} units (counter unchanged)` : `Change: ${a.requestedDifference}`}</p>
            <label className="block">Decision
              <select disabled={busy} className="block w-full rounded-lg border p-2" value={d.decision} onChange={e => update(a._id, { decision: e.target.value })}>
                <option value="">Choose decision</option>
                <option value="approved" disabled={!allowed}>Approve</option>
                <option value="rejected">Reject</option>
              </select>
            </label>
            {!allowed && (
              <p className="text-xs text-amber-700">This adjustment type is not supported. Leave this request pending if you do not want to reject this line.</p>
            )}
            {d.decision === "approved" && (
              <>
                {physical && (
                  <PhysicalAdjustmentPlan
                    field={a.inventoryField}
                    original={a.originalQuantity}
                    requested={a.requestedQuantity}
                    requestSnapshotAt={a.inventorySnapshotAt}
                    preview={previews[p.productInventory]}
                    draft={
                      plans[a._id] ??
                      blankPlan(
                        a.requestedQuantity,
                        a.inventoryField
                      )
                    }
                    disabled={busy}
                    onChange={v => {
                      setPlans(old => ({ ...old, [a._id]: v }));
                      setVerified(false);
                    }}
                  />
                )}
                <label className="block">Financial disposition
                  <select
                    disabled={busy}
                    value={d.disposition}
                    onChange={e => update(a._id, { disposition: e.target.value })}
                    className="block w-full rounded-lg border p-2"
                  >
                    <option value="notApplicable">No charge / not applicable</option>
                    <option value="charge">Refer for charge</option>
                    <option value="writeOff">Write off</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                {hist && (
                  <div className="space-y-2">
                    <p className="font-bold">Select verified historical documents</p>
                    {(a.historicalDocuments ?? []).map(c => {
                      const key = `${c.documentModel}:${c.documentId}`;
                      return (
                        <div
                          key={key}
                          className="rounded-lg border p-2"
                        >
                          <label className="flex gap-2">
                            <input
                              type="checkbox"
                              disabled={busy}
                              checked={d.documentKeys.includes(key)}
                              onChange={e => update(a._id, { documentKeys: e.target.checked ? [...d.documentKeys, key] : d.documentKeys.filter(k => k !== key) })}
                            />
                            {c.documentNumber} · {c.quantity} units
                          </label>
                          <p className="text-xs font-bold">All affected inventory records</p>
                          {c.affectedProducts.map(x => <p key={x.inventoryId} className="break-all text-xs">Inventory {x.inventoryId} · Product {x.productId} · Presaved {x.preSavedQuantity} · On Route {x.onRouteQuantity}</p>)}
                        </div>
                      );
                    })}
                    <p>Selected: {selectedTotal(a, d)} / {a.requestedReconciliationQuantity}</p>
                  </div>
                )}
              </>
            )}
            <label className="block">Decision reason
              <textarea
                disabled={busy}
                maxLength={1000}
                value={d.notes}
                onChange={e => update(a._id, { notes: e.target.value })}
                className="block w-full rounded-lg border p-2"
              />
            </label>
          </article>
        );
      })}
      <label className="block text-sm">General review notes
        <textarea
          disabled={busy}
          maxLength={1000}
          value={notes}
          onChange={e => setNotes(e.target.value)}
          className="block w-full rounded-lg border p-2"
        />
      </label>
      {approved.length > 0 && <label className="flex gap-2 text-sm"><input disabled={busy} type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />I independently verified the allocations, physical counts, affected documents and lot treatment for all approved lines.</label>}
      {historical.length > 0 && approved.length !== 1 && <p className="text-sm text-red-700">Approve historical closure separately. Leave the request pending or reject other lines only if appropriate.</p>}
      {conflictingPhysical && <p className="text-sm text-red-700">Approve physical changes separately from other approved changes on the same inventory record.</p>}
      {previewError && <p className="text-sm text-red-700">{previewError}</p>}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button disabled={!valid || busy} onClick={() => void submit()} className="w-full rounded-xl bg-blue-700 p-3 font-bold text-white disabled:opacity-50">{busy ? "Applying…" : "Finalize review"}</button>
    </section>
  );
}
