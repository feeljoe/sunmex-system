// models/PayrollAdjustment.ts
import { Schema, model, models } from "mongoose";

const PayrollAdjustmentSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["bonus", "deduction"], required: true },
    amount: { type: Number, required: true },
    reason: { type: String, required: true }, // e.g., "Holiday Bonus", "Performance Metric"
    date: { type: Date, required: true }, // The date the bonus was earned/applied
    processed: { type: Boolean, default: false }, // Included in an immutable payroll run
    targetPeriodStart: { type: String, default: null },
    recurring: { type: Boolean, default: false },
    recurringEndDate: { type: String, default: null },
    stoppedAt: { type: Date, default: null },
    stoppedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    lastAppliedPeriod: { type: String, default: null },
    lastAppliedPayrollRun: { type: Schema.Types.ObjectId, ref: "PayrollRun", default: null },
    applicationCount: { type: Number, default: 0 },
    payrollRun: { type: Schema.Types.ObjectId, ref: "PayrollRun", default: null },
    processedAt: { type: Date, default: null },
    // Removal stops future applications but preserves referenced payroll history.
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    // Initial rollout acknowledgement, not a generated payroll or payment.
    priorPayrollAcknowledgedAt: { type: Date, default: null },
    priorPayrollAcknowledgedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    sourceInventoryAdjustment: { type: Schema.Types.ObjectId, ref: "InventoryAdjustment", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    editHistory: [{
      editedAt: { type: Date, default: Date.now },
      editedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reason: { type: String },
      action: { type: String, enum: ["edit", "endRecurring", "delete"] },
      previousAmount: { type: Number },
      previousReason: String,
      previousUser: {type:Schema.Types.ObjectId,ref:"User"},
      previousType: String,
      previousTargetPeriodStart: String,
      previousRecurring: Boolean,
      previousRecurringEndDate: String,
      previousStoppedAt: Date,
      previousStoppedBy: {type:Schema.Types.ObjectId,ref:"User"}
  }]
  },
  { timestamps: true, versionKey: false }
);

export default models.PayrollAdjustment || model("PayrollAdjustment", PayrollAdjustmentSchema);