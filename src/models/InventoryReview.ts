import mongoose, { Schema, Types } from "mongoose";

const InventoryReviewResolutionSchema = new Schema({
    action: {
        type: String,
        enum: [
            "restoreToCurrent", "confirmedMissing", "inventoryMiscount", "confirmedDamaged", "confirmedExpired",
        ],
        required: true,
    },
    quantity: {
        type: Number,
        required: true,
        min: 1,
        validate: {
            validator: (value: number) => Number.isSafeInteger(value),
            message: "Quantity must be a whole number",
        },
    },
    notes: {
        type: String,
        required: true,
        trim: true,
    },
    additionalComments: { type: String, default: "" },
    payrollAdjustment: { type: Schema.Types.ObjectId, ref: "PayrollAdjustment", default: null },
    lotTreatment: {
        type: String,
        enum: ["unchanged", "deductLots", "restoreLots"],
        default: "unchanged",
    },
    lotAdjustments: [
        {
            lotId: Schema.Types.ObjectId,
            lotNumber: String,
            quantityBefore: Number,
            quantityAfter: Number,
            difference: Number,
            unitCost: Number,
            expirationDate: Date,
        },
    ],
    actualCostImpact: {
        type: Number,
        default: null,
    },
    financialDisposition: {
        type: String,
        enum: ["notApplicable", "charge", "writeOff", "other"],
        default: "notApplicable",
    },
    responsibleUser: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    responsibleUserName: {
        type: String,
        default: "",
    },
    financialAmount: {
        type: Number,
        default: null,
        min:0,
    },
    costBasis: {
        type: String,
        enum: ["lotCost", "productCostEstimate", "productUnitPrice", "notApplicable"],
        default: "notApplicable",
    },
    financialNotes: {
        type: String,
        default: "",
    },
    accountingStatus: {
        type: String,
        enum: ["notRequired", "pending", "processed", "cancelled"],
        default: "notRequired",
    },
    accountingProcessedBy: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
    },
    accountingProcessedAt: {
        type: Date,
        default: null,
    },
    // Per-resolution audit metadata for partial / repeated batches.
    reconciliationBatchId: Schema.Types.ObjectId,
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    resolvedByName: String,
    resolvedAt: Date,

}, {
    _id: true
});

const InventoryReviewSchema = new Schema({
    status: {
        type: String,
        enum: ["pending", "reviewed"],
        default: "pending",
    },
    product: {
        type: Types.ObjectId,
        ref: "Product",
        required: true,
    },
    quantity: {
        type: Number,
        required: true,
    },
    differenceReason: {
        type: String, 
        enum: ["productDamaged", "productExpired", "productNotAvailable"],
        required: true,
    },
    authorizedBy: {
        type: Types.ObjectId, 
        ref: "User",
        default: null,
    },
    generatedBy: {
        type: Types.ObjectId,
        ref: "User",
        required: true,
    },
    resolvedBy: {
        type: Types.ObjectId,
        ref: "User",
    },
    source: {
        type: Types.ObjectId,
        ref: "Preorder",
        required: true,
    },
    createdAt: {
        type: Date,
        default: Date.now,
    },
    resolvedAt: {
        type: Date,
        default: null,
    },
    inventoryLocation: {
        type: String,
        enum: ["phoenix", "tucson", "yuma", "elPaso", "lasVegas"],
        default: "phoenix",
    },
    // Missing marker means historical review: its units remained in lots.
    lotWithdrawalVersion: { type: Number, enum: [1], immutable: true },
    inactiveLotAllocations: [{
        _id: false, lotId: Schema.Types.ObjectId, lotNumber: String, quantity: Number,
        unitCost: Number, expirationDate: Date, receivedAt: Date,
        quantityBefore: Number, quantityAfter: Number, difference: Number,
        reservedBefore: Number, reservedAfter: Number,
    }],
    resolutions: {
        type: [InventoryReviewResolutionSchema],
        default: [],
    },
    resolvedQuantity: {
        type: Number,
        default: 0,
    },
    restoredQuantity: {
        type: Number,
        default: 0,
    },
    confirmedLossQuantity: {
        type: Number,
        default: 0,
    },
    resolvedByName: {
        type: String,
        default: "",
    },
    resolutionNotes: {
        type: String,
        default: "",
    },
    reconciliationBatchId: {
        type: Schema.Types.ObjectId,
        default: null,
    },
    inventoryBeforeResolution: {
        currentInventory: Number,
        inactiveInventory: Number,
    },
    inventoryAfterResolution: {
        currentInventory: Number,
        inactiveInventory: Number,
    },
});

InventoryReviewSchema.index({
    status: 1,
    product: 1,
});
InventoryReviewSchema.index({
    inventoryLocation: 1,
    status: 1,
});
InventoryReviewSchema.index({
    "resolutions.accountingStatus": 1,
});

export default mongoose.models.InventoryReview || mongoose.model("InventoryReview", InventoryReviewSchema);