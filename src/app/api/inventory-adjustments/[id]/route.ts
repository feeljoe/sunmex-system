import { NextResponse } from "next/server";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import { getInventoryAdjustmentUser } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getInventoryAdjustmentUser();
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ error: "Invalid request ID" }, { status: 400 });
    const query: any = { _id: id };
    if (user.role !== "admin") { query.requestedBy = user.id; query.inventoryLocation = user.inventoryLocation; }
    const item = await InventoryAdjustment.findOne(query).lean();
    if (!item) return NextResponse.json({ error: "Request not found" }, { status: 404 });
    return NextResponse.json(item);
  } catch (error) {
    if (error instanceof InventoryAdjustmentError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error(error);
    return NextResponse.json({ error: "Unable to retrieve request" }, { status: 500 });
  }
}
