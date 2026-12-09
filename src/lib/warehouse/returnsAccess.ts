import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";
import { NextResponse } from "next/server";

export const VALID_WAREHOUSE_LOCATIONS = [
  "phoenix",
  "tucson",
  "yuma",
  "elPaso",
  "lasVegas",
] as const;

export type WarehouseLocation =
  (typeof VALID_WAREHOUSE_LOCATIONS)[number];

export async function getWarehouseReturnsAccess() {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      ),
    };
  }

  await connectToDatabase();

  const user = await User.findById(session.user.id)
    .select("userRole location")
    .lean();

  if (!user || !["admin", "warehouse"].includes(user.userRole)) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Access denied" },
        { status: 403 }
      ),
    };
  }

  if (
    !VALID_WAREHOUSE_LOCATIONS.includes(
      user.location as WarehouseLocation
    )
  ) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "User does not have a valid warehouse location" },
        { status: 403 }
      ),
    };
  }

  return {
    ok: true as const,
    userId: String(session.user.id),
    inventoryLocation: user.location as WarehouseLocation,
  };
}