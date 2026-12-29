import {getServerSession} from "next-auth";
import {authOptions} from "@/lib/auth";
import {NextResponse} from "next/server";
export async function POST(){
  const session=await getServerSession(authOptions);
  if(!session?.user?.id)return NextResponse.json({error:"Unauthorized"},{status:401});
  return NextResponse.json({error:"Use a Load Request to load a truck. The old direct inventory loader is retired."},{status:409});
}
