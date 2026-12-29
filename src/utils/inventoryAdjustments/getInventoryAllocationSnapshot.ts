import mongoose, { ClientSession } from "mongoose";

import PreOrder from "@/models/PreOrder";
import CreditMemo from "@/models/CreditMemo";
import LoadRequest from "@/models/LoadRequest";

import {
    getInventoryModel,
    getInventoryModelName,
    getInventoryQuery,
    InventoryLocation,
} from "@/utils/inventoryResolver";

import {
    ReservedInventoryField,
} from "@/types/inventoryAdjustment";

import {
    assertWholeQuantity,
    InventoryAdjustmentError,
} from "./validation";

import "@/models/Client";
import "@/models/Route";

type AllocationSource =
    | "PreOrder"
    | "CreditMemo"
    | "LoadRequest"
    | "DirectSale"
    | "RouteAudit";

export interface InventoryAllocationItem {
    _id: string;
    number: string;
    documentModel: AllocationSource;
    client: string;
    route: string;
    status: string;
    quantity: number;
    createdAt: Date;
    description: string;
    historicalCandidate?: boolean;
    warehouseReturnState?:
    | "missing"
    | "false"
    | "true"
    | "null";
}

// Used by bulk suggestion scans and write paths that load fresh data inside
// the same transaction. Never use cached client snapshots here.
export interface PreloadedAllocationData {
    inventory: any;
    preorders: any[];
    creditMemos: any[];
    loadRequests: any[];
}

interface Params {
    inventoryId: string;
    inventoryLocation: InventoryLocation;
    inventoryField: ReservedInventoryField;
    session?: ClientSession;
    preloaded?: PreloadedAllocationData;
}

const VALID_LOCATIONS = [
    "phoenix",
    "yuma",
    "tucson",
    "elPaso",
    "lasVegas",
];

function readQuantity(
    value: unknown,
    label: string
): number {
    // Missing quantities in legacy records must not be treated as zero.
    assertWholeQuantity(value, label);
    return value;
}

function getWarehouseReturnState(
    document: {
        warehouseReturnProcessed?: boolean | null;
    }
): "missing" | "false" | "true" | "null" {
    if (
        !Object.prototype.hasOwnProperty.call(
            document,
            "warehouseReturnProcessed"
        )
    ) {
        return "missing";
    }

    if (document.warehouseReturnProcessed === true) {
        return "true";
    }

    if (document.warehouseReturnProcessed === false) {
        return "false";
    }

    return "null";
}

export async function getInventoryAllocationSnapshot({
    inventoryId,
    inventoryLocation,
    inventoryField,
    session,
    preloaded,
}: Params) {
    // ==================================================
    // VALIDATION
    // ==================================================

    if (!mongoose.isValidObjectId(inventoryId)) {
        throw new InventoryAdjustmentError(
            "Invalid inventory ID"
        );
    }

    if (!VALID_LOCATIONS.includes(inventoryLocation)) {
        throw new InventoryAdjustmentError(
            "Invalid inventory location"
        );
    }

    if (
        inventoryField !== "preSavedInventory" &&
        inventoryField !== "onRouteInventory"
    ) {
        throw new InventoryAdjustmentError(
            "Invalid allocation inventory field"
        );
    }

    const InventoryModel =
        getInventoryModel(inventoryLocation);

    const inventoryModelName =
        getInventoryModelName(inventoryLocation);

    const isPresaved =
        inventoryField === "preSavedInventory";

    // ==================================================
    // INVENTORY
    // ==================================================

    const inventory = preloaded?.inventory ?? await InventoryModel.findOne({
        _id: inventoryId,
        ...getInventoryQuery(inventoryLocation),
    })
        .session(session ?? null)
        .lean();

    if (!inventory || String(inventory._id) !== String(inventoryId)) {
        throw new InventoryAdjustmentError(
            "Inventory not found in selected warehouse",
            404
        );
    }

    const productId = inventory.product;

    const recordedQuantity = readQuantity(
        inventory[inventoryField],
        inventoryField
    );

    const locationFilter =
        inventoryLocation === "phoenix"
            ? {
                $or: [
                    { inventoryLocation: "phoenix" },
                    { inventoryLocation: null },
                ],
            }
            : { inventoryLocation };

    const items: InventoryAllocationItem[] = [];

    const addItem = (
        item: InventoryAllocationItem
    ) => {
        assertWholeQuantity(
            item.quantity,
            `Allocation quantity for ${item.number}`
        );

        if (item.quantity > 0) {
            items.push(item);
        }
    };

    // ==================================================
    // 1. PREORDERS
    // ==================================================

    const preorders = preloaded
        ? preloaded.preorders.filter((po) =>
            (isPresaved ? ["pending", "assigned"] : ["ready", "delivered"]).includes(po.status))
        : await PreOrder.find({
        status: {
            $in: isPresaved
                ? ["pending", "assigned"]
                : ["ready", "delivered"],
        },

        "products.productInventory": inventory._id,
    })
        .select(
            "_id number status createdAt client inventoryLocation " +
            "routeAssigned products warehouseReturnProcessed"
        )
        .populate("client", "clientName")
        .populate("routeAssigned", "code")
        .session(session ?? null)
        .lean();

    for (const preorder of preorders) {
        if (
            preorder.status === "delivered" &&
            preorder.warehouseReturnProcessed === true
        ) {
            continue;
        }

        if ((preorder.inventoryLocation ?? "phoenix") !== inventoryLocation) {
            throw new InventoryAdjustmentError(
                `Inventory location mismatch in ${preorder.number}; verify the original warehouse`,
                409
            );
        }

        let quantity = 0;

        for (const line of preorder.products) {
            if (
                String(line.productInventory) !==
                String(inventory._id)
            ) {
                continue;
            }

            if (
                line.inventoryModel &&
                line.inventoryModel !== inventoryModelName
            ) {
                throw new InventoryAdjustmentError(
                    `Inventory model mismatch in ${preorder.number}`,
                    409
                );
            }

            if (isPresaved) {
                quantity += readQuantity(
                    line.quantity,
                    `${preorder.number}: ordered quantity`
                );

                continue;
            }

            const picked = readQuantity(
                line.pickedQuantity,
                `${preorder.number}: picked quantity`
            );

            if (preorder.status === "ready") {
                quantity += picked;
                continue;
            }

            if (preorder.status === "delivered") {
                if (line.deliveredQuantity == null) {
                    throw new InventoryAdjustmentError(
                        `Missing delivered quantity in ${preorder.number}`,
                        409
                    );
                }

                const delivered = readQuantity(
                    line.deliveredQuantity,
                    `${preorder.number}: delivered quantity`
                );

                if (delivered > picked) {
                    throw new InventoryAdjustmentError(
                        `Invalid delivery quantities in ${preorder.number}`,
                        409
                    );
                }

                quantity += picked - delivered;
            }
        }

        addItem({
            _id: String(preorder._id),
            number: preorder.number,
            documentModel: "PreOrder",
            client: preorder.client?.clientName ?? "-",
            route: preorder.routeAssigned?.code ?? "-",
            status: preorder.status,
            createdAt: preorder.createdAt,
            quantity,

            description: isPresaved
                ? "Reserved for PreOrder"
                : preorder.status === "ready"
                    ? "Picked for delivery"
                    : "Awaiting warehouse return",
            historicalCandidate:
                preorder.status === "delivered" &&
                getWarehouseReturnState(preorder) === "missing",

            warehouseReturnState:
                getWarehouseReturnState(preorder),
        });
    }

    // ==================================================
    // 2. CREDIT MEMOS
    // ==================================================

    if (!isPresaved) {
        const creditMemos = preloaded?.creditMemos ?? await CreditMemo.find({
            ...locationFilter,

            status: "received",
            directSale:null,
            inventoryMovementScope:{$nin:["route","accountingOnly"]},

            warehouseStatus: {
                $ne: "completed",
            },

            "products.product": productId,
        })
            .select(
                "_id number status client routeAssigned " +
                "createdAt products warehouseStatus inventoryMovementScope directSale"
            )
            .populate("client", "clientName")
            .populate("routeAssigned", "code type")
            .session(session ?? null)
            .lean();

        for (const creditMemo of creditMemos) {
            if (creditMemo.status !== "received" || creditMemo.warehouseStatus === "completed" || creditMemo.directSale || ["route","accountingOnly"].includes(creditMemo.inventoryMovementScope) || (!creditMemo.inventoryMovementScope&&creditMemo.routeAssigned?.type==="vendor")) continue;
            let quantity = 0;

            for (const line of creditMemo.products) {
                if (
                    String(line.product) !== String(productId)
                ) {
                    continue;
                }

                if (line.pickedQuantity == null) {
                    throw new InventoryAdjustmentError(
                        `Missing picked quantity in ${creditMemo.number}`,
                        409
                    );
                }

                quantity += readQuantity(
                    line.pickedQuantity,
                    `${creditMemo.number}: picked quantity`
                );
            }

            addItem({
                _id: String(creditMemo._id),
                number: creditMemo.number,
                documentModel: "CreditMemo",
                client: creditMemo.client?.clientName ?? "-",
                route: creditMemo.routeAssigned?.code ?? "-",
                status: creditMemo.status,
                createdAt: creditMemo.createdAt,
                quantity,
                description: "Awaiting warehouse verification",
            });
        }
    }

    // ==================================================
    // 3. LOAD REQUEST ALLOCATIONS
    // ==================================================
    //
    // Load Requests reserve inventory from Phoenix.
    //
    // Approved / assigned:
    //   Presaved = approved
    //
    // Prepared:
    //   Presaved = approved - assembled
    //   On Route = assembled
    //
    // Delivered, awaiting warehouse reconciliation:
    //   Presaved = approved - assembled
    //   On Route = assembled - delivered
    //
    // Completed warehouse reconciliation:
    //   No outstanding allocations.
    // ==================================================

    if (inventoryLocation === "phoenix") {
        const loadRequests = preloaded?.loadRequests ?? await LoadRequest.find({
            status: {
                $in: [
                    "approved",
                    "assigned",
                    "prepared",
                    "delivered",
                ],
            },

            "products.product": productId,
        })
            .select(
                "_id LRNumber status createdAt " +
                "route routeAssigned destinationLocation " +
                "requestType products warehouseReturnProcessed " +
                "lotTrackingVersion"
            )
            .populate("route", "code")
            .populate("routeAssigned", "code")
            .session(session ?? null)
            .lean();

        for (const lr of loadRequests) {
            const status = lr.status;

            if (
                status === "delivered" &&
                lr.warehouseReturnProcessed === true
            ) {
                continue;
            }

            let quantity = 0;

            for (const line of lr.products) {
                if (
                    String(line.product) !== String(productId)
                ) {
                    continue;
                }

                // Never assume a missing approved quantity is zero.

                assertWholeQuantity(
                    line.approvedQuantity,
                    `${lr.LRNumber}: approved quantity`
                );

                const approved = line.approvedQuantity;

                // Approved or assigned Load Requests have not
                // moved inventory to onRoute yet.

                if (
                    status === "approved" ||
                    status === "assigned"
                ) {
                    if (isPresaved) {
                        quantity += approved;
                    }

                    continue;
                }

                // Prepared and delivered requests must contain
                // valid assembly quantities.

                assertWholeQuantity(
                    line.assembledQuantity,
                    `${lr.LRNumber}: assembled quantity`
                );

                const assembled = line.assembledQuantity;

                if (assembled > approved) {
                    throw new InventoryAdjustmentError(
                        `Assembled quantity exceeds approved ` +
                        `quantity in ${lr.LRNumber}`,
                        409
                    );
                }

                if (status === "prepared") {
                    quantity += isPresaved
                        ? approved - assembled
                        : assembled;

                    continue;
                }

                // Delivered requests may still contain
                // outstanding warehouse allocations.

                if (status === "delivered") {
                    assertWholeQuantity(
                        line.deliveredQuantity,
                        `${lr.LRNumber}: delivered quantity`
                    );

                    const delivered = line.deliveredQuantity;

                    if (delivered > assembled) {
                        throw new InventoryAdjustmentError(
                            `Delivered quantity exceeds assembled ` +
                            `quantity in ${lr.LRNumber}`,
                            409
                        );
                    }

                    quantity += isPresaved
                        ? approved - assembled
                        : assembled - delivered;
                }
            }

            let description = "";

            if (
                status === "approved" ||
                status === "assigned"
            ) {
                description = "Reserved for Load Request";
            } else if (status === "prepared") {
                description = isPresaved
                    ? "Unassembled reserved inventory"
                    : "Assembled for delivery";
            } else if (status === "delivered") {
                description = isPresaved
                    ? "Unassembled units awaiting reconciliation"
                    : "Undelivered units awaiting reconciliation";
            }

            addItem({
                _id: String(lr._id),
                number: lr.LRNumber,
                documentModel: "LoadRequest",
                client:
                    lr.requestType === "foreign"
                        ? lr.destinationLocation ?? "-"
                        : "-",
                route:
                    lr.routeAssigned?.code ??
                    lr.route?.code ??
                    "-",
                status,
                createdAt: lr.createdAt,
                quantity,
                description,
                historicalCandidate:
                    lr.status === "delivered" &&
                    getWarehouseReturnState(lr) === "missing",
                warehouseReturnState:
                    getWarehouseReturnState(lr),
            });
        }
    }

    // ==================================================
    // 4. REMAINING ALLOCATION SOURCES
    // ==================================================
    //
    // Standard load-request delivery removes the delivered units from
    // Phoenix's onRouteInventory before adding them to Route.inventory.
    // Direct sales and route audits then operate on that separate inventory
    // (returned audit quantities go to currentInventory). Adding them here
    // would double-count the standard flow.
    //
    // The legacy loadRouteInventory service did increment onRouteInventory.
    // Its historical use cannot be established from the document fields.
    // Preserve the existing approval gate until legacy sources are verified.
    // ==================================================

    const calculationComplete = process.env.NODE_ENV === "development";

    const allocatedQuantity = items.reduce(
        (sum, item) => sum + item.quantity,
        0
    );

    assertWholeQuantity(
        allocatedQuantity,
        "Total allocated quantity"
    );

    const difference =
        recordedQuantity - allocatedQuantity;

    items.sort(
        (a, b) =>
            new Date(b.createdAt).getTime() -
            new Date(a.createdAt).getTime()
    );

    const historicalCandidates = items.filter(
        (item) => item.historicalCandidate === true
      );
      
      const historicalAllocatedQuantity =
        historicalCandidates.reduce(
          (sum, item) => sum + item.quantity,
          0
        );
      
      const historicalReconciliationAvailable =
        difference < 0 &&
        historicalAllocatedQuantity >= -difference;

    return {
        inventoryId: String(inventory._id),
        productId: String(productId),
        inventoryLocation,
        inventoryField,

        inventorySnapshotAt: inventory.updatedAt,
        calculatedAt: new Date(),

        inventoryQuantity: recordedQuantity,
        allocatedQuantity,
        difference,

        calculationComplete,

        reconciliationAllowed:
            calculationComplete && difference > 0,

        items,
        historicalCandidates,
        historicalAllocatedQuantity,
        historicalReconciliationAvailable,
    };
}