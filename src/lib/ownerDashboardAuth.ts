import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";

export async function requireOwnerDashboard() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!["admin", "owner"].includes(session.user.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  await connectToDatabase();
  const user = await User.findById(session.user.id).select("userRole").lean() as {userRole?: string} | null;
  if (!user || user.userRole !== session.user.role) return NextResponse.json({ error: "Session expired; please sign in again" }, { status: 403 });
  return null;
}
