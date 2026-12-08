import {NextResponse} from "next/server";
import {getInventoryAdjustmentUser} from "@/utils/inventoryAdjustments/auth";
import {InventoryAdjustmentError} from "@/utils/inventoryAdjustments/validation";
import {detail,id} from "@/utils/inventoryReviews/service";
export async function GET(_:Request,{params}:{params:Promise<{productId:string}>}){try{await getInventoryAdjustmentUser(true);return NextResponse.json(await detail(id((await params).productId)));}catch(e){if(e instanceof InventoryAdjustmentError)return NextResponse.json({error:e.message},{status:e.status});console.error(e);return NextResponse.json({error:"Unable to load product reviews"},{status:500});}}
