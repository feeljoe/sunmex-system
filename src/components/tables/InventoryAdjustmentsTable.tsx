"use client";
import InactiveReconciliationApproval,{InactiveResolutionSummary,type InactivePlan} from "../modals/InactiveReconciliationApproval";
import InventoryAdjustmentReview from "../modals/InventoryAdjustmentReview";
import { useEffect, useState } from "react";
import { INVENTORY_FIELD_LABELS, type InventoryField } from "@/types/inventoryAdjustment";
import { RefreshButton } from "../ui/RefreshButton";

type Summary = { _id: string; number: string; status: string; inventoryLocation: string; requestedByName: string; requestedAt: string; productCount: number; adjustmentCount: number; requestedIncrease: number; requestedDecrease: number; historicalQuantity?: number; inactiveReconciliation?:boolean };
type AdjustmentLine = { inactiveReconciliation?:InactivePlan; payrollAdjustmentIds?:string[];  adjustmentType?: string; requestedReconciliationQuantity?: number; historicalDocuments?: {documentId:string;documentModel:string;documentNumber:string;quantity:number;approved?:boolean;affectedProducts:{productId:string;inventoryId:string;preSavedQuantity:number;onRouteQuantity:number}[]}[]; _id: string; inventoryField: InventoryField; originalQuantity: number; requestedQuantity: number; requestedDifference: number; inventorySnapshotAt:string; actualCostImpact?:number|null; lotAdjustments?:{lotId:string;lotNumber:string;quantityBefore:number;quantityAfter:number;difference:number;unitCost:number;movementType:string}[]; requestReason: string; requestReasonCode?: string; requestEvidenceImageUrl?: string; requestExpirationDate?: string; approvedDifference?: number | null; approvedQuantity?: number | null; inventoryAfterAdjustment?: number | null; lineStatus?: string; reviewNotes?: string; requestAllocationSnapshot?: { recordedQuantity: number; locatedQuantity: number; unlocatedQuantity: number } };
type Detail = Summary & { requestNotes: string; products: { _id: string; productInventory:string; productSnapshot: { name: string; brand: string; sku: string }; adjustments: AdjustmentLine[] }[]; history: { _id: string; action: string; performedByName: string; performedAt: string; notes?: string }[] };
const locations = ["phoenix", "tucson", "yuma", "elPaso", "lasVegas"];
const date = (v: string) => v ? new Date(v).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" }) : "—";
const label = (v: string) => v === "partiallyApproved" ? "Partially approved" : v.charAt(0).toUpperCase() + v.slice(1);
const statusColor: Record<string, string> = { pending: "bg-yellow-100 text-yellow-800", approved: "bg-green-100 text-green-800", partiallyApproved: "bg-blue-100 text-blue-800", rejected: "bg-red-100 text-red-800", cancelled: "bg-gray-200 text-gray-700" };
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
function Badge({ status }: {status: string}) { return <span className={`inline-block rounded-lg px-2 py-1 text-xs font-bold ${statusColor[status] ?? "bg-gray-100"}`}>{label(status)}</span>; }
async function get(url: string, signal: AbortSignal) { const res = await fetch(url, { signal, cache: "no-store" }); const data = await res.json(); if (!res.ok) throw new Error(data.error || "Unable to retrieve requests"); return data; }
const reasonLabels: Record<string,string> = { physicalCount:"Physical count", damagedProduct:"Damaged product", productExpired:"Product expired" };
function AdjustmentSummary({detail}: {detail: Detail}) {
  const [expanded,setExpanded] = useState(false);
  const lines = detail.products.flatMap(p=>p.adjustments);
  const fields: InventoryField[] = ["currentInventory","preSavedInventory","onRouteInventory"];
  if (lines.some(a=>a.inventoryField==="inactiveInventory")) fields.push("inactiveInventory");
  const historical = lines.reduce((sum,a)=>sum+(a.requestedReconciliationQuantity ?? 0),0);
  const types = [...new Set(lines.map(a=>reasonLabels[a.requestReasonCode ?? ""] ?? (a.adjustmentType === "allocationReconciliation" ? "Allocation reconciliation" : a.adjustmentType === "historicalDocumentReconciliation" ? "Historical closure" : a.adjustmentType === "inactiveReconciliation" ? "Inactive reconciliation" : "Physical count")))];
  const units = (n:number) => n.toLocaleString("en-US");
  const groups = new Map<string,Detail["products"]>();
  for (const p of detail.products) {const brand=p.productSnapshot.brand || "Other"; const group=groups.get(brand) ?? [];group.push(p);groups.set(brand,group);}
  return <details onToggle={e=>setExpanded(e.currentTarget.open)} className="group rounded-2xl border border-blue-200 bg-white shadow-sm">
    <summary className="cursor-pointer list-none p-4 [&::-webkit-details-marker]:hidden">
      <div className="flex items-center justify-between gap-2"><h3 className="font-bold">Requested adjustments</h3><span className="text-xs font-bold text-blue-700 group-open:hidden">View products ▾</span><span className="hidden text-xs font-bold text-blue-700 group-open:inline">Hide products ▴</span></div>
      <div className="mt-3 flex items-baseline gap-2"><span className="text-3xl font-black">{detail.products.length}</span><span className="text-sm text-gray-600">products · {lines.length} adjustments</span></div>
      <p className="mt-1 text-xs font-semibold text-gray-600">{types.join(" · ")}</p>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {fields.map(field=>{
          const selected=lines.filter(a=>a.inventoryField===field && a.adjustmentType!=="historicalDocumentReconciliation");
          const plus=selected.reduce((sum,a)=>sum+Math.max(0,a.requestedDifference),0)+(field==="currentInventory"?lines.reduce((n,a)=>n+(a.inactiveReconciliation?.restoredQuantity??0),0):0);
          const minus=selected.reduce((sum,a)=>sum+Math.max(0,-a.requestedDifference),0);
          return <div key={field} className="rounded-xl bg-gray-50 p-3"><p className="text-xs font-bold text-gray-600">{INVENTORY_FIELD_LABELS[field]}</p><p className="text-xl font-black">{units(plus+minus)} <span className="text-xs font-normal">units</span></p><p className="text-xs"><span className="font-semibold text-green-700">+{units(plus)}</span> · <span className="font-semibold text-red-700">−{units(minus)}</span></p></div>;
        })}
      </div>
      {historical > 0 && <p className="mt-2 text-xs text-amber-800">Historical document closure: {units(historical)} units (no counter change)</p>}
    </summary>
    {expanded && <div className="space-y-3 border-t p-3">
      {[...groups].sort(([a],[b])=>a.localeCompare(b)).map(([brand,products])=><section key={brand}><h4 className="mb-2 font-bold">{brand} · {products.length} products</h4><div className="space-y-2">{products.map(p=><article key={p._id} className="rounded-xl border bg-white p-3"><h5 className="break-words font-bold">{p.productSnapshot.name}</h5><p className="text-xs text-gray-500">SKU: {p.productSnapshot.sku}</p><div className="mt-2 grid gap-2 md:grid-cols-2">{p.adjustments.map(a=><div key={a._id} className="rounded-xl bg-gray-50 p-3 text-xs">
        <b>{INVENTORY_FIELD_LABELS[a.inventoryField]}</b>
        <div className="mt-1 grid grid-cols-3 gap-1"><div>Original<b className="block text-lg">{a.originalQuantity}</b></div><div>Requested<b className="block text-lg">{a.requestedQuantity}</b></div><div>Difference<b className={`block text-lg ${a.requestedDifference<0?"text-red-700":"text-green-700"}`}>{signed(a.requestedDifference)}</b></div></div>
        <p className="mt-2 whitespace-pre-wrap break-words">Reason: {reasonLabels[a.requestReasonCode ?? ""] ?? a.requestReason ?? "—"}</p>
        {a.inactiveReconciliation && <InactiveResolutionSummary plan={a.inactiveReconciliation} quantity={-a.requestedDifference}/>}
        {!!a.payrollAdjustmentIds?.length && <p className="font-bold text-green-800">{a.payrollAdjustmentIds.length} payroll deduction(s) created</p>}
        {a.requestEvidenceImageUrl && <a href={a.requestEvidenceImageUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block text-blue-700 underline"><img src={a.requestEvidenceImageUrl} alt={`Damage evidence for ${p.productSnapshot.name}`} loading="lazy" className="mb-1 max-h-48 w-full rounded-lg object-contain bg-white"/>View full damage photo</a>}
        {a.requestExpirationDate && <p className="mt-2">Expiration date: {a.requestExpirationDate.slice(0,10)}</p>}
        {a.requestAllocationSnapshot && <p className="mt-1 text-gray-600">Located: {a.requestAllocationSnapshot.locatedQuantity} · Unlocated: {a.requestAllocationSnapshot.unlocatedQuantity}</p>}
        {!!a.requestedReconciliationQuantity && <p>Historical closure requested: {a.requestedReconciliationQuantity} units (counter unchanged)</p>}
        {a.lineStatus && a.lineStatus !== "pending" && <p>Decision: {label(a.lineStatus)}</p>}
        {a.historicalDocuments?.filter(c=>c.approved).map(c=><p key={c.documentId}>Closed: {c.documentNumber} ({c.quantity} units)</p>)}
        {a.approvedDifference != null && <p className="mt-1 font-semibold">Applied: {signed(a.approvedDifference)} · Balance after: {a.inventoryAfterAdjustment ?? "—"}{a.approvedDifference!==a.requestedDifference && " (adjusted to live allocation)"}</p>}
        {a.actualCostImpact!=null && <p>Lot valuation change: {a.actualCostImpact.toLocaleString("en-US",{style:"currency",currency:"USD"})}</p>}
        {a.lotAdjustments?.map(l=><p key={l.lotId} className="break-all">Lot {l.lotNumber||l.lotId}: {l.quantityBefore} → {l.quantityAfter} ({signed(l.difference)})</p>)}
        {a.reviewNotes && <p className="mt-1 break-words">Review: {a.reviewNotes}</p>}
      </div>)}</div></article>)}</div></section>)}
    </div>}
  </details>;
}
const filterClass = "min-h-10 rounded-3xl bg-white p-2";

export function InventoryAdjustmentsTable({ userRole }: { userRole: string }) {
  const [items, setItems] = useState<Summary[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("pending");
  const [location, setLocation] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState("");
  const limit = 25;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setItems([]); setTotal(0);
    const timer = window.setTimeout(async () => {
      try { const data = await get(`/api/inventory-adjustments?${new URLSearchParams({ search, status, inventoryLocation: location, page: String(page), limit: String(limit) })}`, controller.signal); if (!controller.signal.aborted) { setItems(data.items ?? []); setTotal(data.total ?? 0); } }
      catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Could not load requests"); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, status, location, page, refresh]);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setDetail(null); setDetailError("");
    get(`/api/inventory-adjustments/${selected}`, controller.signal).then(data => { if (!controller.signal.aborted) setDetail(data); }).catch(e => { if (!controller.signal.aborted) setDetailError(e.message); });
    const old = document.body.style.overflow; document.body.style.overflow = "hidden";
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setSelected(null); }; document.addEventListener("keydown", escape);
    return () => { controller.abort(); document.body.style.overflow = old; document.removeEventListener("keydown", escape); };
  }, [selected]);
  const open = (id: string) => { setDetail(null); setDetailError(""); setSelected(id); };
  const inactiveLine=detail?.products.flatMap(p=>p.adjustments).find(a=>a.adjustmentType==="inactiveReconciliation");
  return (
  <div className="flex min-h-0 flex-1 flex-col gap-2 rounded-3xl bg-(--secondary) p-1 font-mono">
    <div className="grid shrink-0 grid-cols-2 gap-2 md:flex">
      <input 
        type="search" 
        aria-label="Search adjustment requests" 
        placeholder="Search requests, SKU, product…" 
        value={search} 
        onChange={e => { setSearch(e.target.value); setPage(1); }} 
        className={`${filterClass} col-span-2 md:flex-1`} 
      />
      <div className={filterClass}>
      <select 
        aria-label="Request status" 
        value={status} 
        onChange={e => { setStatus(e.target.value); setPage(1); }} 
        className={`w-full h-full`}
      >
        {["all", "pending", "approved", "partiallyApproved", "rejected", "cancelled"].map(s => <option key={s} value={s}>{s === "all" ? "All statuses" : label(s)}</option>)}
      </select>
      </div>
      {userRole === "admin" && 
      <div className={filterClass}>
        <select 
          aria-label="Warehouse" 
          className={`w-full h-full`}
          value={location} 
          onChange={e => { setLocation(e.target.value); setPage(1); }}
        >
          <option value="">All warehouses</option>
          {locations.map(l => <option key={l} value={l}>{label(l)}</option>)}
        </select>
        </div>
      }
      <RefreshButton
        onRefresh={() => setRefresh(n => n+1)}
      />
    </div>
    <div className="min-h-0 flex-1 overflow-auto">
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}{loading && <p className="p-4 text-center">Loading requests…</p>}{!loading && !error && !items.length && <p className="p-4 text-center text-gray-600">No matching requests.</p>}
      <div className="hidden overflow-auto rounded-xl md:block"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-(--tertiary)"><tr>{["Request #", "Status", "Warehouse", "Requested by", "Date", "Products", "Increase", "Decrease"].map(h => <th key={h} className="p-2 whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="bg-white">{items.map(r => <tr key={r._id} className="border-b hover:bg-blue-50"><td className="p-2"><button type="button" onClick={() => open(r._id)} className="font-bold text-blue-700 hover:underline">{r.number}</button>{r.inactiveReconciliation&&<p className="text-xs font-semibold text-blue-800">Inactive reconciliation</p>}{!!r.historicalQuantity && <p className="text-xs text-amber-800">Historical: {r.historicalQuantity} units</p>}</td><td className="p-2"><Badge status={r.status}/></td><td className="p-2">{label(r.inventoryLocation)}</td><td className="p-2">{r.requestedByName}</td><td className="p-2">{date(r.requestedAt)}</td><td className="p-2">{r.productCount}</td><td className="p-2 font-bold text-green-700">+{r.requestedIncrease}</td><td className="p-2 font-bold text-red-700">−{r.requestedDecrease}</td></tr>)}</tbody></table></div>
      <div className="space-y-2 md:hidden">{items.map(r => <article key={r._id} className="rounded-2xl border bg-white shadow-sm"><button type="button" onClick={() => open(r._id)} className="block w-full p-3 text-left"><div className="flex justify-between gap-2"><h2 className="text-lg font-black">{r.number}</h2><Badge status={r.status}/></div><p className="text-xs text-gray-600">{label(r.inventoryLocation)} · {r.requestedByName}</p><p className="mt-1 text-xs text-gray-500">{date(r.requestedAt)}</p><div className="mt-2 grid grid-cols-3 gap-2 rounded-xl bg-gray-50 p-2 text-xs"><div>Products<b className="block text-lg">{r.productCount}</b></div><div>Increase<b className="block text-lg text-green-700">+{r.requestedIncrease}</b></div><div>Decrease<b className="block text-lg text-red-700">−{r.requestedDecrease}</b></div></div>{r.inactiveReconciliation&&<p className="text-xs font-semibold text-blue-800">Inactive reconciliation</p>}{!!r.historicalQuantity && <p className="text-xs text-amber-800">Historical: {r.historicalQuantity} units</p>}<p className="mt-2 text-right text-xs font-bold text-blue-700">View details ›</p></button></article>)}</div>
    </div>
    <footer className="flex shrink-0 items-center justify-between gap-2 text-xs font-bold"><span>{total} requests</span><button disabled={page <= 1 || loading} className="rounded-lg bg-blue-100 p-2 disabled:opacity-50" onClick={() => setPage(p=>p-1)}>Previous</button><span>{page} / {Math.max(1,Math.ceil(total/limit))}</span><button disabled={page*limit >= total || loading} className="rounded-lg bg-blue-100 p-2 disabled:opacity-50" onClick={() => setPage(p=>p+1)}>Next</button></footer>
    {selected && <div className="fixed inset-0 z-[65] flex items-end justify-center bg-black/60 sm:items-center sm:p-2"><section role="dialog" aria-modal="true" aria-label="Inventory adjustment details" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-(--secondary) shadow-2xl sm:h-[90dvh] sm:max-w-5xl sm:rounded-2xl"><header className="flex shrink-0 items-center justify-between bg-(--quarteary) p-3 text-white sm:bg-(--tertiary) sm:text-black"><h2 className="text-lg font-bold">Adjustment {detail?.number ?? "details"}</h2><button type="button" aria-label="Close details" className="h-10 w-10 rounded-xl bg-red-500 text-xl text-white" onClick={() => setSelected(null)}>×</button></header><div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2 sm:p-4">{detailError ? <p role="alert" className="text-red-700">{detailError}</p> : !detail ? <p>Loading details…</p> : <><div className="rounded-xl bg-white p-3"><div className="flex justify-between gap-2"><b>{label(detail.inventoryLocation)}</b><Badge status={detail.status}/></div><p className="mt-2 text-sm">Requested by: {detail.requestedByName}</p><p className="text-xs text-gray-500">{date(detail.requestedAt)}</p>{detail.requestNotes && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{detail.requestNotes}</p>}</div><AdjustmentSummary detail={detail}/>{userRole === "admin" && detail.status === "pending" && (inactiveLine?.inactiveReconciliation?<InactiveReconciliationApproval key={detail._id} requestId={detail._id} plan={inactiveLine.inactiveReconciliation} quantity={-inactiveLine.requestedDifference} onSuccess={()=>{setSelected(null);setRefresh(n=>n+1);}}/>:<InventoryAdjustmentReview key={detail._id} detail={detail} onSuccess={()=>{setSelected(null);setRefresh(n=>n+1);}}/>)}<details className="rounded-xl bg-white p-3"><summary className="cursor-pointer font-bold">Audit history</summary>{(detail.history ?? []).map(h => <div key={h._id} className="mt-2 border-l-2 border-blue-200 pl-3"><p className="text-sm font-bold">{label(h.action)}</p><p className="text-xs text-gray-600">{h.performedByName} · {date(h.performedAt)}</p>{h.notes && <p className="break-words text-sm">{h.notes}</p>}</div>)}</details></>}</div><footer className="shrink-0 border-t bg-white p-3 text-xs text-gray-600">Inventory adjustment record · Changes are audited.</footer></section></div>}
  </div>);
}
