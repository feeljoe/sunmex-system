import assert from "node:assert/strict";
import {allocateLotsForPicking} from "../src/lib/inventory/allocateLots";
import {reserveLoadRequestLots} from "../src/lib/inventory/reserveLoadRequestLots";
import {validateInventoryLineSet,normalizeDeliveryCounts} from "../src/lib/inventory/completeLineSet";
import {closePreorderLots} from "../src/lib/inventory/preorderLotMovement";
import {pickedByProduct,creditMemoUsesWarehouse,strictLocation} from "../src/lib/inventory/creditMemoMovement";

const a="000000000000000000000001",b="000000000000000000000002";
const lot=(id:string,currentQty:number,onRouteReservedQty:number)=>({_id:id,lotNumber:id,cost:2,currentQty,onRouteReservedQty,receivedAt:new Date(id===a?0:1)});
const make=(x:any[])=>({lots:Object.assign(x,{id:(id:string)=>x.find(l=>l._id===id)})});
const allocation=(lotId:string,quantity:number)=>({lotId,quantity,inventoryLocation:"phoenix"});
const line=(picks:any[],sales:any[]=[])=>({pickedLotAllocations:picks,lotAllocations:sales});

const fifo=[lot(b,10,0),lot(a,4,1)];
const picked=allocateLotsForPicking(fifo,8,"phoenix");
assert.deepEqual(picked.allocations.map(x=>[x.lotId,x.quantity]),[[a,3],[b,5]]);
assert.equal(fifo[1].onRouteReservedQty,4);
assert.equal(fifo[0].onRouteReservedQty,5);
const insufficient=[lot(a,1,0),lot(b,2,0)];
assert.equal(allocateLotsForPicking(insufficient,4,"phoenix").remaining,1);
assert.deepEqual(insufficient.map(x=>x.onRouteReservedQty),[0,0]);
assert.throws(()=>allocateLotsForPicking(insufficient,1.5,"phoenix"));
const lr=make([lot(a,4,1),lot(b,10,0)]);
assert.deepEqual(reserveLoadRequestLots(lr,8).map(x=>[x.lotId,x.quantity]),[[a,3],[b,5]]);
assert.throws(()=>reserveLoadRequestLots(lr,99));
assert.deepEqual(lr.lots.map(x=>x.onRouteReservedQty),[4,5]);

const stored=[{productInventory:a},{productInventory:b}];
validateInventoryLineSet(stored,[stored[1]],false);
validateInventoryLineSet(stored,[stored[1],stored[0]],true);
assert.throws(()=>validateInventoryLineSet(stored,[stored[0]],true));
assert.throws(()=>validateInventoryLineSet(stored,[stored[0],stored[0]],true));
assert.throws(()=>validateInventoryLineSet(stored,[{productInventory:"other"}],false));

const inv=make([lot(a,10,4)]);
closePreorderLots({inventory:inv,line:line([allocation(a,6)],[allocation(a,2)]),location:"phoenix",picked:6,delivered:2,settled:false,restored:3,tracked:true});
assert.deepEqual([inv.lots[0].currentQty,inv.lots[0].onRouteReservedQty],[9,0]);
const settled=make([lot(a,5,1)]);
closePreorderLots({inventory:settled,line:line([allocation(a,6)],[allocation(a,2)]),location:"phoenix",picked:6,delivered:2,settled:true,restored:0,cancelDelivered:true,tracked:true});
assert.deepEqual([settled.lots[0].currentQty,settled.lots[0].onRouteReservedQty],[7,1]);
const multi=make([lot(a,8,3),lot(b,8,2)]);
assert.throws(()=>closePreorderLots({inventory:multi,line:line([allocation(a,3),allocation(b,2)]),location:"phoenix",picked:5,delivered:0,settled:false,restored:2,tracked:true}),/multiple lots/);
assert.deepEqual(multi.lots.map(x=>x.onRouteReservedQty),[3,2]);
closePreorderLots({inventory:multi,line:line([allocation(a,3),allocation(b,2)]),location:"phoenix",picked:5,delivered:0,settled:false,restored:5,tracked:true});
assert.deepEqual(multi.lots.map(x=>x.onRouteReservedQty),[0,0]);
assert.deepEqual(multi.lots.map(x=>x.currentQty),[8,8]);
assert.throws(()=>closePreorderLots({inventory:multi,line:line([]),location:"phoenix",picked:1,delivered:0,settled:false,restored:1,tracked:true}),/Missing/);
assert.deepEqual([...pickedByProduct([{product:a,pickedQuantity:2},{product:a,pickedQuantity:3}])],[[a,5]]);
assert.throws(()=>pickedByProduct([{product:a,pickedQuantity:2.5}]));
assert.equal(creditMemoUsesWarehouse({inventoryMovementScope:"route"}),false);
assert.equal(creditMemoUsesWarehouse({directSale:a}),false);
assert.equal(creditMemoUsesWarehouse({inventoryMovementScope:"warehouse"}),true);
assert.throws(()=>strictLocation("unknown"));
assert.equal(strictLocation("tucson"),"tucson");
console.log("Inventory movement assertions passed");

// Delivery intentionally supports old clients that omit unpicked/undelivered
// lines, while assembly still requires the entire set.
const deliveryLines=[{productInventory:a,pickedQuantity:10},{productInventory:b,pickedQuantity:5}];
const delivery=normalizeDeliveryCounts(deliveryLines,[{productInventory:a,deliveredQuantity:8,deviationReason:"returned"}]);
assert.deepEqual(delivery.map(x=>[x.deliveredQuantity,x.deviationReason,x.picked-x.deliveredQuantity]),[[8,"returned",2],[0,"missing",5]]);
const zeroPick=normalizeDeliveryCounts([{productInventory:a,pickedQuantity:0},{productInventory:b,pickedQuantity:5}],[{productInventory:b,deliveredQuantity:5}]);
assert.deepEqual(zeroPick.map(x=>[x.deliveredQuantity,x.deviationReason]),[[0,null],[5,null]]);
assert.throws(()=>normalizeDeliveryCounts(deliveryLines,[]),/completely undelivered/);
assert.throws(()=>normalizeDeliveryCounts(deliveryLines,[{productInventory:a,deliveredQuantity:11}]),/exceed/);
assert.throws(()=>normalizeDeliveryCounts(deliveryLines,[{productInventory:a,deliveredQuantity:3}]),/deviation reason/);
assert.throws(()=>normalizeDeliveryCounts(deliveryLines,[{productInventory:a,deliveredQuantity:10},{productInventory:a,deliveredQuantity:10}]),/Duplicate/);
assert.throws(()=>normalizeDeliveryCounts(deliveryLines,[{productInventory:"unknown",deliveredQuantity:1}]),/unknown/);
assert.equal(normalizeDeliveryCounts(deliveryLines,[{productInventory:a,deliveredQuantity:0,deviationReason:"returned"},{productInventory:b,deliveredQuantity:0,deviationReason:"missing"}]).length,2);
console.log("Delivery subset compatibility assertions passed");
