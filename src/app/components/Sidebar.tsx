"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";

import {
  Bars3Icon,
  XMarkIcon,
  ArrowRightStartOnRectangleIcon,
  ChevronRightIcon,
} from "@heroicons/react/24/outline";

import {
  getNavigation,
  isActiveRoute,
} from "@/lib/navigation";

import PersonaPortrait from "./PersonaPortrait";
import type { SidebarProfile } from "@/types/sidebar";

interface SidebarProps {
  profile: SidebarProfile;
  isOpen: boolean;
  toggleSidebar: () => void;
  onNavigate?: () => void;
  onEditAvatar: () => void;
  mobile?: boolean;
}

export default function Sidebar({
  profile,
  isOpen,
  toggleSidebar,
  onNavigate,
  onEditAvatar,
  mobile = false,
}: SidebarProps) {
  const pathname = usePathname();
  const expanded = mobile || isOpen;

  const items = getNavigation(profile?.role);

  const fullName = `${profile.name}`.trim();
  const name = profile.name.split(" ");

  const initials =
    `${name[0]?.[0] ?? ""}${name[1]?.[0] ?? ""}`
      .toUpperCase();

  return (
    <aside
      className={`
        flex h-[100dvh] shrink-0 flex-col
        overflow-hidden bg-(--quarteary)
        text-white
        pt-[env(safe-area-inset-top)]
        pb-[env(safe-area-inset-bottom)]
        transition-[width] duration-300 ease-in-out
        ${expanded ? "w-64" : "w-16"}
      `}
    >
      {/* Sidebar header */}
      <div
        className={`
          flex h-14 shrink-0 items-center px-3
          ${expanded ? "justify-between" : "justify-center"}
        `}
      >
        {expanded && (
          <div className="min-w-0">
            <span className="block truncate text-lg font-bold tracking-wide">
              SUNMEX
            </span>
            <span className="block text-xs text-gray-300">
              ERP System
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={toggleSidebar}
          aria-expanded={expanded}
          aria-label={expanded ? "Close navigation" : "Open navigation"}
          className="
            flex size-10 shrink-0 items-center
            justify-center rounded-xl
            hover:bg-white/20 cursor-pointer
          "
        >
          {mobile ? (
            <XMarkIcon className="size-6" />
          ) : (
            <Bars3Icon className="size-10" />
          )}
        </button>
      </div>

      {/* Navigation */}
      <nav
        aria-label="Main navigation"
        className="
          flex-1 min-h-0 space-y-2
          overflow-y-auto px-2 py-3
        "
      >
        {items.map(item => {
          const Icon = item.icon;

          const active = isActiveRoute(
            pathname,
            item.href
          );

          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.label}
              aria-current={
                pathname === item.href
                  ? "page"
                  : undefined
              }
              onClick={onNavigate}
              className={`
                flex h-12 items-center rounded-xl
                px-2 transition-colors
                ${expanded ? "gap-3" : "justify-center"}
                ${
                  active
                    ? "bg-white/15 text-white"
                    : "text-gray-300 hover:bg-white/10 hover:text-white"
                }
              `}
            >
              <Icon className="size-7 shrink-0" />

              {expanded && (
                <span className="truncate text-sm font-medium">
                  {item.label}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* User footer */}
      <footer className="shrink-0 space-y-2 border-t border-white/10 p-2">

        {/* Profile and avatar */}
        <button
          type="button"
          title="Change avatar"
          onClick={onEditAvatar}
          className={`
            flex w-full items-center rounded-xl
            p-2 hover:bg-white/10
            ${expanded ? "gap-3" : "justify-center"}
          `}
        >
          <div
            className="
              flex size-10 shrink-0 items-center
              justify-center overflow-hidden
              rounded-full bg-(--secondary)
              text-(--quarteary)
            "
          >
            {profile.avatarMode === "personal" && profile.personalAvatar ? (
              <PersonaPortrait persona={profile.personalAvatar} className="size-full" />
            ) : profile.avatar ? (
              <img
                src={profile.avatar.imageUrl}
                alt=""
                className="size-full object-cover"
              />
            ) : (
              <span className="text-sm font-bold">
                {initials || "U"}
              </span>
            )}
          </div>

          {expanded && (
            <>
              <div className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-semibold">
                  {fullName}
                </p>
                <p className="truncate text-xs text-gray-400">
                  Change avatar
                </p>
              </div>

              <ChevronRightIcon className="size-4 shrink-0" />
            </>
          )}
        </button>

        {/* Logout */}
        <button
          type="button"
          title="Logout"
          onClick={() =>
            signOut({ callbackUrl: "/auth/login" })
          }
          className={`
            flex h-10 w-full items-center rounded-xl
            px-2 text-gray-300
            transition-colors
            hover:bg-red-600 hover:text-white cursor-pointer
            ${expanded ? "gap-3" : "justify-center"}
          `}
        >
          <ArrowRightStartOnRectangleIcon className="size-6 shrink-0" />

          {expanded && (
            <span className="text-sm font-medium">
              Logout
            </span>
          )}
        </button>
      </footer>
    </aside>
  );
}