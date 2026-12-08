import {getServerSession} from "next-auth";
import {authOptions} from "@/lib/auth";
import {redirect} from "next/navigation";
import InactiveInventoryReconciliationTable from "@/components/tables/InactiveInventoryReconciliationTable";

export default async function Page(){
    const session = await getServerSession(authOptions);
    if (!session?.user) redirect("/auth/login");
    if (session.user.role!=="admin") {
        return (
        <p>Management access required.</p>
        );
    }
    return (
        <div className="flex h-full min-h-0 flex-col gap-2 p-2">
            <h1 className="text-center text-2xl font-bold md:text-4xl">Inactive Inventory Reconciliation</h1>
            <InactiveInventoryReconciliationTable/>
        </div>
    );
}
