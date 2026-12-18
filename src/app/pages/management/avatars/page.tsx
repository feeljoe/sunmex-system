import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";

import AvatarManager from "@/components/management/AvatarManager";

export default async function AvatarsPage() {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect("/auth/login");
  }

  if (session.user.role !== "admin") {
    return (
      <div className="p-5 text-center text-red-600">
        You do not have permission to access this page.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col p-3">
      <AvatarManager />
    </div>
  );
}