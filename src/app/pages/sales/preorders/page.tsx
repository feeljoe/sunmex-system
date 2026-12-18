// pages/preorder.tsx

import { PreordersTable } from "@/components/tables/PreOrdersTable";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export default async function PreordersPage() {
  const session = await getServerSession(authOptions);

  return (
      <PreordersTable
        userId={session?.user?.id ?? "Not found"}
        userRole={session?.user?.role ?? "user"}
      />
  );
}
