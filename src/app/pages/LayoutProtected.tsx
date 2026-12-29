"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

import Sidebar from "@/app/components/Sidebar";
import NavBar from "@/app/components/NavBar";
import { SidebarContext } from "@/app/components/SideBarContext";
import { Providers } from "../providers";

import type { SidebarProfile } from "@/types/sidebar";

import AvatarSelector from "@/app/components/AvatarSelector";
import { FloatingAddProvider } from "../components/FloatingAddContext";

export default function AppLayout({
  children,
  profile,
}: {
  children: React.ReactNode;
  profile: SidebarProfile;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [avatarOpen, setAvatarOpen] = useState(false);

  const pathname = usePathname();

  const drawerRef = useRef<HTMLDialogElement>(null);

  // Close the mobile drawer after navigation.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    const drawer = drawerRef.current;

    if (!drawer) return;

    if (mobileOpen && !drawer.open) {
      drawer.showModal();
    } else if (!mobileOpen && drawer.open) {
      drawer.close();
    }
  }, [mobileOpen]);

  // Prevent the mobile drawer from remaining open
  // when resizing to desktop.
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");

    const handleResize = () => {
      if (media.matches) {
        setMobileOpen(false);
      }
    };

    media.addEventListener("change", handleResize);

    return () =>
      media.removeEventListener("change", handleResize);
  }, []);

  const openAvatarSelector = () => {
    setMobileOpen(false);
    setAvatarOpen(true);
  };

  return (
    <Providers>
      <SidebarContext.Provider value={{ sidebarOpen }}>

        <div className="flex h-[100dvh] w-full overflow-hidden">

          {/* Desktop sidebar */}
          <div className="hidden shrink-0 lg:block">
            <Sidebar
              profile={profile}
              isOpen={sidebarOpen}
              toggleSidebar={() =>
                setSidebarOpen(previous => !previous)
              }
              onEditAvatar={openAvatarSelector}
            />
          </div>

          {/* Mobile sidebar */}
          <dialog
            ref={drawerRef}
            aria-label="Navigation menu"
            onClose={() => setMobileOpen(false)}
            onClick={event => {
              if (event.target === event.currentTarget) {
                setMobileOpen(false);
              }
            }}
            className="
              fixed inset-y-0 left-0 m-0
              h-[100dvh] max-h-none
              w-64 max-w-[85vw] border-0 p-0
              bg-transparent backdrop:bg-black/50 ease-in-out
            "
          >
            <Sidebar
              profile={profile}
              isOpen={true}
              mobile={true}
              toggleSidebar={() => setMobileOpen(false)}
              onNavigate={() => setMobileOpen(false)}
              onEditAvatar={openAvatarSelector}
            />
          </dialog>

          {/* Main workspace */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col p-1 bg-(--quarteary)">

            <NavBar
              role={profile.role}
              onOpenSidebar={() => setMobileOpen(true)}
            />
            <FloatingAddProvider
              role={profile.role}
              hidden={mobileOpen || avatarOpen}
            >
              <main
                className="
                  flex min-h-0 min-w-0 flex-1 flex-col
                  overflow-auto bg-white rounded-b-3xl
                  pb-[env(safe-area-inset-bottom)]
                "
              >
                {children}
              </main>
            </FloatingAddProvider>
          </div>

          {avatarOpen && (
            <AvatarSelector
            name={profile.name}
            currentAvatar={profile.avatar}
            currentMode={profile.avatarMode}
            personalAvatar={profile.personalAvatar}
            onClose={() => setAvatarOpen(false)}
            />
          )}

        </div>

      </SidebarContext.Provider>
    </Providers>
  );
}
