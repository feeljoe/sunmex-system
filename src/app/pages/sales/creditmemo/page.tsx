// pages/preorder.tsx

import { CreditMemosTable } from "@/components/tables/CreditMemoTable";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export default async function PreordersPage() {
    const session = await getServerSession(authOptions);
  return (
    <CreditMemosTable
      userId = {session?.user?.id ?? "Not found"}
      userRole = {session?.user?.role ?? "user"}
    />
  );
  }