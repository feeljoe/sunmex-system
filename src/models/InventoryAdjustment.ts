import { Schema, models, model } from "mongoose";

const INVENTORY_FIELDS = [
    "currentInventory",
    "preSavedInventory",
    "onRouteInventory",
    "inactiveInventory",
] as const;

const nonNegativeInteger = {
    validator: (value: number) =>
        Number.isSafeInteger(value) && value >= 0,
    message: "Quantity must be a non-negative integer",
};

const integerValidator = {
    validator: (value: number) =>
        Number.isSafeInteger(value),
    message: "Quantity must be an integer",
};

const nullableNonNegativeInteger = {
    validator: (value: number | null | undefined) =>
        value == null ||
        (Number.isSafeInteger(value) && value >= 0),
    message: "Quantity must be a non-negative integer or null",
};

const nullableIntegerValidator = {
    validator: (value: number | null | undefined) =>
        value == null || Number.isSafeInteger(value),
    message: "Quantity must be an integer or null",
};

const AllocationSnapshotSchema = new Schema(
    {
        recordedQuantity: Number,
        locatedQuantity: Number,
        unlocatedQuantity: Number,

        calculatedAt: {
            type: Date,
            default: Date.now,
        },

        calculationComplete: {
            type: Boolean,
            default: false,
        },

        reconciliationAllowed: {
            type: Boolean,
            default: false,
        },

        allocations: [
            {
                documentId: Schema.Types.ObjectId,
                documentNumber: String,
                documentModel: String,
                status: String,
                quantity: Number,
            },
        ],
    },
    { _id: false }
);

const LotAdjustmentSchema = new Schema(
    {
        lotId: Schema.Types.ObjectId,
        lotNumber: String,

        quantityBefore: Number,
        quantityAfter: Number,
        difference: Number,

        reservedBefore: Number,
        reservedAfter: Number,

        unitCost: Number,
        expirationDate: Date,

        movementType: {
            type: String,
            enum: [
                "increase",
                "decrease",
                "newLot",
                "reservationCorrection",
                "counterCorrection",
            ],
        },
    },
    { _id: false }
);

const QuantityAdjustmentSchema = new Schema({
    inventoryField: {
        type: String,
        enum: INVENTORY_FIELDS,
        required: true,
        immutable: true,
    },

    adjustmentType: {
        type: String,
        enum: [
            "physicalCount",
            "allocationReconciliation",
            "historicalDocumentReconciliation",
            "inactiveReconciliation",
        ],
        required: true,
        immutable: true,
    },

    requestedReconciliationQuantity: {
        type: Number,
        default: null,
        validate: nullableNonNegativeInteger,
    },

    approvedReconciliationQuantity: {
        type: Number,
        default: null,
        validate: nullableNonNegativeInteger,
    },

    historicalDocuments: [
        {
            documentId: {
                type: Schema.Types.ObjectId,
                required: true,
            },

            documentNumber: {
                type: String,
                required: true,
            },

            documentModel: {
                type: String,
                enum: [
                    "PreOrder",
                    "LoadRequest",
                ],
                required: true,
            },

            quantity: {
                type: Number,
                required: true,
                validate: nonNegativeInteger,
            },

            previousFlagState: {
                type: String,
                enum: [
                    "missing",
                    "false",
                    "null",
                ],
                required: true,
            },

            approved: {
                type: Boolean,
                default: false,
            },

            processedAt: {
                type: Date,
                default: null,
            },

            affectedProducts: [
                {
                    productId: {
                        type: Schema.Types.ObjectId,
                        ref: "Product",
                    },

                    inventoryId: {
                        type: Schema.Types.ObjectId,
                    },

                    preSavedQuantity: {
                        type: Number,
                        default: 0,
                    },

                    onRouteQuantity: {
                        type: Number,
                        default: 0,
                    },
                },
            ],
        },
    ],

    // Original employee request

    originalQuantity: {
        type: Number,
        required: true,
        validate: nonNegativeInteger,
        immutable: true,
    },

    requestedQuantity: {
        type: Number,
        required: true,
        validate: nonNegativeInteger,
        immutable: true,
    },

    requestedDifference: {
        type: Number,
        required: true,
        validate: integerValidator,
        immutable: true,
    },

    inventorySnapshotAt: {
        type: Date,
        required: true,
        immutable: true,
    },

    requestReason: {
        type: String,
        required: true,
        trim: true,
        immutable: true,
    },

    // Structured evidence for new current-inventory requests.
    // Optional at schema level so existing records remain readable.
    requestReasonCode: {
        type: String,
        enum: ["physicalCount", "damagedProduct", "productExpired"],
        immutable: true,
    },

    requestEvidenceImageUrl: {
        type: String,
        trim: true,
        immutable: true,
    },

    requestExpirationDate: {
        type: String,
        immutable: true,
    },

    // Created only by the inactive reconciliation request service.
    // Immutable source slices and price snapshot; approval is all-or-nothing.
    inactiveReconciliation: {
        type: new Schema({
            unitPrice: Number,
            restoredQuantity: Number,
            chargeAmount: Number,
            sources: [{
                _id: false, reviewId: Schema.Types.ObjectId, expectedResolved: Number,
                reason: String, lotWithdrawalVersion: Number,
                resolutions: [{
                    _id: false, action: String, quantity: Number, notes: String,
                    additionalComments: String, financialDisposition: String,
                    responsibleUser: Schema.Types.ObjectId, responsibleUserName: String,
                    financialNotes: String, financialAmount: Number,
                }],
            }],
        }, { _id: false }),
        immutable: true,
        default: undefined,
    },

    // Original allocation reconciliation

    requestAllocationSnapshot: {
        type: AllocationSnapshotSchema,
        default: null,
        immutable: true,
    },

    // Management authorization

    approvedQuantity: {
        type: Number,
        default: null,
        validate: nullableNonNegativeInteger,
    },

    approvedDifference: {
        type: Number,
        default: null,
        validate: nullableIntegerValidator,
    },

    reviewNotes: {
        type: String,
        trim: true,
        default: "",
    },

    lineStatus: {
        type: String,
        enum: ["pending", "approved", "rejected"],
        default: "pending",
    },

    reviewedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },

    reviewedAt: {
        type: Date,
        default: null,
    },

    // Allocation verification at approval time

    approvalAllocationSnapshot: {
        type: AllocationSnapshotSchema,
        default: null,
    },

    // Actual inventory changes

    inventoryBeforeAdjustment: {
        type: Number,
        default: null,
    },

    inventoryAfterAdjustment: {
        type: Number,
        default: null,
    },

    inventoryConflictAcknowledged: {
        type: Boolean,
        default: false,
    },

    lotAdjustments: {
        type: [LotAdjustmentSchema],
        default: [],
    },

    actualCostImpact: {
        type: Number,
        default: null,
    },

    financialDisposition: {
        type: String,
        enum: [
            "pending",
            "charge",
            "writeOff",
            "other",
            "notApplicable",
        ],
        default: "pending",
    },

    restoredQuantity: { type: Number, default: null },
    payrollAdjustmentIds: [{ type: Schema.Types.ObjectId, ref: "PayrollAdjustment" }],

    financialDispositionNotes: {
        type: String,
        default: "",
    },
});

const InventoryAdjustmentProductSchema = new Schema({
    product: {
        type: Schema.Types.ObjectId,
        ref: "Product",
        required: true,
        immutable: true,
    },

    productInventory: {
        type: Schema.Types.ObjectId,
        refPath: "products.inventoryModel",
        required: true,
        immutable: true,
    },

    inventoryModel: {
        type: String,
        enum: ["ProductInventory", "ForeignInventory"],
        required: true,
        immutable: true,
    },

    productSnapshot: {
        name: String,
        brand: String,
        sku: String,
        upc: String,
        vendorSku: String,
        unitCost: Number,
        weight: Number,
        unit: String,
        caseSize: Number,
    },

    adjustments: {
        type: [QuantityAdjustmentSchema],
        validate: {
            validator: (adjustments: any[]) => {
                if (!adjustments.length) return false;

                const fields = adjustments.map(
                    (item) => item.inventoryField
                );

                return new Set(fields).size === fields.length;
            },
            message:
                "At least one adjustment is required and inventory fields cannot be duplicated",
        },
    },
});

const InventoryAdjustmentHistorySchema = new Schema({
    action: {
        type: String,
        enum: [
            "created",
            "modified",
            "approved",
            "rejected",
            "cancelled",
        ],
        required: true,
    },

    performedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        required: true,
    },

    performedByName: String,

    performedAt: {
        type: Date,
        default: Date.now,
    },

    notes: {
        type: String,
        default: "",
    },

    changes: [
        {
            productId: Schema.Types.ObjectId,
            adjustmentId: Schema.Types.ObjectId,

            inventoryField: {
                type: String,
                enum: INVENTORY_FIELDS,
            },

            field: String,
            previousValue: Schema.Types.Mixed,
            newValue: Schema.Types.Mixed,
        },
    ],
});

const InventoryAdjustmentSchema = new Schema(
    {
        number: {
            type: String,
            required: true,
            unique: true,
        },

        inventoryLocation: {
            type: String,
            enum: [
                "phoenix",
                "yuma",
                "tucson",
                "elPaso",
                "lasVegas",
            ],
            required: true,
            default: "phoenix",
            immutable: true,
        },

        products: {
            type: [InventoryAdjustmentProductSchema],
            validate: {
                validator: (products: any[]) => {
                    if (!products.length) return false;

                    const ids = products.map(
                        (p) => String(p.productInventory)
                    );

                    return new Set(ids).size === ids.length;
                },
                message:
                    "At least one product is required and products cannot be duplicated",
            },
        },

        status: {
            type: String,
            enum: [
                "pending",
                "approved",
                "partiallyApproved",
                "rejected",
                "cancelled",
            ],
            default: "pending",
            index: true,
        },

        requestedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
            immutable: true,
        },

        requestedByName: {
            type: String,
            immutable: true,
        },

        requestedAt: {
            type: Date,
            default: Date.now,
            immutable: true,
        },

        requestNotes: {
            type: String,
            trim: true,
            default: "",
        },

        reviewedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        reviewedAt: {
            type: Date,
            default: null,
        },

        reviewNotes: {
            type: String,
            default: "",
        },

        approvedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        approvedByName: String,

        approvedAt: {
            type: Date,
            default: null,
        },

        rejectedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        rejectedAt: {
            type: Date,
            default: null,
        },

        rejectionReason: {
            type: String,
            default: "",
        },

        cancelledBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        cancelledAt: {
            type: Date,
            default: null,
        },

        cancellationReason: {
            type: String,
            default: "",
        },

        appliedAt: {
            type: Date,
            default: null,
        },

        totalCostImpact: {
            type: Number,
            default: null,
        },

        history: {
            type: [InventoryAdjustmentHistorySchema],
            default: [],
        },
    },
    {
        timestamps: true,
        optimisticConcurrency: true,
    }
);

InventoryAdjustmentSchema.index({
    inventoryLocation: 1,
    status: 1,
    createdAt: -1,
});

InventoryAdjustmentSchema.index({
    requestedBy: 1,
    createdAt: -1,
});

InventoryAdjustmentSchema.index({
    "products.productInventory": 1,
    status: 1,
});

export default models.InventoryAdjustment ||
    model(
        "InventoryAdjustment",
        InventoryAdjustmentSchema
    );