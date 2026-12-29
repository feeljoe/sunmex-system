import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import mongoose from "mongoose";
import Route from "@/models/Route";
import User from "@/models/User";
import Product from "@/models/Product";
import PayrollAdjustment from "@/models/PayrollAdjustment";
import RouteAudit from "@/models/RouteAudit";
import { strictLocation } from "@/lib/inventory/creditMemoMovement";
import { validateQuantity as qty } from "@/lib/inventory/validateQuantity";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const actor = await getServerSession(authOptions);
  if (!actor?.user?.id || actor.user.role !== "admin") return NextResponse.json({error:"Forbidden"}, {status:403});
  await connectToDatabase();
  const session = await mongoose.startSession();
  try {
    const {id} = await context.params;
    const {updatedInventory,deductions=[]} = await req.json();
    if (!Array.isArray(updatedInventory) || !Array.isArray(deductions)) throw new Error("Invalid audit payload");
    await session.withTransaction(async () => {
      const route = await Route.findById(id).session(session);
      if (!route) throw new Error("Route not found");
      const current = new Map<string,number>();
      for (const item of route.inventory) {
        const key = String(item.product);
        if (current.has(key)) throw new Error("Duplicate route stock; correct inventory before auditing");
        current.set(key,qty(item.quantity,"Route quantity"));
      }
      const lines = new Map<string,{product:string;expectedQuantity:number;actualQuantity:number;difference:number;reason:string}>();
      for (const item of updatedInventory) {
        const product = String(item.productId);
        const expectedQuantity = qty(item.expectedQty,"Expected quantity");
        const actualQuantity = qty(item.actualQty,"Actual quantity");
        if (!current.has(product) || lines.has(product) || current.get(product)!==expectedQuantity)
          throw new Error("Route stock changed during the audit; refresh and recount");
        const difference = expectedQuantity-actualQuantity;
        const reason = difference ? String(item.reason) : "";
        if (difference && !["returned","extra","missing","damaged","expired"].includes(reason)) throw new Error("Select an audit reason");
        if ((difference<0 && reason!=="extra") || (difference>0 && reason==="extra")) throw new Error("Audit reason does not match the quantity difference");
        lines.set(product,{product,expectedQuantity,actualQuantity,difference,reason});
      }
      if (lines.size!==current.size) throw new Error("Include every route stock item");
      const returned=[...lines.values()].filter(item=>item.reason==="returned"&&item.difference>0);
      if (returned.length) {
        const user=await User.findById(route.user).select("location").session(session).lean();
        const inventoryLocation=strictLocation(user?.location);
        await RouteAudit.create([{routeAssigned:route._id,inventoryLocation,createdBy:actor.user.id,status:"pending",products:returned}],{session});
      }
      if (deductions.length) {
        if (!route.user) throw new Error("Route does not have an assigned employee");
        const seen=new Set<string>();
        let amount=0;
        const reasons:string[]=[];
        for (const item of deductions) {
          const key=String(item.productId),line=lines.get(key);
          if (!line||seen.has(key)||line.difference<=0) throw new Error("Invalid audit deduction");
          seen.add(key);
          const product=await Product.findById(key).select("unitCost").session(session).lean();
          if(typeof product?.unitCost!=="number"||!Number.isFinite(product.unitCost)||product.unitCost<0)throw new Error("Missing valid deduction product cost");
          amount+=line.difference*product.unitCost;
          reasons.push(`${line.difference} ${line.reason} products`);
        }
        if(amount>0)await PayrollAdjustment.create([{user:route.user,type:"deduction",amount,reason:reasons.join(" and "),date:new Date(),processed:false,createdBy:actor.user.id}],{session});
      }
      route.inventory=[...lines.values()].map(line=>({product:line.product,quantity:line.actualQuantity}));
      await route.save({session});
    });
    return NextResponse.json({message:"Audit complete"});
  } catch(error:any) {
    console.error("Audit Error:",error);
    return NextResponse.json({error:error.message},{status:409});
  } finally { await session.endSession(); }
}
