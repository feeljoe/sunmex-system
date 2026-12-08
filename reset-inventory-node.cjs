// Run with Node.js from your ERP project (not inside mongosh).
// Edit these two settings. Preview is read-only on MongoDB.
const EXPECTED_DATABASE = "test";
const APPLY = false;
const INCLUDE_FOREIGN = true;
// Close pending discrepancy reviews as an administrative baseline reset.
const CLOSE_PENDING_REVIEWS = true;
const COLLECTIONS = { main: "productinventories", foreign: "foreigninventories", preorder: "preorders", credit: "creditmemos", load: "loadrequests", review: "inventoryreviews", product: "products" };

const { MongoClient, BSON } = require('mongodb');
const EJSON = BSON.EJSON;
const print = console.log;
const printjson = console.dir;
async function inventoryReset() {
  if (!process.env.MONGODB_URI) throw Error('MONGODB_URI must be set');
  if (EXPECTED_DATABASE === 'REPLACE_WITH_YOUR_DATABASE_NAME') throw Error('Set EXPECTED_DATABASE first');
  const client = new MongoClient(process.env.MONGODB_URI);
  try {
  await client.connect();
  const nativeDb = client.db();
  // Preserve session on every operation, including allocation reads.
  function wrap(session) {
    const opts = session ? {session} : {};
    return {
      getName: () => nativeDb.databaseName,
      getCollectionNames: async () => (await nativeDb.listCollections({}, {nameOnly:true}).toArray()).map(c=>c.name),
      getCollection: name => {
        const c = nativeDb.collection(name);
        return {
          find: (filter, projection) => c.find(filter, {...opts, ...(projection ? {projection} : {})}),
          findOne: (filter, projection) => c.findOne(filter, {...opts, ...(projection ? {projection} : {})}),
          updateOne: (filter, update) => c.updateOne(filter, update, opts),
          updateMany: (filter, update) => c.updateMany(filter, update, opts),
          countDocuments: filter => c.countDocuments(filter, opts)
        };
      }
    };
  }
  const db = wrap(null);
  const fs = require('fs');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `inventory-reset-${APPLY ? 'apply' : 'preview'}-${stamp}.jsonl`;
  if (EXPECTED_DATABASE === 'REPLACE_WITH_YOUR_DATABASE_NAME' || db.getName() !== EXPECTED_DATABASE) throw Error(`Database guard: connected to ${db.getName()}; set EXPECTED_DATABASE and select that database first.`);
  const names = await db.getCollectionNames();
  const required = Object.entries(COLLECTIONS).filter(([k]) => INCLUDE_FOREIGN || k !== 'foreign');
  for (const [, n] of required) if (!names.includes(n)) throw Error(`Missing collection ${n}. Check COLLECTIONS before continuing.`);
  const locations = ['yuma','tucson','elPaso','lasVegas'];
  const fields = ['currentInventory','preSavedInventory','onRouteInventory','inactiveInventory'];
  const stats = {scanned:0, changedProducts:0, skipped:0, negativeProducts:0, presavedRecovered:0,onRouteRecovered:0,inactiveRecovered:0,reviewsClosed:0};
  function log(o) { fs.appendFileSync(filename, EJSON.stringify(o) + '\n'); }
  function q(v, label) {
    if (typeof v !== 'number' && !['Int32','Long','Double','Decimal128'].includes(v?._bsontype)) throw Error(`${label}: missing or nonnumeric quantity`);
    const n = Number(v.toString());
    if (!Number.isSafeInteger(n) || n < 0) throw Error(`${label}: expected nonnegative whole quantity, got ${v}`);
    return n;
  }
  function add(a,b,label) { return q(a+b,label); }
  function same(a,b) { return a != null && b != null && String(a) === String(b); }
  function locFilter(location) { return location === 'phoenix' ? {$or:[{inventoryLocation:'phoenix'},{inventoryLocation:null}]} : {inventoryLocation:location}; }
  function idQuery(r, location) { return location === 'phoenix' ? {_id:r._id} : {_id:r._id,location}; }
  async function calculate(d, r, location) {
    const before = {};
    for (const f of fields) before[f] = q(r[f] ?? 0, f);
    if (!r.product) throw Error('Inventory has no product reference');
    let pre=0, route=0;
    const sources=[];
    function record(model, doc, p, o) {
      pre=add(pre,p,'total Presaved allocation'); route=add(route,o,'total On Route allocation');
      if(p || o) sources.push({model,id:doc._id,number:doc.number ?? doc.LRNumber,status:doc.status,preSaved:p,onRoute:o,warehouseReturnProcessed:doc.warehouseReturnProcessed ?? null});
    }
    const po = d.getCollection(COLLECTIONS.preorder).find({...locFilter(location),status:{$in:['pending','assigned','ready','delivered']},'products.productInventory':r._id});
    while(await po.hasNext()) {
      const doc=await po.next();
      if(doc.status==='delivered' && doc.warehouseReturnProcessed===true) continue;
      let p=0,o=0;
      for(const l of doc.products) {
        if(!same(l.productInventory,r._id)) continue;
        const expected=location==='phoenix'?'ProductInventory':'ForeignInventory';
        if(l.inventoryModel && l.inventoryModel!==expected) throw Error(`${doc.number}: inventory model mismatch`);
        if(['pending','assigned'].includes(doc.status)) { p=add(p,q(l.quantity,`${doc.number}: ordered`),'PreOrder Presaved'); continue; }
        const picked=q(l.pickedQuantity,`${doc.number}: picked`);
        if(doc.status==='ready') { o=add(o,picked,'PreOrder On Route'); continue; }
        const delivered=q(l.deliveredQuantity==null && picked===0 ? 0 : l.deliveredQuantity,`${doc.number}: delivered`);
        if(delivered>picked) throw Error(`${doc.number}: delivered exceeds picked`);
        o=add(o,picked-delivered,'PreOrder outstanding');
      }
      record('PreOrder',doc,p,o);
    }
    const cm=d.getCollection(COLLECTIONS.credit).find({...locFilter(location),status:'received',warehouseStatus:{$ne:'completed'},'products.product':r.product});
    while(await cm.hasNext()) {
      const doc=await cm.next(); let o=0;
      for(const l of doc.products) if(same(l.product,r.product)) o=add(o,q(l.pickedQuantity,`${doc.number}: Credit Memo picked`),'Credit Memo On Route');
      record('CreditMemo',doc,0,o);
    }
    if(location==='phoenix') {
      const lr=d.getCollection(COLLECTIONS.load).find({status:{$in:['approved','assigned','prepared','delivered']},'products.product':r.product});
      while(await lr.hasNext()) {
        const doc=await lr.next();
        if(doc.status==='delivered' && doc.warehouseReturnProcessed===true) continue;
        let p=0,o=0;
        for(const l of doc.products) {
          if(!same(l.product,r.product)) continue;
          const a=q(l.approvedQuantity,`${doc.LRNumber}: approved`);
          if(['approved','assigned'].includes(doc.status)) {p=add(p,a,'Load Request Presaved');continue;}
          const b=q(l.assembledQuantity,`${doc.LRNumber}: assembled`);
          if(b>a) throw Error(`${doc.LRNumber}: assembled exceeds approved`);
          p=add(p,a-b,'Load Request unassembled');
          if(doc.status==='prepared') {o=add(o,b,'Load Request assembled');continue;}
          const c=q(l.deliveredQuantity,`${doc.LRNumber}: delivered`);
          if(c>b) throw Error(`${doc.LRNumber}: delivered exceeds assembled`);
          o=add(o,b-c,'Load Request outstanding');
        }
        record('LoadRequest',doc,p,o);
      }
    }
    const difference={preSaved:before.preSavedInventory-pre,onRoute:before.onRouteInventory-route};
    const recovered={preSaved:Math.max(0,difference.preSaved),onRoute:Math.max(0,difference.onRoute),inactive:before.inactiveInventory};
    const returned=add(add(recovered.preSaved,recovered.onRoute,'returned reserved'),recovered.inactive,'returned total');
    const after={currentInventory:add(before.currentInventory,returned,'new Current'),preSavedInventory:before.preSavedInventory-recovered.preSaved,onRouteInventory:before.onRouteInventory-recovered.onRoute,inactiveInventory:0};
    const total= v => fields.reduce((sum,f)=>add(sum,v[f],'total inventory'),0);
    if(total(before)!==total(after)) throw Error('Total quantity conservation failed');
    const reviewFilter={...locFilter(location),product:r.product,status:'pending'};
    const reviews=CLOSE_PENDING_REVIEWS ? await d.getCollection(COLLECTIONS.review).find(reviewFilter,{_id:1,quantity:1,differenceReason:1,source:1,generatedBy:1,createdAt:1}).toArray():[];
    for(const review of reviews) q(review.quantity,`InventoryReview ${review._id}`);
    const product=await d.getCollection(COLLECTIONS.product).findOne({_id:r.product},{name:1,sku:1,brand:1});
    return {inventoryId:r._id,productId:r.product,sku:product?.sku,name:product?.name,location,before,located:{preSaved:pre,onRoute:route},difference,recovered,after,returned,reviews,sources,updatedAt:r.updatedAt ?? null};
  }
  async function process(collection, id, location) {
    const session=APPLY?client.startSession():null;
    const d=session?wrap(session):db;
    let plan;
    try {
      if(session) await session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      const r=await d.getCollection(collection).findOne(idQuery({_id:id},location));
      if(!r) throw Error('Inventory disappeared');
      try {plan=await calculate(d,r,location);} catch(e) {
        if(session) await session.abortTransaction();
        stats.skipped++; log({type:'skipped',collection,inventoryId:id,location,error:String(e.message ?? e)}); print(`SKIPPED ${location} ${id}: ${e.message}`); return;
      }
      if(APPLY && (plan.returned || plan.reviews.length)) {
        // Keep the inventory write and review closure atomic for this product.
        const now=new Date();
        log({type:'planned-write',collection,...plan});
        const filter=idQuery(r,location);
        for(const f of fields) filter[f]=Object.prototype.hasOwnProperty.call(r,f)?r[f]:{$exists:false};
        filter.updatedAt=Object.prototype.hasOwnProperty.call(r,'updatedAt')?r.updatedAt:{$exists:false};
        const result=await d.getCollection(collection).updateOne(filter,{$set:{...plan.after,updatedAt:now}});
        if(result.matchedCount!==1) throw Error('Inventory changed during reset');
        if(plan.reviews.length) {
          const res=await d.getCollection(COLLECTIONS.review).updateMany({_id:{$in:plan.reviews.map(x=>x._id)},status:'pending'},[{$set:{status:'reviewed',resolvedQuantity:'$quantity',restoredQuantity:0,confirmedLossQuantity:0,resolvedAt:now,resolvedByName:'System - Inventory Baseline Reset',resolutionNotes:'Administrative baseline reset; inactive counter returned to Current in aggregate. No individual physical loss, lot movement or employee charge verified.',updatedAt:now}}]);
          if(res.modifiedCount!==plan.reviews.length) throw Error('InventoryReview set changed during reset');
        }
      }
      if(session) await session.commitTransaction();
      if(plan.returned || plan.reviews.length) stats.changedProducts++;
      if(plan.difference.preSaved<0 || plan.difference.onRoute<0) stats.negativeProducts++;
      stats.presavedRecovered+=plan.recovered.preSaved;stats.onRouteRecovered+=plan.recovered.onRoute;stats.inactiveRecovered+=plan.recovered.inactive;stats.reviewsClosed+=plan.reviews.length;
      log({type:APPLY?'committed':'preview',collection,...plan});
    } catch(e) {
      if(session) {try{await session.abortTransaction();}catch(_) {}}
      log({type:'failed-or-commit-uncertain',collection,inventoryId:id,location,error:String(e.message??e),plan});
      throw e;
    } finally {if(session) await session.endSession();}
  }
  log({type:'start',database:EXPECTED_DATABASE,apply:APPLY,includeForeign:INCLUDE_FOREIGN,closePendingReviews:CLOSE_PENDING_REVIEWS,createdAt:new Date()});
  for(const collection of [COLLECTIONS.main,...(INCLUDE_FOREIGN?[COLLECTIONS.foreign]:[])]) {
    const cursor=db.getCollection(collection).find({}, {_id:1,location:1});
    while(await cursor.hasNext()) {
      const r=await cursor.next(); stats.scanned++;
      const location=collection===COLLECTIONS.main?'phoenix':r.location;
      if(collection===COLLECTIONS.foreign&&!locations.includes(location)) {stats.skipped++;log({type:'skipped',collection,inventoryId:r._id,location,error:'Unknown foreign warehouse'});continue;}
      await process(collection,r._id,location);
      if(stats.scanned%100===0) print(`Scanned ${stats.scanned} inventory records`);
    }
  }
  const remainingReviews=await db.getCollection(COLLECTIONS.review).countDocuments({status:'pending'});
  const summary={type:'summary',mode:APPLY?'APPLIED':'PREVIEW ONLY',...stats,totalReturned:stats.presavedRecovered+stats.onRouteRecovered+stats.inactiveRecovered,remainingPendingReviews:remainingReviews,report:filename};
  log(summary);printjson(summary);
  } finally { await client.close(); }
}
inventoryReset().catch(e=>{console.error(`RESET STOPPED: ${e.message}`);process.exitCode=1;});
