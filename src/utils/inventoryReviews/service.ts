import mongoose from "mongoose";
import InventoryReview from "@/models/InventoryReview";
import ProductInventory from "@/models/ProductInventory";
import Product from "@/models/Product";
import User from "@/models/User";
import "@/models/Brand";
import PreOrder from "@/models/PreOrder";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
export const scope = { $or: [{ inventoryLocation: "phoenix" }, { inventoryLocation: { $exists: false } }] };
export function fail(message: string, status = 409): never { throw new InventoryAdjustmentError(message, status); }
export function id(value: unknown): string { if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) throw new InventoryAdjustmentError("Invalid ID",400); return value.toLowerCase(); }
function qty(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new InventoryAdjustmentError("Invalid whole quantity",400); return value; }
function note(value: unknown): string { if(typeof value !== "string" || !value.trim() || value.trim().length > 1000) throw new InventoryAdjustmentError("A reason of 1–1000 characters is required",400); return value.trim(); }
const actions: Record<string,string[]> = { productNotAvailable: ["restoreToCurrent","confirmedMissing","inventoryMiscount"], productDamaged: ["restoreToCurrent","confirmedDamaged"], productExpired: ["restoreToCurrent","confirmedExpired"] };
export async function detail(productId: string) {
 const product = await Product.findById(productId).select("name sku upc unitCost brand").populate("brand","name").lean();
 const inventory: any = await ProductInventory.findOne({product:productId}).lean();
 if(!product || !inventory) throw new InventoryAdjustmentError("Product or Phoenix inventory not found",404);
 const reviews = await InventoryReview.find({...scope,product:productId,status:"pending"}).populate("generatedBy","firstName lastName").populate("authorizedBy","firstName lastName").populate({path:"source",model:PreOrder,select:"number"}).sort({createdAt:1,_id:1}).lean();
 const users = await User.find({}).select("firstName lastName userRole location").sort({firstName:1,lastName:1}).lean();
 return {product, inventory:{currentInventory:inventory.currentInventory,inactiveInventory:inventory.inactiveInventory,snapshotAt:inventory.updatedAt,lots:(inventory.lots??[]).map((l:any)=>({_id:l._id,lotNumber:l.lotNumber,currentQty:l.currentQty,onRouteReservedQty:l.onRouteReservedQty??0,cost:l.cost,expirationDate:l.expirationDate}))},reviews,users};
}
export async function resolve(productId:string, body:any, actor:{id:unknown;name:string}) {
 if(process.env.NODE_ENV!=="development") fail("Resolution writes are currently development-only",403);
 if(body?.verified!==true || !Array.isArray(body.reviews) || !body.reviews.length || body.reviews.length>100) fail("Select and verify 1–100 reviews",400);
 const session=await mongoose.startSession();
 const batch=new mongoose.Types.ObjectId();
 try { await session.withTransaction(async()=>{
 const inv:any=await ProductInventory.findOne({product:productId}).session(session);
 if(!inv) fail("Inventory not found",404);
 if(typeof body.snapshotAt!=="string" || new Date(body.snapshotAt).getTime()!==new Date(inv.updatedAt).getTime()) fail("Inventory changed; refresh and verify again");
 const all:any[]=await InventoryReview.find({...scope,product:productId,status:"pending"}).session(session);
 const pending=all.reduce((s,r)=>qty(s+qty(r.quantity)),0);
 const originalInactive=qty(inv.inactiveInventory), originalCurrent=qty(inv.currentInventory);
 if(originalInactive<pending) fail("Inactive balance is below pending review quantities; investigate before resolving");
 const product:any=await Product.findById(productId).select("unitCost").session(session).lean();
 if(!product) fail("Product not found",404);
 const seen=new Set<string>();
 for(const input of body.reviews){
 const reviewId=id(input.reviewId); if(seen.has(reviewId)) fail("Duplicate review",400); seen.add(reviewId);
 const review=all.find(r=>String(r._id)===reviewId); if(!review) fail("Review is no longer pending");
 if(!Array.isArray(input.resolutions)||!input.resolutions.length||input.resolutions.length>20) fail("Invalid resolutions",400);
 let restored=0, resolved=0; const resolutions:any[]=[];
 const before={currentInventory:inv.currentInventory,inactiveInventory:inv.inactiveInventory};
 for(const line of input.resolutions){
 const q=qty(line.quantity); if(!q || !actions[review.differenceReason]?.includes(line.action)) fail("Invalid action or quantity",400);
 resolved=qty(resolved+q); const restore=line.action==="restoreToCurrent";
 if(restore) restored=qty(restored+q);
 const notes=note(line.notes); const treatment=line.lotTreatment;
 if(!["unchanged","deductLots"].includes(treatment)|| (restore && treatment!=="unchanged")) fail("Invalid lot treatment",400);
 const disposition=line.financialDisposition;
 if(!["notApplicable","charge","writeOff","other"].includes(disposition)||(restore&&disposition!=="notApplicable")) fail("Invalid financial disposition",400);
 if(["confirmedDamaged","confirmedExpired"].includes(line.action)&&disposition==="notApplicable") fail("Damaged or expired losses require an accounting decision",400);
 let responsible:any=null; if(disposition==="charge"){ responsible=await User.findById(id(line.responsibleUser)).select("firstName lastName").session(session).lean(); if(!responsible) fail("Responsible employee not found",400); }
 const lotAdjustments:any[]=[]; let cost=0;
 if(treatment==="deductLots"){
 if(!Array.isArray(line.lots)||!line.lots.length) fail("Select affected lots",400);
 let allocated=0; const lotIds=new Set<string>();
 for(const entry of line.lots){ const lotId=id(entry.lotId); if(lotIds.has(lotId)) fail("Duplicate lot",400); lotIds.add(lotId); const n=qty(entry.quantity); if(!n) fail("Invalid lot quantity",400); const lot=inv.lots.id(lotId); if(!lot) fail("Lot not found"); const old=qty(lot.currentQty), reserved=qty(lot.onRouteReservedQty??0); if(old-n<reserved) fail("Lot deduction would consume reserved stock"); if(!Number.isFinite(lot.cost)||lot.cost<0) fail("Invalid lot cost"); allocated=qty(allocated+n); cost+=n*lot.cost; lot.currentQty=old-n; lot.hasMovement=true; lot.lastMovementAt=new Date(); lotAdjustments.push({lotId:lot._id,lotNumber:lot.lotNumber,quantityBefore:old,quantityAfter:old-n,difference:-n,unitCost:lot.cost,expirationDate:lot.expirationDate}); }
 if(allocated!==q) fail("Lot quantities must equal the resolved loss",400);
 }
 const accounting=disposition!=="notApplicable"; let financialAmount:number|null=null; let costBasis="notApplicable";
 if(accounting){ if(treatment==="deductLots"){financialAmount=cost;costBasis="lotCost";}else{ if(typeof product.unitCost!=="number"||!Number.isFinite(product.unitCost)||product.unitCost<0) fail("Product cost unavailable"); financialAmount=q*product.unitCost;costBasis="productCostEstimate";} if(!Number.isFinite(financialAmount)) fail("Invalid financial amount"); financialAmount=Math.round(financialAmount*100)/100; }
 resolutions.push({action:line.action,quantity:q,notes,lotTreatment:treatment,lotAdjustments,actualCostImpact:treatment==="deductLots"?-Math.round(cost*100)/100:null,financialDisposition:disposition,responsibleUser:responsible?._id??null,responsibleUserName:responsible?`${responsible.firstName} ${responsible.lastName}`:"",financialAmount,costBasis,financialNotes:accounting?note(line.financialNotes):"",accountingStatus:accounting?"pending":"notRequired"});
 }
 if(resolved!==qty(review.quantity)) fail("Resolve every unit in each selected review",400);
 inv.inactiveInventory=qty(inv.inactiveInventory-resolved); inv.currentInventory=qty(inv.currentInventory+restored);
 const updated=await InventoryReview.updateOne({_id:review._id,status:"pending",...scope},{$set:{inventoryLocation:"phoenix",status:"reviewed",resolutions,resolvedQuantity:resolved,restoredQuantity:restored,confirmedLossQuantity:resolved-restored,resolvedBy:actor.id,resolvedByName:actor.name,resolvedAt:new Date(),reconciliationBatchId:batch,inventoryBeforeResolution:before,inventoryAfterResolution:{currentInventory:inv.currentInventory,inactiveInventory:inv.inactiveInventory}}},{session,runValidators:true,strict:"throw"});
 if(updated.modifiedCount!==1) fail("Review already resolved");
 }
 // Conservative coverage: pending preorder reservations may not yet have lot allocations.
 if(inv.currentInventory>originalCurrent || inv.isModified("lots")){
 const free=(inv.lots??[]).reduce((s:number,l:any)=>{const q=qty(l.currentQty),r=qty(l.onRouteReservedQty??0);if(r>q) fail("Invalid lot reservations");return qty(s+q-r);},0);
 if(free<qty(inv.currentInventory+qty(inv.preSavedInventory))) fail("Insufficient unreserved lot coverage for current and presaved inventory; investigate lots before resolving");
 }
 await inv.save({session});
 }); return {success:true,batchId:String(batch)}; } finally {await session.endSession();}
}
