export interface SidebarProfile {
    name: string;
    role: string;
    avatar: {
      id: string;
      name: string;
      imageUrl: string;
    } | null;
  }