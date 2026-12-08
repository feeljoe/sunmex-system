// Run with Node.js from your ERP project (not inside mongosh).
// Edit these two settings. Preview is read-only on MongoDB.
const EXPECTED_DATABASE = "test";
const APPLY = false;
const ROUNDING_TOLERANCE = 0.000001;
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
  const stats = {scanned:0, zeroSkipped:0, roundedProducts:0, roundedFields:0, changedProducts:0, skipped:0, negativeProducts:0, presavedRecovered:0,onRouteRecovered:0,inactiveRecovered:0,reviewsClosed:0};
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
    const rounding = [];
    for (const f of fields) {
      const raw = r[f] ?? 0;
      if (typeof raw !== 'number' && !['Int32','Long','Double','Decimal128'].includes(raw?._bsontype)) throw Error(`${f}: nonnumeric quantity`);
      const n = Number(raw.toString());
      const rounded = Math.round(n);
      if (!Number.isSafeInteger(rounded) || rounded < 0 || Math.abs(n-rounded)>ROUNDING_TOLERANCE) throw Error(`${f}: invalid quantity ${raw}`);
      before[f] = rounded === 0 ? 0 : rounded;
      if (n !== before[f]) rounding.push({field:f, original:raw, normalized:before[f]});
    }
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
    return {inventoryId:r._id,productId:r.product,sku:product?.sku,name:product?.name,location,before,rounding,located:{preSaved:pre,onRoute:route},difference,recovered,after,returned,reviews,sources,updatedAt:r.updatedAt ?? null};
  }
  async function process(collection, id, location, cachedRecord, cachedDb) {
    const session=APPLY?client.startSession():null;
    const d=session?wrap(session):db;
    let plan;
    try {
      if(session) await session.startTransaction({readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
      const r=session?await d.getCollection(collection).findOne(idQuery({_id:id},location)):cachedRecord;
      if(!r) throw Error('Inventory disappeared');
      try {plan=await calculate(session?d:cachedDb,r,location);} catch(e) {
        if(session) await session.abortTransaction();
        stats.skipped++; log({type:'skipped',collection,inventoryId:id,location,error:String(e.message ?? e)}); print(`SKIPPED ${location} ${id}: ${e.message}`); return;
      }
      if(APPLY && (plan.returned || plan.reviews.length || plan.rounding.length)) {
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
      if(plan.returned || plan.reviews.length || plan.rounding.length) stats.changedProducts++;
      if(plan.rounding.length) {stats.roundedProducts++;stats.roundedFields+=plan.rounding.length;}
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
  // Bulk-read the exact document scope used by calculate, then index by location and inventory/product ID.
  const maps = new Map();
  const key=(loc,id)=>`${loc}:${String(id)}`;
  const docLocation=doc=>doc.inventoryLocation==null?'phoenix':doc.inventoryLocation;
  const validLocations=INCLUDE_FOREIGN?['phoenix',...locations]:['phoenix'];
  function index(name,k,doc) {
    if(!maps.has(name)) maps.set(name,new Map());
    const m=maps.get(name); if(!m.has(k)) m.set(k,[]); m.get(k).push(doc);
  }
  function get(name,k) {return maps.get(name)?.get(k)??[];}
  const specs=[
    [COLLECTIONS.preorder, {status:{$in:['pending','assigned','ready','delivered']},$nor:[{status:'delivered',warehouseReturnProcessed:true}]}, 'productInventory'],
    [COLLECTIONS.credit, {status:'received',warehouseStatus:{$ne:'completed'}}, 'product'],
    [COLLECTIONS.load, {status:{$in:['approved','assigned','prepared','delivered']},$nor:[{status:'delivered',warehouseReturnProcessed:true}]}, 'product'],
  ];
  for(const [name,filter,ref] of specs) {
    print(`Loading ${name}...`);
    let count=0;
    for await(const doc of nativeDb.collection(name).find(filter,{projection:{number:1,LRNumber:1,status:1,warehouseReturnProcessed:1,inventoryLocation:1,products:1}})) {
      const loc=name===COLLECTIONS.load?'phoenix':docLocation(doc);
      if(!validLocations.includes(loc)) continue;
      for(const id of new Set((doc.products??[]).map(l=>l[ref]).filter(x=>x!=null).map(String))) index(name,key(loc,id),doc);
      count++;
    }
    print(`Loaded ${count} ${name}`);
  }
  if(CLOSE_PENDING_REVIEWS) {
    print('Loading pending inventory reviews...');
    for await(const doc of nativeDb.collection(COLLECTIONS.review).find({status:'pending'},{projection:{quantity:1,differenceReason:1,source:1,generatedBy:1,createdAt:1,product:1,inventoryLocation:1}})) index(COLLECTIONS.review,key(docLocation(doc),doc.product),doc);
  }
  print('Loading product information...');
  const products=new Map();
  for await(const p of nativeDb.collection(COLLECTIONS.product).find({},{projection:{name:1,sku:1,brand:1}})) products.set(String(p._id),p);
  function cachedFor(r,loc) {
    return {getCollection(name) {
      const docs=get(name,key(loc,name===COLLECTIONS.preorder?r._id:r.product));
      return {find(){let i=0;return {hasNext:async()=>i<docs.length,next:async()=>docs[i++],toArray:async()=>docs};},findOne:async()=>products.get(String(r.product))??null};
    }};
  }
  const candidates=[];
  for(const collection of [COLLECTIONS.main,...(INCLUDE_FOREIGN?[COLLECTIONS.foreign]:[])]) {
    print(`Scanning ${collection} locally...`);
    for await(const r of nativeDb.collection(collection).find({},{projection:{product:1,location:1,updatedAt:1,currentInventory:1,preSavedInventory:1,onRouteInventory:1,inactiveInventory:1}})) {
      stats.scanned++;
      const location=collection===COLLECTIONS.main?'phoenix':r.location;
      if(!validLocations.includes(location)|| (collection===COLLECTIONS.foreign&&location==='phoenix')) {stats.skipped++;log({type:'skipped',collection,inventoryId:r._id,location,error:'Unknown foreign warehouse'});continue;}
      const cachedDb=cachedFor(r,location);
      const hasDocs=get(COLLECTIONS.preorder,key(location,r._id)).length||get(COLLECTIONS.credit,key(location,r.product)).length||get(COLLECTIONS.load,key(location,r.product)).length||get(COLLECTIONS.review,key(location,r.product)).length;
      if(r.product && fields.every(f=>r[f]===0) && !hasDocs) {stats.zeroSkipped++;continue;}
      if(!APPLY) await process(collection,r._id,location,r,cachedDb);
      else {
        // Only start transactions for records with proposed writes; recompute from live documents inside each transaction.
        let plan;
        try {plan=await calculate(cachedDb,r,location);} catch(e) {stats.skipped++;log({type:'skipped',collection,inventoryId:r._id,location,error:String(e.message??e)});print(`SKIPPED ${location} ${r._id}: ${e.message}`);continue;}
        if(plan.returned||plan.reviews.length||plan.rounding.length) candidates.push({collection,id:r._id,location});
        else {if(plan.difference.preSaved<0||plan.difference.onRoute<0) stats.negativeProducts++;log({type:'unchanged',collection,...plan});}
      }
      if(stats.scanned%100===0) print(`Scanned ${stats.scanned} inventory records`);
    }
  }
  if(APPLY) {
    print(`Applying ${candidates.length} candidate records with live transactional validation...`);
    let processed=0;
    for(const c of candidates) {await process(c.collection,c.id,c.location);processed++;if(processed%10===0||processed===candidates.length) print(`Processed ${processed}/${candidates.length} candidates`);}
  }
  const remainingReviews=await db.getCollection(COLLECTIONS.review).countDocuments({status:'pending'});
  const summary={type:'summary',mode:APPLY?'APPLIED':'PREVIEW ONLY',...stats,totalReturned:stats.presavedRecovered+stats.onRouteRecovered+stats.inactiveRecovered,remainingPendingReviews:remainingReviews,report:filename};
  log(summary);printjson(summary);
  } finally { await client.close(); }
}
inventoryReset().catch(e=>{console.error(`RESET STOPPED: ${e.message}`);process.exitCode=1;});
