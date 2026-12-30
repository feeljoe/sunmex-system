export const INVENTORY_FIELDS = [
    "currentInventory", "preSavedInventory", "onRouteInventory", "inactiveInventory"
] as const;

// Inactive inventory has its own lot-aware reconciliation workflow.
export const REQUESTABLE_INVENTORY_FIELDS = [
    "currentInventory", "preSavedInventory", "onRouteInventory"
] as const;
export type RequestableInventoryField = (typeof REQUESTABLE_INVENTORY_FIELDS)[number];

export type InventoryField = (typeof INVENTORY_FIELDS)[number];

export type ReservedInventoryField =
    | "preSavedInventory"
    | "onRouteInventory";

export type PhysicalInventoryField =
    | "currentInventory"
    | "inactiveInventory";

export type AdjustmentType =
    | "physicalCount"
    | "allocationReconciliation"
    | "historicalDocumentReconciliation"
    | "inactiveReconciliation";

export type InventoryAdjustmentStatus =
    | "pending"
    | "approved"
    | "partiallyApproved"
    | "rejected"
    | "cancelled";

export const INVENTORY_FIELD_LABELS: Record<InventoryField, string> = {
    currentInventory: "Current Inventory",
    preSavedInventory: "Presaved Inventory",
    onRouteInventory: "On Route Inventory",
    inactiveInventory: "Inactive Inventory",
};

export interface AllocationReference {
    documentId: string;
    documentNumber: string;
    documentModel: string;
    status: string;
    quantity: number;
}
export interface AllocationSnapshot {
    recordedQuantity: number;
    locatedQuantity: number;
    unlocatedQuantity: number;
    calculatedAt: string;
    calculationComplete: boolean;
    reconciliationAllowed: boolean;
    allocations: AllocationReference[];
}

export const CURRENT_ADJUSTMENT_REASONS = {
    physicalCount: "Physical count",
    damagedProduct: "Damaged product",
    productExpired: "Product expired",
} as const;

export type CurrentAdjustmentReason =
    keyof typeof CURRENT_ADJUSTMENT_REASONS;

export interface AdjustmentDraft {
    inventoryField: InventoryField;
    originalQuantity: number;
    requestedQuantity: number;
    requestReason: string;
    requestReasonCode?: CurrentAdjustmentReason;
    requestEvidenceImageUrl?: string;
    requestExpirationDate?: string;
    inventorySnapshotAt: string;
    allocationSnapshot?: AllocationSnapshot;
    requestedReconciliationQuantity?: number;
}

export interface InventorySearchItem {
    _id: string;
    updatedAt: string;

    currentInventory: number;
    preSavedInventory: number;
    onRouteInventory: number;
    inactiveInventory: number;

    product: {
        _id: string;
        name: string;
        sku: string;
        upc?: string;
        vendorSku?: string;
        weight?: number;
        unit?: string;
        caseSize?: number;
        unitCost?: number;
        image?: string;

        brand?: {
            _id: string;
            name: string;
        };
    };
}

export interface InventoryAdjustmentDraftProduct {
    inventoryId: string;
    productId: string;
    brandId?: string;
    brand: string;
    name: string;
    sku: string;
    upc?: string;
    vendorSku?: string;
    weight?: number;
    unit?: string;
    caseSize?: number;
    unitCost?: number;
    image?: string;

    snapshotAt: string;

    quantities: Record<InventoryField, number>;

    adjustments: Partial<
        Record<InventoryField, AdjustmentDraft>
    >;
}

export interface CreateInventoryAdjustmentPayload {
    inventoryLocation: string;
    requestNotes: string;

    products: {
        inventoryId: string;
        adjustments: AdjustmentDraft[];
    }[];
}

export function isReservedInventoryField(
    field: InventoryField
): field is ReservedInventoryField {
    return (
        field === "preSavedInventory" ||
        field === "onRouteInventory"
    );
}

export function getAdjustmentType(
    field: InventoryField
): AdjustmentType {
    return isReservedInventoryField(field)
        ? "allocationReconciliation"
        : "physicalCount";
}