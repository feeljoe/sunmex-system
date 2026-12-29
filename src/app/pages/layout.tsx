import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { redirect } from "next/navigation";
import User from "@/models/User";
import Avatar from "@/models/Avatar";
import { parsePersona } from "@/lib/avatar/persona";

import AppLayout from "./LayoutProtected";

import type { SidebarProfile } from "@/types/sidebar";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect("/auth/login");
  }
  await connectToDatabase();
  const user = await User.findById(session.user.id).select("firstName lastName avatar avatarMode personalAvatar").lean();
  if (!user) {
    return (
      <div className="p-5 text-center">User account not found.</div>
    );
  }
  const avatar = user.avatar ? await Avatar.findById(user.avatar).select("name imageUrl").lean() : null;
  const personalAvatar = parsePersona(user.personalAvatar);
  const profile: SidebarProfile = {
    avatarMode: user.avatarMode === "personal" && personalAvatar ? "personal" : "catalog",
    personalAvatar,
    name: `${user.firstName} ${user.lastName}`,
    role: session.user.role,
    avatar: avatar ? {
      id: String(avatar._id),
      name: avatar.name,
      imageUrl: avatar.imageUrl,
    } : null,
  };
  
  return (
    <AppLayout profile={profile}>
      {children}
    </AppLayout>
  );
}
