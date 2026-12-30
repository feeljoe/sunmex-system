import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";

import {
  normalizeInventoryLocation,
  InventoryLocation,
} from "@/utils/inventoryResolver";

import {
  InventoryAdjustmentError,
} from "./validation";

export async function getInventoryAdjustmentUser(
  managementOnly = false
) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    throw new InventoryAdjustmentError(
      "Unauthorized",
      401
    );
  }

  await connectToDatabase();

  const user = await User.findById(
    session.user.id
  )
    .select(
      "_id firstName lastName userRole location isActive"
    )
    .lean();

  if (!user || user.isActive === false) {
    throw new InventoryAdjustmentError(
      "User not found",
      404
    );
  }

  const allowedRoles = managementOnly
    ? ["admin"]
    : ["admin", "warehouse"];

  if (!allowedRoles.includes(user.userRole)) {
    throw new InventoryAdjustmentError(
      "You do not have permission to perform this action",
      403
    );
  }

  return {
    id: user._id,
    name: `${user.firstName} ${user.lastName}`.trim(),
    role: user.userRole,
    inventoryLocation:
      normalizeInventoryLocation(user.location),
  };
}

export function resolveAdjustmentLocation(
  user: {
    role: string;
    inventoryLocation: InventoryLocation;
  },
  requestedLocation?: unknown
): InventoryLocation {
  const validLocations: InventoryLocation[] = [
    "phoenix",
    "yuma",
    "tucson",
    "elPaso",
    "lasVegas",
  ];

  if (
    requestedLocation !== undefined &&
    requestedLocation !== null &&
    !validLocations.includes(
      requestedLocation as InventoryLocation
    )
  ) {
    throw new InventoryAdjustmentError(
      "Invalid inventory location"
    );
  }

  const location =
    (requestedLocation as
      | InventoryLocation
      | undefined) ??
    user.inventoryLocation;

  if (
    user.role !== "admin" &&
    location !== user.inventoryLocation
  ) {
    throw new InventoryAdjustmentError(
      "You cannot access this warehouse",
      403
    );
  }

  return location;
}