import type { Role, Tab } from "./roles";

// The menu: every section and page, in order. Shared by the sidebar (NavBar)
// and the User Roles screen, so the pages a role can be given or denied are
// always exactly the pages the menu shows.

export interface NavItem {
  href: string;
  label: string;
  // Hides this one item from an otherwise-tab-eligible role - for a role
  // that gets only part of a tab's pages (e.g. Warehouse/QC's Mexico access
  // is Arrivals/Orders only, not Growers - see roles.ts's matching
  // middleware restriction, which is the real enforcement; this only
  // controls what shows in the sidebar).
  excludeRoles?: Role[];
  // Not shown in the sidebar (the page lives somewhere else now) but still listed on User Roles and the Dashboard picker.
  navHidden?: boolean;
  // Pages in one section with the same group are one menu entry with that name, shown as tabs on the page (PageTabs).
  group?: string;
  // Shown only to the Supreme account, even inside an otherwise
  // role-eligible category (see isSupremeUser in roles.ts).
  supremeOnly?: boolean;
  // Shown only to these roles (and the Supreme account), even inside a section
  // the role could otherwise open.
  onlyRoles?: Role[];
}

export interface NavCategory {
  label: string;
  href?: string;
  tab?: Tab;
  items?: NavItem[];
  // Outside the Tab/role system entirely - visible only to the one account
  // isSupremeUser recognizes, regardless of role (see roles.ts).
  supremeOnly?: boolean;
  // Outside the Tab/role system too - visible only to the accounts canPlayGames recognizes (see roles.ts).
  gamesOnly?: boolean;
  // Also shown to roles that have one of these other sections.
  orTabs?: Tab[];
}

// The Logistics Oversight roles (see roles.ts) only ever have the narrower
// slice of Logistics, never the full tab, so these items are excluded for
// them specifically rather than gated by canAccessTab like a normal item.
const LOGISTICS_OVERSIGHT_ONLY_ROLES: Role[] = ["sales", "buyer_sales", "executive"];

export const NAV: NavCategory[] = [
  { label: "Home", href: "/" },
  // Open to every staff login (not part of the role/tab system, like Home).
  { label: "Messages", href: "/messages" },
  // A blank scratch spreadsheet, open to every staff login like Messages.
  { label: "Workbook", href: "/workbook" },
  {
    // Open to every staff login (not part of the role/tab system, like Home and Messages) - what each person sees on it
    // is limited to the pages their role can open.
    label: "Dashboard",
    items: [{ href: "/dashboard", label: "Dashboard" }],
  },
  {
    label: "Logistics",
    tab: "logistics",
    items: [
      { href: "/logistics", label: "Summary" },
      { href: "/logistics/board", label: "List", excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES },
      { href: "/logistics/rates", label: "Freight Rates" },
      { href: "/logistics/broker-pending", label: "Broker Pending List", excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES },
      { href: "/logistics/scorecards", label: "Carrier Scorecards", excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES },
      { href: "/logistics/charges", label: "Load Charges", excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES },
      {
        href: "/logistics/broker-rate-entry",
        label: "Broker Rate Entry",
        navHidden: true, // in the Supreme Tab menu; carriers reach it from their own login
        excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES,
      },
      {
        href: "/logistics/freight-calculator",
        label: "Logistics Calculators",
        excludeRoles: LOGISTICS_OVERSIGHT_ONLY_ROLES,
      },
      { href: "/logistics/customer-lumpers", label: "Customer Lumpers" },
      { href: "/logistics/contracts", label: "Contracts" },
    ],
  },
  {
    label: "Warehouse",
    tab: "warehouse",
    items: [
      { href: "/warehouse/in-out-list", label: "In/Out List" },
      { href: "/warehouse/am-holdovers", label: "AM Holdovers" },
      { href: "/warehouse/repacks", label: "Repacks", group: "Repacks" },
      { href: "/warehouse/repack-inventory", label: "Repack Inventory", group: "Repacks" },
      { href: "/warehouse/cold-inventory", label: "Cold Inventory", group: "Warehouse Inventory" },
      { href: "/warehouse/broccoli-inventory", label: "Broccoli Inventory", group: "Warehouse Inventory" },
    ],
  },
  {
    label: "QC",
    tab: "qc",
    items: [
      { href: "/qc/agenda", label: "QC Agenda" },
      // Opened from the button on Inspection History.
      { href: "/qc/inspections/new", label: "New Inspection", navHidden: true },
      { href: "/qc/inspections", label: "Inspection History" },
      { href: "/qc/dashboard", label: "Quality Dashboard" },
      // Only the Quality Control Manager role (and the Supreme account) sees this.
      { href: "/qc/plans", label: "Inspection Plans", onlyRoles: ["qc_manager"] },
      { href: "/qc/old-age", label: "Old Age" },
    ],
  },
  {
    label: "Sales",
    tab: "sales",
    items: [
      { href: "/sales/fob-pharr", label: "FOB - Pharr" },
      { href: "/sales/delivered/houston", label: "Houston Delivered", group: "Delivered Prices" },
      { href: "/sales/delivered/dallas", label: "Dallas Delivered", group: "Delivered Prices" },
      { href: "/sales/delivered/east-coast", label: "East Coast Delivered", group: "Delivered Prices" },
      { href: "/sales/calculator", label: "Sales Calculator" },
      { href: "/sales/custom-sheets", label: "Custom Price Sheets" },
    ],
  },
  {
    label: "CRM",
    tab: "crm",
    items: [
      { href: "/crm/companies", label: "Companies" },
      {
        href: "/crm/activity",
        label: "Activity Tracking",
        excludeRoles: ["sales", "buyer_sales", "operations"],
      },
    ],
  },
  {
    label: "Buyers",
    tab: "buyers",
    items: [
      { href: "/buyers/price-sheets", label: "Price Sheets" },
      { href: "/buyers/vendor-catalog", label: "Vendor Catalog" },
      { href: "/buyers/buyers-list", label: "Buyers List" },
    ],
  },
  {
    label: "Management",
    tab: "management",
    items: [
      { href: "/management/callout-sheet", label: "Callout Sheet" },
      { href: "/management/schedules", label: "Schedules" },
      { href: "/management/performance-reviews", label: "Performance Reviews" },
      { href: "/management/employee-files", label: "Employee Files", navHidden: true },
      { href: "/management/org-chart", label: "Org Chart" },
      { href: "/management/employee-hours", label: "Employee Hours" },
      { href: "/management/costs", label: "Costs" },
    ],
  },
  {
    label: "SubManagement",
    tab: "submanagement",
    items: [
      { href: "/submanagement/agents", label: "Agents" },
      { href: "/submanagement/whatsapp", label: "WhatsApp Groups" },
      { href: "/submanagement/activity-log", label: "Activity Log", group: "History" },
      { href: "/submanagement/change-history", label: "Change History", group: "History" },
      { href: "/submanagement/scheduled-emails", label: "Scheduled Emails" },
    ],
  },
  { label: "Documents", href: "/documents", tab: "documents" },
  {
    label: "Compliance",
    tab: "compliance",
    items: [
      { href: "/compliance/pas-files", label: "PAS Files" },
      { href: "/compliance/food-safety", label: "Food Safety" },
    ],
  },
  {
    label: "Accounting",
    tab: "accounting",
    items: [
      { href: "/accounting/ar", label: "Accounts Receivable" },
      { href: "/accounting/pending-to-invoice", label: "Pending to Invoice" },
      { href: "/accounting/ap", label: "Accounts Payable" },
      { href: "/accounting/pay-lists", label: "Pay Lists" },
      { href: "/accounting/logistics-invoicing", label: "Logistics Invoicing" },
      { href: "/accounting/hbw", label: "HBW" },
      { href: "/accounting/hbw-calculator", label: "HBW Calculator" },
    ],
  },
  {
    label: "Marketing",
    tab: "marketing",
    items: [
      { href: "/marketing/assets", label: "Brand Assets" },
      { href: "/marketing/email", label: "Email Campaigns" },
      { href: "/marketing/signatures", label: "Email Signatures" },
    ],
  },
  {
    label: "Meetings",
    tab: "meetings",
    items: [{ href: "/meetings/weekly-company-call", label: "Weekly Company Call" }],
  },
  {
    label: "Mexico",
    tab: "mexico",
    items: [
      { href: "/mexico/arrivals", label: "Arrivals" },
      { href: "/mexico/orders", label: "Orders" },
      { href: "/mexico/growers", label: "Growers", excludeRoles: ["warehouse_qc", "qc_manager"] },
      { href: "/mexico/carton-inventory", label: "Carton Inventory", excludeRoles: ["warehouse_qc", "qc_manager"] },
      { href: "/mexico/ap-summary", label: "AP Summary", excludeRoles: ["warehouse_qc", "qc_manager"] },
    ],
  },
  {
    label: "ERP",
    tab: "shipping_receiving",
    items: [
      { href: "/shipping-receiving/inventory", label: "Inventory" },
      { href: "/shipping-receiving/in-out-list", label: "Inbounds/Outbounds" },
      { href: "/shipping-receiving/documents", label: "Documents" },
      { href: "/shipping-receiving/shipping", label: "Shipping" },
    ],
  },
  // One menu entry, no drop-down: the Database page itself is where you pick Carriers, Produce and the rest.
  { label: "Database", href: "/database", tab: "database", orTabs: ["management"] },
  {
    label: "Games",
    gamesOnly: true,
    items: [{ href: "/games/mancala", label: "Mancala" }],
  },
  {
    label: "Supreme Tab",
    supremeOnly: true,
    items: [
      { href: "/supreme/weekly-reports", label: "Weekly Reports" },
      { href: "/supreme/upper-management-activity", label: "Upper Mgmt Activity" },
      { href: "/supreme/workflow", label: "Workflow" },
      { href: "/supreme/meal-plans", label: "Meal Plans" },
      { href: "/supreme/users", label: "User Roles" },
      { href: "/supreme/security", label: "Security" },
      { href: "/supreme/notifications", label: "Notifications" },
      { href: "/supreme/devices", label: "Devices" },
      { href: "/supreme/reset", label: "Reset Tools" },
      { href: "/supreme/scare", label: "Scare" },
      { href: "/logistics/broker-rate-entry", label: "Broker Rate Entry" },
    ],
  },
];
