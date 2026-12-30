import {getInventoryAdjustmentUser} from "@/utils/inventoryAdjustments/auth";
import {InventoryAdjustmentError} from "@/utils/inventoryAdjustments/validation";
import InactiveInventoryReconciliationTable from "@/components/tables/InactiveInventoryReconciliationTable";
export default async function Page(){
  try{
    const user=await getInventoryAdjustmentUser();
    return <div className="flex h-full min-h-0 flex-col gap-2 p-2"><InactiveInventoryReconciliationTable userRole={user.role} initialLocation={user.inventoryLocation}/></div>;
  }catch(e){
    if(e instanceof InventoryAdjustmentError)return <p className="p-3">{e.message}</p>;
    throw e;
  }
}
