import assert from "node:assert/strict";
import { validateRequestedAdjustment } from "../src/utils/inventoryAdjustments/validation";
import { buildAutomaticPhysicalPlan, type PhysicalPreview } from "../src/utils/inventoryAdjustments/planPhysicalAdjustment";
import { lotCoverageIssue,reservedCounterCoverageIssue } from "../src/utils/inventoryAdjustments/lotCoverage";
import { REQUESTABLE_INVENTORY_FIELDS } from "../src/types/inventoryAdjustment";
import { preparePhysicalPlan, blankPlan } from "../src/components/modals/PhysicalAdjustmentPlan";
import { applyPhysicalAdjustment } from "../src/utils/inventoryAdjustments/applyPhysicalAdjustment";
import ProductInventory from "../src/models/ProductInventory";
import InventoryReview from "../src/models/InventoryReview";

const a="000000000000000000000001",b="000000000000000000000002";
const snapshotAt="2026-12-30T12:00:00.000Z";
const lot=(lotId:string,currentQty:number,reservedQty:number,expirationDate="2026-12-01")=>({
  lotId,lotNumber:lotId,currentQty,reservedQty,unitCost:2,receivedAt:snapshotAt,expirationDate,
});
const preview:PhysicalPreview={
  inventoryId:a,snapshotAt,currentInventory:10,preSavedInventory:3,onRouteInventory:2,inactiveInventory:0,pendingReviewQuantity:0,
  lots:[lot(a,6,2),lot(b,9,0)],
};
assert.deepEqual([...REQUESTABLE_INVENTORY_FIELDS],["currentInventory","preSavedInventory","onRouteInventory"]);
assert.equal(validateRequestedAdjustment({inventoryField:"currentInventory",originalQuantity:10,requestedQuantity:0}).requestedDifference,-10);
assert.equal(validateRequestedAdjustment({inventoryField:"preSavedInventory",originalQuantity:5,requestedQuantity:0,locatedQuantity:0}).requestedDifference,-5);
assert.throws(()=>validateRequestedAdjustment({inventoryField:"inactiveInventory",originalQuantity:10,requestedQuantity:0}),/Inactive Inventory Reconciliation/);
assert.throws(()=>validateRequestedAdjustment({inventoryField:"currentInventory",originalQuantity:10,requestedQuantity:NaN}),/non-negative/);
assert.throws(()=>validateRequestedAdjustment({inventoryField:"currentInventory",originalQuantity:0,requestedQuantity:0}),/no inventory difference/);
for(const reason of ["physicalCount","damagedProduct","productExpired"]){
  const plan=buildAutomaticPhysicalPlan("currentInventory",-10,preview,reason,"2026-12-01").plan!;
  assert.equal(plan.approvedQuantity,0);
  assert.deepEqual(plan.lots,[{lotId:a,quantity:4},{lotId:b,quantity:6}]); // two on-route units and three presaved units left intact
}
const partial={...preview,lots:[lot(a,7,2),lot(b,3,0)]};
const partPlan=buildAutomaticPhysicalPlan("currentInventory",-10,partial,"physicalCount").plan!;
assert.deepEqual(partPlan.lots,[{lotId:a,quantity:5}]);
assert.equal(buildAutomaticPhysicalPlan("currentInventory",-10,partial,"damagedProduct").plan,null);
assert.equal(buildAutomaticPhysicalPlan("currentInventory",-10,{...preview,lots:[lot(a,5,2)]},"physicalCount").plan?.mode,"counterOnly");
assert.equal(buildAutomaticPhysicalPlan("currentInventory",-10,preview,"productExpired","2026-11-01").plan,null);
assert.equal(buildAutomaticPhysicalPlan("currentInventory",-10,{...preview,inactiveInventory:5},"physicalCount").plan,null);
assert.equal(buildAutomaticPhysicalPlan("inactiveInventory",-1,preview).plan,null);
const draft={...blankPlan(0,"currentInventory"),mode:"lots" as const,quantities:{[a]:"5"},verified:true};
assert.equal(preparePhysicalPlan("currentInventory",10,snapshotAt,partial,draft)?.approvedQuantity,0);
assert.equal(preparePhysicalPlan("currentInventory",10,snapshotAt,preview,{...draft,mode:"counterOnly"}),null);
const coverage={freeBefore:15,freeAfter:15,currentBefore:10,currentAfter:10,presaved:0,inactiveBefore:5,inactiveAfter:0};
assert.match(lotCoverageIssue(coverage)!,/unaccounted/);
assert.equal(lotCoverageIssue({...coverage,freeAfter:10}),null);
assert.equal(lotCoverageIssue({...coverage,freeBefore:10,freeAfter:10}),null);
assert.equal(lotCoverageIssue({...coverage,currentAfter:15}),null);
assert.match(lotCoverageIssue({...coverage,currentAfter:16})!,/Insufficient/);
const counter={lots:[{currentQty:12,onRouteReservedQty:2}],current:10,inactive:0,presavedBefore:5,presavedAfter:0,onRouteBefore:2,onRouteAfter:2};
assert.equal(reservedCounterCoverageIssue(counter),null);
assert.match(reservedCounterCoverageIssue({...counter,onRouteAfter:0})!,/orphaned/);
assert.match(reservedCounterCoverageIssue({...counter,lots:[{currentQty:17,onRouteReservedQty:2}]})!,/unaccounted/);

async function serviceTests(){
  const originalFind=ProductInventory.findOne,originalReview=InventoryReview.find;
  const query=(doc:any)=>({session(){return this;},select(){return this;},lean(){return Promise.resolve(doc);},then(resolve:any,reject:any){return Promise.resolve(doc).then(resolve,reject);}});
  let inventory:any, saved=0;
  const setInventory=(p:PhysicalPreview)=>{
    const lots=p.lots.map(l=>({_id:l.lotId,lotNumber:l.lotNumber,currentQty:l.currentQty,onRouteReservedQty:l.reservedQty,cost:l.unitCost,receivedAt:l.receivedAt,expirationDate:l.expirationDate}));
    inventory={...p,product:b,updatedAt:snapshotAt,lots:Object.assign(lots,{id:(id:string)=>lots.find(l=>l._id===id)}),save:async()=>{saved++;}};
  };
  const run=(reason:string,plan?:unknown,expiry?:string)=>applyPhysicalAdjustment({inventoryId:a,productId:b,inventoryLocation:"phoenix",field:"currentInventory",originalQuantity:10,requestedDifference:-10,requestSnapshotAt:new Date(snapshotAt),requestReasonCode:reason,requestExpirationDate:expiry,plan,adjustmentNumber:"IA-0001",adjustmentId:b,session:{inTransaction:()=>true} as any});
  try {
    (ProductInventory as any).findOne=()=>query(inventory);
    (InventoryReview as any).find=()=>query([]);
    setInventory(preview);
    const full=await run("productExpired",undefined,"2026-12-01");
    assert.equal(full.approvedQuantity,0);
    assert.equal(inventory.currentInventory,0);
    assert.equal(inventory.preSavedInventory,3);
    assert.equal(inventory.onRouteInventory,2);
    assert.equal(inventory.lots[0].currentQty,2);
    assert.equal(inventory.lots[0].onRouteReservedQty,2);
    assert.equal(inventory.lots[1].currentQty,3);
    assert.equal(full.actualCostImpact,-20);
    setInventory(partial);
    const mixed=await run("physicalCount");
    assert.equal(mixed.approvedQuantity,0);
    assert.equal(mixed.lotAdjustments[0].difference,-5);
    assert.equal(mixed.actualCostImpact,-10);
    setInventory(preview);
    await assert.rejects(run("physicalCount",{approvedQuantity:0,snapshotAt,mode:"counterOnly",lots:[],newLot:null}),/unaccounted lot/);
    assert.equal(saved,2);
    setInventory(preview);
    await assert.rejects(run("productExpired",undefined,"2020-01-01"),/expiration date/);
    assert.equal(saved,2);
  }finally{
    (ProductInventory as any).findOne=originalFind;
    (InventoryReview as any).find=originalReview;
  }
}
serviceTests().then(()=>console.log("Zero-count requests, manual/automatic lot plans, reservation checks and physical write service passed")).catch(e=>{console.error(e);process.exitCode=1;});
