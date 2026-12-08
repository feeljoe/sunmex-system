import { Schema, models, model } from "mongoose";
const schema = new Schema({
  product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  inventoryId: { type: Schema.Types.ObjectId, required: true },
  inventoryLocation: { type: String, enum: ["phoenix"], required: true },
  mode: { type: String, enum: ["closeHistoricalReviews", "removeUnassignedInactive"], required: true },
  pendingBefore: Number, pendingAfter: Number, inactiveBefore: Number, inactiveAfter: Number,
  currentInventory: Number, counterReduction: Number, historicalQuantity: Number,
  reviews: [{ reviewId: Schema.Types.ObjectId, source: Schema.Types.ObjectId, quantity: Number, differenceReason: String, generatedBy: Schema.Types.ObjectId }],
  notes: { type: String, required: true },
  authorizedBy: { type: Schema.Types.ObjectId, ref: "User", required: true }, authorizedByName: String,
}, { timestamps: true });
schema.index({ product: 1, createdAt: -1 });
export default models.InactiveLegacyReconciliation || model("InactiveLegacyReconciliation", schema);
