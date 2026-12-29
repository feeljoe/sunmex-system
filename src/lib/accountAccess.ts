import jwt from "jsonwebtoken";
import User from "@/models/User";
import {connectToDatabase} from "@/lib/db";

export function accountSessionValid(user:{isActive?:boolean;authVersion?:number}|null|undefined,version:unknown){
  // Existing accounts and tokens predate these fields; version zero preserves
  // their sessions until an administrator actually changes their access.
  return !!user&&user.isActive!==false&&(user.authVersion??0)===(version??0);
}
export async function verifyActiveBearer(token:string,secret:string){
  if(!token||!secret)throw new Error("Unauthorized");
  let decoded: string | jwt.JwtPayload;
  try { decoded=jwt.verify(token,secret); } catch {throw new Error("Unauthorized");}
  if(typeof decoded!=="object"||!decoded)throw new Error("Unauthorized");
  const id=decoded.userId??decoded.id??decoded._id;
  if(typeof id!=="string"||!/^[a-f0-9]{24}$/i.test(id))throw new Error("Unauthorized");
  await connectToDatabase();
  const user=await User.findById(id).select("-password");
  if(!accountSessionValid(user,decoded.authVersion))throw new Error("Unauthorized");
  return {user:user!,claims:{...decoded,userId:id,id,_id:id,role:user!.userRole,location:user!.location}};
}
