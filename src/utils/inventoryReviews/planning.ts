import { InventoryAdjustmentError } from "../inventoryAdjustments/validation";
import type { InventoryLocation } from "@/utils/inventoryResolver";

export const reviewActions = {
  productNotAvailable: ["restoreToCurrent", "confirmedMissing"],
  productDamaged: ["restoreToCurrent", "confirmedDamaged"],
  productExpired: ["restoreToCurrent", "confirmedExpired"],
} as const;
export const resolutionLabels: Record<string,string> = {
  restoreToCurrent:"Found / verified sellable",confirmedMissing:"Confirmed missing",
  confirmedDamaged:"Confirmed damaged",confirmedExpired:"Confirmed expired",
};
export type ReviewReason = keyof typeof reviewActions;
export const reviewReasons = Object.keys(reviewActions) as ReviewReason[];
export const phoenixReviewScope = { $or: [{ inventoryLocation: "phoenix" }, { inventoryLocation: { $exists: false } }] };
export const inventoryReviewScope = (location:InventoryLocation) => location==="phoenix" ? phoenixReviewScope : {inventoryLocation:location};
export const remainingReviewExpression = { $subtract: ["$quantity", { $ifNull: ["$resolvedQuantity", 0] }] };

export function wholeReviewQuantity(value:unknown):number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new InventoryAdjustmentError("Invalid whole review quantity",400);
  }
  return value;
}
export function remainingReviewQuantity(review:{quantity:unknown;resolvedQuantity?:unknown}) {
  const quantity=wholeReviewQuantity(review.quantity);
  const resolved=wholeReviewQuantity(review.resolvedQuantity??0);
  if(resolved>quantity)throw new InventoryAdjustmentError("Review resolved quantity exceeds its original quantity; investigate the document",409);
  return quantity-resolved;
}
export function reviewTotals(reviews:any[]) {
  const totals:Record<ReviewReason,number>={productNotAvailable:0,productDamaged:0,productExpired:0};
  for(const review of reviews){
    if(!reviewReasons.includes(review.differenceReason))throw new InventoryAdjustmentError("Unknown pending review reason",409);
    totals[review.differenceReason as ReviewReason]=wholeReviewQuantity(totals[review.differenceReason as ReviewReason]+remainingReviewQuantity(review));
  }
  return totals;
}
export function withdrawnPendingQuantity(reviews:any[]){
  return reviews.filter(r=>r.lotWithdrawalVersion===1).reduce((n,r)=>wholeReviewQuantity(n+remainingReviewQuantity(r)),0);
}
export const optionalComment=(value:unknown)=>{
  if(value==null)return "";
  if(typeof value!=="string"||value.trim().length>1000)throw new InventoryAdjustmentError("Comments must be at most 1000 characters",400);
  return value.trim();
};
export type ResolutionInput={
  action:string;quantity:number;notes:string;additionalComments:string;financialDisposition:string;
  responsibleUser?:string;responsibleUserName?:string;financialNotes:string;financialAmount?:number;
};
export type GroupInput={reason:ReviewReason;resolutions:ResolutionInput[]};
const invalid=(message:string):never=>{throw new InventoryAdjustmentError(message,400);};

// Freeze the actual source-review IDs and starting resolution offsets when
// requesting. Later approvals never silently reassign to newer invoices.
export function planGroupedResolutions(reviews:any[],groups:unknown) {
  const totals=reviewTotals(reviews);
  if(!Array.isArray(groups)||!groups.length||groups.length>reviewReasons.length)return invalid("Select at least one reason group");
  const ordered=[...reviews].sort((a,b)=>new Date(a.createdAt??0).getTime()-new Date(b.createdAt??0).getTime()||String(a._id).localeCompare(String(b._id)));
  const remaining=new Map(ordered.map(r=>[String(r._id),remainingReviewQuantity(r)]));
  const plan=new Map<string,{reviewId:string;expectedResolved:number;reason:ReviewReason;lotWithdrawalVersion?:number;resolutions:ResolutionInput[]}>();
  const reasons=new Set<string>();
  for(const group of groups){
    const reason=group?.reason as ReviewReason;
    if(!reviewReasons.includes(reason)||reasons.has(reason))return invalid("Unknown or duplicate reason group");
    reasons.add(reason);
    if(!Array.isArray(group.resolutions)||!group.resolutions.length||group.resolutions.length>20)return invalid("Select 1–20 resolutions per reason");
    let assigned=0,sourceIndex=0;
    const sources=ordered.filter(r=>r.differenceReason===reason);
    for(const line of group.resolutions){
      if(!line||typeof line!=="object")return invalid("Invalid resolution");
      const quantity=wholeReviewQuantity(line.quantity);
      if(!quantity||!(reviewActions[reason] as readonly string[]).includes(line.action))return invalid("Invalid action or quantity for original reason");
      assigned=wholeReviewQuantity(assigned+quantity);
      if(assigned>totals[reason])return invalid("Resolution exceeds pending quantity for its reason");
      const disposition=line.financialDisposition;
      if(!["notApplicable","charge","writeOff","other"].includes(disposition)||
        (line.action==="restoreToCurrent"&&disposition!=="notApplicable")||
        (["confirmedDamaged","confirmedExpired"].includes(line.action)&&disposition==="notApplicable"))
        return invalid("Invalid accounting disposition");
      if(disposition==="charge"&&(typeof line.responsibleUser!=="string"||!/^[a-f0-9]{24}$/i.test(line.responsibleUser)))return invalid("Select the responsible employee");
      const normalized:ResolutionInput={action:line.action,quantity,notes:resolutionLabels[line.action],
        additionalComments:optionalComment(line.additionalComments),financialDisposition:disposition,
        responsibleUser:disposition==="charge"?line.responsibleUser.toLowerCase():undefined,
        financialNotes:disposition==="notApplicable"?"":optionalComment(line.financialNotes)};
      let unassigned=quantity;
      while(unassigned){
        while(sourceIndex<sources.length&&!remaining.get(String(sources[sourceIndex]._id)))sourceIndex++;
        if(sourceIndex===sources.length)return invalid("Pending quantities no longer match");
        const source=sources[sourceIndex],key=String(source._id),slice=Math.min(unassigned,remaining.get(key)!);
        const row=plan.get(key)??{reviewId:key,expectedResolved:source.resolvedQuantity??0,reason,lotWithdrawalVersion:source.lotWithdrawalVersion,resolutions:[] as ResolutionInput[]};
        row.resolutions.push({...normalized,quantity:slice});plan.set(key,row);
        remaining.set(key,remaining.get(key)!-slice);unassigned-=slice;
      }
    }
  }
  return [...plan.values()];
}
