"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bars3Icon,
  ChevronRightIcon,
} from "@heroicons/react/24/outline";

import {
  getPageTitle,
  getPageAncestors,
} from "@/lib/pageTitles";

export default function NavBar({
  role,
  onOpenSidebar,
}: {
  role: string;
  onOpenSidebar: () => void;
}) {
  const pathname = usePathname();
  const title = getPageTitle(pathname, role);
  const ancestors = getPageAncestors(pathname);

  const parent = ancestors[ancestors.length - 1];

  return (
    <header
      className="
        sticky top-0 z-30 w-full shrink-0
        rounded-t-3xl bg-white
        pt-[env(safe-area-inset-top)]
      "
    >
      <div className="flex h-12 min-w-0 items-center gap-3 px-3 lg:px-5">

        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label="Open navigation menu"
          className="
            flex size-10 shrink-0 items-center
            justify-center rounded-lg
            hover:bg-white/10 lg:hidden
          "
        >
          <Bars3Icon className="size-7" />
        </button>

        {/* Desktop breadcrumbs */}
        <nav
          aria-label="Breadcrumb"
          className="hidden min-w-0 items-center gap-2 lg:flex"
        >
          {ancestors.map(item => (
            <div
              key={item.href}
              className="flex items-center gap-2"
            >
              <Link
                href={item.href}
                className="text-sm text-gray-300 hover:text-white"
              >
                {item.label}
              </Link>

              <ChevronRightIcon className="size-4 text-gray-500" />
            </div>
          ))}

          <h1 className="truncate text-xl font-semibold">
            {title}
          </h1>
        </nav>

        {/* Mobile title */}
        <div className="min-w-0 flex flex-1 items-center gap-1 lg:hidden">
          {parent && (
            <Link
              href={parent.href}
              className="block truncate text-[13px] text-gray-300"
            >
              {parent.label}
            </Link>
          )}

          <ChevronRightIcon className="size-4 text-gray-400" />

          <h1 className="truncate font-semibold leading-tight">
            {title}
          </h1>
        </div>

      </div>
    </header>
  );
}