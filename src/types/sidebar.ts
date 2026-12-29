import type { Persona } from "@/lib/avatar/persona";
export interface SidebarProfile {
    name: string;
    role: string;
    avatarMode: "catalog" | "personal";
    personalAvatar: Persona | null;
    avatar: {
      id: string;
      name: string;
      imageUrl: string;
    } | null;
  }