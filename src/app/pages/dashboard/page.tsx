import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import DashboardClient from "@/components/tables/DashboardClient";
import OwnerDashboardClient from "@/components/tables/OwnerDashboardClient";

export default async function DashboardPage() {
    const session = await getServerSession(authOptions);
    const userRole = session?.user?.role || "unauthorized";
    if (userRole === "owner") return <OwnerDashboardClient name={session?.user?.name ?? ""} />;
    return (
        <div className="flex flex-col flex-1 w-full h-full p-1">
            {/* Interactive Client Component */}
            <DashboardClient userRole={userRole} />
        </div>
    );
}