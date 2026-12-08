import { Schema, models, model } from "mongoose";

const CounterInventoryAdjustmentSchema = new Schema({
    name: {
        type: String,
        required: true,
        unique: true,
    },
    seq: {
        type: Number,
        default: 0,
    },
});

export default models.CounterInventoryAdjustment || model("CounterInventoryAdjustment", CounterInventoryAdjustmentSchema);