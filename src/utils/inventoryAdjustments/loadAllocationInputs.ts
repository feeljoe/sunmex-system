// One set of source documents per warehouse scan or request transaction.
// The existing allocation calculator remains the single source of quantities.
import type { ClientSession } from "mongoose";
import PreOrder from "@/models/PreOrder";
import CreditMemo from "@/models/CreditMemo";
import LoadRequest from "@/models/LoadRequest";
import type { InventoryLocation } from "@/utils/inventoryResolver";

function indexDocuments(docs: any[], lineKey: string) {
  const index = new Map<string, any[]>();
  for (const doc of docs) {
    const keys = new Set<string>();
    for (const line of doc.products ?? []) {
      if (line[lineKey]) keys.add(String(line[lineKey]));
    }
    for (const key of keys) {
      const list = index.get(key) ?? [];
      list.push(doc);
      index.set(key, list);
    }
  }
  return index;
}

export async function loadAllocationInputs(
  location: InventoryLocation,
  // These are raw inventory records, with product as an ObjectId, not populated.
  inventories: any[],
  session?: ClientSession,
) {
  const inventoryIds = inventories.map(item => item._id);
  const productIds = inventories.map(item => item.product);
  const locationFilter = location === "phoenix"
    ? { $or: [{ inventoryLocation: "phoenix" }, { inventoryLocation: null }] }
    : { inventoryLocation: location };

  // Queries using a transaction session must run sequentially.
  // Match preorder lines by actual inventory ID and let the calculator
  // validate the document's warehouse; never silently omit a mismatched order.
  const preorders = await PreOrder.find({
    "products.productInventory": { $in: inventoryIds },
    status: { $in: ["pending", "assigned", "ready", "delivered"] },
    $nor: [{ status: "delivered", warehouseReturnProcessed: true }],
  })
    .select("_id number status inventoryLocation products.productInventory products.inventoryModel products.quantity products.pickedQuantity products.deliveredQuantity warehouseReturnProcessed createdAt")
    .session(session ?? null).lean();

  const creditMemos = await CreditMemo.find({
    ...locationFilter,
    "products.product": { $in: productIds },
    status: "received",
    directSale:null,
    inventoryMovementScope:{$nin:["route","accountingOnly"]},
    warehouseStatus: { $ne: "completed" },
  }).select("_id number status products.product products.pickedQuantity warehouseStatus createdAt inventoryMovementScope directSale routeAssigned").populate("routeAssigned","code type").session(session ?? null).lean();

  const loadRequests = location === "phoenix"
    ? await LoadRequest.find({
      "products.product": { $in: productIds },
      status: { $in: ["approved", "assigned", "prepared", "delivered"] },
      $nor: [{ status: "delivered", warehouseReturnProcessed: true }],
    }).select("_id LRNumber status products.product products.approvedQuantity products.assembledQuantity products.deliveredQuantity warehouseReturnProcessed requestType destinationLocation createdAt").session(session ?? null).lean()
    : [];

  const poIndex = indexDocuments(preorders, "productInventory");
  const cmIndex = indexDocuments(creditMemos, "product");
  const lrIndex = indexDocuments(loadRequests, "product");
  return (inventory: any) => ({
    inventory,
    preorders: poIndex.get(String(inventory._id)) ?? [],
    creditMemos: cmIndex.get(String(inventory.product)) ?? [],
    loadRequests: lrIndex.get(String(inventory.product)) ?? [],
  });
}
