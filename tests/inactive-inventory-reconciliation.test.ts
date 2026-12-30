import assert from "node:assert/strict";
import mongoose from "mongoose";
import InventoryReview from "../src/models/InventoryReview";
import ProductInventory from "../src/models/ProductInventory";
import Product from "../src/models/Product";
import User from "../src/models/User";
import InventoryAdjustment from "../src/models/InventoryAdjustment";
import CounterInventoryAdjustment from "../src/models/CounterInventoryAdjustment";
import PayrollAdjustment from "../src/models/PayrollAdjustment";
import CompanySettings from "../src/models/CompanySettings";
import { planGroupedResolutions, remainingReviewQuantity, reviewTotals,withdrawnPendingQuantity } from "../src/utils/inventoryReviews/planning";
import { requestInactiveReconciliation,applyInactiveReconciliation,reviewSnapshot } from "../src/utils/inventoryReviews/service";
import { withdrawInactiveLots,restoreInactiveLots,sliceInactiveLots } from "../src/lib/inventory/inactiveLots";
import { validateInventoryLineSet,normalizeDeliveryCounts } from "../src/lib/inventory/completeLineSet";

const oid=(n:number)=>n.toString(16).padStart(24,"0");
const a=oid(1),b=oid(2),c=oid(3),lotA=oid(4),lotB=oid(5),productId=oid(6),inventoryId=oid(7),employee=oid(8);
const actor={id:oid(9),name:"Manager"};
const snapshotAt=new Date("2026-12-29T00:00:00Z");
const source=(key:string,quantity:number,reason="productNotAvailable",resolvedQuantity=0,day=1,extra:any={})=>({_id:key,quantity,resolvedQuantity,restoredQuantity:resolvedQuantity,confirmedLossQuantity:0,differenceReason:reason,createdAt:new Date(Date.UTC(2026,11,day)),status:"pending",resolutions:[] as any[],...extra});
const row=(quantity:number,overrides:any={})=>({quantity,action:"restoreToCurrent",financialDisposition:"notApplicable",...overrides});
const group=(...resolutions:any[])=>({reason:"productNotAvailable",resolutions});
const open=[source(b,8,"productNotAvailable",0,2),source(a,5,"productNotAvailable",2),source(c,4,"productDamaged")];
assert.deepEqual(reviewTotals(open),{productNotAvailable:11,productDamaged:4,productExpired:0});
assert.equal(remainingReviewQuantity(open[1]),3);
assert.throws(()=>remainingReviewQuantity({quantity:5,resolvedQuantity:6}));
const plan=planGroupedResolutions(open,[group(row(5),row(3,{action:"confirmedMissing",notes:"ignore untrusted reason",additionalComments:"Verified"}))]);
assert.deepEqual(plan.map(p=>[p.reviewId,p.expectedResolved,p.resolutions.map(l=>l.quantity)]),[[a,2,[3]],[b,0,[2,3]]]);
assert.equal(plan[1].resolutions[1].notes,"Confirmed missing");
assert.equal(plan[1].resolutions[1].additionalComments,"Verified");
assert.equal(plan[0].resolutions[0].additionalComments,"");
assert.throws(()=>planGroupedResolutions(open,[group(row(12))]),/exceeds/);
assert.throws(()=>planGroupedResolutions(open,[group(row(1,{action:"inventoryMiscount"}))]),/Invalid action/);
assert.throws(()=>planGroupedResolutions(open,[group(row(1,{action:"confirmedMissing",financialDisposition:"charge"}))]),/employee/);
assert.throws(()=>planGroupedResolutions(open,[group(row(1.5))]),/whole/);
const many=Array.from({length:137},(_,i)=>source(oid(i+100),1));
assert.equal(planGroupedResolutions(many,[group(row(137))]).length,137);
assert.equal(reviewSnapshot(open),reviewSnapshot([...open].reverse()));
assert.notEqual(reviewSnapshot(open),reviewSnapshot(open.map(r=>r._id===a?{...r,lotWithdrawalVersion:1}:r)));
const lots=[{_id:lotA,lotNumber:"A",currentQty:7,onRouteReservedQty:2,cost:2,receivedAt:snapshotAt},
  {_id:lotB,lotNumber:"B",currentQty:10,onRouteReservedQty:0,cost:3,receivedAt:new Date(snapshotAt.getTime()+1000)}];
assert.throws(()=>withdrawInactiveLots(lots,16),/Insufficient/);
assert.deepEqual(lots.map(l=>l.currentQty),[7,10]);
const withdrawn=withdrawInactiveLots(lots,8);
assert.deepEqual(lots.map(l=>[l.currentQty,l.onRouteReservedQty]),[[2,2],[7,0]]);
assert.deepEqual(withdrawn.map(l=>l.quantity),[5,3]);
const slice=sliceInactiveLots(withdrawn,8,3,4);
assert.deepEqual(slice.map(l=>[l.lotId,l.quantity]),[[lotA,2],[lotB,2]]);
restoreInactiveLots(lots,slice,"2026-12-30");
assert.deepEqual(lots.map(l=>[l.currentQty,l.onRouteReservedQty]),[[4,2],[9,0]]);
assert.throws(()=>restoreInactiveLots([],slice,"2026-12-30"),/missing/);
assert.throws(()=>validateInventoryLineSet([{productInventory:a}],[{productInventory:b}],true),new RegExp(b));
assert.throws(()=>validateInventoryLineSet([{productInventory:a}],[{productInventory:a},{productInventory:a}],true),new RegExp(a));
assert.throws(()=>validateInventoryLineSet([{productInventory:a},{productInventory:b}],[{productInventory:a}],true),new RegExp(b));
assert.throws(()=>normalizeDeliveryCounts([{productInventory:a,pickedQuantity:1}],[{productInventory:a,deliveredQuantity:2}]),new RegExp(a));

// Test the actual submission/approval services with mocked MongoDB transactions.
async function serviceTests(){
  const allocation={lotId:lotA,lotNumber:"A",quantity:5,unitCost:2,receivedAt:snapshotAt,expirationDate:null};
  let reviews=[source(a,5,"productNotAvailable",0,1,{lotWithdrawalVersion:1,inactiveLotAllocations:[allocation]}),source(b,10,"productNotAvailable",0,2)];
  let stock:any={_id:inventoryId,product:productId,currentInventory:20,preSavedInventory:5,onRouteInventory:2,inactiveInventory:15,
    updatedAt:snapshotAt,lots:[{_id:lotA,lotNumber:"A",currentQty:37,onRouteReservedQty:2,cost:2,receivedAt:snapshotAt,expirationDate:null}]};
  let requests:any[]=[],deductions:any[]=[],seq=0;
  const q=(v:any)=>({select(){return this;},populate(){return this;},session(){return this;},sort(){return this;},lean(){return Promise.resolve(v);},
    then(ok:any,err:any){return Promise.resolve(v).then(ok,err);}});
  const undo:(()=>void)[]=[];
  const mock=(obj:any,key:string,fn:any)=>{const old=obj[key];obj[key]=fn;undo.push(()=>{obj[key]=old;});};
  const transaction:any={inTransaction:()=>true,async withTransaction(fn:any){
    const before=structuredClone({reviews,stock,requests,deductions,seq});
    try{return await fn();}catch(e){({reviews,stock,requests,deductions,seq}=before);throw e;}
  },async endSession(){}};
  try{
    mock(mongoose,"startSession",async()=>transaction);
    mock(InventoryReview,"find",()=>q(reviews.filter(r=>r.status==="pending")));
    mock(InventoryReview,"updateOne",async(filter:any,update:any)=>{
      const r=reviews.find(r=>r._id===String(filter._id)&&r.status==="pending");if(!r)return {modifiedCount:0};
      r.resolutions.push(...update.$push.resolutions.$each);Object.assign(r,update.$set);return {modifiedCount:1};
    });
    mock(ProductInventory,"findOne",()=>{const inv=structuredClone(stock);return q({...inv,async save(){stock={...inv,currentInventory:this.currentInventory,inactiveInventory:this.inactiveInventory,lots:this.lots,updatedAt:new Date(stock.updatedAt.getTime()+1)};}});});
    mock(ProductInventory,"updateOne",async()=>({matchedCount:1}));
    mock(Product,"findById",()=>q({name:"Product",sku:"SKU-1",unitPrice:4.5,unitCost:2,brand:{name:"Brand"}}));
    mock(User,"find",()=>q([{_id:employee,firstName:"Employee",lastName:"One"}]));
    mock(InventoryAdjustment,"findOne",()=>q(requests.find(r=>r.status==="pending")??null));
    mock(CounterInventoryAdjustment,"findOneAndUpdate",async()=>({seq:++seq}));
    mock(InventoryAdjustment,"create",async(items:any[])=>{
      const data={...items[0],_id:oid(1000+seq)};
      const document=new InventoryAdjustment(data);
      assert.equal(document.validateSync(),undefined);
      requests.push(data);return [data];
    });
    mock(CompanySettings,"findOneAndUpdate",()=>q({key:"main"}));
    mock(PayrollAdjustment,"create",async(items:any[])=>{const data={...items[0],_id:oid(2000+deductions.length)};deductions.push(data);return [data];});
    const body=(groups:any[])=>({verified:true,groups,expectedUnitPrice:4.5,snapshotAt:stock.updatedAt.toISOString(),reviewSnapshot:reviewSnapshot(reviews.filter(r=>r.status==="pending"))});
    const first=body([group(row(3),row(4,{action:"confirmedMissing",financialDisposition:"charge",responsibleUser:employee}))]);
    await assert.rejects(requestInactiveReconciliation(productId,{...first,expectedUnitPrice:3},actor),/price changed/);
    const before=JSON.stringify({stock,reviews,deductions});
    const receipt=await requestInactiveReconciliation(productId,first,actor);
    assert.equal(receipt.status,"pending");assert.equal(JSON.stringify({stock,reviews,deductions}),before);
    assert.equal(requests[0].products[0].adjustments[0].inactiveReconciliation.chargeAmount,18);
    await assert.rejects(requestInactiveReconciliation(productId,first,actor),/already pending/);
    const approve=async(chargeAuthorized:boolean)=>transaction.withTransaction(async()=>{
      const doc=requests.find(r=>r.status==="pending"),product=doc.products[0],line=product.adjustments[0];
      const result=await applyInactiveReconciliation({doc,product,line,location:"phoenix",actor,session:transaction,chargeAuthorized});
      doc.status="approved";return result;
    });
    await assert.rejects(approve(false),/authorized/);
    assert.equal(JSON.stringify({stock,reviews,deductions}),before);
    const applied=await approve(true);
    assert.equal(applied.approvedDifference,-7);assert.equal(applied.restoredQuantity,3);
    assert.equal(stock.inactiveInventory,8);assert.equal(stock.currentInventory,23);
    assert.equal(stock.lots[0].currentQty,38);assert.equal(stock.lots[0].onRouteReservedQty,2);
    assert.equal(deductions.length,1);assert.equal(deductions[0].amount,18);assert.equal(deductions[0].user,employee);
    assert.equal(deductions[0].recurring,false);assert.equal(deductions[0].targetPeriodStart,null);
    assert.equal(reviews[0].status,"reviewed");assert.equal(reviews[0].resolutions[1].lotTreatment,"unchanged");
    assert.equal(reviews[0].resolutions[1].notes,"Confirmed missing");
    assert.equal(reviews[1].resolutions[0].lotTreatment,"deductLots");
    assert.equal(reviews[1].resolvedQuantity,2);assert.equal(withdrawnPendingQuantity(reviews.filter(r=>r.status==="pending")),0);
    // Legacy restore: quantity already in lots, do not add it again.
    await requestInactiveReconciliation(productId,body([group(row(8))]),actor);
    await approve(false);
    assert.equal(stock.currentInventory,31);assert.equal(stock.inactiveInventory,0);
    assert.equal(stock.lots[0].currentQty,38);assert.equal(deductions.length,1);
    assert.equal(reviews[1].status,"reviewed");
    // New tracked restore from a missing lot must roll back both review and
    // any proposed deduction generated earlier in the same transaction.
    stock.inactiveInventory=3;
    reviews.push(source(c,3,"productNotAvailable",0,5,{lotWithdrawalVersion:1,inactiveLotAllocations:[{...allocation,quantity:3,lotId:lotB,lotNumber:"B"}]}));
    await requestInactiveReconciliation(productId,body([group(row(1,{action:"confirmedMissing",financialDisposition:"charge",responsibleUser:employee}),row(2))]),actor);
    const beforeFailure=JSON.stringify({stock,reviews,deductions});
    await assert.rejects(approve(true),/Original inactive lot.*missing/);
    assert.equal(JSON.stringify({stock,reviews,deductions}),beforeFailure);
  }finally{undo.reverse().forEach(fn=>fn());}
}
serviceTests().then(()=>console.log("Inactive withdrawal, restoration, grouped request, legacy protection, payroll charge, duplicate-line diagnostics and transactional rollback tests passed")).catch(e=>{console.error(e);process.exitCode=1;});
