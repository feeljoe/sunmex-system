import { NextResponse } from "next/server";
import mongoose from "mongoose";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import CounterInventoryAdjustment from "@/models/CounterInventoryAdjustment";
import "@/models/Product";
import "@/models/Brand";
import { getInventoryModel, getInventoryModelName, getInventoryQuery } from "@/utils/inventoryResolver";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { assertInventoryField, assertWholeQuantity, validateRequestedAdjustment, assertReconciliationRequestAvailable, InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { getInventoryAllocationSnapshot } from "@/utils/inventoryAdjustments/getInventoryAllocationSnapshot";
import { toAllocationSnapshot } from "@/utils/inventoryAdjustments/toAllocationSnapshot";
import { getHistoricalCandidates } from "@/utils/inventoryAdjustments/historicalDocuments";
import { isReservedInventoryField } from "@/types/inventoryAdjustment";

const MAX_PRODUCTS = 200;
const statuses = ["pending", "approved", "partiallyApproved", "rejected", "cancelled"];
function fail(message: string, status = 400): never { throw new InventoryAdjustmentError(message, status); }
function errorResponse(error: unknown) {
  if (error instanceof InventoryAdjustmentError) return NextResponse.json({ error: error.message }, { status: error.status });
  console.error("INVENTORY ADJUSTMENT ERROR", error);
  return NextResponse.json({ error: "Unable to process inventory adjustment" }, { status: 500 });
}
function notes(value: unknown, label: string, required = false) {
  if (value == null && !required) return "";
  if (typeof value !== "string" || value.trim().length > 1000 || (required && !value.trim())) fail(`Invalid ${label} (maximum 1000 characters)`);
  return value.trim();
}

export async function POST(req: Request) {
  try {
    const user = await getInventoryAdjustmentUser();
    const body = await req.json().catch(() => null);
    if (!body || !Array.isArray(body.products) || body.products.length < 1 || body.products.length > MAX_PRODUCTS) fail(`Select between 1 and ${MAX_PRODUCTS} changed products`);
    const location = resolveAdjustmentLocation(user, body.inventoryLocation);
    // The existing search API is scoped to the user's warehouse.
    if (location !== user.inventoryLocation) fail("Submit requests from your assigned warehouse", 403);
    const requestNotes = notes(body.requestNotes, "request notes");
    const seen = new Set<string>();
    const input = body.products.map((entry: any) => {
      if (!entry || typeof entry.inventoryId !== "string" || !/^[a-f0-9]{24}$/i.test(entry.inventoryId)) fail("Invalid inventory ID");
      const inventoryId = entry.inventoryId.toLowerCase();
      if (seen.has(inventoryId)) fail("Duplicate inventory product");
      seen.add(inventoryId);
      if (!Array.isArray(entry.adjustments) || !entry.adjustments.length || entry.adjustments.length > 4) fail("Select at least one inventory field per product");
      const fields = new Set<string>();
      const adjustments = entry.adjustments.map((line: any) => {
        if (!line) fail("Invalid adjustment");
        const field: unknown = line.inventoryField;
        assertInventoryField(field);
        if (fields.has(field)) fail("Duplicate inventory field");
        fields.add(field);
        const original: unknown = line.originalQuantity;
        const requested: unknown = line.requestedQuantity;
        assertWholeQuantity(original, "Original quantity");
        assertWholeQuantity(requested, "Requested quantity");
        if (original === requested && !isReservedInventoryField(field)) fail("Unchanged quantities must not be submitted");
        if (typeof line.inventorySnapshotAt !== "string" || !Number.isFinite(Date.parse(line.inventorySnapshotAt))) fail("Invalid inventory snapshot");
        return { field, original, requested, historicalQuantity: line.requestedReconciliationQuantity, snapshotAt: new Date(line.inventorySnapshotAt), reason: notes(line.requestReason, "adjustment reason", true) };
      });
      return { inventoryId, adjustments };
    });
    const session = await mongoose.startSession();
    try {
      let result: any;
      await session.withTransaction(async () => {
        const InventoryModel = getInventoryModel(location);
        const products: any[] = [];
        for (const entry of input) {
          const inventory: any = await InventoryModel.findOne({ _id: entry.inventoryId, ...getInventoryQuery(location) }).populate({ path: "product", select: "name brand sku upc vendorSku unitCost weight unit caseSize", populate: { path: "brand", select: "name" } }).session(session).lean();
          if (!inventory || !inventory.product) fail("Inventory record or product not found", 404);
          const p = inventory.product;
          const adjustments: any[] = [];
          for (const line of entry.adjustments) {
            const actual = inventory[line.field] ?? 0;
            assertWholeQuantity(actual, `${p.sku}: recorded quantity`);
            if (actual !== line.original || !inventory.updatedAt || new Date(inventory.updatedAt).getTime() !== line.snapshotAt.getTime()) fail(`${p.sku}: inventory changed. Refresh the product and recount before submitting.`, 409);
            let snapshot = null;
            if (isReservedInventoryField(line.field)) {
              const raw = await getInventoryAllocationSnapshot({ inventoryId: entry.inventoryId, inventoryLocation: location, inventoryField: line.field, session });
              if (raw.inventoryQuantity !== actual) fail(`${p.sku}: allocation balance changed`, 409);
              if (raw.difference < 0 && line.requested === actual) {
                if (!raw.historicalReconciliationAvailable || line.historicalQuantity !== -raw.difference) fail("Historical discrepancy changed or insufficient candidates", 409);
                const historicalDocuments = await getHistoricalCandidates(raw, session);
                adjustments.push({ inventoryField: line.field, adjustmentType: "historicalDocumentReconciliation", originalQuantity: actual, requestedQuantity: actual, requestedDifference: 0, requestedReconciliationQuantity: -raw.difference, inventorySnapshotAt: inventory.updatedAt, requestReason: line.reason, requestAllocationSnapshot: toAllocationSnapshot(raw), historicalDocuments });
                continue;
              }
              assertReconciliationRequestAvailable(raw);
              if (raw.inventoryQuantity !== actual) fail(`${p.sku}: allocation balance changed`, 409);
              snapshot = toAllocationSnapshot(raw);
            }
            const validated = validateRequestedAdjustment({ inventoryField: line.field, originalQuantity: actual, requestedQuantity: line.requested, locatedQuantity: snapshot?.locatedQuantity });
            adjustments.push({ inventoryField: line.field, ...validated, originalQuantity: actual, requestedQuantity: line.requested, inventorySnapshotAt: inventory.updatedAt, requestReason: line.reason, requestAllocationSnapshot: snapshot });
          }
          products.push({ product: p._id, productInventory: inventory._id, inventoryModel: getInventoryModelName(location), productSnapshot: { name: p.name, brand: p.brand?.name, sku: p.sku, upc: p.upc, vendorSku: p.vendorSku, unitCost: p.unitCost, weight: p.weight, unit: p.unit, caseSize: p.caseSize }, adjustments });
        }
        const counter = await CounterInventoryAdjustment.findOneAndUpdate({ name: "inventoryAdjustment" }, { $inc: { seq: 1 } }, { new: true, upsert: true, session, setDefaultsOnInsert: true });
        if (!counter) throw new Error("Counter unavailable");
        const now = new Date();
        const [created] = await InventoryAdjustment.create([{ number: `IA-${String(counter.seq).padStart(6, "0")}`, inventoryLocation: location, products, status: "pending", requestedBy: user.id, requestedByName: user.name, requestedAt: now, requestNotes, history: [{ action: "created", performedBy: user.id, performedByName: user.name, performedAt: now, notes: requestNotes }] }], { session });
        result = { success: true, id: String(created._id), number: created.number, status: created.status };
      });
      return NextResponse.json(result, { status: 201 });
    } finally { await session.endSession(); }
  } catch (error) { return errorResponse(error); }
}

export async function GET(req: Request) {
  try {
    const user = await getInventoryAdjustmentUser();
    const params = new URL(req.url).searchParams;
    const query: any = {};
    if (user.role !== "admin") { query.requestedBy = user.id; query.inventoryLocation = user.inventoryLocation; }
    const location = params.get("inventoryLocation");
    if (location) query.inventoryLocation = resolveAdjustmentLocation(user, location);
    const status = params.get("status");
    if (status && status !== "all") { if (!statuses.includes(status)) fail("Invalid request status"); query.status = status; }
    const search = (params.get("search") ?? "").trim().slice(0, 100);
    if (search) {
      const regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [{ number: regex }, { requestedByName: regex }, { "products.productSnapshot.name": regex }, { "products.productSnapshot.brand": regex }, { "products.productSnapshot.sku": regex }];
    }
    const positiveInt = (v: string | null, fallback: number, max: number) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback; };
    const page = positiveInt(params.get("page"), 1, 100000);
    const limit = positiveInt(params.get("limit"), 25, 100);
    const [docs, total] = await Promise.all([
      InventoryAdjustment.find(query).select("number status inventoryLocation requestedByName requestedAt reviewedAt approvedByName products.adjustments.inventoryField products.adjustments.requestedDifference products.adjustments.requestedReconciliationQuantity").sort({ requestedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      InventoryAdjustment.countDocuments(query),
    ]);
    const items = docs.map((doc: any) => {
      const { products, ...rest } = doc;
      const lines = (products ?? []).flatMap((p: any) => p.adjustments ?? []);
      return { ...rest, productCount: (products ?? []).length, adjustmentCount: lines.length, historicalQuantity: lines.reduce((s: number, l: any) => s + (l.requestedReconciliationQuantity ?? 0), 0), requestedIncrease: lines.reduce((s: number, l: any) => s + Math.max(0, l.requestedDifference), 0), requestedDecrease: lines.reduce((s: number, l: any) => s + Math.max(0, -l.requestedDifference), 0) };
    });
    return NextResponse.json({ items, total, page, limit });
  } catch (error) { return errorResponse(error); }
}
