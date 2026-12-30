import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import InventoryReview from "@/models/InventoryReview";
import User from "@/models/User";
import mongoose from "mongoose";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { getNextBusinessDay } from "@/utils/getNextBusinessDay";
import { DateTime } from "luxon";
import {
  getInventoryModel,
  normalizeInventoryLocation,
} from "@/utils/inventoryResolver";
import { unreservedLotQuantity } from "@/utils/inventoryAdjustments/lotCoverage";
import { withdrawInactiveLots } from "@/lib/inventory/inactiveLots";
import { allocateLotsForPicking } from "@/lib/inventory/allocateLots";
import { validateInventoryLineSet } from "@/lib/inventory/completeLineSet";
import { validateQuantity } from "@/lib/inventory/validateQuantity";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  await connectToDatabase();

  const sessionUser = await getServerSession(authOptions);

  if (!sessionUser?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const session = await mongoose.startSession();
  session.startTransaction();

  let activeProduct = "";
  try {
    const body = await req.json();
    const { products, isPartial } = body;

    if (!Array.isArray(products)) {
      throw new Error("Products are required");
    }

    // =========================================================
    // USER
    // =========================================================

    const user = await User.findById(sessionUser.user.id)
      .select("location userRole")
      .session(session);

    if (!user) {
      throw new Error("User not found");
    }

    if (!["admin", "warehouse"].includes(user.userRole)) {
      await session.abortTransaction();
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // =========================================================
    // PREORDER
    // =========================================================

    const preorder = await PreOrder.findById(id).session(session);

    if (!preorder) {
      throw new Error("Preorder not found");
    }

    if (preorder.status !== "pending" && preorder.status !== "assigned") {
      throw new Error("Preorder cannot be modified");
    }

    // =========================================================
    // LOCATION SECURITY
    // =========================================================

    const inventoryLocation = normalizeInventoryLocation(
      preorder.inventoryLocation
    );

    const userInventoryLocation = normalizeInventoryLocation(user.location);

    if (userInventoryLocation !== inventoryLocation) {
      await session.abortTransaction();

      return NextResponse.json(
        {
          error: `This preorder belongs to ${inventoryLocation} inventory. Your warehouse location is ${userInventoryLocation}.`,
        },
        { status: 403 }
      );
    }

    // =========================================================
    // PARTIAL SAVE
    //
    // IMPORTANT:
    // This section returns BEFORE touching inventory.
    // =========================================================

    validateInventoryLineSet(preorder.products,products,isPartial!==true);
    if (isPartial === true) {
      for (const update of products) {
        const inventoryId =
          typeof update.productInventory === "string"
            ? update.productInventory
            : update.productInventory?._id;

        activeProduct = `inventory ${inventoryId || "(missing)"}`;
        if (!inventoryId) {
          throw new Error("Inventory ID is missing");
        }

        const line = preorder.products.find(
          (p: any) =>
            p.productInventory?.toString() === inventoryId.toString()
        );

        if (!line) {
          throw new Error("Product does not belong to this preorder");
        }

        const orderedQty = validateQuantity(
          line.quantity,
          "Ordered quantity"
        );
        const pickedQty = validateQuantity(
          update.pickedQuantity,
          "Picked quantity"
        );

        if (pickedQty < 0) {
          throw new Error("Picked quantity cannot be negative");
        }

        if (pickedQty > orderedQty) {
          throw new Error("Picked quantity cannot exceed ordered quantity");
        }

        // Only save warehouse progress.
        // NO inventory validation or movement.
        line.pickedQuantity = pickedQty;

        // Reason can be saved if the warehouse user already selected one,
        // but it is NOT required for partial saves.
        line.differenceReason =
          update.differenceReason || undefined;

        // Do not save authorization during partial progress.
        line.authorizedBy = undefined;
      }

      activeProduct = "";
      preorder.updatedBy = new mongoose.Types.ObjectId(
        sessionUser.user.id
      );

      preorder.updatedAt = new Date();

      await preorder.save({ session });
      await session.commitTransaction();

      return NextResponse.json({
        success: true,
        partial: true,
        message: "Progress saved",
        preorder,
      });
    }

    // =========================================================
    // FROM THIS POINT FORWARD:
    // FULL COMPLETION ONLY
    // =========================================================

    const isForeignInventory = inventoryLocation !== "phoenix";
    const InventoryModel = getInventoryModel(inventoryLocation);

    // =========================================================
    // COMPLETE EACH PRODUCT
    // =========================================================

    for (const update of products) {
      const inventoryId =
        typeof update.productInventory === "string"
          ? update.productInventory
          : update.productInventory?._id;

      activeProduct = `inventory ${inventoryId || "(missing)"}`;
      if (!inventoryId) {
        throw new Error("Inventory ID is missing");
      }

      const line = preorder.products.find(
        (p: any) =>
          p.productInventory?.toString() === inventoryId.toString()
      );

      if (!line) {
        throw new Error("Product does not belong to this preorder");
      }

      // =======================================================
      // CORRECT INVENTORY COLLECTION
      // =======================================================

      if(line.inventoryModel && line.inventoryModel!==(isForeignInventory?"ForeignInventory":"ProductInventory"))
        throw new Error("Inventory model does not match preorder warehouse");
      const inventory = await InventoryModel.findById(inventoryId)
        .populate({
          path: "product",
          populate: { path: "brand" },
        })
        .session(session);

      if (!inventory) {
        throw new Error("Inventory record not found");
      }

      if (
        isForeignInventory &&
        inventory.location !== inventoryLocation
      ) {
        throw new Error(
          "Inventory record belongs to a different foreign location"
        );
      }

      const product = inventory.product;

      const displayName = [
        product?.brand?.name,
        product?.name,
        product?.weight
          ? `${product.weight}${product?.unit || ""}`
          : "",
      ]
        .filter(Boolean)
        .join(" ");
      activeProduct = `${displayName || "Product"} (inventory ${inventoryId})`;

      // =======================================================
      // QUANTITIES
      // =======================================================

      const orderedQty = validateQuantity(
        line.quantity,
        "Ordered quantity"
      );
      
      const pickedQty = validateQuantity(
        update.pickedQuantity,
        "Picked quantity"
      );
      const diffQty = orderedQty - pickedQty;

      if (pickedQty < 0) {
        throw new Error(
          `Picked quantity cannot be negative for ${displayName}`
        );
      }

      if (pickedQty > orderedQty) {
        throw new Error(
          `Picked quantity cannot exceed ordered quantity for ${displayName}`
        );
      }

      // =======================================================
      // DIFFERENCE VALIDATION
      //
      // Only happens when completing.
      // =======================================================

      if (diffQty > 0 && !["productNotAvailable","productDamaged","productExpired"].includes(update.differenceReason)) {
        throw new Error(
          `A shortage reason is required for ${displayName}`
        );
      }

      // Phoenix shortages require authorization.
      if (
        diffQty > 0 &&
        !isForeignInventory &&
        !update.authorizedBy
      ) {
        throw new Error(
          `Shortage for ${displayName} requires admin authorization`
        );
      }

      // =======================================================
      // INVENTORY VALIDATION
      //
      // Only happens when completing.
      // =======================================================

      const availablePreSaved = Number(
        inventory.preSavedInventory || 0
      );

      if (availablePreSaved < orderedQty) {
        throw new Error(
          `Insufficient pre-saved inventory for ${displayName}. Required: ${orderedQty}. Available: ${availablePreSaved}.`
        );
      }

      // =======================================================
      // PICKED: preSaved -> onRoute
      // =======================================================

      if (pickedQty > 0) {
        const { allocations, remaining } = allocateLotsForPicking(inventory.lots || [], pickedQty, inventoryLocation);
        if (remaining > 0) {
          throw new Error(`Insufficient lot availability for ${displayName}.` +
            `Picked: ${pickedQty}.` +
            `Without lot allocation: ${remaining}.` 
          );
        }
        line.pickedLotAllocations = allocations;

        inventory.preSavedInventory -= pickedQty;
        inventory.onRouteInventory =
          Number(inventory.onRouteInventory || 0) + pickedQty;
      } else {
        line.pickedLotAllocations = [];
      }

      // =======================================================
      // SHORTAGE: preSaved -> inactive
      // =======================================================

      if (diffQty > 0) {
        const free=unreservedLotQuantity(inventory.lots??[]);
        const required=Number(inventory.currentInventory??0)+Number(inventory.preSavedInventory??0);
        if(!Number.isSafeInteger(required)||required<0||free<required)
          throw new Error("Existing lot stock cannot cover current and presaved inventory. Verify lot balances before transferring this shortage to inactive.");
        inventory.preSavedInventory -= diffQty;

        inventory.inactiveInventory =
          Number(inventory.inactiveInventory || 0) + diffQty;

        // Withdraw the shortage once, now, from unreserved FIFO lots.
        const inactiveLotAllocations = withdrawInactiveLots(inventory.lots ?? [], diffQty);
        {
          await InventoryReview.create(
            [
              {
                product: inventory.product?._id || inventory.product,
                quantity: diffQty,
                differenceReason: update.differenceReason,
                authorizedBy: !isForeignInventory ? new mongoose.Types.ObjectId(update.authorizedBy) : null,
                inventoryLocation,
                lotWithdrawalVersion: 1,
                inactiveLotAllocations,
                generatedBy: new mongoose.Types.ObjectId(
                  sessionUser.user.id
                ),
                source: preorder._id,
                status: "pending",
              },
            ],
            { session }
          );
        }
      }

      await inventory.save({ session });

      // =======================================================
      // UPDATE PREORDER LINE
      // =======================================================

      line.pickedQuantity = pickedQty;

      line.differenceReason =
        diffQty > 0
          ? update.differenceReason
          : undefined;

      line.authorizedBy =
        !isForeignInventory &&
        diffQty > 0 &&
        update.authorizedBy
          ? new mongoose.Types.ObjectId(update.authorizedBy)
          : undefined;
    }

    // =========================================================
    // COMPLETE PREORDER
    // =========================================================

    activeProduct = "";
    const phoenixNow = DateTime.now().setZone("America/Phoenix");
    const assembledAt = phoenixNow.toUTC().toJSDate();

    preorder.assembledBy = new mongoose.Types.ObjectId(
      sessionUser.user.id
    );

    preorder.assembledAt = assembledAt;
    preorder.deliveryDate = getNextBusinessDay(assembledAt);
    preorder.lotTrackingVersion = 1;
    preorder.status = "ready";
    preorder.updatedBy = new mongoose.Types.ObjectId(
      sessionUser.user.id
    );
    preorder.updatedAt = new Date();

    await preorder.save({ session });
    await session.commitTransaction();

    return NextResponse.json({
      success: true,
      partial: false,
      inventoryLocation,
      inventoryModel: isForeignInventory
        ? "ForeignInventory"
        : "ProductInventory",
      preorder,
    });
  } catch (err: any) {
    await session.abortTransaction();

    const message = err instanceof Error ? err.message : "Failed to prepare preorder";
    const error = activeProduct ? `${activeProduct}: ${message}` : message;
    console.error("COMPLETE PREORDER ERROR:", error, err);

    return NextResponse.json(
      {
        error,
      },
      { status: 400 }
    );
  } finally {
    await session.endSession();
  }
}