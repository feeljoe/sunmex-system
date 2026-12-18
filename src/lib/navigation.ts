import {
    ChartBarIcon,
    BookOpenIcon,
    ClipboardDocumentListIcon,
    ArchiveBoxIcon,
    MapIcon,
    ShoppingCartIcon,
    TruckIcon,
    BuildingStorefrontIcon,
    PresentationChartLineIcon,
    CalculatorIcon,
  } from "@heroicons/react/24/outline";
  
  export const NAVIGATION = [
    {
      label: "Dashboard",
      href: "/pages/dashboard",
      icon: ChartBarIcon,
      roles: ["admin", "owner"],
    },
    {
      label: "Catalogues",
      href: "/pages/catalogues",
      icon: BookOpenIcon,
      roles: ["admin"],
    },
    {
      label: "Management",
      href: "/pages/management",
      icon: ClipboardDocumentListIcon,
      roles: ["admin"],
    },
    {
      label: "Inventory",
      href: "/pages/inventory",
      icon: ArchiveBoxIcon,
      roles: ["admin"],
    },
    {
      label: "Routes",
      href: "/pages/routes",
      icon: MapIcon,
      roles: ["admin"],
    },
    {
      label: "Sales",
      href: "/pages/sales",
      icon: ShoppingCartIcon,
      roles: ["admin", "vendor", "onRoute"],
    },
    {
      label: "Drivers",
      href: "/pages/drivers",
      icon: TruckIcon,
      roles: ["admin", "driver"],
    },
    {
      label: "Warehouse",
      href: "/pages/warehouse",
      icon: BuildingStorefrontIcon,
      roles: ["admin", "warehouse"],
    },
    {
      label: "Reports",
      href: "/pages/reports",
      icon: PresentationChartLineIcon,
      roles: ["admin"],
    },
    {
      label: "Accounting",
      href: "/pages/accounting",
      icon: CalculatorIcon,
      roles: ["admin"],
    },
  ];
  
  export function getNavigation(role: string) {
    return NAVIGATION.filter(item =>
      item.roles.includes(role)
    );
  }
  
  export function isActiveRoute(
    pathname: string,
    href: string
  ) {
    return (
      pathname === href ||
      pathname.startsWith(`${href}/`)
    );
  }