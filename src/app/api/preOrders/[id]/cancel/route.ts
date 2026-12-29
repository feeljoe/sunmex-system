import {authOptions} from "@/lib/auth";
import {connectToDatabase} from "@/lib/db";
import PreOrder from "@/models/PreOrder";
import CreditMemo from "@/models/CreditMemo";
import {getInventoryModel, getInventoryModelName, getInventoryQuery, normalizeInventoryLocation} from "@/utils/inventoryResolver";
import {closePreorderLots} from "@/lib/inventory/preorderLotMovement";
import {validateQuantity as qty} from "@/lib/inventory/validateQuantity";
import mongoose from "mongoose";
import {getServerSession} from "next-auth";
import {NextResponse} from "next/server";

export async function PATCH(req:Request,{params}:{params:Promise<{id:string}>}){
  const actor=await getServerSession(authOptions);
  if(!actor?.user?.id||!["admin","vendor"].includes(actor.user.role))return NextResponse.json({error:"Forbidden"},{status:403});
  await connectToDatabase();
  const {id}=await params;
  const session=await mongoose.startSession();
  try{
    const body=await req.json();
    if(typeof body.reason!=="string"||!body.reason.trim())throw new Error("Cancellation reason is required");
    const updated=await session.withTransaction(async()=>{
      const query={_id:id,...(actor.user.role==="vendor"?{createdBy:actor.user.id}:{})};
      const preorder=await PreOrder.findOne(query).session(session);
      if(!preorder)throw new Error("Preorder not found");
      if(!["pending","assigned","ready","delivered"].includes(preorder.status)||preorder.paymentStatus==="paid"||preorder.payments?.length)
        throw new Error("Paid, partially paid or cancelled preorders cannot be cancelled directly");
      const advanced=["ready","delivered"].includes(preorder.status);
      if(advanced&&(actor.user.role!=="admin"||body.confirmInventoryCorrection!==true))
        throw new Error("An administrator must confirm all affected physical products have returned to the warehouse");
      if(await CreditMemo.exists({preorder:preorder._id,status:{$ne:"cancelled"}}).session(session))
        throw new Error("Resolve linked credit memos before cancelling the preorder");
      const location=normalizeInventoryLocation(preorder.inventoryLocation);
      const model=getInventoryModel(location);
      for(const line of preorder.products){
        if(line.inventoryModel&&line.inventoryModel!==getInventoryModelName(location))throw new Error("Inventory model does not match preorder warehouse");
        const inv=await model.findOne({_id:line.productInventory,...getInventoryQuery(location)}).session(session);
        if(!inv)throw new Error("Inventory referenced by preorder was not found");
        const available=qty(inv.currentInventory,"Current inventory");
        if(!advanced){
          const count=qty(line.quantity,"Ordered quantity"),reserved=qty(inv.preSavedInventory,"Presaved inventory");
          if(reserved<count)throw new Error("Insufficient presaved stock; investigate the missing reservation before cancelling");
          inv.preSavedInventory=reserved-count;inv.currentInventory=available+count;
        }else{
          const picked=qty(line.pickedQuantity,"Picked quantity");
          const delivered=preorder.status==="delivered"?qty(line.deliveredQuantity??0,"Delivered quantity"):0;
          const settled=preorder.status==="delivered"&&preorder.warehouseReturnProcessed===true;
          const outstanding=settled?0:picked-delivered;
          const onRoute=qty(inv.onRouteInventory,"On-route inventory");
          if(outstanding<0||onRoute<outstanding)throw new Error("Insufficient outstanding on-route stock; investigate before cancelling");
          closePreorderLots({inventory:inv,line,location,picked,delivered,settled,restored:outstanding,cancelDelivered:true,tracked:Number(preorder.lotTrackingVersion??0)>0});
          inv.onRouteInventory=onRoute-outstanding;
          inv.currentInventory=available+outstanding+delivered;
        }
        await inv.save({session});
      }
      preorder.status="cancelled";preorder.cancelledAt=new Date();preorder.cancelledBy=actor.user.id;
      preorder.cancelReason=body.reason.trim();preorder.updatedBy=actor.user.id;preorder.updatedAt=new Date();
      await preorder.save({session});return preorder;
    });
    return NextResponse.json(updated);
  }catch(err:any){return NextResponse.json({error:err.message??"Cancellation failed"},{status:400});}
  finally{await session.endSession();}
}
