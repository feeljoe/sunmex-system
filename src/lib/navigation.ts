import { ROLE_DEFAULT_ROUTE } from "@/lib/roleRedirect";
import { Role } from "@/types/roles";

const ROOT_ROUTE = "/pages";

const PARENT_ROUTES: Record<string, string> = {
  // Sales
  "/pages/sales": "/pages/dashboard",
  "/pages/sales/preorders": "/pages/sales",
  "/pages/sales/creditmemo": "/pages/sales",

  // Other main modules
  "/pages/warehouse": "/pages/dashboard",
  "/pages/drivers": "/pages/dashboard",
  "/pages/inventory": "/pages/dashboard",
  "/pages/catalogues": "/pages/dashboard",
  "/pages/management": "/pages/dashboard",
  "/pages/routes": "/pages/dashboard",
};

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function isWithinRoute(
  pathname: string,
  route: string
): boolean {
  return (
    pathname === route ||
    pathname.startsWith(`${route}/`)
  );
}

export function getBackRoute(
  pathname: string,
  role: Role
): string | null {
  const currentPath = normalizePath(pathname);
  const homeRoute = ROLE_DEFAULT_ROUTE[role];

  if (!homeRoute) return null;

  // Never navigate above the user's home page.
  if (currentPath === homeRoute) {
    return null;
  }

  // Non-admin users cannot navigate outside
  // their designated main section.
  if (
    role !== "admin" &&
    !isWithinRoute(currentPath, homeRoute)
  ) {
    return homeRoute;
  }

  // Use an explicitly configured parent route.
  let parentRoute = PARENT_ROUTES[currentPath];

  // Otherwise, find the nearest configured ancestor.
  if (!parentRoute) {
    const matchingRoute = Object.keys(PARENT_ROUTES)
      .filter((route) =>
        currentPath.startsWith(`${route}/`)
      )
      .sort((a, b) => b.length - a.length)[0];

    parentRoute = matchingRoute || homeRoute;
  }

  // Do not navigate to /pages directly.
  if (parentRoute === ROOT_ROUTE) {
    return homeRoute;
  }

  // Enforce role-specific navigation boundaries.
  if (
    role !== "admin" &&
    !isWithinRoute(parentRoute, homeRoute)
  ) {
    return homeRoute;
  }

  // Avoid navigating to the same page.
  if (parentRoute === currentPath) {
    return null;
  }

  return parentRoute;
}