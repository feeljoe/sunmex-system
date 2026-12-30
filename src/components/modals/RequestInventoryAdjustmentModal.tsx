"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SingleDatePicker } from "@/components/ui/SingleDatePicker";
import { uploadImageToCloudinary } from "@/components/ui/uploadToCloudinary";
import { CURRENT_ADJUSTMENT_REASONS, type CurrentAdjustmentReason, REQUESTABLE_INVENTORY_FIELDS, INVENTORY_FIELD_LABELS, isReservedInventoryField, type InventoryField, type InventorySearchItem } from "@/types/inventoryAdjustment";

type Props = { inventoryLocation: string; onClose: () => void; onSuccess: (result: { id: string; number: string }) => void };
type Brand = { _id: string; name: string };
type Snapshot = { inventoryQuantity: number; allocatedQuantity: number; difference: number; calculationComplete: boolean; reconciliationAllowed: boolean; inventorySnapshotAt: string; historicalReconciliationAvailable?: boolean };
type Edit = {
  count: string;
  reason: string;
  reasonCode?: CurrentAdjustmentReason;
  evidenceFile?: File;
  expirationDate?: string;
};
type Row = { item: InventorySearchItem; edits: Partial<Record<InventoryField, Edit>>; snapshots: Partial<Record<InventoryField, Snapshot>>; issues: Partial<Record<InventoryField, string>> };
const inputClass = "min-h-10 w-full rounded-xl bg-white px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-blue-400";
const buttonClass = "min-h-10 rounded-xl bg-blue-300 p-2 text-xs font-bold text-blue-800 hover:bg-blue-200 disabled:opacity-50";
const isCount = (v: string) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v));
// A blank field means unchanged; "0" is an explicit count.
function hasCurrentEdit(row: Row): boolean {
  const value = row.edits.currentInventory?.count;
  return value !== undefined && value !== "" &&
    (!isCount(value) || Number(value) !== row.item.currentInventory);
}
function canRequestReconciliation(snapshot?: Snapshot): boolean {
  if (!snapshot) return false;
  return (Number.isSafeInteger(snapshot.inventoryQuantity) && snapshot.inventoryQuantity >= 0
    && Number.isSafeInteger(snapshot.allocatedQuantity) && snapshot.allocatedQuantity >= 0
    && Number.isSafeInteger(snapshot.difference) && (snapshot.difference > 0 || (snapshot.difference < 0 && snapshot.historicalReconciliationAvailable === true))
    && snapshot.inventoryQuantity - snapshot.allocatedQuantity === snapshot.difference
  );
}
// Populate only positive reserved discrepancies; never change physical counts
// or automatically request historical document closures.
function selectPositiveDiscrepancies(row: Row): Row {
  if (hasCurrentEdit(row)) return row;
  const edits = { ...row.edits };
  for (const field of REQUESTABLE_INVENTORY_FIELDS) {
    if (!isReservedInventoryField(field) || edits[field]) continue;
    const snapshot = row.snapshots[field];
    if (snapshot && snapshot.difference > 0 &&
        canRequestReconciliation(snapshot) && snapshot.inventoryQuantity === row.item[field] &&
        new Date(snapshot.inventorySnapshotAt).getTime() === new Date(row.item.updatedAt).getTime()) {
      edits[field] = { count: String(snapshot.allocatedQuantity), reason: "Unallocated reserved inventory" };
    }
  }
  return { ...row, edits };
}
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
const nameOf = (p: InventorySearchItem["product"]) => `${p.brand?.name ?? ""} ${p.name} ${p.weight ?? ""}${p.unit?.toUpperCase() ?? ""}`.trim();

export default function RequestInventoryAdjustmentModal({ inventoryLocation, onClose, onSuccess }: Props) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<InventorySearchItem[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotal, setSearchTotal] = useState(0);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [addingBrand, setAddingBrand] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loadingDetected, setLoadingDetected] = useState(true);
  const [detectionError, setDetectionError] = useState("");
  const [detectionSummary, setDetectionSummary] = useState({ pendingFields: 0, failedChecks: 0, warnings: [] as { sku: string; inventoryField?: string; message: string }[] });
  const [jumpTarget, setJumpTarget] = useState<{ id: string } | null>(null);
  const uploadedUrls = useRef(new WeakMap<File, string>());
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [checking, setChecking] = useState<string>("");
  const [requestNotes, setRequestNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [receipt, setReceipt] = useState<{ id: string; number: string } | null>(null);
  const submitLock = useRef(false);
  const brandLock = useRef(false);
  const allocationLock = useRef(false);
  const mounted = useRef(true);
  const closeRef = useRef<() => void>(() => { });
  const inputRef = useRef<HTMLInputElement>(null);
  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    mounted.current = true;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector('[role="dialog"][aria-label="Product expiration date"]') && !submitLock.current && !brandLock.current && !allocationLock.current) { if (inputRef.current === document.activeElement && inputRef?.current?.value) { setSearch(""); return; } closeRef.current(); } };
    document.addEventListener("keydown", escape);
    return () => { mounted.current = false; document.body.style.overflow = previous; document.removeEventListener("keydown", escape); };
  }, []);
  useEffect(() => {
    const query = search.trim();
    const controller = new AbortController();
    setResults([]); setBrands([]); setSearchTotal(0); setSearchError(""); setHighlight(0);
    if (!query) { setLoadingSearch(false); return () => controller.abort(); }
    setLoadingSearch(true);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ search: query, availableOnly: "false", catalogActiveOnly: "false", page: String(searchPage), limit: "50" });
        const [inventory, brandData] = await Promise.all([
          json(`/api/productInventory?${params}`, { signal: controller.signal }),
          json(`/api/brands?${new URLSearchParams({ search: query, limit: "100" })}`, { signal: controller.signal }),
        ]);
        if (controller.signal.aborted) return;
        if (inventory.inventoryLocation !== inventoryLocation) throw new Error("Inventory warehouse does not match this request");
        setResults(inventory.items ?? []); setSearchTotal(inventory.total ?? 0);
        setBrands((brandData.items ?? []).filter((b: Brand) => b.name.toLowerCase().includes(query.toLowerCase())));
      } catch (e) { if (!controller.signal.aborted) setSearchError(e instanceof Error ? e.message : "Search failed"); }
      finally { if (!controller.signal.aborted) setLoadingSearch(false); }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search, searchPage, inventoryLocation]);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingDetected(true);
    setDetectionError("");
    setDetectionSummary({ pendingFields: 0, failedChecks: 0, warnings: [] });
    void (async () => {
      try {
        const data = await json(`/api/inventory-adjustments/discrepancies?${new URLSearchParams({ inventoryLocation })}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (data.inventoryLocation !== inventoryLocation || !Array.isArray(data.items)) throw new Error("Invalid discrepancy scan response");
        setDetectionSummary({ pendingFields: data.pendingFields ?? 0, failedChecks: data.failedChecks ?? 0, warnings: data.warnings ?? [] });
        setConfirm(false);
        setRows(old => {
          const next = new Map(old.map(row => [row.item._id, row]));
          for (const suggestion of data.items as { item: InventorySearchItem; snapshots: Row["snapshots"] }[]) {
            const existing = next.get(suggestion.item._id);
            if (!existing) {
              next.set(suggestion.item._id, selectPositiveDiscrepancies({ item: suggestion.item, snapshots: suggestion.snapshots, edits: {}, issues: {} }));
            } else if (existing.item.updatedAt === suggestion.item.updatedAt) {
              // Keep any manual edits/checks the user performed while loading.
              next.set(existing.item._id, selectPositiveDiscrepancies({
                ...existing, snapshots: { ...suggestion.snapshots, ...existing.snapshots },
              }));
            }
          }
          return [...next.values()];
        });
      } catch (e) {
        if (!controller.signal.aborted) setDetectionError(e instanceof Error ? e.message : "Unable to scan discrepancies");
      } finally {
        if (!controller.signal.aborted) setLoadingDetected(false);
      }
    })();
    return () => controller.abort();
  }, [inventoryLocation]);

  useEffect(() => {
    if (!jumpTarget) return;
    const frame = requestAnimationFrame(() => {
      const card = document.getElementById(`adjustment-product-${jumpTarget.id}`);
      card?.scrollIntoView({ behavior: "smooth", block: "center" });
      card?.focus({ preventScroll: true });
    });
    const timer = window.setTimeout(() => setJumpTarget(null), 2000);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [jumpTarget]);

  const selected = useMemo(() => new Set(rows.map(r => r.item._id)), [rows]);
  const query = search.trim().toLowerCase();
  const matchingSelected = query ? rows.filter(({ item }) => {
    const p = item.product;
    return [p.name, p.brand?.name, p.sku, p.upc, p.vendorSku, p._id, nameOf(p)]
      .some(value => String(value ?? "").toLowerCase().includes(query));
  }).map(r => r.item) : [];
  // Keep matching existing rows visible even if server pagination would hide them.
  const matchingIds = new Set(matchingSelected.map(item => item._id));
  const available = [...matchingSelected, ...results.filter(item => !matchingIds.has(item._id))];
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const row of rows) { const brand = row.item.product.brand?.name ?? "No Brand"; map.set(brand, [...(map.get(brand) ?? []), row]); }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([brand, group]) => [brand, group.sort((a, b) => a.item.product.name.localeCompare(b.item.product.name))] as const);
  }, [rows]);
  const add = (items: InventorySearchItem[]) => {
    setRows(old => {
      const ids = new Set(old.map(r => r.item._id));
      const next = [...old];
      for (const item of items) if (!ids.has(item._id)) { ids.add(item._id); next.push({ item, edits: {}, snapshots: {}, issues: {} }); }
      return next;
    });
    setSearch(""); setSearchPage(1); setConfirm(false);
  };
  const jumpTo = (item: InventorySearchItem) => {
    const brand = item.product.brand?.name ?? "No Brand";
    setCollapsed(old => ({ ...old, [brand]: false }));
    setSearch(""); setSearchPage(1);
    setJumpTarget({ id: item._id });
  };

  const chooseProduct = (item: InventorySearchItem) => {
    if (!selected.has(item._id)) add([item]);
    jumpTo(item);
  };

  const addBrand = async (brand: Brand) => {
    if (brandLock.current) return;
    brandLock.current = true; setAddingBrand(brand._id); setSearchError("");
    try {
      const found: InventorySearchItem[] = [];
      const ids = new Set<string>();
      let page = 1;
      while (true) {
        const data = await json(`/api/productInventory?${new URLSearchParams({ brand: brand._id, availableOnly: "false", catalogActiveOnly: "false", limit: "200", page: String(page) })}`);
        if (data.inventoryLocation !== inventoryLocation) throw new Error("Inventory warehouse does not match this request");
        if (!Array.isArray(data.items) || !Number.isSafeInteger(data.total)) throw new Error("Invalid inventory response");
        if (data.total > 20000) throw new Error("Brand is too large; add products individually");
        for (const item of data.items as InventorySearchItem[]) if (!ids.has(item._id)) { ids.add(item._id); found.push(item); }
        if (page * 200 >= data.total) break;
        if (!data.items.length || page >= 100) throw new Error("Inventory changed while loading brand. Try again.");
        page++;
      }
      if (mounted.current) add(found);
    } catch (e) { if (mounted.current) setSearchError(e instanceof Error ? e.message : "Could not add brand"); }
    finally { brandLock.current = false; if (mounted.current) setAddingBrand(""); }
  };
  const edit = (id: string, field: InventoryField, value: Edit | undefined) => {
    setRows(old => old.map(row => {
      if (row.item._id !== id) return row;
      if (isReservedInventoryField(field) && value && hasCurrentEdit(row)) return row;
      const next = { ...row, edits: { ...row.edits, [field]: value } };
      // Physical counts and allocation corrections must be separate for
      // the same inventory record. Leave other products selected.
      if (field === "currentInventory" && hasCurrentEdit(next)) {
        delete next.edits.preSavedInventory;
        delete next.edits.onRouteInventory;
      }
      return next;
    }));
    setConfirm(false);
  };
  const check = async (row: Row, field: InventoryField) => {
    if (!isReservedInventoryField(field) || allocationLock.current) return;
    allocationLock.current = true; setChecking(`${row.item._id}-${field}`); setConfirm(false);
    const id = row.item._id;
    setRows(old => old.map(r => r.item._id === id ? { ...r, snapshots: { ...r.snapshots, [field]: undefined }, issues: { ...r.issues, [field]: undefined }, edits: { ...r.edits, [field]: undefined } } : r));
    try {
      const data: Snapshot = await json(`/api/productInventory/allocations?${new URLSearchParams({ inventoryId: id, inventoryLocation, allocation: field === "preSavedInventory" ? "presaved" : "onRoute" })}`);
      if (data.inventoryQuantity !== row.item[field] || new Date(data.inventorySnapshotAt).getTime() !== new Date(row.item.updatedAt).getTime()) throw new Error("Inventory changed. Remove this product, add it again and recount.");
      if (mounted.current) setRows(old => old.map(r => r.item._id === id ? { ...r, snapshots: { ...r.snapshots, [field]: data } } : r));
    } catch (e) { if (mounted.current) setRows(old => old.map(r => r.item._id === id ? { ...r, issues: { ...r.issues, [field]: e instanceof Error ? e.message : "Allocation check failed" } } : r)); }
    finally { allocationLock.current = false; if (mounted.current) setChecking(""); }
  };
  const changed = rows.flatMap((row) =>
    REQUESTABLE_INVENTORY_FIELDS.flatMap((field) => {
      const e = row.edits[field];

      if (!e) return [];

      const original = row.item[field];
      const requested = Number(e.count);
      const snapshot = row.snapshots[field];

      const validQuantity =
        isCount(e.count) &&
        Number.isSafeInteger(original) &&
        original >= 0;

      const validReconciliation =
        !isReservedInventoryField(field) ||
        (
          canRequestReconciliation(snapshot) &&
          snapshot?.inventoryQuantity === original &&
          !!snapshot && (snapshot.difference < 0 ? requested === original : requested === snapshot.allocatedQuantity && requested - original === -snapshot.difference)
        );

      return [
        {
          row,
          field,
          e,
          valid: validQuantity && validReconciliation,
          delta: requested - original,
          historical: isReservedInventoryField(field) && !!snapshot && snapshot.difference < 0 ? -snapshot.difference : 0,
        },
      ];
    })
  );
  const active = changed.filter(c => !c.valid || c.delta !== 0 || c.historical > 0);
  const affected = new Set(active.map(c => c.row.item._id)).size;
  const activeByInventory = new Map<string, typeof active>();
  for (const change of active) {
    const id = change.row.item._id;
    const group = activeByInventory.get(id) ?? [];
    group.push(change);
    activeByInventory.set(id, group);
  }
  const hasMixedPhysical = [...activeByInventory.values()].some(changes =>
    changes.length > 1 && changes.some(c => !isReservedInventoryField(c.field))
  );
  const valid = active.length > 0 && !hasMixedPhysical && active.every(c => {
    if (!c.valid || (c.delta === 0 && c.historical === 0)) return false;
    if (isReservedInventoryField(c.field)) return true;
    if (c.e.reasonCode === "physicalCount") return true;
    if (c.e.reasonCode === "damagedProduct") return c.delta < 0 && !!c.e.evidenceFile;
    if (c.e.reasonCode === "productExpired") return c.delta < 0 && !!c.e.expirationDate;
    return false;
  });
  const detectedCount = rows.filter(row => REQUESTABLE_INVENTORY_FIELDS.some(field =>
    isReservedInventoryField(field) && (row.snapshots[field]?.difference ?? 0) > 0
  )).length;

  const selectDetected = () => {
    setRows(old => old.map(selectPositiveDiscrepancies));
    setConfirm(false);
  };
  const clearReserved = () => {
    setRows(old => old.map(row => {
      const edits = { ...row.edits };
      delete edits.preSavedInventory;
      delete edits.onRouteInventory;
      return { ...row, edits };
    }));
    setConfirm(false);
  };
  const busy = saving || !!addingBrand || !!checking;
  const submit = async () => {
    if (!valid || !confirm || busy || loadingDetected || submitLock.current || brandLock.current || allocationLock.current || receipt) return;
    submitLock.current = true; setSaving(true); setError("");
    try {
      const products = [];
      for (const row of rows) {
        const adjustments = [];
        for (const c of activeByInventory.get(row.item._id) ?? []) {
          let requestEvidenceImageUrl: string | undefined;
          if (c.field === "currentInventory" && c.e.reasonCode === "damagedProduct") {
            const file = c.e.evidenceFile!;
            requestEvidenceImageUrl = uploadedUrls.current.get(file);
            if (!requestEvidenceImageUrl) {
              requestEvidenceImageUrl = await uploadImageToCloudinary(file);
              uploadedUrls.current.set(file, requestEvidenceImageUrl);
            }
          }
          adjustments.push({
            inventoryField: c.field,
            originalQuantity: row.item[c.field],
            requestedQuantity: Number(c.e.count),
            inventorySnapshotAt: row.item.updatedAt,
            requestReason: c.e.reason.trim(),
            requestReasonCode: c.field === "currentInventory" ? c.e.reasonCode : undefined,
            requestEvidenceImageUrl,
            requestExpirationDate: c.field === "currentInventory" && c.e.reasonCode === "productExpired"
              ? c.e.expirationDate : undefined,
            requestedReconciliationQuantity: c.historical || undefined,
          });
        }
        if (adjustments.length) products.push({ inventoryId: row.item._id, adjustments });
      }
      const result = await json("/api/inventory-adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inventoryLocation, requestNotes, products }) });
      setReceipt({ id: result.id, number: result.number });
    } catch (e) { setError(e instanceof Error ? e.message : "Submission failed"); setConfirm(false); }
    finally { submitLock.current = false; setSaving(false); }
  };
  const suggestions = [...brands.map(b => ({ type: "brand" as const, data: b })), ...available.map(p => ({ type: "product" as const, data: p }))];
  const selectSuggestion = (index: number) => { const s = suggestions[index]; if (!s || busy || loadingSearch) return; if (s.type === "brand") void addBrand(s.data); else chooseProduct(s.data); };
  const close = () => { if (!busy && !submitLock.current && !brandLock.current && !allocationLock.current) { if (receipt) onSuccess(receipt); else if (!active.length || window.confirm("Discard this inventory adjustment draft?")) onClose(); } };

  useEffect(() => { closeRef.current = close; });

  return <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center sm:p-2">
    <section role="dialog" aria-modal="true" aria-label="Request Inventory Adjustment" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-(--secondary) font-mono shadow-2xl sm:h-[94dvh] sm:max-w-6xl sm:rounded-2xl">
      <header className="flex shrink-0 items-center justify-between gap-2 bg-(--quarteary) p-2 text-white sm:bg-(--tertiary) sm:text-black">
        <div><h2 className="text-lg font-black sm:text-2xl">Request Inventory Adjustment</h2><p className="text-xs capitalize">Warehouse: {inventoryLocation}</p></div>
        <button type="button" aria-label="Close request" disabled={busy} onClick={close} className="flex h-10 w-10 shrink-0 rounded-xl bg-red-500 text-xl font-bold text-white items-center justify-center disabled:opacity-50">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="size-6">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
        </button>
      </header>
      {receipt ? <div className="flex flex-1 flex-col items-center justify-center gap-4 p-2 text-center"><h3 className="text-2xl font-bold text-green-800">Request submitted</h3><p className="text-xl font-bold">{receipt.number}</p><p>Pending management approval. No inventory was changed.</p><button className="rounded-xl bg-blue-700 px-6 py-3 text-white" onClick={() => onSuccess(receipt)}>Done</button></div> : <>
        <div className="relative z-10 shrink-0 p-2 sm:p-3">
          <label>Search Products</label>
          <input ref={inputRef} type="search" value={search} disabled={busy} autoComplete="off" aria-label="Search products and brands" placeholder="Search brand, name, SKU, UPC, vendor SKU…" onChange={e => { setSearch(e.target.value); setSearchPage(1); }} onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setHighlight(i => Math.min(i + 1, Math.max(0, suggestions.length - 1))); } else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight(i => Math.max(0, i - 1)); } else if (e.key === "Enter") { e.preventDefault(); selectSuggestion(highlight); } }} className={`${inputClass} min-h-12 font-bold rounded-xl`} />
          {search.trim() && <div className="absolute left-2 right-2 top-full max-h-[48dvh] overflow-auto rounded-xl bg-white shadow-2xl">
            {loadingSearch && <p className="p-3 text-sm text-blue-700">Searching…</p>}
            {searchError && <p role="alert" className="p-3 text-sm text-red-700">{searchError}</p>}
            {!loadingSearch && <>{brands.length > 0 && <p className="sticky top-0 bg-blue-50 p-2 text-xs font-bold text-blue-800">MATCHING BRANDS</p>}{brands.map((b, i) => <button key={b._id} disabled={busy} type="button" onClick={() => void addBrand(b)} className={`flex w-full items-center justify-between gap-2 border-b px-2 py-3 text-left text-sm ${highlight === i ? "bg-blue-100" : "hover:bg-gray-50"}`}><span>{b.name}</span><span className="shrink-0 text-xs font-bold text-blue-700">{addingBrand === b._id ? "Adding…" : "Add all products"}</span></button>)}
              <p className="sticky top-0 bg-gray-100 p-2 text-xs font-bold">MATCHING PRODUCTS</p>{available.map((item, i) => <button key={item._id} disabled={busy} type="button" onClick={() => chooseProduct(item)} className={`flex w-full justify-between gap-2 border-b p-3 text-left text-sm ${highlight === brands.length + i ? "bg-blue-100" : "hover:bg-gray-50"}`}><span className="min-w-0"><b className="break-words">{nameOf(item.product)}</b><span className="block text-xs text-gray-500">SKU: {item.product.sku} · Current: {item.currentInventory}</span></span><span className="shrink-0 font-bold text-green-700">{selected.has(item._id) ? "Go to ↓" : "+ Add"}</span></button>)}
              {!available.length && !brands.length && <p className="p-3 text-sm text-gray-500">No matching products on this page.</p>}
              {searchTotal > 50 && <div className="flex items-center justify-between p-2 text-xs"><button type="button" className={buttonClass} disabled={searchPage <= 1 || busy} onClick={() => setSearchPage(p => p - 1)}>Previous</button><span>Page {searchPage} / {Math.ceil(searchTotal / 50)}</span><button type="button" className={buttonClass} disabled={searchPage * 50 >= searchTotal || busy} onClick={() => setSearchPage(p => p + 1)}>Next</button></div>}</>}
          </div>}
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-2 sm:p-3">
          <div className="rounded-xl bg-white p-3 space-y-2 text-sm">
            {loadingDetected ? <p role="status">Scanning this warehouse for unallocated Presaved and On Route units…</p> : detectionError ? <p role="alert" className="text-red-700">{detectionError}. You can still search manually. Reopen the request to retry.</p> : <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b>{detectedCount} products with suggested discrepancies</b>
                <div className="flex flex-wrap gap-2">
                  {detectedCount > 0 && <button type="button" disabled={busy} className={buttonClass} onClick={selectDetected}>Select all detected</button>}
                  {active.some(c => isReservedInventoryField(c.field)) && <button type="button" disabled={busy || loadingDetected} className={buttonClass} onClick={clearReserved}>Clear reserved selections</button>}
                </div>
              </div>
              <p className="text-xs text-gray-600">Detected discrepancies are selected automatically. Uncheck any you want to exclude. Actual inventory changes require management approval.</p>
              {detectionSummary.pendingFields > 0 && <p className="text-xs text-gray-600">{detectionSummary.pendingFields} reserved fields already have a pending request and were skipped.</p>}
              {detectionSummary.failedChecks > 0 && <details className="text-xs text-amber-800"><summary>{detectionSummary.failedChecks} checks could not be completed. Review separately.</summary>{detectionSummary.warnings.map((w, i) => <p key={i}>{w.sku} · {w.inventoryField}: {w.message}</p>)}</details>}
            </>}
          </div>
          <p className="text-sm font-bold">Products in request ({rows.length})</p>
          {!rows.length && !loadingDetected && <p className="rounded-xl bg-white p-6 text-center text-sm text-gray-500">Search for a product or select a brand to begin.</p>}
          {groups.map(([brand, group]) => <section key={brand} className="space-y-1"><button type="button" onClick={() => setCollapsed(old => ({ ...old, [brand]: !old[brand] }))} className="flex w-full justify-between rounded-xl bg-gray-300 p-2 text-left font-bold" aria-expanded={!collapsed[brand]}><span>{brand} ({group.length})</span><span>{collapsed[brand] ? "▸" : "▾"}</span></button>
            {!collapsed[brand] && group.map(row => <article key={row.item._id} id={`adjustment-product-${row.item._id}`} tabIndex={-1} className={`rounded-xl bg-white p-2 shadow-sm outline-none ${jumpTarget?.id === row.item._id ? "ring-2 ring-blue-500" : ""}`}>
              <div className="mb-3 flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words font-bold">{nameOf(row.item.product)}</h3><p className="text-xs text-gray-500">SKU: {row.item.product.sku} | UPC: {row.item.product.upc ?? "—"}</p></div><button type="button" disabled={busy} className="rounded-lg bg-red-200 p-2 text-xs font-bold text-red-800" onClick={() => { setRows(old => old.filter(r => r.item._id !== row.item._id)); setConfirm(false); }}><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-5">
  <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
</svg>
</button></div>
              {hasCurrentEdit(row) && <p className="mb-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">This product is selected for a physical count. Any presaved/on-route corrections for this product must be requested separately.</p>}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{REQUESTABLE_INVENTORY_FIELDS.map(field => {
                const original = row.item[field]; const e = row.edits[field]; const reserved = isReservedInventoryField(field); const snap = row.snapshots[field];
                const invalidOriginal = !Number.isSafeInteger(original) || original < 0;
                return <div key={field} className="min-w-0 space-y-2 rounded-xl bg-blue-100 shadow-lg p-2">
                  <div className="flex items-center justify-between gap-1"><h4 className="text-xs font-bold">{INVENTORY_FIELD_LABELS[field]}</h4><span className="text-lg font-black">{original}</span></div>
                  {invalidOriginal ? <p className="text-xs text-red-700">Invalid stored quantity. Investigate before adjusting.</p> : reserved ? <>
                    <button type="button" className={`${buttonClass} w-full`} disabled={busy} onClick={() => void check(row, field)}>{checking === `${row.item._id}-${field}` ? "Checking…" : snap ? "Recheck allocations" : "Check allocations"}</button>
                    {row.issues[field] && <p className="text-xs text-red-700">{row.issues[field]}</p>}
                    {snap && <><div className="grid grid-cols-2 text-xs"><span>Located <b className="block">{snap.allocatedQuantity}</b></span><span>Difference <b className="block">{signed(snap.difference)}</b></span></div>
                      {canRequestReconciliation(snap) &&
                        snap.inventoryQuantity === original ? (
                        <>
                          <label className="flex items-start gap-2 text-xs font-bold">

                            <input
                              type="checkbox"
                              disabled={busy || hasCurrentEdit(row)}
                              checked={!!e}
                              className="h-8 w-8 accent-blue-600"
                              onChange={(ev) =>
                                edit(
                                  row.item._id,
                                  field,
                                  ev.target.checked
                                    ? {
                                      count: String(
                                        snap.difference < 0 ? original : snap.allocatedQuantity
                                      ),
                                      reason:
                                        snap.difference < 0 ? "Review historical document closures" : "Historical unallocated inventory",
                                    }
                                    : undefined
                                )
                              }
                            />

                            <span>
                              {snap.difference < 0 ? "Request historical document review of" : "Request reconciliation of"}{" "}
                              {Math.abs(snap.difference)} units
                            </span>

                          </label>

                          {e && (
                            <div className="rounded-lg bg-blue-50 p-2 text-xs text-blue-800">

                              <p className="font-bold">
                                {snap.difference < 0 ? `Close verified documents accounting for ${-snap.difference} units; counter unchanged` : `Requested quantity: ${snap.allocatedQuantity}`}
                              </p>

                              <p>
                                Pending management approval
                              </p>

                            </div>
                          )}

                          {!snap.calculationComplete && (
                            <p className="text-[11px] text-amber-700">
                              Request submission is available.
                              Full allocation verification is required
                              before approval.
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-amber-800">
                          {snap.difference < 0
                            ? "Located inventory exceeds the recorded quantity. Investigation required."
                            : "No eligible positive discrepancy."}
                        </p>
                      )}
                    </>}
                  </> : <div className="text-xs"><label className="block">Counted quantity (optional)<input type="text" inputMode="numeric" pattern="[0-9]*" disabled={busy} value={e?.count ?? ""} placeholder="Unchanged — enter 0 if none" className={inputClass} onChange={ev => edit(row.item._id, field, ev.target.value === "" ? undefined : { ...e, count: ev.target.value, reason: e?.reason ?? "" })} /></label><button type="button" disabled={busy || original === 0} className="mt-1 text-xs font-bold text-blue-700 underline" onClick={() => edit(row.item._id, field, { ...e, count: "0", reason: e?.reason ?? "" })}>Set count to zero</button></div>}
                  {e && <><p className={`text-xs font-bold ${Number(e.count) - original < 0 ? "text-red-700" : "text-green-700"}`}>{isCount(e.count) ? `Difference: ${signed(Number(e.count) - original)}` : "Enter a non-negative whole number"}</p>{field === "currentInventory" && isCount(e.count) && Number(e.count) !== original && <>
                    <label className="block text-xs">Reason
                      <select required disabled={busy} value={e.reasonCode ?? ""} className={inputClass}
                        onChange={ev => {
                          const code = ev.target.value as CurrentAdjustmentReason;
                          edit(row.item._id, field, { count: e.count, reasonCode: code || undefined, reason: CURRENT_ADJUSTMENT_REASONS[code] ?? "" });
                        }}>
                        <option value="">Select a reason</option>
                        {Object.entries(CURRENT_ADJUSTMENT_REASONS).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                      </select>
                    </label>
                    {e.reasonCode === "damagedProduct" && <div className="space-y-2 text-xs">
                      <p className="font-bold">Damaged product picture (required)</p>
                      <div className="flex flex-wrap gap-2">
                        {[
                          { label: "Take picture", capture: "environment" as const, className: "hidden [@media(any-pointer:coarse)]:inline-flex" },
                          { label: "Choose photo or file", capture: undefined, className: "inline-flex" },
                        ].map(option => (
                          <label key={option.label} className={`${buttonClass} ${option.className} min-w-0 flex-1 cursor-pointer items-center justify-center text-center focus-within:ring-2 focus-within:ring-blue-500 ${busy ? "pointer-events-none opacity-50" : ""}`}>
                            {option.label}
                            <input type="file" accept="image/*" capture={option.capture} disabled={busy}
                              aria-label={option.label}
                              tabIndex={busy ? -1 : undefined}
                              className="sr-only"
                              onChange={ev => {
                                const file = ev.target.files?.[0];
                                ev.target.value = "";
                                if (!file) return;
                                const isImage = file.type.startsWith("image/") ||
                                  (!file.type && /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name));
                                if (!isImage || file.size > 10 * 1024 * 1024) {
                                  setError("Select an image of at most 10 MB.");
                                  return;
                                }
                                setError("");
                                edit(row.item._id, field, { ...e, evidenceFile: file });
                              }} />
                          </label>
                        ))}
                      </div>
                      {e.evidenceFile && <span className="block break-all text-green-800">{e.evidenceFile.name}</span>}
                    </div>}
                    {e.reasonCode === "productExpired" && <fieldset disabled={busy} className="min-w-0 space-y-1 text-xs">
                      <legend>Expiration date (required)</legend>
                      <SingleDatePicker text="Product expiration date" reason="productExpired"
                        value={e.expirationDate ?? ""} hasError={!e.expirationDate}
                        onChange={value => { if (!busy) edit(row.item._id, field, { ...e, expirationDate: value }); }} />
                    </fieldset>}
                    {e.reasonCode && e.reasonCode !== "physicalCount" && Number(e.count) >= original && <p className="text-xs text-red-700">Damaged or expired product must decrease current inventory.</p>}
                  </>}</>}
                </div>;
              })}</div>
            </article>)}
          </section>)}
          <label className="block text-sm font-bold">Request notes (optional)<textarea maxLength={1000} rows={2} value={requestNotes} disabled={busy} onChange={e => { setRequestNotes(e.target.value); setConfirm(false); }} className={`${inputClass} resize-none h-20 mt-1`} /></label>
        </div>
        <footer className="shrink-0 space-y-1 bg-white p-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {error && <p role="alert" className="rounded-xl bg-red-50 p-2 text-xs text-red-800">{error}</p>}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={confirm} disabled={!valid || busy} onChange={e => setConfirm(e.target.checked)} className="h-8 w-8"/>I verified the counts and understand that management must approve the changes.</label>
          <div className="flex flex-wrap justify-between gap-2 text-xs font-bold mb-2"><span>{affected} changed products | {active.length} adjustments</span><span>Increases: <b className="text-green-700">+{active.filter(c => c.valid).reduce((n, c) => n + Math.max(0, c.delta), 0)}</b> | Decreases: <b className="text-red-700">−{active.filter(c => c.valid).reduce((n, c) => n + Math.max(0, -c.delta), 0)}</b></span></div>
          {!valid && active.length > 0 && !hasMixedPhysical && <p className="text-xs text-amber-800">Complete each changed count and reason, including the photo for damage or expiration date for expired products.</p>}
          {hasMixedPhysical && <p className="text-xs text-red-700">Submit a physical inventory change separately from other changes for the same product.</p>}
          <div className="flex gap-2"><button type="button" disabled={!valid || !confirm || busy || loadingDetected} onClick={() => void submit()} className="min-h-11 flex-1 rounded-xl bg-blue-700 px-4 text-sm font-bold text-white disabled:opacity-50">{saving ? "Submitting…" : "Submit adjustment request"}</button></div>
        </footer>
      </>}
    </section>
  </div>;
}
