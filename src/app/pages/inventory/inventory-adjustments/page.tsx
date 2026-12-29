import { InventoryAdjustmentsTable } from "@/components/tables/InventoryAdjustmentsTable";
import { getInventoryAdjustmentUser } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";

export default async function InventoryAdjustmentsPage() {
  let user: Awaited<ReturnType<typeof getInventoryAdjustmentUser>>;
  try { user = await getInventoryAdjustmentUser(); }
  catch (error) {
    if (error instanceof InventoryAdjustmentError) return <p className="p-4 text-center font-bold">{error.message}</p>;
    throw error;
  }
  return <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden p-1">
    <InventoryAdjustmentsTable userRole={user.role} />
  </div>;
}
