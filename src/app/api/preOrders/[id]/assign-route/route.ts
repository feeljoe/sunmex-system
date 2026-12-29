// /api/preorders/[id]/assign-route/route.ts
import { connectToDatabase } from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import Route from "@/models/Route";
import { NextResponse } from "next/server";
import CreditMemo from "@/models/CreditMemo";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export async function PATCH(
  req: Request
) {
    await connectToDatabase();
  try {
    const { routeId, preorderId } = await req.json();

    const session = await getServerSession(authOptions);

    if(!session?.user?.id||session.user.role!=="admin")return NextResponse.json({error:"Forbidden"},{status:403});
    // validate route exists
    const route = await Route.findById(routeId);
    if (!route) return NextResponse.json({ error: "Route not found" }, { status: 404 });
    // Find preorder first
    const preorder = await PreOrder.findById(preorderId);
    if (!preorder) {
      return NextResponse.json(
        { error: "Preorder not found" },
        { status: 404 }
      );
    }

    if(!["pending","assigned","ready"].includes(preorder.status))return NextResponse.json({error:"Closed preorders cannot be reassigned"},{status:409});
    const previousStatus=preorder.status;
    const newStatus = preorder.status === "ready" ? preorder.status : "assigned";

    preorder.routeAssigned = route._id;
    preorder.status = newStatus;
    preorder.updatedBy = session?.user.id;
    preorder.updatedAt = new Date();

    const updated=await PreOrder.updateOne({_id:preorder._id,status:previousStatus},{$set:{routeAssigned:preorder.routeAssigned,status:newStatus,updatedBy:preorder.updatedBy,updatedAt:preorder.updatedAt}});
    if(updated.matchedCount!==1)return NextResponse.json({error:"Preorder status changed; refresh and retry"},{status:409});

    await preorder.populate("client");
    await preorder.populate({
       path: "products.productInventory",
       populate: { path: "product" }
     });

     const clientId = typeof preorder.client === "object" ? preorder.client._id : preorder.client;

     const pendingCreditMemo = await CreditMemo.findOne({
        client: clientId, 
        status: "pending",
        inventoryLocation:preorder.inventoryLocation,
     });
     if(pendingCreditMemo){
      pendingCreditMemo.routeAssigned = route._id;
      pendingCreditMemo.preorder = preorder._id;
      await pendingCreditMemo.save();
     }

    if (!preorder) return NextResponse.json({ error: "Preorder not found" }, { status: 404 });

    return NextResponse.json(preorder, { status: 200 });
  } catch (err: any) {
    console.error("Assign route error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
