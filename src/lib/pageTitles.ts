const PAGE_TITLES: Record<string, string> = {
    "/pages/dashboard": "Dashboard",
  
    // Catalogues
    "/pages/catalogues": "Catalogues",
    "/pages/catalogues/products": "Products",
    "/pages/catalogues/products/add-product": "New Product",
    "/pages/catalogues/brands": "Brands",
    "/pages/catalogues/brands/add-brand": "New Brand",
    "/pages/catalogues/categories": "Categories",
  
    // Management
    "/pages/management": "Management",
    "/pages/management/company": "Company",
    "/pages/management/chains": "Chains",
    "/pages/management/clients": "Clients",
    "/pages/management/users": "Users",
    "/pages/management/suppliers": "Suppliers",
    "/pages/management/payment-terms": "Payment Terms",
    "/pages/management/pricing-lists": "Pricing Lists",
    "/pages/management/scheduled-pricing-lists":
      "Scheduled Pricing Lists",
    "/pages/management/commissions": "Commissions",
    "/pages/management/bonuses-deductions":
      "Bonuses / Deductions",
    "/pages/management/avatars": "Avatars",
  
    // Inventory
    "/pages/inventory": "Inventory",
    "/pages/inventory/inventory": "Product Inventory",
    "/pages/inventory/foreign-inventory": "Foreign Inventory",
    "/pages/inventory/load-requests": "Load Requests",
    "/pages/inventory/load-requests/create": "New Load Request",
    "/pages/inventory/inventory-adjustments":
      "Inventory Adjustments",
    "/pages/inventory/inactive-inventory-reconciliation":
      "Inactive Inventory Reconciliation",
    "/pages/inventory/supplier-orders": "Supplier Orders",
    "/pages/inventory/supplier-receipts": "Supplier Receipts",
  
    // Sales
    "/pages/sales": "Sales",
    "/pages/sales/preorders": "Preorders",
    "/pages/sales/preorders/add-preorder": "New Preorder",
    "/pages/sales/creditmemo": "Credit Memos",
    "/pages/sales/creditmemo/add-creditmemo": "New Credit Memo",
    "/pages/sales/direct-sales": "Direct Sales",
    "/pages/sales/direct-sales/new": "New Direct Sale",
    "/pages/sales/load-truck": "Load Truck",
    "/pages/sales/shopify": "Shopify Orders",
  
    // Warehouse
    "/pages/warehouse": "Warehouse",
    "/pages/warehouse/preorders": "Picking Preorders",
    "/pages/warehouse/load-requests": "Prepare Load Requests",
    "/pages/warehouse/inactive-inventory-reconciliation": "Inactive Inventory Reconciliation",
    "/pages/warehouse/returns": "Warehouse Returns",
    "/pages/warehouse/truckload": "Truck Loading",
  
    // Other modules
    "/pages/routes": "Routes",
    "/pages/drivers": "Driver Routes",
    "/pages/reports": "Reports",
    "/pages/reports/general": "General Report",
    "/pages/accounting": "Accounting",
    "/pages/accounting/orders": "Accounting Orders",
    "/pages/accounting/payroll": "Payroll",
    "/pages/accounting/suppliers": "Supplier Accounting",
  };
  
  const DYNAMIC_TITLES = [
    {
      pattern: /^\/pages\/sales\/preorders\/edit\/[^/]+$/,
      title: "Edit Preorder",
    },
    {
      pattern: /^\/pages\/sales\/creditmemo\/edit\/[^/]+$/,
      title: "Edit Credit Memo",
    },
    {
      pattern: /^\/pages\/sales\/direct-sales\/edit\/[^/]+$/,
      title: "Edit Direct Sale",
    },
    {
      pattern: /^\/pages\/inventory\/load-requests\/[^/]+\/review$/,
      title: "Review Load Request",
    },
  ];
  
  export function getPageTitle(
    pathname: string,
    role?: string
  ): string {
    const path = pathname.replace(/\/+$/, "");
  
    if (
      role === "owner" &&
      path === "/pages/dashboard"
    ) {
      return "Owner Dashboard";
    }
  
    if (PAGE_TITLES[path]) {
      return PAGE_TITLES[path];
    }
  
    const dynamicPage = DYNAMIC_TITLES.find(
      item => item.pattern.test(path)
    );
  
    if (dynamicPage) {
      return dynamicPage.title;
    }
  
    // Fallback for new pages not yet registered.
    return (
      path
        .split("/")
        .filter(Boolean)
        .pop()
        ?.replace(/-/g, " ")
        .replace(/\b\w/g, char => char.toUpperCase())
      ?? "Sunmex"
    );
  }
  
  export function getPageAncestors(pathname: string) {
    const path = pathname.replace(/\/+$/, "");
    const segments = path.split("/").filter(Boolean);
  
    const ancestors: { href: string; label: string }[] = [];
  
    for (let i = 2; i < segments.length; i++) {
      const href = "/" + segments.slice(0, i).join("/");
  
      if (PAGE_TITLES[href]) {
        ancestors.push({
          href,
          label: PAGE_TITLES[href],
        });
      }
    }
  
    return ancestors;
  }