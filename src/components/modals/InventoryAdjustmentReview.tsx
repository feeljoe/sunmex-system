"use client";

import { useEffect, useRef, useState } from "react";
import PhysicalAdjustmentPlan, { blankPlan, preparePhysicalPlan, type Preview, type PlanDraft } from "./PhysicalAdjustmentPlan";
import { buildAutomaticPhysicalPlan, type PhysicalPlan } from "@/utils/inventoryAdjustments/planPhysicalAdjustment";
import { INVENTORY_FIELD_LABELS, type InventoryField } from "@/types/inventoryAdjustment";

type Candidate = { documentId: string; documentModel: string; documentNumber: string; quantity: number; affectedProducts: { productId: string; inventoryId: string; preSavedQuantity: number; onRouteQuantity: number }[] };
type Line = { _id: string; inventoryField: InventoryField; adjustmentType?: string; requestedDifference: number; originalQuantity: number; requestedQuantity: number; inventorySnapshotAt: string; requestReasonCode?: string; requestExpirationDate?: string; requestedReconciliationQuantity?: number; historicalDocuments?: Candidate[] };
type ReviewDoc = { _id: string; products: { productInventory: string; productSnapshot: { name: string; brand: string; sku: string }; adjustments: Line[] }[] };
type ReservedPreview = { before: number; after: number; difference: number; allocated: number; issue?: never } | { issue: string };
type ReviewPreview = { items: Preview[]; physicalErrors: Record<string,string>; reserved: Record<string,ReservedPreview> };
const signed = (n: number) => n > 0 ? `+${n}` : String(n);
const control = "block w-full rounded-lg border bg-white p-2";

export default function InventoryAdjustmentReview({detail,onSuccess}: {detail: ReviewDoc; onSuccess: () => void}) {
  const [decision,setDecision] = useState<""|"approved"|"rejected">("");
  const [disposition,setDisposition] = useState("notApplicable");
  const [notes,setNotes] = useState("");
  const [verified,setVerified] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [preview,setPreview] = useState<ReviewPreview|null>(null);
  const [previewError,setPreviewError] = useState("");
  const [previewLoading,setPreviewLoading] = useState(false);
  const [refresh,setRefresh] = useState(0);
  const [plans,setPlans] = useState<Record<string,PlanDraft>>({});
  const [manual,setManual] = useState<Record<string,boolean>>({});
  const [selections,setSelections] = useState<Record<string,string[]>>({});
  const lock = useRef(false);

  useEffect(() => {
    if (decision !== "approved") return;
    const controller = new AbortController();
    setPreview(null); setPreviewLoading(true); setPreviewError(""); setVerified(false); setPlans({});
    fetch(`/api/inventory-adjustments/${detail._id}/physical-preview`, {signal:controller.signal,cache:"no-store"})
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to preview live inventory");
        if (!controller.signal.aborted) setPreview(data);
      })
      .catch(e => {if (!controller.signal.aborted) setPreviewError(e instanceof Error ? e.message : "Unable to preview inventory");})
      .finally(() => {if (!controller.signal.aborted) setPreviewLoading(false);});
    return () => controller.abort();
  }, [detail._id,decision,refresh]);

  const lines = detail.products.flatMap(p => p.adjustments.map(a => ({p,a})));
  const historical = lines.filter(({a}) => a.adjustmentType === "historicalDocumentReconciliation");
  const conflictingPhysical = lines.some(({p,a}) => a.adjustmentType === "physicalCount" && p.adjustments.length !== 1);
  const legacyInactive = lines.some(({a}) => a.inventoryField === "inactiveInventory");
  const unsupported = lines.filter(({a}) => !["physicalCount","allocationReconciliation","historicalDocumentReconciliation"].includes(a.adjustmentType ?? ""));
  const byInventory = new Map((preview?.items ?? []).map(p => [p.inventoryId,p]));
  const physical = lines.filter(({a}) => a.adjustmentType === "physicalCount").map(({p,a}) => {
    const live = byInventory.get(p.productInventory);
    const field = a.inventoryField;
    const before = live && (field === "currentInventory" || field === "inactiveInventory") ? live[field] : undefined;
    const target = before === undefined ? undefined : before + a.requestedDifference;
    const automatic = live ? buildAutomaticPhysicalPlan(field,a.requestedDifference,live,a.requestReasonCode,a.requestExpirationDate) : null;
    const requiresManual = !automatic?.plan || !!manual[a._id];
    const draft = plans[a._id] ?? blankPlan(target ?? 0,field);
    const prepared = requiresManual && live && before !== undefined
      ? preparePhysicalPlan(field,before,live.snapshotAt,live,draft)
      : null;
    const invalidExpiry = !!prepared && prepared.mode === "lots" && a.requestReasonCode === "productExpired" &&
      prepared.lots.some(l => live?.lots.find(x => x.lotId === l.lotId)?.expirationDate?.slice(0,10) !== a.requestExpirationDate);
    return {p,a,live,before,target,automatic,requiresManual,draft,prepared:invalidExpiry || prepared?.approvedQuantity !== target ? null : prepared,invalidExpiry};
  });
  const reserved = lines.filter(({a}) => a.adjustmentType === "allocationReconciliation").map(({p,a}) => ({p,a,live:preview?.reserved?.[a._id]}));
  const selectedTotal = (a:Line) => (a.historicalDocuments ?? []).filter(c => (selections[a._id] ?? []).includes(`${c.documentModel}:${c.documentId}`)).reduce((sum,c) => sum+c.quantity,0);
  const reservedChanged = reserved.filter(({a,live}) => live && "difference" in live && live.difference !== a.requestedDifference);
  const valid = lines.length > 0 && (decision === "rejected" || (decision === "approved" && !!preview && !previewLoading && !previewError &&
    !legacyInactive && !unsupported.length && !conflictingPhysical && (!historical.length || lines.length === 1) && historical.every(({a}) => selectedTotal(a) === a.requestedReconciliationQuantity) &&
    physical.every(x => !!x.live && (x.requiresManual ? !!x.prepared : !!x.automatic?.plan)) &&
    reserved.every(x => !!x.live && !x.live.issue) && verified));

  async function submit() {
    if (!valid || lock.current) return;
    if (!window.confirm(decision === "approved" ? "Approve this entire request? Corrections will be applied to live inventory." : "Reject this entire request? No inventory will change.")) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const physicalPlans: Record<string,{verified:true;plan:PhysicalPlan}> = {};
      if (decision === "approved") for (const x of physical) if (x.requiresManual && x.prepared) physicalPlans[x.a._id] = {verified:true,plan:x.prepared};
      const res = await fetch(`/api/inventory-adjustments/${detail._id}/approve`, {
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({decision,notes,disposition:decision === "approved" ? disposition : "notApplicable",verified,physicalPlans,historicalSelections:decision === "approved" ? selections : {}}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Review failed");
      onSuccess();
    } catch(e) {setError(e instanceof Error ? e.message : "Review failed"); setVerified(false);}
    finally {lock.current=false; setBusy(false);}
  }

  return <section className="space-y-3 rounded-xl border border-blue-200 bg-white p-3">
    <h3 className="text-lg font-bold">Management review</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-bold">Decision for all products
        <select disabled={busy} className={control} value={decision} onChange={e=>{setDecision(e.target.value as typeof decision);setVerified(false);setPreview(null);setError("");}}>
          <option value="">Choose decision</option><option value="approved">Approve all</option><option value="rejected">Reject all</option>
        </select>
      </label>
      <label className="text-sm font-bold">Financial disposition
        <select disabled={busy || decision === "rejected"} className={control} value={decision === "rejected" ? "notApplicable" : disposition} onChange={e=>setDisposition(e.target.value)}>
          <option value="notApplicable">No charge / not applicable</option><option value="charge">Refer for charge</option><option value="writeOff">Write off</option><option value="other">Other</option>
        </select>
      </label>
    </div>
    <label className="block text-sm font-bold">Decision reason <span className="font-normal text-gray-500">(optional)</span>
      <textarea disabled={busy} maxLength={1000} value={notes} onChange={e=>setNotes(e.target.value)} className={control} rows={2}/>
    </label>
    {decision === "approved" && <>
      <div className="flex items-center justify-between gap-2 text-sm">
        <b>Live inventory check</b><button type="button" disabled={busy || previewLoading} onClick={()=>{setPreview(null);setVerified(false);setRefresh(n=>n+1);}} className="rounded-lg bg-blue-100 px-3 py-2 text-xs font-bold text-blue-800 disabled:opacity-50">Refresh</button>
      </div>
      {previewLoading && <p className="text-sm text-gray-600">Checking live allocations and lots…</p>}
      {previewError && <p role="alert" className="text-sm text-red-700">{previewError}</p>}
      {legacyInactive && <p className="text-sm text-red-700">Reject this legacy request and use Inactive Inventory Reconciliation for inactive inventory.</p>}
      {!!unsupported.length && <p className="text-sm text-red-700">This request contains unsupported adjustment types.</p>}
      {conflictingPhysical && <p className="text-sm text-red-700">Physical and other changes for the same product must be requested separately.</p>}
      {!!historical.length && lines.length !== 1 && <p className="text-sm text-red-700">Historical document closures must be reviewed in their own request.</p>}
      {preview && <>
        <p className="rounded-lg bg-blue-50 p-2 text-xs text-blue-900">Approved physical corrections use the original signed difference against the live balance. Reserved corrections are capped at the current unallocated excess. Changes are checked again when saving.</p>
        {!!reservedChanged.length && <details className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><summary className="cursor-pointer font-bold">{reservedChanged.length} reserved correction(s) reduced or already resolved</summary>{reservedChanged.map(({p,a,live})=>live && "difference" in live && <p key={a._id} className="mt-1">{p.productSnapshot.name} · {INVENTORY_FIELD_LABELS[a.inventoryField]}: requested {signed(a.requestedDifference)}, now {signed(live.difference)} ({live.before} → {live.after})</p>)}</details>}
        {reserved.filter(x=>!x.live || x.live.issue).map(({p,a,live})=><p key={a._id} className="text-sm text-red-700">{p.productSnapshot.name} · {INVENTORY_FIELD_LABELS[a.inventoryField]}: {live?.issue ?? "Allocation preview unavailable"}</p>)}
        {!!physical.filter(x=>!x.requiresManual).length && <details className="rounded-lg border p-2 text-sm"><summary className="cursor-pointer font-bold">{physical.filter(x=>!x.requiresManual).length} automatic physical correction(s) — view lot plans</summary>{physical.filter(x=>!x.requiresManual).map(x=><div key={x.a._id} className="mt-2 border-t pt-2"><b>{x.p.productSnapshot.name}</b><p>{INVENTORY_FIELD_LABELS[x.a.inventoryField]}: {x.before} → {x.target} ({signed(x.a.requestedDifference)})</p><p className="text-xs text-gray-600">{x.automatic?.plan?.mode === "counterOnly" ? "Counter only — existing lots support the correction" : x.automatic?.plan?.lots.map(l=>`${x.live?.lots.find(y=>y.lotId===l.lotId)?.lotNumber ?? l.lotId}: ${l.quantity}`).join(" · ")}</p>{x.automatic?.plan?.mode === "lots" && Math.abs(x.a.requestedDifference)>x.automatic.plan.lots.reduce((n,l)=>n+l.quantity,0) && <p className="text-xs text-amber-800">Part of the correction is already reflected in existing lot balances. Only the listed lot units will move.</p>}<button type="button" disabled={busy} className="text-xs font-bold text-blue-700 underline" onClick={()=>{setManual(m=>({...m,[x.a._id]:true}));setVerified(false);}}>Specify actual lots instead</button></div>)}</details>}
        {physical.filter(x=>x.requiresManual).map(({p,a,live,before,target,draft,automatic,invalidExpiry})=><article key={a._id} className="space-y-2 rounded-xl border border-amber-200 p-2 text-sm">
          <b>{p.productSnapshot.brand} · {p.productSnapshot.name}</b>
          <p>{INVENTORY_FIELD_LABELS[a.inventoryField]}: {before ?? "—"} → {target ?? "—"} ({signed(a.requestedDifference)})</p>
          <p className="text-xs text-amber-800">{automatic?.issue ?? preview.physicalErrors?.[p.productInventory] ?? "Manual lot selection"}</p>
          {automatic?.plan && <button type="button" disabled={busy} className="text-xs font-bold text-blue-700 underline" onClick={()=>{setManual(m=>({...m,[a._id]:false}));setVerified(false);}}>Use automatic plan</button>}
          {live && before !== undefined && target !== undefined && target >= 0 && <PhysicalAdjustmentPlan field={a.inventoryField} original={before} requested={target} requestSnapshotAt={live.snapshotAt} preview={live} draft={draft} lockTarget disabled={busy} onChange={v=>{setPlans(old=>({...old,[a._id]:v}));setVerified(false);}}/>}
          {invalidExpiry && <p className="text-xs text-red-700">Selected lots must match the reported expiration date.</p>}
        </article>)}
      </>}
      {historical.map(({p,a})=><article key={a._id} className="space-y-2 rounded-xl border p-2 text-sm"><b>{p.productSnapshot.name} · Select verified historical documents</b>{(a.historicalDocuments ?? []).map(c=>{
        const key=`${c.documentModel}:${c.documentId}`; const keys=selections[a._id] ?? [];
        return <div key={key} className="rounded-lg border p-2"><label className="flex gap-2"><input type="checkbox" disabled={busy} checked={keys.includes(key)} onChange={e=>{setSelections(old=>({...old,[a._id]:e.target.checked?[...keys,key]:keys.filter(k=>k!==key)}));setVerified(false);}}/>{c.documentNumber} · {c.quantity} units</label>{c.affectedProducts.map(x=><p key={x.inventoryId} className="break-all text-xs">Inventory {x.inventoryId} · Product {x.productId} · Presaved {x.preSavedQuantity} · On Route {x.onRouteQuantity}</p>)}</div>;
      })}<p>Selected: {selectedTotal(a)} / {a.requestedReconciliationQuantity}</p></article>)}
      <label className="flex items-start gap-2 text-sm"><input className="mt-1" disabled={busy || !preview || previewLoading} type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/>I authorize these corrections and have verified the counts, allocations and applicable lot treatment.</label>
    </>}
    {decision === "rejected" && <p className="rounded-lg bg-gray-100 p-2 text-sm">All lines will be rejected. No inventory changes will be made.</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button type="button" disabled={!valid || busy} onClick={()=>void submit()} className={`w-full rounded-xl p-3 font-bold text-white disabled:opacity-50 ${decision === "rejected" ? "bg-red-700" : "bg-blue-700"}`}>{busy ? "Finalizing…" : decision === "approved" ? "Approve entire request" : decision === "rejected" ? "Reject entire request" : "Finalize review"}</button>
  </section>;
}
