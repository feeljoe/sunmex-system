import CreditMemo from "@/models/CreditMemo";
import PreOrder from "@/models/PreOrder";
import LoadRequest from "@/models/LoadRequest";
import RouteAudit from "@/models/RouteAudit";
import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { getWarehouseReturnsAccess } from "@/lib/warehouse/returnsAccess";

export async function GET(req: Request) {
  try {
    const access = await getWarehouseReturnsAccess();

    if (!access.ok) {
      return access.response;
    }

    const warehouseLocation = access.inventoryLocation;

    const { searchParams } = new URL(req.url);
    const route = searchParams.get("route");

    const phoenixNow = DateTime.now().setZone("America/Phoenix");
    const startOfDay = phoenixNow.startOf("day").toUTC().toJSDate();
    const endOfDay = phoenixNow.endOf("day").toUTC().toJSDate();

    // --- CREDIT MEMOS ---
    const cmQuery: any = {
      inventoryLocation: warehouseLocation,
      status: "received",
      directSale: null,
      inventoryMovementScope:{$nin:["route","accountingOnly"]},
      routeAssigned: {
        $exists: true,
        $ne: null,
      },
      $or: [
        {
          warehouseStatus: { $ne: "completed" },
        },
        {
          warehouseStatus: "completed",
          warehouseReceivedAt: {
            $gte: startOfDay,
            $lte: endOfDay,
          },
        },
      ],
    };

    if (route) cmQuery.routeAssigned = route;

    const creditMemos = await CreditMemo.find(cmQuery)
      .select(
        "-returnSignature -driverSignature -warehouseSignature -__v"
      )
      .populate({
        path: "routeAssigned",
        populate: {
          path: "user",
          select: "firstName lastName location",
        },
      })
      .populate({
        path: "products.product",
        populate: {
          path: "brand",
        },
      })
      .populate("client")
      .populate("createdBy", "firstName lastName location role")
      .sort({ createdAt: -1 })
      .lean();

    const formattedCMs = creditMemos
      .filter((cm: any) => cm.routeAssigned?.type !== "vendor")
      .map((cm: any) => ({
        ...cm,
        type: "creditMemo",
        status: cm.warehouseStatus === "completed" ? "completed" : "pending"
      }));

    // --- PREORDERS ---
    const poQuery: any = {
      inventoryLocation: warehouseLocation,
      status: "delivered",
      routeAssigned: {
        $exists: true,
        $ne: null,
      },
      $or: [
        {
          warehouseReturnProcessed: { $ne: true },
        },
        {
          warehouseReturnProcessed: true,
          deliveredAt: {
            $gte: startOfDay,
            $lte: endOfDay,
          },
        },
      ],
    };

    if (route) poQuery.routeAssigned = route;

    const preorders = await PreOrder.find(poQuery)
      .select(
        "-deliverySignature -driverSignature -warehouseSignature -signature -__v"
      )
      .populate({
        path: "routeAssigned",
        populate: {
          path: "user",
          select: "firstName lastName location",
        },
      })
      .populate({
        path: "products.productInventory",
        select: "-lots -__v",
        populate: {
          path: "product",
          populate: {
            path: "brand",
          },
        },
      })
      .populate("client")
      .populate("createdBy", "firstName lastName location role")
      .sort({ deliveredAt: -1 })
      .lean();

    const preordersMissingDeviationReason = preorders
      .filter((po: any) => !po.warehouseReturnProcessed)
      .flatMap((po: any) =>
        po.products
          .filter((p: any) => {
            const diff =
              Number(p.pickedQuantity ?? 0) -
              Number(p.deliveredQuantity ?? 0);

            return diff > 0 && !p.deviationReason;
          })
          .map((p: any) => ({
            preorderId: po._id,
            preorderNumber: po.number,
            inventoryLocation: po.inventoryLocation,
            productInventoryId: p.productInventory?._id,
            productName: p.productInventory?.product?.name,
            pickedQuantity: p.pickedQuantity,
            deliveredQuantity: p.deliveredQuantity,
            difference:
              Number(p.pickedQuantity ?? 0) -
              Number(p.deliveredQuantity ?? 0),
          }))
      );

    if (preordersMissingDeviationReason.length > 0) {
      console.warn(
        "Pending preorder returns missing deviation reason:",
        preordersMissingDeviationReason
      );
    }

    const formattedPreorders = preorders
      .filter((po: any) => {
        if (po.routeAssigned?.type === "vendor") return false;
        if (!po.warehouseReturnProcessed) {
          return po.products.some((p: any) => (p.pickedQuantity || 0) > (p.deliveredQuantity || 0));
        }
        return true;
      })
      .map((po: any) => ({
        ...po,
        type: "preorder",
        status: po.warehouseReturnProcessed ? "completed" : "pending"
      }));

    // --- LOAD REQUESTS ---
    const lrQuery: any = {
      status: "delivered",
      routeAssigned: {
        $exists: true,
        $ne: null,
      },
      $or: [
        {
          warehouseReturnProcessed: { $ne: true },
        },
        {
          warehouseReturnProcessed: true,
          updatedAt: {
            $gte: startOfDay,
            $lte: endOfDay,
          },
        },
      ],
    };

    if (route) lrQuery.routeAssigned = route;

    const loadRequests =
  warehouseLocation === "phoenix"
    ? await LoadRequest.find(lrQuery)
        .select(
          "-signature -signatures -deliverySignature " +
          "-driverSignature -warehouseSignature " +
          "-returnSignature -__v"
        )
        .populate({
          path: "routeAssigned",
          populate: {
            path: "user",
            select: "firstName lastName location",
          },
        })
        .populate({
          path: "products.product",
          populate: {
            path: "brand",
          },
        })
        .populate(
          "requestedBy",
          "firstName lastName location role"
        )
        .sort({ deliveredAt: -1 })
        .lean()
    : [];

    const formattedLRs = loadRequests
      .filter((lr: any) => {
        if (!lr.warehouseReturnProcessed) {
          return lr.products.some((p: any) => {
            const approved = Number(p.approvedQuantity ?? 0);
            const assembled = Number(p.assembledQuantity ?? 0);
            const delivered = Number(p.deliveredQuantity ?? 0);

            const unassembled = approved - assembled;
            const undelivered = assembled - delivered;

            return unassembled > 0 || undelivered > 0;
          });
        }
        return true;
      })
      .map((lr: any) => ({
        ...lr,
        type: "loadRequest",
        inventoryLocation: "phoenix",
        status: lr.warehouseReturnProcessed
          ? "completed"
          : "pending",
      }));

    // --- ROUTE AUDITS ---
    const auditQuery: any = {
      inventoryLocation: warehouseLocation,
      routeAssigned: {
        $exists: true,
        $ne: null,
      },
      $or: [
        {
          status: "pending",
        },
        {
          status: "completed",
          warehouseReceivedAt: {
            $gte: startOfDay,
            $lte: endOfDay,
          },
        },
      ],
    };

    if (route) auditQuery.routeAssigned = route;

    const audits = await RouteAudit.find(auditQuery)
      .select(
        "-signature -signatures -driverSignature -warehouseSignature -returnSignature -__v"
      )
      .populate({
        path: "routeAssigned",
        populate: {
          path: "user",
          select: "firstName lastName location",
        },
      })
      .populate({
        path: "products.product",
        populate: {
          path: "brand",
        },
      })
      .populate("createdBy", "firstName lastName location role")
      .sort({ createdAt: -1 })
      .lean();

    const formattedAudits = audits.map((au: any) => ({ ...au, type: "audit", inventoryLocation: au.inventoryLocation ?? null, }));
    const missingLocations = [
      ...formattedCMs,
      ...formattedPreorders,
      ...formattedAudits,
    ].filter((doc: any) => doc.status === "pending" && !doc.inventoryLocation);
    if (missingLocations.length > 0) {
      console.log("Warehouse returns missing inventoryLocations: ", missingLocations.map((doc: any) => ({
        id: doc._id, type: doc.type, route: doc.routeAssigned?._id, routeUserLocation: doc.routeAssigned?.user?.location,
      })));
    }
    console.log("Warehouse returns summary:", {
      fetched: {
        creditMemos: creditMemos.length,
        preorders: preorders.length,
        loadRequests: loadRequests.length,
        audits: audits.length,
      },
      pending: {
        creditMemos: formattedCMs.filter(
          (d: any) => d.status === "pending"
        ).length,
        preorders: formattedPreorders.filter(
          (d: any) => d.status === "pending"
        ).length,
        loadRequests: formattedLRs.filter(
          (d: any) => d.status === "pending"
        ).length,
        audits: formattedAudits.filter(
          (d: any) => d.status === "pending"
        ).length,
      },
      totalReturned:
        formattedCMs.length +
        formattedPreorders.length +
        formattedLRs.length +
        formattedAudits.length,
    });
    return NextResponse.json({
      items: [...formattedCMs, ...formattedPreorders, ...formattedLRs, ...formattedAudits],
      total: formattedCMs.length + formattedPreorders.length + formattedLRs.length + formattedAudits.length
    });

  } catch (error: any) {
    console.error("Warehouse returns fetch error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}