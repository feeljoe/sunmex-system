import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { loadAllocationInputs } from "@/utils/inventoryAdjustments/loadAllocationInputs";
import "@/models/Product";
import "@/models/Brand";
import { getInventoryModel, getInventoryQuery } from "@/utils/inventoryResolver";
import { getInventoryAdjustmentUser, resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { getInventoryAllocationSnapshot } from "@/utils/inventoryAdjustments/getInventoryAllocationSnapshot";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import type { ReservedInventoryField } from "@/types/inventoryAdjustment";

const FIELDS = ["preSavedInventory", "onRouteInventory"] as const;

export async function GET(req: Request) {
  try {
    const user = await getInventoryAdjustmentUser();
    const location = resolveAdjustmentLocation(
      user, new URL(req.url).searchParams.get("inventoryLocation")
    );
    // Match the existing search and request POST warehouse restrictions.
    if (location !== user.inventoryLocation) {
      throw new InventoryAdjustmentError("Use your assigned warehouse", 403);
    }

    const Inventory = getInventoryModel(location);
    const candidates: any[] = await Inventory.find({
      ...getInventoryQuery(location),
      $or: [{ preSavedInventory: { $gt: 0 } }, { onRouteInventory: { $gt: 0 } }],
    })
      .select("product currentInventory preSavedInventory onRouteInventory inactiveInventory updatedAt")
      .populate({
        path: "product",
        select: "name brand sku upc vendorSku weight unit caseSize unitCost image",
        populate: { path: "brand", select: "name" },
      })
      .lean();

    const eligible = candidates.filter((item) => item.product?._id);
    const inventoryIds = eligible.map(item => item._id);
    const rawInventories = eligible.map(item => ({ ...item, product: item.product._id }));
    const [getInputs, pendingRequests] = await Promise.all([
      loadAllocationInputs(location, rawInventories),
      InventoryAdjustment.find({
        inventoryLocation: location,
        status: "pending",
        "products.productInventory": { $in: inventoryIds },
      }).select("products.productInventory products.adjustments.inventoryField products.adjustments.lineStatus").lean(),
    ]);

    const pending = new Set<string>();
    for (const request of pendingRequests as any[]) {
      for (const product of request.products ?? []) {
        for (const line of product.adjustments ?? []) {
          if (line.lineStatus !== "approved" && line.lineStatus !== "rejected") {
            pending.add(`${product.productInventory}:${line.inventoryField}`);
          }
        }
      }
    }

    const items = [];
    let pendingFields = 0;
    let failedChecks = candidates.length - eligible.length;
    const warnings: { sku: string; inventoryField?: string; message: string }[] = [];
    for (const item of eligible) {
      const inventoryId = String(item._id);
      const preloaded = getInputs({ ...item, product: item.product._id });
      const snapshots: Partial<Record<ReservedInventoryField, any>> = {};
      for (const field of FIELDS) {
        if (!(item[field] > 0)) continue;
        if (pending.has(`${inventoryId}:${field}`)) {
          pendingFields++;
          continue;
        }
        try {
          const result = await getInventoryAllocationSnapshot({
            inventoryId,
            inventoryLocation: location,
            inventoryField: field,
            preloaded,
          });
          // Negative differences require separate historical investigation.
          // Never suggest an increase or closure automatically.
          if (result.difference > 0) {
            snapshots[field] = {
              inventoryQuantity: result.inventoryQuantity,
              allocatedQuantity: result.allocatedQuantity,
              difference: result.difference,
              inventorySnapshotAt: result.inventorySnapshotAt,
              calculationComplete: result.calculationComplete,
              reconciliationAllowed: result.reconciliationAllowed,
            };
          }
        } catch (error) {
          if (!(error instanceof InventoryAdjustmentError)) throw error;
          failedChecks++;
          if (warnings.length < 30) warnings.push({
            sku: item.product.sku,
            inventoryField: field,
            message: error.message,
          });
        }
      }
      if (Object.keys(snapshots).length) items.push({ item, snapshots });
    }

    return NextResponse.json({
      inventoryLocation: location,
      items,
      pendingFields,
      failedChecks,
      warnings,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof InventoryAdjustmentError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("INVENTORY DISCREPANCY SCAN ERROR", error);
    return NextResponse.json({ error: "Could not scan inventory discrepancies" }, { status: 500 });
  }
}
