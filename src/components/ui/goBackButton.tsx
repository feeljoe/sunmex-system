"use client";

import { useRouter, usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { getBackRoute } from "@/lib/navigation";
import { Role } from "@/types/roles";

export default function GoBackButton() {
  const router = useRouter();
  const pathname = usePathname();
  const { data: session, status } = useSession();

  const role = session?.user?.role as Role | undefined;

  if (status === "loading" || !role || !pathname) {
    return null;
  }

  const backRoute = getBackRoute(pathname, role);

  if(!backRoute) {
    return null;
  }

  const handleGoBack = () => {
    router.replace(backRoute);
  };

  return (
    <button
      onClick={handleGoBack}
      className="flex items-center px-3 py-1 rounded-xl bg-(--primary) text-white hover:bg-(--tertiary) transition-all duration-300 cursor-pointer"
    >
      Go Back
    </button>
  );
}
