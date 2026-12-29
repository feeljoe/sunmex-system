import { Schema, model, models } from "mongoose";

const CompanySettingsSchema = new Schema(
    {
        key: {
            type: String,
            default: "main",
            unique: true,
            immutable: true,
        },
        companyName: {
            type: String,
            default: "",
            trim: true,
        },
        address: {
            street: {
                type: String,
                default: "",
                trim: true,
            },
            street2: {
                type: String,
                default: "",
                trim: true,
            },
            city: {
                type: String,
                default: "",
                trim: true,
            },
            state: {
                type: String,
                default: "",
                trim: true,
            },
            zipCode: {
                type: String,
                default: "",
                trim: true,
            },
            country: {
                type: String,
                default: "USA",
                trim: true,
            },
        },
        geoLocation: {
            latitude: {
              type: Number,
            },
      
            longitude: {
              type: Number,
            },
      
            formattedAddress: {
              type: String,
              default: "",
            },
      
            geocodedAt: {
              type: Date,
            },
      
            geocodeStatus: {
              type: String,
              enum: [
                "pending",
                "success",
                "failed",
                "manual",
              ],
              default: "pending",
            },
          },
        phone: {
            type: String,
            default: "",
        },
        email: {
            type: String,
            default: "",
        },
        website: {
            type: String,
            default: "",
        },
        payrollSchedules: {
            type: [{
                _id: false,
                start: { type: String, required: true },
                firstEnd: { type: String, required: true },
                frequency: { type: String, enum: ["weekly", "biweekly"], required: true },
                workdays: { type: [Number], required: true },
                daysUntilPayday: { type: Number, required: true },
                configuredAt: { type: Date, required: true },
                configuredBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
            }],
            default: [],
        },
        // A shared transaction lock for calendar changes and payroll finalization.
        payrollRevision: { type: Number, default: 0 },
        updatedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
        },
    },
    {
        timestamps: true,
        versionKey: false,
    }
);
export default (models.CompanySettings || model("CompanySettings", CompanySettingsSchema));