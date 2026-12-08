import {NextResponse} from "next/server";
import {getInventoryAdjustmentUser} from "@/utils/inventoryAdjustments/auth";
import {InventoryAdjustmentError} from "@/utils/inventoryAdjustments/validation";
import {resolve,id} from "@/utils/inventoryReviews/service";
export async function POST(req:Request,{params}:{params:Promise<{productId:string}>}){
    try{
        const user = await getInventoryAdjustmentUser(true);
        return NextResponse.json(await resolve(id((await params).productId),await req.json(),user));}catch(e){if(e instanceof InventoryAdjustmentError)return NextResponse.json({error:e.message},{status:e.status});console.error(e);return NextResponse.json({error:"Resolution failed; no changes committed"},{status:500});}}
