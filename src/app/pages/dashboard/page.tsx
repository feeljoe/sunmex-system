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
            {/* Header Section */}
            <div className="flex gap-2 w-full justify-end mb-1">
                <p className="text-gray-500">Welcome back,</p>
                <p className="text-gray-500">{session?.user?.name}</p>
            </div>

            {/* Interactive Client Component */}
            <DashboardClient userRole={userRole} />
        </div>
    );
}