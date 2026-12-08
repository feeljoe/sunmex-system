"use client";
import { useCallback, useEffect, useState } from "react";
import { useList } from "@/utils/useList";
import InactiveInventoryReconciliationModal from "../modals/InactiveInventoryReconciliationModal";
import LegacyInactiveReconciliationModal from "../modals/LegacyInactiveReconciliationModal";
import SubmitResultModal from "../modals/SubmitResultModal";
import { RefreshButton } from "../ui/RefreshButton";
import { SearchBar } from "../ui/SearchBar";

const labels = { productNotAvailable: "Not Available", productDamaged: "Damaged", productExpired: "Expired" };
const colors: Record<string,string> = { productNotAvailable: "text-amber-700", productDamaged: "text-red-700", productExpired: "text-purple-700" };
type Item = { productId: string; product?: { name: string; sku?: string; brand?: { name?: string }; weight?: number; unit?: string }; inventory?: { currentInventory: number; inactiveInventory: number }; reasons: { reason: string; quantity: number; count: number }[] };
const pageButton = "rounded-xl bg-blue-400 p-2 font-bold text-blue-800 hover:bg-blue-800 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed";

export default function InactiveInventoryReconciliationTable() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(100);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [legacy, setLegacy] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const { items, total, loading, error, reload } = useList<Item>("/api/inactive-inventory-reconciliation", { page, limit, search });
  const totalPages = Math.max(1, Math.ceil(total / limit));
  useEffect(() => {
    if (!loading && !error && page > totalPages) setPage(totalPages);
  }, [loading, error, page, totalPages]);
  useEffect(() => { if (!error) setDismissedError(null); }, [error]);
  const handleSearch = useCallback((value: string) => { setSearch(value); setPage(1); }, []);
  const handleRefresh = async () => { setDismissedError(null); await reload(); };
  const handleSuccess = () => { setSelected(null); setLegacy(null); setSuccess(true); void reload(); };
  const submitStatus = loading ? "loading" : success ? "success" : error && error !== dismissedError ? "error" : null;
  const message = loading ? "Loading inventory reviews..." : success ? "Inventory reconciliation completed successfully." : error;

  return <>
    <div className="flex min-h-0 h-[92dvh] flex-col gap-2 rounded-xl bg-(--secondary) p-3">
      <p className="shrink-0 text-sm">Phoenix · Pending reviews and legacy discrepancies</p>
      <div className="flex shrink-0 items-center gap-2">
        <div className="min-w-0 flex-1"><SearchBar placeholder="Search product, brand, SKU..." onSearch={handleSearch} debounce /></div>
        <RefreshButton onRefresh={handleRefresh} loading={loading} />
      </div>
      {error && <p role="alert" className="shrink-0 rounded bg-red-50 p-2 text-red-700">{error}{success ? " Reconciliation was saved; the list could not refresh." : ""}</p>}
      <div className="min-h-0 flex-1 space-y-1 overflow-auto">
        {!loading && !error && !items.length && <p className="p-3 text-center text-gray-600">No pending reviews or inactive balances.</p>}
        {items.map(i => { const pending = i.reasons.reduce((n,r)=>n+r.quantity,0); const difference = i.inventory ? i.inventory.inactiveInventory-pending : null; return <article key={i.productId} className="rounded-xl bg-white p-2">
          <p className="text-xs text-gray-500">{i.product?.brand?.name ?? "Unknown brand"} | {i.product?.sku ?? "—"}</p>
          <h2 className="font-bold">{i.product?.name ?? i.productId} {i.product?.weight ? `(${i.product.weight}${i.product.unit?.toUpperCase() ?? ""})` : ""}</h2>
          <div className="grid grid-cols-3 gap-2 py-2">
            {Object.entries(labels).map(([key,label]) => <div key={key} className="rounded bg-gray-50 p-2"><p className="text-xs">{label}</p><b className={`text-xl ${colors[key]}`}>{i.reasons.find(r => r.reason === key)?.quantity ?? 0}</b></div>)}
          </div>
          <p className="text-sm">Current: {i.inventory?.currentInventory ?? "—"} | Inactive: {i.inventory?.inactiveInventory ?? "—"}</p>
          <button type="button" disabled={loading || !pending} className="mt-2 w-full rounded-lg bg-blue-100 p-2 font-bold text-blue-800 disabled:opacity-50" onClick={() => setSelected(i.productId)}>Review discrepancies</button>
        {difference !== null && difference !== 0 && <div className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900"><p>Pending: {pending} | Difference: {difference > 0 ? "+" : ""}{difference}</p><p>{difference < 0 ? "Pending reviews exceed inactive balance." : "Inactive units have no pending review."}</p><button type="button" disabled={loading} onClick={()=>setLegacy(i.productId)} className="mt-2 w-full rounded-lg bg-amber-200 p-2 font-bold">Legacy reconciliation</button></div>}
        </article>; })}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs font-mono font-bold sm:text-sm">
        <div className="flex flex-wrap items-center gap-2"><span>Showing {items.length} of {total} products</span><label className="flex items-center gap-1">Per page<select className="rounded-lg bg-white p-2" value={limit} disabled={loading} onChange={e => {setLimit(Number(e.target.value));setPage(1);}}>{[25,50,100,200].map(n => <option key={n} value={n}>{n}</option>)}</select></label></div>
        <div className="flex items-center gap-2"><button type="button" aria-label="Previous page" className={pageButton} disabled={loading||page<=1} onClick={()=>setPage(p=>Math.max(1,p-1))}>←</button><span>Page {page} of {totalPages}</span><button type="button" aria-label="Next page" className={pageButton} disabled={loading||page>=totalPages} onClick={()=>setPage(p=>p+1)}>→</button></div>
      </footer>
    </div>
    {selected && <InactiveInventoryReconciliationModal productId={selected} onClose={()=>setSelected(null)} onSuccess={handleSuccess}/>}
    {legacy && <LegacyInactiveReconciliationModal productId={legacy} onClose={()=>setLegacy(null)} onSuccess={handleSuccess}/>}
    {!selected && !legacy && submitStatus && <SubmitResultModal status={submitStatus} message={message} collection="Inventory Reconciliation" onClose={()=>{ if(loading)return; if(success)setSuccess(false); else setDismissedError(error); }}/>}
  </>;
}
