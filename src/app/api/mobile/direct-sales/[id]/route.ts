import { validateQuantity } from "@/lib/inventory/validateQuantity";
import { mobileAccountAllowed } from "@/lib/mobileAuth";
import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import DirectSale from "@/models/DirectSale";
import Route from "@/models/Route";
import mongoose from "mongoose";
import { verifyActiveBearer } from "@/lib/accountAccess";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import CreditMemo from "@/models/CreditMemo";
import Product from "@/models/Product";
import PaymentOperation from "@/models/PaymentOperation";
import { getPaymentOperationId, hashPaymentRequest } from "@/lib/paymentIdempotency";

// Extract user from JWT (Mobile) OR Session (Web)
async function getUser(req: Request) {
  // 1. Try to read the Bearer token sent by the React Native app
  const authHeader = req.headers.get("authorization");
  
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      // Decode the JWT. (Make sure this secret matches the one used in your login route)
      const { claims: decoded } = await verifyActiveBearer(token, (process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET)!);

      if (decoded && ["admin", "driver", "vendor"].includes(decoded.role)) {
        // Map _id to id if your JWT uses MongoDB's _id
        return {
           ...decoded,
           id: decoded.id || decoded._id 
        };
      }
    } catch (error) {
      console.log("Mobile JWT Verification Failed:", error);
      // We don't throw here yet so it can fall back to checking web cookies
    }
  }

  // 2. Fallback: If no valid header, try NextAuth cookies (for web dashboard)
  const session = await getServerSession(authOptions);
  const user = session?.user;
  
  if (!user || !["admin", "driver", "vendor"].includes(user.role)) {
    throw new Error("Unauthorized");
  }

  return {...user,userId:user.id};
}

// GET: Fetch Single Sale
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if(!await mobileAccountAllowed(req))return NextResponse.json({error:"Unauthorized"},{status:401});
  try {
    await connectToDatabase();
    const { id } = await params;
    const sale = await DirectSale.findById(id)
      .populate({ path: "client", populate: {path: "chain"}})
      .populate({path: "route", populate: {path: "user"}})
      .populate({ path: "products.product", populate: { path: "brand" } })
      .lean();

    if (!sale) return NextResponse.json({ error: "Not found" }, { status: 404 });
    
    const attachedMemo = await CreditMemo.findOne({ directSale: id })
      .populate({ path: "products.product", populate: { path: "brand" } })
      .lean();

    const payload = {
      ...sale,
      creditMemo: attachedMemo || null
    };
    return NextResponse.json(payload);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: err.message === "Unauthorized" ? 401 : 500 });
  }
}

// PATCH: The Complex Edit Delta & Payment Update
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    await connectToDatabase();
    const session = await mongoose.startSession();
    session.startTransaction();
  
    try {
      const user = await getUser(req);
      if (!user) throw new Error("Unauthorized");
  
      const { id } = await params;
      const operationId = getPaymentOperationId(req);
      
      // Extract everything that might be passed in
      const { products, signature, payments, paymentStatus, status } = await req.json();

      const isPaymentRequest = Array.isArray(payments) && payments.length > 0 && !products && !signature && !status;
      const requestHash = isPaymentRequest ? hashPaymentRequest({
        documentType: "directSale",
        documentId: id,
        payments,
        paymentStatus,
      }) : "";
      if(isPaymentRequest && operationId) {
        const previous = await PaymentOperation.findOne({operationId}).lean();
        if(previous) {
          if(previous.documentType !== "directSale" || String(previous.documentId) !== id || previous.requestHash !== requestHash) {
            await session.abortTransaction();
            return NextResponse.json({error: "Idempotency Key conflict"}, {status: 409});
          }
          await session.abortTransaction();
          return NextResponse.json(previous.result);
        }
      }
  
      const existingSale = await DirectSale.findById(id).session(session);
      if (!existingSale) throw new Error("Sale not found");
      if(existingSale.status==="cancelled")throw new Error("Cancelled sale cannot be reopened");
      if(status && status!==existingSale.status && !(existingSale.status==="pending"&&status==="delivered"))throw new Error("Invalid sale status transition");
      if(products && (existingSale.paymentStatus==="paid"||existingSale.payments?.length))throw new Error("Paid sales cannot be edited");
  
      // --- SCENARIO 1: INVENTORY & PRODUCT EDIT ---
      // Only run this heavy math if the mobile app actually sent an updated products array!
      if (products && Array.isArray(products)) {
        const route = await Route.findById(existingSale.route).session(session);
        if (!route) throw new Error("Route not found");
  
        // 1. REVERT: Add the old items back to the truck's inventory
        for (const oldItem of existingSale.products) {
          const routeItem = route.inventory.find((i: any) => i.product.toString() === oldItem.product.toString());
          const original=validateQuantity(oldItem.quantity,"Original sale quantity");
          if (routeItem) routeItem.quantity += original;
          else route.inventory.push({product:oldItem.product,quantity:original});
        }
  
        // 2. DEDUCT: Apply the new items and check limits
        let newTotal = 0;
        const failedItems: any[] = [];
  
        for (const newItem of products) {
          newItem.quantity=validateQuantity(newItem.quantity,"Sale quantity",{allowZero:false});
          const routeItem = route.inventory.find((i: any) => i.product.toString() === newItem.productId.toString());
  
          if (!routeItem || routeItem.quantity < newItem.quantity) {
            failedItems.push({ productId: newItem.productId, requested: newItem.quantity });
            continue;
          }
  
          routeItem.quantity -= newItem.quantity;
          newTotal += newItem.quantity * newItem.unitPrice;
        }
  
        if (failedItems.length > 0) throw { type: "INVENTORY_ERROR", details: failedItems };
  
        // Save the route inventory changes
        await route.save({ session });
  
        // Update the sale products and total
        existingSale.products = products.map((p: any) => ({
          product: p.productId,
          quantity: p.quantity,
          unitPrice: p.unitPrice,
        }));
        existingSale.total = newTotal;

        existingSale.cogs = 0;
      }
  
      // --- SCENARIO 2: SIMPLE UPDATES (Payments & Signatures) ---
      if (signature) existingSale.signature = signature;
      if (payments !== undefined) {
        if(!Array.isArray(payments)) {
          throw new Error("Invalid payments");
        }
        const validatedPayments = payments.map((payment: any) => {
          const amount = Number(payment.amount);
          if(!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100){
            throw new Error("Invalid payment amount");
          }
          if(!["cash", "check"].includes(payment.type)){
            throw new Error("Invalid payment type");
          }
          if(payment.type === "check" && !String(payment.checkNumber ?? "").trim()) {
            throw new Error("Check number is required");
          }
          return {
            type: payment.type,
            amount,
            ...(payment.type === "check" ? {
              checkNumber: String(payment.checkNumber).trim(),
            } : {}),
          };
        });
        const totalPaidCents = validatedPayments.reduce((sum: number, payment: any) => sum + Math.round(payment.amount * 100), 0);
        const saleTotalCents = Math.round(Number(existingSale.total) *100);
        if(paymentStatus === "paid" && totalPaidCents !== saleTotalCents) {
          throw new Error("Payments do not match sale total");
        }
        existingSale.payments = payments;
      }
      if (paymentStatus) existingSale.paymentStatus = paymentStatus;

      if(status) {
        existingSale.status = status;
        if (status === "delivered" && !existingSale.deliveredAt){
          existingSale.deliveredAt = new Date();
        }
      }

      // --- SCENARIO 3: COGS CALCULATION ---
      // If cogs is 0, or reset above, and the order is now delivered, calculate it.

      if((existingSale.cogs === 0 || !existingSale.cogs) && existingSale.status === "delivered") {
        const productIds = existingSale.products.map((p: any) => p.product.toString());
        const productDocs = await Product.find({ _id: { $in: productIds } }).select("cost").session(session);
        
        const costMap = productDocs.reduce((acc, curr) => {
          acc[curr._id.toString()] = curr.cost || 0;
          return acc;
        }, {} as Record<string, number>);

        let calculatedCogs = 0;
        for (const item of existingSale.products) {
          calculatedCogs += item.quantity * (costMap[item.product.toString()] || 0);
        }

        existingSale.cogs = calculatedCogs;
      }
  
      // Save the Direct Sale document
      await existingSale.save({ session });
      const result = {
        message: "Updated sucessfully",
        sale: existingSale.toObject(),
      };
      if(isPaymentRequest && operationId) {
        await PaymentOperation.create([{
          operationId,
          DocumentType: "directSale",
          documentId: existingSale._id,
          requestHash,
          result,
        }], { session });
      }
  
      await session.commitTransaction();
      return NextResponse.json(result);
    } catch (err: any) {
      await session.abortTransaction();
      if (err.type === "INVENTORY_ERROR") return NextResponse.json({ error: "Insufficient truck stock", details: err.details }, { status: 400 });
      return NextResponse.json({ error: err.message }, { status: err.message === "Unauthorized" ? 401 : 500 });
    } finally {
      session.endSession();
    }
  }