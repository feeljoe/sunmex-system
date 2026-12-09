import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import ProductInventory from "@/models/ProductInventory";
import mongoose from "mongoose";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { getInventoryModel, getInventoryModelName, normalizeInventoryLocation } from "@/utils/inventoryResolver";
import { validateQuantity } from "@/lib/inventory/validateQuantity";
import "@/models/ForeignInventory";
import "@/models/Product";
import "@/models/Brand";
import "@/models/Client";
import "@/models/Route";
import "@/models/User";
import "@/models/PaymentTerm";
// This calculates exactly how many items this specific order line is holding in each inventory bucket!
const calculateState = (
  status: string,
  qty: number,
  picked: number,
  delivered: number
) => {
  if (status !== "pending" && status !== "assigned") {
    throw new Error(
      "Inventory quantity changes are only allowed before picking is completed"
    );
  }

  return {
    current: -qty,
    preSaved: qty,
    onRoute: 0,
  };
};

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await connectToDatabase();

  const session = await mongoose.startSession();
  session.startTransaction();
  const sessionUser = await getServerSession(authOptions);

  try {
    const { id } = await context.params;
    const body = await req.json();

    const { client, products, type, noChargeReason } = body;

    const preorder = await PreOrder.findById(id).session(session);

    if (!preorder) {
      throw new Error("Preorder not found");
    }

    if (preorder.paymentStatus === "paid") {
      throw new Error(
        "This preorder can no longer be edited through the regular editing process"
      );
    }

    const inventoryLocation = normalizeInventoryLocation(preorder.inventoryLocation);
    const InventoryModel = getInventoryModel(inventoryLocation);
    const inventoryModelName = getInventoryModelName(inventoryLocation);

    const getIdsString = (val: any) => {
      if (!val) return;
      if (typeof val === "object" && val._id) return val._id.toString();
      return val.toString();
    };

    if (!Array.isArray(products) || products.length === 0) {
      throw new Error("At least one product is required");
    }
    
    const seenInventoryIds = new Set<string>();
    
    for (const product of products) {
      const inventoryId = String(
        product.productInventory?._id ??
        product.productInventory ??
        ""
      );
    
      if (!mongoose.isValidObjectId(inventoryId)) {
        throw new Error("Invalid inventory reference");
      }
    
      if (seenInventoryIds.has(inventoryId)) {
        throw new Error(
          `Duplicate inventory item: ${inventoryId}`
        );
      }
    
      seenInventoryIds.add(inventoryId);
    
      product.quantity = validateQuantity(
        product.quantity,
        "Ordered quantity",
        { allowZero: false }
      );
    
      product.productInventory = inventoryId;
    }

    // -----------------------------
    // OLD MAPS
    // -----------------------------
    const oldQtyMap = new Map<string, number>();
    const oldPickedMap = new Map<string, number>();
    const oldDeliveredMap = new Map<string, number>();
    const oldReasonMap = new Map<string, string>();

    preorder.products.forEach((p: any) => {
      const idStr = getIdsString(p.productInventory);
      oldQtyMap.set(idStr, p.quantity);
      oldPickedMap.set(idStr, p.pickedQuantity ?? 0);
      oldDeliveredMap.set(idStr, p.deliveredQuantity ?? 0);
      oldReasonMap.set(idStr, p.deviationReason ?? "");
    });

    // -----------------------------
    // NEW MAPS
    // -----------------------------
    const newQtyMap = new Map<string, number>();
    const newPickedMap = new Map<string, number>();
    const newDeliveredMap = new Map<string, number>();
    const newReasonMap = new Map<string, string>();

    products.forEach((p: any) => {
      const idStr = getIdsString(p.productInventory);
      let pk = p.pickedQuantity ?? 0;
      let del = p.deliveredQuantity ?? 0;
      let rsn = p.deviationReason || null;

      // Sanitize inputs based on status to prevent ghost math
      if (preorder.status === "pending" || preorder.status === "assigned") {
        pk = 0; del = 0; rsn = null;
      } else if (preorder.status === "ready") {
        del = 0; rsn = null;
      }

      newQtyMap.set(idStr, p.quantity);
      newPickedMap.set(idStr, pk);
      newDeliveredMap.set(idStr, del);
      newReasonMap.set(idStr, rsn);
    });

    const allIds = new Set([...oldQtyMap.keys(), ...newQtyMap.keys()]);
    const failedItems: any[] = [];
    const inventoryDocs = new Map<string, any>();

    // -----------------------------
    // PREVALIDATION
    // -----------------------------
    for (const inventoryId of allIds) {
      const inventory = await InventoryModel.findById(inventoryId).populate("product").session(session);
      inventoryDocs.set(inventoryId, inventory);

      if (!inventory) {
        failedItems.push({ inventoryId, message: "Inventory Not Found" });
        continue;
      }

      

      const oldQty = oldQtyMap.get(inventoryId) || 0;
      const newQty = newQtyMap.get(inventoryId) || 0;
      const oldPicked = oldPickedMap.get(inventoryId) || 0;
      const newPicked = newPickedMap.get(inventoryId) || 0;
      const oldDelivered = oldDeliveredMap.get(inventoryId) || 0;
      const newDelivered = newDeliveredMap.get(inventoryId) || 0;
      const newReason = newReasonMap.get(inventoryId) || null;

      // RULE CHECKS
      if (preorder.status === "ready" || preorder.status === "delivered") {
        if (newPicked > newQty) {
          failedItems.push({ inventoryId, name: inventory.product?.name, type: "picked", message: "Picked quantity exceeds ordered quantity" });
        }
      }

      if (preorder.status === "delivered") {
        if (newDelivered > newPicked) {
          failedItems.push({ inventoryId, name: inventory.product?.name, type: "delivered", message: "Delivered exceeds picked quantity" });
        }
        if (newPicked > newDelivered && !newReason) {
          failedItems.push({ inventoryId, name: inventory.product?.name, type: "reason", message: "A deviation reason is required because Picked exceeds Delivered." });
        }
      }

      // Calculate exactly how much this item's footprint changes in the database
      const oldState = calculateState(preorder.status, oldQty, oldPicked, oldDelivered);
      const newState = calculateState(preorder.status, newQty, newPicked, newDelivered);

      const deltaCurrent = newState.current - oldState.current;
      const deltaPreSaved = newState.preSaved - oldState.preSaved;
      const deltaOnRoute = newState.onRoute - oldState.onRoute;

      // Make sure our changes won't push the physical database below 0!
      if (inventory.currentInventory + deltaCurrent < 0) {
        failedItems.push({ inventoryId, name: inventory.product?.name, type: "quantity", message: "Not enough current inventory", requested: Math.abs(deltaCurrent), available: inventory.currentInventory });
      }
      if (inventory.preSavedInventory + deltaPreSaved < 0) {
        failedItems.push({ inventoryId, name: inventory.product?.name, type: "picked", message: "Not enough reserved inventory to pick.", requested: Math.abs(deltaPreSaved), available: inventory.preSavedInventory });
      }
      if (inventory.onRouteInventory + deltaOnRoute < 0) {
        failedItems.push({ inventoryId, name: inventory.product?.name, type: "delivered", message: "Not enough on-route inventory to deliver.", requested: Math.abs(deltaOnRoute), available: inventory.onRouteInventory });
      }
    }

    if (failedItems.length > 0) {
      throw { type: "INVENTORY_ERROR", message: "Some changes could not be applied", details: failedItems };
    }

    // -----------------------------
    // APPLY CHANGES
    // -----------------------------
    for (const inventoryId of allIds) {
      const inventory = inventoryDocs.get(inventoryId);

      const oldQty = oldQtyMap.get(inventoryId) || 0;
      const newQty = newQtyMap.get(inventoryId) || 0;
      const oldPicked = oldPickedMap.get(inventoryId) || 0;
      const newPicked = newPickedMap.get(inventoryId) || 0;
      const oldDelivered = oldDeliveredMap.get(inventoryId) || 0;
      const newDelivered = newDeliveredMap.get(inventoryId) || 0;

      const oldState = calculateState(preorder.status, oldQty, oldPicked, oldDelivered);
      const newState = calculateState(preorder.status, newQty, newPicked, newDelivered);

      // Apply the mathematical differences directly! No more inactiveInventory bleeding!
      inventory.currentInventory += (newState.current - oldState.current);
      inventory.preSavedInventory += (newState.preSaved - oldState.preSaved);
      inventory.onRouteInventory += (newState.onRoute - oldState.onRoute);

      await inventory.save({ session });
    }

    // -----------------------------
    // UPDATE PREORDER
    // -----------------------------
    preorder.client = client;
    preorder.type = type;
    preorder.noChargeReason = noChargeReason;

    preorder.products = products.map((p: any) => {
      let pk = p.pickedQuantity ?? 0;
      let del = p.deliveredQuantity ?? 0;
      let rsn = p.deviationReason || null;

      // Sanitize the save payload as well
      if (preorder.status === "pending" || preorder.status === "assigned") {
        pk = 0; del = 0; rsn = null;
      } else if (preorder.status === "ready") {
        del = 0; rsn = null;
      }

      return {
        productInventory: p.productInventory,
        inventoryModel: inventoryModelName,
        quantity: p.quantity,
        pickedQuantity: pk,
        deliveredQuantity: del,
        deviationReason: (preorder.status === "delivered" && pk > del) ? rsn : null,
        actualCost: p.effectiveUnitPrice ?? p.unitPrice ?? p.actualCost ?? 0,
      };
    });

    preorder.subtotal = products.reduce((sum: number, p: any) => sum + p.quantity * (p.effectiveUnitPrice ?? p.unitPrice ?? p.actualCost ?? 0), 0);

    // Only calculate delivered total if it's actually delivered
    if (preorder.status === "delivered") {
      preorder.total = preorder.products.reduce((sum: number, p: any) => sum + p.deliveredQuantity * p.actualCost, 0);
    } else {
      preorder.total = 0;
    }

    preorder.updatedBy = sessionUser?.user.id;
    preorder.updatedAt = new Date();

    await preorder.save({ session });
    await session.commitTransaction();
    return NextResponse.json({ success: true });

  } catch (err: any) {
    await session.abortTransaction();
    console.error("PATCH Preorder error: ", err);

    if (err.type === "INVENTORY_ERROR") {
      return NextResponse.json({ error: err.message, details: err.details }, { status: 400 });
    }
    return NextResponse.json({ error: err.message || "Unexpected Error" }, { status: 400 });
  } finally {
    session.endSession();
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