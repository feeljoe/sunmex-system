import {verifyActiveBearer} from "./accountAccess";
import { getServerSession } from "next-auth";
import { authOptions } from "./auth";

export async function authenticateMobile(req: Request) {
  const authHeader=req.headers.get("authorization");
  if(!authHeader?.startsWith("Bearer "))throw new Error("Unauthorized");
  const {user}=await verifyActiveBearer(authHeader.slice(7),process.env.JWT_SECRET!);
  return user;
}

// Use this at mobile-only route boundaries that previously lacked an auth check.
export async function mobileAccountAllowed(req: Request) {
  try {
    if(req.headers.get("authorization")?.startsWith("Bearer ")){
      await authenticateMobile(req);
      return true;
    }
    // Preserve legitimate web callers using a validated NextAuth session.
    const session=await getServerSession(authOptions);
    return !!session?.user?.id;
  } catch { return false; }
}
