import { NextResponse } from "next/server";
import InventoryReview from "@/models/InventoryReview";
import Product from "@/models/Product";
import InventoryAdjustment from "@/models/InventoryAdjustment";
import {getInventoryModel,getInventoryQuery} from "@/utils/inventoryResolver";
import "@/models/Brand";
import { getInventoryAdjustmentUser,resolveAdjustmentLocation } from "@/utils/inventoryAdjustments/auth";
import { InventoryAdjustmentError } from "@/utils/inventoryAdjustments/validation";
import { inventoryReviewScope, remainingReviewExpression } from "@/utils/inventoryReviews/planning";

const collator = new Intl.Collator("en-US", { sensitivity: "base", numeric: true });
function positiveInt(value: string | null, fallback: number, max: number) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}
export async function GET(req: Request) {
  try {
    const user=await getInventoryAdjustmentUser();
    const params = new URL(req.url).searchParams;
    const location=resolveAdjustmentLocation(user,params.get("inventoryLocation"));
    const Inventory=getInventoryModel(location);
    const page = positiveInt(params.get("page"), 1, 100000);
    const limit = positiveInt(params.get("limit"), 100, 200);
    const search = (params.get("search") ?? "").trim().toLowerCase().slice(0, 200);
    const groups = await InventoryReview.aggregate([
      { $match: { ...inventoryReviewScope(location), status: "pending" } },
      { $group: { _id: { product: "$product", reason: "$differenceReason" }, quantity: { $sum: remainingReviewExpression }, count: { $sum: 1 } } },
    ]);
    const reasonsByProduct = new Map<string, { reason: string; quantity: number; count: number }[]>();
    for (const g of groups) {
      const key = String(g._id.product);
      const reasons = reasonsByProduct.get(key) ?? [];
      reasons.push({ reason: g._id.reason, quantity: g.quantity, count: g.count });
      reasonsByProduct.set(key, reasons);
    }
    const excessCandidates = await Inventory.find({ ...getInventoryQuery(location), inactiveInventory: { $gt: 0 } }).select("product").lean();
    const ids = [...new Set([...reasonsByProduct.keys(), ...excessCandidates.map(i => String(i.product))])];
    const products: any[] = await Product.find({ _id: { $in: ids } })
      .select("name sku upc vendorSku brand weight unit caseSize").populate("brand", "name").lean();
    const productMap = new Map(products.map(p => [String(p._id), p]));
    const matching = ids.map(productId => ({ productId, product: productMap.get(productId), reasons: reasonsByProduct.get(productId) ?? [] }))
      .filter(({ productId, product }) => [product?.brand?.name, product?.name, product?.sku, product?.upc, product?.vendorSku, productId].filter(Boolean).join(" ").toLowerCase().includes(search))
      .sort((a, b) => collator.compare(a.product?.brand?.name ?? "", b.product?.brand?.name ?? "")
        || collator.compare(a.product?.name ?? "", b.product?.name ?? "")
        || (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
    const total = matching.length;
    const currentPage = matching.slice((page - 1) * limit, page * limit);
    const inventories: any[] = await Inventory.find({ ...getInventoryQuery(location), product: { $in: currentPage.map(i => i.productId) } })
      .select("product currentInventory inactiveInventory").lean();
    const inventoryMap = new Map(inventories.map(i => [String(i.product), i]));
    const pending:any[]=await InventoryAdjustment.find({inventoryLocation:location,status:"pending","products.productInventory":{$in:inventories.map(i=>i._id)},"products.adjustments.inventoryField":"inactiveInventory"}).select("number products.productInventory products.adjustments.inventoryField").lean();
    const pendingByInventory=new Map<string,{number:string;id:string}>();
    for(const request of pending)for(const p of request.products??[])if(p.adjustments.some((a:any)=>a.inventoryField==="inactiveInventory"))
      pendingByInventory.set(String(p.productInventory),{number:request.number,id:String(request._id)});
    return NextResponse.json({ items: currentPage.map(i => ({ ...i, inventory: inventoryMap.get(i.productId),
      pendingRequest:pendingByInventory.get(String(inventoryMap.get(i.productId)?._id))??null })), total, page, limit, inventoryLocation: location });
  } catch (e) {
    if (e instanceof InventoryAdjustmentError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "Unable to load reviews" }, { status: 500 });
  }
}
