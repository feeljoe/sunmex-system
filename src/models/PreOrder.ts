// models/Preorder.ts
import mongoose, { Schema, model, models } from "mongoose";
import { LotAllocationsSchema } from "./LotAllocation";
const PreorderSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    client: { type: Schema.Types.ObjectId, ref: "Client", required: true },
    products: [
      {
        productInventory: { type: Schema.Types.ObjectId, refPath: "products.inventoryModel", required: true },
        inventoryModel: { type: String, enum: ["ProductInventory", "ForeignInventory"], default: "ProductInventory", required: true },
        quantity: { type: Number, required: true },
        pickedQuantity: { type: Number, default: 0 },
        differenceReason: { type: String, enum: ["productDamaged", "productExpired", "productNotAvailable"] },
        authorizedBy: { type: Schema.Types.ObjectId, ref: "User" },
        deliveredQuantity: { type: Number },
        actualCost: { type: Number, default: 0 }, // optional if cost changes
        deviationReason: {
          type: String,
          enum: ["damaged", "missing", "returned"],
        },
        pickedLotAllocations: {
          type: [LotAllocationsSchema],
          default: [],
        },
        lotAllocations: {
          type: [LotAllocationsSchema],
          default: [],
        },
      },
    ],
    type: { type: String, enum: ["charge", "noCharge"], default: "charge" },
    noChargeReason: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    subtotal: { type: Number, default: 0 },
    total: { type: Number, default: 0 },
    status: { type: String, enum: ["pending", "assigned", "ready", "delivered", "cancelled"], default: "pending" },
    createdAt: { type: Date, default: Date.now },
    routeAssigned: { type: Schema.Types.ObjectId, ref: "Route" },
    warehouseAssigned: { type: Schema.Types.ObjectId, ref: "User" },
    position: { type: Number, default: 0 },
    assembledBy: { type: Schema.Types.ObjectId, ref: "User" },
    assembledAt: { type: Date },
    deliveryDate: {
      type: Date,
      index: true,
    },
    deliveredAt: { type: Date, index: true },
    deliveredBy: { type: Schema.Types.ObjectId, ref: "User" },
    deliverySignature: {
      type: String,
    },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: "User" },
    updatedAt: { type: Date },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    cancelReason: { type: String },
    paymentMethod: {
      type: String,
      enum: ["cash", "check", ""],
      default: "",
    },
    payments: [
      {
        type: {
          type: String,
          enum: ["cash", "check", "creditMemo", "discount"],
          required: "true"
        },
        amount: { type: Number, required: true },
        checkNumber: { type: String },
        paidAt: { type: Date, default: null },
        recordedAt: { type: Date, default: Date.now },
        dateUpdatedBy: {
          type: Schema.Types.ObjectId,
          ref: "User",
          default: null,
        },
        dateUpdatedAt: {
          type: Date,
          default: null,
        },
        dateChangeHistory: [
          {
            previousDate: {
              type: Date,
              default: null,
            },
            newDate: {
              type: Date,
              required: true,
            },
            changedBy: {
              type: Schema.Types.ObjectId,
              ref: "User",
              required: true,
            },
            changedAt: {
              type: Date,
              default: Date.now,
            },
          },
        ],
      }
    ],
    paymentStatus: {
      type: String,
      enum: ["pending", "paid"],
      default: "pending"
    },
    paidAt: {
      type: Date,
      default: null,
      index: true,
    },
    paymentDeletedReason: { type: String, default: null },
    quickbooks: {
      synced: { type: Boolean, default: false },
      qbTxnId: { type: String },
      syncedAt: { type: Date },
      error: { type: String },
    },
    lotTrackingVersion: {type:Number,default:0},
    warehouseReturnProcessed: { type: Boolean, default: false },
    cogs: { type: Number, default: 0 },
    location: {
      latitude: { type: Number },
      longitude: { type: Number },
      capturedAt: { type: Date }
    },
    inventoryLocation: {
      type: String,
      enum: ["phoenix", "yuma", "tucson", "elPaso", "lasVegas"],
      default: "phoenix",
    },
  },
  { versionKey: false }
);

export default models.Preorder || model("Preorder", PreorderSchema);
