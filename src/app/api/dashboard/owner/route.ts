import { NextResponse } from "next/server";
import { requireOwnerDashboard } from "@/lib/ownerDashboardAuth";
import { ownerRanges, type DateRange } from "@/lib/ownerDashboardPeriods";
import { lineCost, money, type CostQuality } from "@/lib/ownerDashboardMath";
import PreOrder from "@/models/PreOrder";
import DirectSale from "@/models/DirectSale";
import Product from "@/models/Product";
import ProductInventory from "@/models/ProductInventory";
import ForeignInventory from "@/models/ForeignInventory";

export const dynamic = "force-dynamic";
const dateMatch = (r: DateRange) => ({$gte: r.start.toJSDate(), $lt: r.end.toJSDate()});
const key = (id: unknown) => String(id ?? "");
const amount = (n: unknown) => typeof n === "number" && Number.isFinite(n) ? n : 0;
const contains = (date: unknown, r: DateRange) => date instanceof Date && date.getTime() >= r.start.toMillis() && date.getTime() < r.end.toMillis();
const describe = (r: DateRange) => ({ start: r.start.toISO(), endExclusive: r.end.toISO(), label: `${r.start.toFormat("MM/dd/yyyy")} – ${r.end.minus({milliseconds: 1}).toFormat("MM/dd/yyyy")}` });

export async function GET(req: Request) {
  try {
    const denied = await requireOwnerDashboard(); if (denied) return denied;
    let ranges: ReturnType<typeof ownerRanges>;
    try { ranges = ownerRanges(new URL(req.url).searchParams); }
    catch (e) { return NextResponse.json({error: e instanceof Error ? e.message : "Invalid period"}, {status: 400}); }
    const dateFilters = [dateMatch(ranges.current), dateMatch(ranges.previous)];
    const [preorders, directSales, products, main, foreign] = await Promise.all([
      PreOrder.collection.find({status: "delivered", $or: dateFilters.map(d => ({deliveredAt: d}))}, {projection: {total: 1, type: 1, deliveredAt: 1, products: 1}}).toArray(),
      DirectSale.collection.find({status: "delivered", $or: dateFilters.map(d => ({deliveredAt: d}))}, {projection: {total: 1, deliveredAt: 1, products: 1, lotAllocations: 1}}).toArray(),
      Product.collection.find({}, {projection: {unitCost: 1}}).toArray(),
      ProductInventory.collection.find({}, {projection: {product: 1}}).toArray(),
      ForeignInventory.collection.find({}, {projection: {product: 1}}).toArray(),
    ]);
    const costs = new Map<string, unknown>();
    for (const p of products) costs.set(key(p._id), p.unitCost);
    const inventoryProducts = new Map<string, string>();
    for (const p of [...main, ...foreign]) inventoryProducts.set(key(p._id), key(p.product));
    function summarize(r: DateRange) {
      let sales = 0, orders = 0, deliveredOrders = 0, soldCost = 0;
      const quality: CostQuality = {fallbackLines: 0, missingCostLines: 0};
      for (const po of preorders) {
        if (!contains(po.deliveredAt, r)) continue;
        deliveredOrders++;
        if (po.type !== "noCharge") { sales += amount(po.total); orders++; }
        for (const p of po.products ?? []) {
          soldCost += lineCost(p.deliveredQuantity, p.lotAllocations, costs.get(inventoryProducts.get(key(p.productInventory)) ?? ""), quality);
        }
      }
      for (const ds of directSales) {
        if (!contains(ds.deliveredAt, r)) continue;
        sales += amount(ds.total); orders++; deliveredOrders++;
        const lines = ds.products ?? [];
        // Older direct sales can store allocations at invoice level without product IDs.
        // Use these only if every line lacks allocations and the quantities fully reconcile.
        const invoiceLots = ds.lotAllocations ?? [];
        const quantity = lines.reduce((sum: number, p: any) => sum + amount(p.quantity), 0);
        const fullInvoiceLots = invoiceLots.length > 0 && lines.length > 0 && lines.every((p: any) => typeof p.quantity === "number" && p.quantity >= 0 && !p.lotAllocations?.length) && invoiceLots.every((l: any) => typeof l.quantity === "number" && l.quantity > 0 && typeof l.unitCost === "number" && Number.isFinite(l.unitCost) && l.unitCost >= 0) && Math.abs(invoiceLots.reduce((sum: number, l: any) => sum + l.quantity, 0) - quantity) < 0.000001;
        if (fullInvoiceLots) soldCost += lineCost(quantity, invoiceLots, undefined, quality);
        else for (const p of lines) soldCost += lineCost(p.quantity, p.lotAllocations, costs.get(key(p.product)), quality);
      }
      const cogs = quality.missingCostLines ? null : money(soldCost);
      const grossProfit = cogs === null ? null : money(sales - cogs);
      return {
        sales: money(sales),
        cogs,
        grossProfit,
        margin: grossProfit !== null && sales > 0
          ? money(grossProfit / sales * 100)
          : null,
        aov: orders ? money(sales / orders) : null,
        orders: deliveredOrders,
        commercialOrders: orders,
        ...quality,
      };
    }
    return NextResponse.json({ current: summarize(ranges.current), previous: summarize(ranges.previous), currentRange: describe(ranges.current), previousRange: describe(ranges.previous), asOf: new Date().toISOString() }, {headers: {"Cache-Control": "private, no-store"}});
  } catch (err) {
    console.error("Owner dashboard:", err);
    return NextResponse.json({error: "Could not load financial totals"}, {status: 500});
  }
}
