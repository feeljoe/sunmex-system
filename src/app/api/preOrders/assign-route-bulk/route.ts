import { connectToDatabase } from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import Route from "@/models/Route";
import CreditMemo from "@/models/CreditMemo";
import { NextResponse } from "next/server";
import { DateTime } from "luxon";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

// HELPER: add/subtract business days
function addBusinessDays(date: Date, days: number): DateTime {
  let result = DateTime.fromJSDate(date);
  const increment = days >= 0 ? 1 : -1;
  let remaining = Math.abs(days);
  while (remaining > 0) {
    result = result.plus({ days: increment });
    const weekday = result.weekday; // 1 = Mon, 7 = Sun
    if (weekday >= 1 && weekday <= 5) remaining--;
  }
  return result;
}

export async function PATCH(req: Request) {
  await connectToDatabase();
  const session = await getServerSession(authOptions);
  if(!session?.user?.id||session.user.role!=="admin")return NextResponse.json({error:"Forbidden"},{status:403});
  try {
    const {
      routeId,
      warehouseId,
      preorderIds = [],
      creditMemoIds = [],
      deliveryDate,
    } = await req.json();

    if (
      !routeId ||
      (!Array.isArray(preorderIds) || !Array.isArray(creditMemoIds))
    ) {
      return NextResponse.json(
        { error: "Invalid payload" },
        { status: 400 }
      );
    }

    const route = await Route.findById(routeId);
    if (!route) {
      return NextResponse.json(
        { error: "Route not found" },
        { status: 404 }
      );
    }

    let assignedPreorders = 0;
    let assignedCreditMemos = 0;

    // -----------------------------
    // ASSIGN PREORDERS
    // -----------------------------
    if (preorderIds.length > 0) {
      const preorders = await PreOrder.find({
        _id: { $in: preorderIds },
      }).populate("client");

      if(preorders.length!==new Set(preorderIds).size||preorders.some((po:any)=>!["pending","assigned","ready"].includes(po.status)))return NextResponse.json({error:"One or more preorders are closed or missing"},{status:409});
      for (const preorder of preorders) {
        const previousStatus=preorder.status;
        const newStatus =
          preorder.status === "ready"
            ? preorder.status
            : "assigned";

        const positionIndex = preorderIds.indexOf(preorder._id.toString());

        preorder.routeAssigned = route._id;
        preorder.status = newStatus;
        preorder.position = positionIndex !== -1 ? positionIndex : 0;

        if (warehouseId) {
          preorder.warehouseAssigned = warehouseId;
        }
        
        preorder.updatedBy = session?.user.id;
        preorder.updatedAt = new Date();

        if (deliveryDate !== undefined && deliveryDate !== null && deliveryDate !== "") {
          const selectedDelivery = DateTime.fromISO(deliveryDate, {zone: "America/Phoenix"});

          preorder.deliveryDate = selectedDelivery.startOf("day").toUTC().toJSDate();
        }

        const updated=await PreOrder.updateOne({_id:preorder._id,status:previousStatus},{$set:{routeAssigned:preorder.routeAssigned,status:newStatus,position:preorder.position,warehouseAssigned:preorder.warehouseAssigned,deliveryDate:preorder.deliveryDate,updatedBy:preorder.updatedBy,updatedAt:preorder.updatedAt}});
        if(updated.matchedCount!==1)return NextResponse.json({error:"Preorder status changed; refresh and retry"},{status:409});
        assignedPreorders++;

        const clientId =
          typeof preorder.client === "object"
            ? preorder.client._id
            : preorder.client;

        // Link pending credit memo if it exists
        const pendingCreditMemo = await CreditMemo.findOne({
          client: clientId,
          status: "pending",
          inventoryLocation:preorder.inventoryLocation,
          routeAssigned: { $exists: false },
        });

        if (pendingCreditMemo) {
          pendingCreditMemo.routeAssigned = route._id;
          pendingCreditMemo.preorder = preorder._id;
          preorder.updatedBy = session?.user.id;
          preorder.updatedAt = new Date();

          await pendingCreditMemo.save();
          assignedCreditMemos++;
        }
      }
    }

    // -----------------------------
    // ASSIGN STANDALONE CREDIT MEMOS
    // -----------------------------
    if (creditMemoIds.length > 0) {
      const creditMemos = await CreditMemo.find({
        _id: { $in: creditMemoIds },
      });

      if (creditMemos.length!==new Set(creditMemoIds).size || creditMemos.some((cm:any)=>cm.status!=="pending")) return NextResponse.json({error:"One or more credit memos are not pending or are missing"},{status:409});
      for (const cm of creditMemos) {
        cm.routeAssigned = route._id;
        cm.updatedBy = session?.user.id;
        cm.updatedAt = new Date();

        // Keep preorder null if standalone
        if (!cm.preorder) {
          cm.preorder = null;
        }
        if(deliveryDate !== undefined && deliveryDate !== null && deliveryDate !== ""){
          const selectedDelivery = DateTime.fromISO(deliveryDate, {
            zone: "America/Phoenix",
          });
          const startOfPickUp = selectedDelivery.startOf("day");
          const pickUpDay = addBusinessDays(startOfPickUp.toJSDate(), -2);
          cm.createdAt = pickUpDay.toUTC().toJSDate();
        }

        const moved=await CreditMemo.updateOne({_id:cm._id,status:"pending"},{$set:{routeAssigned:cm.routeAssigned,preorder:cm.preorder,createdAt:cm.createdAt,updatedBy:cm.updatedBy,updatedAt:cm.updatedAt}});
        if(moved.matchedCount!==1)return NextResponse.json({error:"Credit memo status changed; refresh and retry"},{status:409});
        assignedCreditMemos++;
      }
    }

    return NextResponse.json(
      {
        success: true,
        preordersAssigned: assignedPreorders,
        creditMemosAssigned: assignedCreditMemos,
      },
      { status: 200 }
    );
  } catch (err: any) {
    console.error("Bulk assign error:", err);

    return NextResponse.json(
      { error: err.message },
      { status: 500 }
    );
  }
}