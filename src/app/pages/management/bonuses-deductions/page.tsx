import BonusesDeductionsTable from "@/components/tables/BonusesDeductionsTable";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";

export default async function BonusesDeductionsPage() {
    const session = await getServerSession(authOptions);
    return (
        <div className="flex flex-col flex-1 w-full h-full p-1">
            <BonusesDeductionsTable
                userId ={session?.user?.id ?? "Not found"}
            />
        </div>
    );
  }