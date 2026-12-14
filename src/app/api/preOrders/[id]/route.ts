import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import ProductInventory from "@/models/ProductInventory";
import mongoose from "mongoose";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { getInventoryModel, getInventoryModelName } from "@/utils/inventoryResolver";
import { validateQuantity } from "@/lib/inventory/validateQuantity";
import ForeignInventory from "@/models/ForeignInventory";
import CreditMemo from "@/models/CreditMemo";
import { allocateLotsForPicking } from "@/lib/inventory/allocateLots";
import "@/models/Product";
import "@/models/Brand";
import "@/models/Client";
import "@/models/Route";
import "@/models/User";
import "@/models/PaymentTerm";

// Regular editing: financial corrections and explicitly confirmed physical corrections.
const VALID_LOCATIONS = ["phoenix", "tucson", "yuma", "elPaso", "lasVegas"];
const VALID_DEVIATIONS = ["returned", "missing", "damaged"];
const idOf = (value: any): string => String(value?._id ?? value ?? "");
const qty = (value: unknown, label: string) => validateQuantity(value ?? 0, label);
const cents = (value: number) => Math.round(value * 100);
const plain = (value: any) => typeof value?.toObject === "function" ? value.toObject() : value;
const fail = (message: string, status = 409): never => { throw Object.assign(new Error(message), { status }); };

function priceOf(value: unknown): number {
  if (value == null || value === "" || typeof value === "boolean") fail("Unit price is required", 400);
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) fail("Invalid unit price", 400);
  return price;
}

function allocationTotal(allocations: any[]) {
  return allocations.reduce((sum, a) => sum + qty(a.quantity, "Lot quantity"), 0);
}

function prefix(allocations: any[], quantity: number): any[] {
  let remaining = quantity;
  const result: any[] = [];
  for (const a of allocations) {
    if (!remaining) break;
    const take = Math.min(remaining, qty(a.quantity, "Lot quantity"));
    if (take > 0) result.push({ ...plain(a), quantity: take });
    remaining -= take;
  }
  if (remaining !== 0) fail("Not enough recorded picked lot allocations");
  return result;
}

function allocationCost(allocations: any[]) {
  return allocations.reduce((sum, a) => sum + cents(qty(a.quantity, "Lot quantity") * priceOf(a.unitCost)), 0);
}

function allocationKey(a: any) {
  return `${idOf(a.lotId)}::${Number(a.unitCost)}`;
}
function allocationMap(allocations: any[]) {
  const map = new Map<string, number>();
  for (const a of allocations) {
    const key = allocationKey(a);
    map.set(key, (map.get(key) ?? 0) + qty(a.quantity, "Lot quantity"));
  }
  return map;
}

// Resize existing FIFO allocations without losing the original lot IDs/costs.
// This is only for real physical corrections, not a commercial edit.
function reviseLots(inventory: any, old: any, picked: number, delivered: number, location: string) {
  const oldPicked = qty(old?.pickedQuantity, "Old picked quantity");
  const oldDelivered = qty(old?.deliveredQuantity, "Old delivered quantity");
  const oldPick = (old?.pickedLotAllocations ?? []).map(plain);
  const oldSale = (old?.lotAllocations ?? []).map(plain);
  if (allocationTotal(oldPick) !== oldPicked || allocationTotal(oldSale) !== oldDelivered) {
    fail("Historical lot allocations are incomplete. Verify the original lots before changing physical quantities.");
  }
  // Never manufacture historical lot IDs for legacy transactions.
  for (const a of [...oldPick, ...oldSale]) {
    if (!a.lotId || a.inventoryLocation !== location) fail("Missing or inconsistent original lot reference");
    priceOf(a.unitCost);
  }
  const expectedSale = allocationMap(prefix(oldPick, oldDelivered));
  const actualSale = allocationMap(oldSale);
  if (expectedSale.size !== actualSale.size || [...expectedSale].some(([k, v]) => actualSale.get(k) !== v)) {
    fail("Delivered lots do not match the original picked allocations");
  }
  const byLot = (allocations: any[]) => {
    const m = new Map<string, number>();
    for (const a of allocations) {
      const k = idOf(a.lotId);
      m.set(k, (m.get(k) ?? 0) + qty(a.quantity, "Lot quantity"));
    }
    return m;
  };
  const oldReserved = byLot(oldPick);
  const oldSold = byLot(oldSale);
  const getLot = (id: string) => {
    const lot = inventory.lots.id(id);
    if (!lot) fail(`Original lot ${id} was not found`);
    const current = qty(lot.currentQty, "Lot current quantity");
    const reserved = qty(lot.onRouteReservedQty, "Lot reserved quantity");
    if (reserved > current) fail(`Invalid lot balance: ${lot.lotNumber}`);
    return lot;
  };
  for (const [id, count] of oldReserved) {
    const lot = getLot(id);
    const sold = oldSold.get(id) ?? 0;
    if (qty(lot.onRouteReservedQty, "Lot reserved quantity") < count - sold) {
      fail(`Insufficient outstanding lot reservation: ${lot.lotNumber}`);
    }
    // Undo only this order's delivered quantities and reservations.
    lot.currentQty += sold;
    lot.onRouteReservedQty = Number(lot.onRouteReservedQty ?? 0) + sold - count;
  }
  const kept = prefix(oldPick, Math.min(oldPicked, picked));
  for (const a of kept) {
    const lot = getLot(idOf(a.lotId));
    const count = qty(a.quantity, "Lot quantity");
    if (Number(lot.currentQty) - Number(lot.onRouteReservedQty ?? 0) < count) fail("Original lot cannot be reserved again");
    lot.onRouteReservedQty = Number(lot.onRouteReservedQty ?? 0) + count;
  }
  const additional = picked - allocationTotal(kept);
  const nextPick = [...kept];
  if (additional > 0) {
    // Same FIFO policy used by the existing picking endpoint.
    const { allocations, remaining } = allocateLotsForPicking(inventory.lots, additional, location);
    if (remaining !== 0) fail("Insufficient lot availability for the additional picked quantity");
    nextPick.push(...allocations);
  }
  const nextSale = prefix(nextPick, delivered);
  for (const a of nextSale) {
    const lot = getLot(idOf(a.lotId));
    const count = qty(a.quantity, "Lot quantity");
    if (Number(lot.currentQty) < count || Number(lot.onRouteReservedQty) < count) fail("Insufficient lot balance to deliver corrected quantity");
    lot.currentQty -= count;
    lot.onRouteReservedQty -= count;
    lot.hasMovement = true;
    lot.lastMovementAt = new Date();
  }
  for (const id of oldSold.keys()) {
    const lot = getLot(id);
    lot.hasMovement = true;
    lot.lastMovementAt = new Date();
  }
  return { pickedLotAllocations: nextPick, lotAllocations: nextSale, cogsDelta: allocationCost(nextSale) - allocationCost(oldSale) };
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const actor = await getServerSession(authOptions);
  if (!actor?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!["admin", "vendor"].includes(actor.user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await connectToDatabase();
  const session = await mongoose.startSession();
  try {
    session.startTransaction();
    const { id } = await context.params;
    const body = await req.json();
    if (!mongoose.isValidObjectId(id)) fail("Invalid preorder ID", 400);
    const query: any = { _id: id };
    if (actor.user.role === "vendor") query.createdBy = actor.user.id;
    const preorder = await PreOrder.findOne(query).session(session);
    if (!preorder) fail("Preorder not found", 404);
    if (preorder.paymentStatus === "paid") fail("Paid preorders cannot be edited");
    const status = preorder.status;
    if (!["pending", "assigned", "ready", "delivered"].includes(status)) fail("Cancelled or unsupported preorder status");
    const advanced = status === "ready" || status === "delivered";
    const { client, products, type, noChargeReason } = body;
    if (!mongoose.isValidObjectId(idOf(client))) fail("Invalid client", 400);
    if (!["charge", "noCharge"].includes(type)) fail("Invalid order type", 400);
    if (!Array.isArray(products) || products.length === 0) fail("At least one product is required", 400);

    // Read raw location/model values so Mongoose defaults cannot mask legacy missing data.
    const raw: any = await PreOrder.findOne(query).select("inventoryLocation products.productInventory products.inventoryModel").session(session).lean();
    if (!raw) fail("Preorder not found", 404);
    let location = raw.inventoryLocation as string | undefined;
    if (location != null && location !== "" && !VALID_LOCATIONS.includes(location)) fail("Invalid stored inventory location");
    const oldById = new Map<string, any>();
    const rawById = new Map<string, any>();
    for (const line of raw.products ?? []) rawById.set(idOf(line.productInventory), line);
    for (const line of preorder.products) {
      const key = idOf(line.productInventory);
      if (!mongoose.isValidObjectId(key) || oldById.has(key)) fail("Invalid or duplicate stored inventory reference");
      oldById.set(key, line);
    }
    if (!location) {
      const found = new Set<string>();
      for (const key of oldById.keys()) {
        const local = await ProductInventory.findById(key).select("_id").session(session).lean();
        const foreign: any = await ForeignInventory.findById(key).select("location").session(session).lean();
        if ((!local && !foreign) || (local && foreign)) fail("Missing or ambiguous legacy inventory reference");
        const resolved = local ? "phoenix" : foreign.location;
        if (!VALID_LOCATIONS.includes(resolved) || (foreign && resolved === "phoenix")) fail("Invalid legacy inventory location");
        found.add(resolved);
      }
      if (found.size !== 1) fail("Cannot determine a single original warehouse for this preorder");
      location = [...found][0];
    }
    const inventoryLocation = location as import("@/utils/inventoryResolver").InventoryLocation;
    const InventoryModel = getInventoryModel(inventoryLocation);
    const inventoryModel = getInventoryModelName(inventoryLocation);
    const newById = new Map<string, any>();
    for (const input of products) {
      const key = idOf(input.productInventory);
      if (!mongoose.isValidObjectId(key) || newById.has(key)) fail("Invalid or duplicate inventory reference", 400);
      newById.set(key, input);
    }
    const allIds = new Set([...oldById.keys(), ...newById.keys()]);
    const nextById = new Map<string, any>();
    let cogsDelta = 0;
    let physicalCorrection = false;
    for (const key of allIds) {
      const old = oldById.get(key);
      const input = newById.get(key);
      const previous = old ? plain(old) : {};
      const oldOrdered = qty(old?.quantity, "Old ordered quantity");
      const oldPicked = qty(old?.pickedQuantity, "Old picked quantity");
      const oldDelivered = qty(old?.deliveredQuantity, "Old delivered quantity");
      const ordered = input ? validateQuantity(input.quantity, "Ordered quantity", { allowZero: false }) : 0;
      // Assigned orders can have saved partial picking progress without stock movements.
      const picked = advanced ? (input ? qty(input.pickedQuantity ?? oldPicked, "Picked quantity") : 0) : Math.min(oldPicked, ordered);
      const delivered = status === "delivered" && input ? qty(input.deliveredQuantity ?? oldDelivered, "Delivered quantity") : 0;
      if (status === "ready" && oldDelivered !== 0) fail("Ready preorder contains recorded deliveries");
      const reason = status === "delivered" && picked > delivered ? (input?.deviationReason ?? old?.deviationReason) : undefined;
      if (picked > ordered || delivered > picked || (advanced && (oldPicked > oldOrdered || oldDelivered > oldPicked))) fail(`Invalid ordered/picked/delivered quantities for ${key}`, 400);
      if (status === "delivered" && picked > delivered && !VALID_DEVIATIONS.includes(reason)) fail("A valid deviation reason is required", 400);
      const model = rawById.get(key)?.inventoryModel;
      if (model && model !== inventoryModel) fail("Original inventory model does not match warehouse");
      const inventory: any = await InventoryModel.findById(key).session(session);
      if (!inventory || (inventoryLocation !== "phoenix" && inventory.location !== inventoryLocation)) fail(`Inventory ${key} does not belong to ${inventoryLocation}`);
      const quantityChanged = oldOrdered !== ordered || oldPicked !== picked || oldDelivered !== delivered;
      const reasonChanged = status === "delivered" && (old?.deviationReason || "") !== (reason || "");
      let lotFields: any = {};
      if (advanced && (quantityChanged || reasonChanged)) {
        physicalCorrection = true;
        if (actor.user.role !== "admin") {
          fail(
            "Only administrators can perform physical inventory corrections",
            403
          );
        }

        if (body.confirmInventoryCorrection !== true) {
          fail(
            "Physical inventory correction has not been confirmed",
            400
          );
        }
        // Existing shortage review records are separate and may already be resolved.
        if (oldOrdered - oldPicked !== ordered - picked) fail("Picking shortage changed. Resolve its Inventory Review before correcting this line.");
        // A completed return does not store sufficient line-level verified quantities to reverse it safely.
        if (status === "delivered" && preorder.warehouseReturnProcessed && (oldPicked > oldDelivered || picked > delivered)) {
          fail("This correction affects a completed warehouse return. Reverse or adjust that reconciliation first.");
        }
        if (oldPicked !== picked || oldDelivered !== delivered) {
          const result = reviseLots(inventory, old, picked, delivered, inventoryLocation);
          cogsDelta += result.cogsDelta;
          lotFields = { pickedLotAllocations: result.pickedLotAllocations, lotAllocations: result.lotAllocations };
        }
      }
      const deltaCurrent = oldOrdered - ordered;
      const deltaReserved = advanced ? 0 : ordered - oldOrdered;
      const deltaOnRoute = advanced ? (picked - delivered) - (oldPicked - oldDelivered) : 0;
      if (deltaCurrent || deltaReserved || deltaOnRoute) {
        for (const [field, delta] of [["currentInventory", deltaCurrent], ["preSavedInventory", deltaReserved], ["onRouteInventory", deltaOnRoute]] as const) {
          const next = qty(inventory[field], field) + delta;
          if (!Number.isSafeInteger(next) || next < 0) fail(`Insufficient ${field} for inventory ${key}`);
          inventory[field] = next;
        }
      }
      if (deltaCurrent || deltaReserved || deltaOnRoute || Object.keys(lotFields).length) await inventory.save({ session });
      if (input) {
        const actualCost = priceOf(input.effectiveUnitPrice ?? input.unitPrice ?? input.actualCost ?? old?.actualCost);
        nextById.set(key, {
          ...previous, ...lotFields, productInventory: key, inventoryModel,
          quantity: ordered, pickedQuantity: picked, deliveredQuantity: delivered,
          deviationReason: reason, actualCost,
        });
      }
    }
    // Preserve incoming ordering, and never replace server-owned fields with the request payload.
    const nextProducts = [...newById.keys()].map(key => nextById.get(key));
    const subtotal = nextProducts.reduce((sum, p) => sum + cents(p.quantity * p.actualCost), 0) / 100;
    const total = status === "delivered" && type !== "noCharge" ? nextProducts.reduce((sum, p) => sum + cents(p.deliveredQuantity * p.actualCost), 0) / 100 : 0;
    const clientChanged =
      idOf(preorder.client) !== idOf(client);

    const financialChange =
      cents(Number(preorder.total ?? 0)) !== cents(total) ||
      preorder.type !== type;

    if (
      clientChanged ||
      (status === "delivered" && financialChange)
    ) {
      const hasPayments =
        (preorder.payments ?? []).length > 0;

      const linkedCredits = await CreditMemo.find({
        preorder: preorder._id,
        status: { $ne: "cancelled" },
      })
        .select("number client status total paymentProcessed")
        .session(session)
        .lean();

      const hasProcessedCredits = linkedCredits.some(
        (cm: any) => cm.paymentProcessed === true
      );

      // Block financial corrections if payments already exist.
      if (hasPayments) {
        fail(
          "This invoice has existing payments. " +
          "An accounting correction is required."
        );
      }

      // Only financially processed credits block balance changes.
      if (hasProcessedCredits) {
        fail(
          "This invoice has financially processed Credit Memos. " +
          "An accounting correction is required."
        );
      }

      // Do not leave linked Credit Memos under a different client.
      if (clientChanged && linkedCredits.length > 0) {
        fail(
          "This invoice has linked Credit Memos. " +
          "Their client must also be corrected before " +
          "changing the invoice's client."
        );
      }

      // Calculate credits that are already received but not processed.
      const receivedCreditCents = linkedCredits
        .filter(
          (cm: any) =>
            cm.status === "received" &&
            cm.paymentProcessed !== true
        )
        .reduce(
          (sum: number, cm: any) =>
            sum + cents(Number(cm.total ?? 0)),
          0
        );

      // Prevent creating a negative invoice balance.
      if (
        status === "delivered" &&
        receivedCreditCents > cents(total)
      ) {
        fail(
          "The corrected invoice total cannot be lower " +
          "than its received Credit Memos."
        );
      }
    }
    const pricingChanged = nextProducts.some(p => Number(oldById.get(idOf(p.productInventory))?.actualCost) !== p.actualCost);
    if (preorder.quickbooks?.synced && (financialChange || clientChanged || physicalCorrection || pricingChanged)) fail("This invoice is synced to accounting. Update the accounting transaction through the correction workflow first.");
    const cogs = cents(Number(preorder.cogs ?? 0)) + cogsDelta;
    if (!Number.isSafeInteger(cogs) || cogs < 0) fail("Invalid corrected COGS");
    preorder.client = idOf(client);
    preorder.type = type;
    preorder.noChargeReason = noChargeReason;
    preorder.inventoryLocation = inventoryLocation;
    preorder.products = nextProducts;
    preorder.subtotal = subtotal;
    preorder.total = total;
    if (status === "delivered" && cogsDelta !== 0) preorder.cogs = cogs / 100;
    preorder.updatedBy = actor.user.id;
    preorder.updatedAt = new Date();
    await preorder.save({ session });
    await session.commitTransaction();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    if (session.inTransaction()) await session.abortTransaction();
    console.error("PATCH Preorder error:", err);
    return NextResponse.json({ error: err.message || "Unexpected error" }, { status: err.status ?? 400 });
  } finally {
    await session.endSession();
  }
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (session.user.role === "owner") {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403 }
      );
    }

    await connectToDatabase();

    const { id } = await context.params;

    if (!mongoose.isValidObjectId(id)) {
      return NextResponse.json(
        { error: "Invalid preorder ID" },
        { status: 400 }
      );
    }

    const query: Record<string, any> = {
      _id: id,
    };

    // Vendors may only retrieve their own preorders.
    if (session.user.role === "vendor") {
      query.createdBy = session.user.id;
    }

    const preorder = await PreOrder.findOne(query)
      .populate({
        path: "products.productInventory",
        populate: {
          path: "product",
          populate: {
            path: "brand",
          },
        },
      })
      .populate({
        path: "client",
        populate: {
          path: "paymentTerm",
        },
      })
      .populate({
        path: "routeAssigned",
        populate: {
          path: "user",
          select: "firstName lastName location",
        },
      })
      .populate("createdBy", "firstName lastName")
      .populate("assembledBy", "firstName lastName")
      .populate("deliveredBy", "firstName lastName")
      .populate("cancelledBy", "firstName lastName")
      .lean();

    if (!preorder) {
      return NextResponse.json(
        { error: "Preorder not found" },
        { status: 404 }
      );
    }

    return NextResponse.json(preorder, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

  } catch (err) {
    console.error("GET PREORDER ERROR:", err);

    return NextResponse.json(
      { error: "Server error" },
      { status: 500 }
    );
  }
}