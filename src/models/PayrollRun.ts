import { Schema, model, models } from "mongoose";

const Adjustment = new Schema({
  id: {type:String,required:true},
  type: {type:String,enum:["bonus","deduction"],required:true},
  amount: {type:Number,required:true},
  reason: String,
  date: String,
  recurring: {type:Boolean,default:false},
  targetPeriodStart: String,
},{_id:false});
const Employee = new Schema({
  id: {type:String,required:true},
  firstName: String, lastName: String, role: String,
  baseSalary: Number, commission: Number, bonuses: Number, deductions: Number, totalDue: Number,
  adjustmentDetails: [Adjustment],
  status: {type:String,enum:["pending","paid"],default:"pending"},
  paidAt: {type:Date,default:null},
  paidBy: {type:Schema.Types.ObjectId,ref:"User",default:null},
},{_id:false});
const PayrollRunSchema = new Schema({
  start: {type:String,required:true,unique:true,immutable:true},
  end: {type:String,required:true,immutable:true},
  payday: {type:String,required:true,immutable:true},
  frequency: {type:String,enum:["weekly","biweekly"],required:true,immutable:true},
  workdays: {type:[Number],required:true,immutable:true},
  businessDays: {type:Number,required:true,immutable:true},
  totalDue: {type:Number,required:true,immutable:true},
  paidAmount: {type:Number,default:0},
  employeeCount: {type:Number,required:true,immutable:true},
  paidCount: {type:Number,default:0},
  employees: {type:[Employee],required:true},
  status: {type:String,enum:["processed","paid"],default:"processed"},
  processedAt: {type:Date,required:true,immutable:true},
  processedBy: {type:Schema.Types.ObjectId,ref:"User",required:true,immutable:true},
  processedByName: {type:String,required:true,immutable:true},
  paidAt: {type:Date,default:null},
  paidBy: {type:Schema.Types.ObjectId,ref:"User",default:null},
  paidByName: {type:String,default:null},
},{timestamps:true,versionKey:false});
export default models.PayrollRun || model("PayrollRun",PayrollRunSchema);
