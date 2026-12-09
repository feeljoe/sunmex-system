import { NextResponse } from "next/server";
import { requireOwnerDashboard } from "@/lib/ownerDashboardAuth";
import ProductInventory from "@/models/ProductInventory";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const denied = await requireOwnerDashboard();
    if (denied) return denied;

    // ProductInventory is the Phoenix warehouse. Do not include foreign stock,
    // reserved inventory, on-route inventory or inactive inventory.
    const [totals] = await ProductInventory.aggregate([
      { $lookup: {
        from: "products",
        localField: "product",
        foreignField: "_id",
        as: "productData",
      } },
      { $set: {
        cost: { $arrayElemAt: ["$productData.unitCost", 0] },
        available: { $ifNull: ["$currentInventory", 0] },
      } },
      { $set: {
        validCost: { $and: [{ $isNumber: "$cost" }, { $gte: ["$cost", 0] }] },
      } },
      { $group: {
        _id: null,
        available: { $sum: { $multiply: ["$available", { $cond: ["$validCost", "$cost", 0] }] } },
        missingCostRecords: { $sum: { $cond: [
          { $and: [{ $not: ["$validCost"] }, { $ne: ["$available", 0] }] }, 1, 0,
        ] } },
      } },
    ]);

    const available = Math.round((totals?.available ?? 0) * 100) / 100;
    return NextResponse.json({
      available,
      total: available,
      missingCostRecords: totals?.missingCostRecords ?? 0,
      asOf: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("Owner inventory:", err);
    return NextResponse.json({ error: "Could not load inventory totals" }, { status: 500 });
  }
}
