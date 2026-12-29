// /models/User.ts
import mongoose, { Schema, Document, Types } from "mongoose";
import type { Persona } from "@/lib/avatar/persona";

export interface IUser extends Document {
  firstName: string;
  lastName: string;
  userRole: "admin" | "vendor" | "driver" | "warehouse" | "onRoute" | "owner";
  username: string;
  email: string;
  phoneNumber: string;
  password: string;
  salary: Number;
  payrollEnabled: boolean;
  isActive: boolean;
  authVersion: number;
  accessUpdatedAt?: Date;
  accessUpdatedBy?: Types.ObjectId;
  location: String;
  avatar?: Types.ObjectId | null;
  avatarMode?: "catalog" | "personal";
  personalAvatar?: Persona | null;
}

const UserSchema = new Schema<IUser>({
  firstName: { type: String, required: true },
  lastName: { type: String, required: true },
  userRole: { type: String, 
    enum: ["admin", "vendor", "driver", "warehouse", "onRoute", "owner"],
    required: true
  },
  username: { type: String, required: true, unique: true },
  email: {type: String},
  phoneNumber: {type: String},
  password: { type: String, required: true },
  salary: {type: Number, default: 0},
  // Missing fields on legacy accounts retain existing behavior.
  payrollEnabled: {type:Boolean, default:true},
  isActive: {type:Boolean, default:true},
  authVersion: {type:Number, default:0, min:0},
  accessUpdatedAt: {type:Date},
  accessUpdatedBy: {type:Schema.Types.ObjectId,ref:"User"},
  location: {type: String, 
    enum: ["phoenix", "yuma", "tucson", "elPaso", "lasVegas"], 
    default: "phoenix"
  },
   avatarMode: {type:String, enum:["catalog","personal"], default:"catalog"},
   personalAvatar: {type:Schema.Types.Mixed, default:null},
   avatar: {
    type: Schema.Types.ObjectId,
    ref: "Avatar",
    default: null,
   },
}, 
{ timestamps: true }
);

export default mongoose.models.User || mongoose.model<IUser>("User", UserSchema);
