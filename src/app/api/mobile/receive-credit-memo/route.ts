import {PATCH as receive} from "@/app/api/credit-memos/[id]/receive/route";
import {NextResponse} from "next/server";
export async function PATCH(req:Request){
  try{
    const body=await req.json();
    const id=body?.id;
    if(typeof id!=="string"||!/^[a-f0-9]{24}$/i.test(id))return NextResponse.json({error:"Invalid credit memo ID"},{status:400});
    const response=await receive(new Request(req.url,{method:"PATCH",headers:req.headers,body:JSON.stringify(body)}),{params:Promise.resolve({id})});
    const data=await response.json();
    return NextResponse.json(response.ok?data.creditMemo:data,{status:response.status});
  }catch(e:any){return NextResponse.json({error:e.message??"Unable to receive credit memo"},{status:400});}
}
