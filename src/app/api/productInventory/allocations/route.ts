import { NextRequest, NextResponse } from "next/server";

import {
    getInventoryAdjustmentUser,
    resolveAdjustmentLocation,
} from "@/utils/inventoryAdjustments/auth";

import {
    InventoryAdjustmentError,
} from "@/utils/inventoryAdjustments/validation";

import {
    getInventoryAllocationSnapshot,
} from "@/utils/inventoryAdjustments/getInventoryAllocationSnapshot";

export async function GET(req: NextRequest) {
    try {
        const user = await getInventoryAdjustmentUser();

        const { searchParams } = new URL(req.url);

        const inventoryId =
            searchParams.get("inventoryId");

        const requestedLocation =
            searchParams.get("inventoryLocation");

        const allocation =
            searchParams.get("allocation");

        if (!inventoryId) {
            throw new InventoryAdjustmentError(
                "Inventory ID is required"
            );
        }

        if (
            allocation !== "presaved" &&
            allocation !== "onRoute"
        ) {
            throw new InventoryAdjustmentError(
                "Invalid allocation type"
            );
        }

        const inventoryLocation =
            resolveAdjustmentLocation(
                user,
                requestedLocation
            );

        const inventoryField =
            allocation === "presaved"
                ? "preSavedInventory"
                : "onRouteInventory";

        const snapshot =
            await getInventoryAllocationSnapshot({
                inventoryId,
                inventoryLocation,
                inventoryField,
            });

        return NextResponse.json({
            ...snapshot,
            allocation,
            userRole: user.role,
        });
    } catch (error: any) {
        console.error(
            "GET INVENTORY ALLOCATIONS ERROR:",
            error
        );

        const status =
            error instanceof InventoryAdjustmentError
                ? error.status
                : 500;

        return NextResponse.json(
            {
                error:
                    status === 500
                        ? "Failed to retrieve inventory allocations"
                        : error.message,
            },
            { status }
        );
    }
}