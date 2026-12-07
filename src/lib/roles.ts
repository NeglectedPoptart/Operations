// The original roles. Their special rules (CRM manager powers, the daily
// reminder, the Mexico narrowing, Broker/Carrier's single page...) are tied
// to these keys. Roles created in the app are plain strings (see Role).
export type BuiltinRole =
  | "admin"
  | "operations"
  | "warehouse_qc"
  | "sales"
  | "accounting"
  | "buyer"
  | "executive"
  | "broker_carrier"
  | "mx"
  | "buyer_sales"
  | "qc_manager";

// Roles live in the `roles` table now and can be added from User Roles.
export type Role = string;

// Fallback names for the original roles (used if the roles table can't be read).
export const ROLES: { value: BuiltinRole; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "operations", label: "Operations" },
  { value: "warehouse_qc", label: "Warehouse/QC" },
  { value: "qc_manager", label: "Quality Control Manager" },
  { value: "sales", label: "Sales" },
  { value: "accounting", label: "Accounting" },
  { value: "buyer", label: "Buyer" },
  { value: "executive", label: "Executive" },
  { value: "broker_carrier", label: "Broker/Carrier" },
  { value: "mx", label: "MX" },
  { value: "buyer_sales", label: "Buyer/Sales" },
];

export type Tab =
  | "logistics"
  | "warehouse"
  | "qc"
  | "sales"
  | "management"
  | "compliance"
  | "buyers"
  | "marketing"
  | "accounting"
  | "meetings"
  | "mexico"
  | "shipping_receiving"
  | "crm"
  | "documents"
  | "submanagement"
  | "database"
  | "dashboard";

// A broker/carrier login is a fundamentally different shape of access than
// every other role - not "which tabs", but "exactly this one page and
// nothing else, not even Home" (see middleware.ts). Kept as its own
// constant rather than a Tab since it's a single hardcoded path, not a
// category of pages.
export const BROKER_CARRIER_PATH = "/logistics/broker-rate-entry";
// The Broker Pending List: what a carrier lands on, with their loads to sign / confirm / deliver.
export const BROKER_PENDING_PATH = "/logistics/broker-pending";
// The only pages (and anything beneath them) a Broker/Carrier login may open.
export const BROKER_CARRIER_PATHS = [BROKER_PENDING_PATH, BROKER_CARRIER_PATH];
export function brokerCarrierPathAllowed(pathname: string): boolean {
  // /api/version is the once-a-minute "is there a new version of HOPS" check every open tab makes (it only returns the build id).
  if (pathname === "/api/version") return true;
  return BROKER_CARRIER_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// The "Supreme Tab" (Workflow, Meal Plans, User Roles, Notifications, Reset
// Tools) is deliberately NOT part of the Tab/role system at all - it's
// locked to this one specific account regardless of role, so a second
// Admin login still can't see it. Same "hardcoded exception outside the tab
// system" shape as BROKER_CARRIER_PATH above, just gating a whole path
// prefix instead of a single page (see middleware.ts and NavBar.tsx).
export const SUPREME_EMAIL = "tcamph@harvestbestinc.com";
export const SUPREME_PATH_PREFIX = "/supreme";
// SubManagement (Agents, Activity Log) used to be locked to this account too. It is now a
// section a role can be given on User Roles, like any other (Agents sends email on the
// company's behalf and the Activity Log is an audit trail of other people, so give it
// with care).
// The Produce page lives inside Database but stays locked to this account.
export const SUPREME_PATH_PREFIXES = [SUPREME_PATH_PREFIX, "/database/produce"];

export function isSupremeUser(email: string | null): boolean {
  return email === SUPREME_EMAIL;
}

// The Games tab (Mancala) is also outside the Tab/role system: only these two accounts can open anything under /games.
export const GAMES_PATH_PREFIX = "/games";
export const GAMES_EMAILS = ["tcamph@harvestbestinc.com", "tsulay@harvestbestinc.com"];
export function canPlayGames(email: string | null): boolean {
  return !!email && GAMES_EMAILS.includes(email.trim().toLowerCase());
}

// What each role can open, besides Home (which is open to every
// authenticated role except broker_carrier - see the Draft Changes /
// permission levels round, and middleware.ts for the broker_carrier
// exception).
// Also what migration 128 seeds into the roles table, and the fallback when
// the table can't be read, so a database hiccup never locks anyone out.
export const DEFAULT_ROLE_TABS: Record<BuiltinRole, Tab[]> = {
  admin: [
    "logistics",
    "warehouse",
    "qc",
    "sales",
    "management",
    "compliance",
    "buyers",
    "marketing",
    "accounting",
    "meetings",
    "mexico",
    "shipping_receiving",
    "crm",
    "documents",
    "database",
    "dashboard",
  ],
  // Sees everything except Management. Gets CRM to browse/manage buckets
  // and pipelines, but - unlike Sales/Executive/Buyer-Sales - is never
  // itself a pipeline owner (see the assignable-users role filter in
  // crm/companies/page.tsx, which deliberately leaves "operations" out).
  operations: [
    "logistics",
    "warehouse",
    "qc",
    "sales",
    "compliance",
    "buyers",
    "marketing",
    "accounting",
    "meetings",
    "mexico",
    "crm",
    "database",
  ],
  // "mexico" here is deliberately narrower than every other role that has
  // it - middleware.ts additionally restricts Warehouse/QC to just
  // Arrivals and Orders, not Growers (see warehouseQcMexicoAllowed below).
  warehouse_qc: ["warehouse", "qc", "buyers", "meetings", "mexico"],
  // Everything Warehouse/QC has, plus editing the inspection plans (canEditQcPlans).
  qc_manager: ["warehouse", "qc", "buyers", "meetings", "mexico"],
  sales: ["sales", "qc", "buyers", "marketing", "meetings", "crm"],
  accounting: ["sales", "compliance", "accounting", "meetings"],
  buyer: ["warehouse", "qc", "sales", "buyers", "meetings"],
  // Sees everything except the full Logistics tab - gets Logistics
  // Oversight instead (Summary/Rate Summary/Customer Lumpers only, see
  // hasLogisticsOversight below), same as Sales and Buyer/Sales.
  executive: [
    "warehouse",
    "qc",
    "sales",
    "management",
    "compliance",
    "buyers",
    "marketing",
    "accounting",
    "meetings",
    "mexico",
    "crm",
    "documents",
  ],
  // No tabs at all - access to BROKER_CARRIER_PATH is a hardcoded exception
  // in middleware.ts, not tab-based like every other role.
  broker_carrier: [],
  // Mexico-side staff: Mexico plus the general-interest tabs (Meetings,
  // Marketing, Compliance, QC, Warehouse), same as every other role, home
  // dashboard included via the "no tab" exception below.
  mx: ["mexico", "meetings", "marketing", "compliance", "qc", "warehouse"],
  // Hybrid for staff who need both Buyer's tabs and full Sales access
  // (including CRM) rather than one or the other - the union of buyer's and
  // sales' tabs above.
  buyer_sales: ["warehouse", "qc", "sales", "buyers", "meetings", "marketing", "crm"],
};

// Warehouse/QC and Quality Control Manager share the daily reminder and the
// narrowed Mexico access (Arrivals/Orders only).
export function isWarehouseQcLike(role: Role | null): boolean {
  return role === "warehouse_qc" || role === "qc_manager";
}

// Who may create or change QC inspection plans (also enforced in the database).
export function canEditQcPlans(role: Role | null, email: string | null): boolean {
  return role === "qc_manager" || isSupremeUser(email);
}

export const ALL_TABS: Tab[] = [...DEFAULT_ROLE_TABS.admin, "submanagement"];

// What one role can open: whole sections (tabs), minus any single pages
// hidden inside them (menu hrefs such as "/sales/calculator").
export interface RoleAccess {
  tabs: Tab[];
  hiddenPages: string[];
  // Single pages the role can open even without their whole section.
  allowedPages: string[];
}

// The Supreme account is never limited by role settings.
export const FULL_ACCESS: RoleAccess = { tabs: ALL_TABS, hiddenPages: [], allowedPages: [] };

export function defaultAccess(role: Role | null): RoleAccess {
  const tabs = role ? DEFAULT_ROLE_TABS[role as BuiltinRole] : undefined;
  return { tabs: tabs ?? [], hiddenPages: [], allowedPages: [] };
}

export function canAccessTab(access: RoleAccess | null, tab: Tab): boolean {
  return !!access && access.tabs.includes(tab);
}

// Pages that moved into Database but are still governed by the section and page rules they had before (so exactly the
// same people can open them): new path -> old path.
const MOVED_PAGES: [string, string][] = [["/database/employee-files", "/management/employee-files"]];

export function accessPath(pathname: string): string {
  for (const [to, from] of MOVED_PAGES) {
    if (pathname === to || pathname.startsWith(`${to}/`)) return from + pathname.slice(to.length);
  }
  return pathname;
}

// A page given to the role one at a time (works without its whole section).
export function isPageAllowed(access: RoleAccess | null, pathname: string): boolean {
  const path = accessPath(pathname);
  return !!access && access.allowedPages.some((a) => path === a || path.startsWith(`${a}/`));
}

export function isPageHidden(access: RoleAccess | null, pathname: string): boolean {
  const path = accessPath(pathname);
  return !!access && access.hiddenPages.some((h) => path === h || path.startsWith(`${h}/`));
}

// Maps a request path to the Tab that governs it. Returns null for paths
// that aren't gated by a tab (Home, login) - those are open to any
// authenticated user regardless of role.
export function tabForPath(rawPathname: string): Tab | null {
  const pathname = accessPath(rawPathname);
  if (pathname.startsWith("/logistics")) return "logistics";
  if (pathname.startsWith("/warehouse")) return "warehouse";
  if (pathname.startsWith("/qc")) return "qc";
  if (pathname.startsWith("/sales")) return "sales";
  if (pathname.startsWith("/management")) return "management";
  if (pathname.startsWith("/compliance")) return "compliance";
  if (pathname.startsWith("/buyers")) return "buyers";
  if (pathname.startsWith("/marketing")) return "marketing";
  if (pathname.startsWith("/accounting")) return "accounting";
  if (pathname.startsWith("/meetings")) return "meetings";
  if (pathname.startsWith("/mexico")) return "mexico";
  if (pathname.startsWith("/shipping-receiving")) return "shipping_receiving";
  if (pathname.startsWith("/crm")) return "crm";
  if (pathname.startsWith("/documents")) return "documents";
  if (pathname.startsWith("/submanagement")) return "submanagement";
  if (pathname.startsWith("/database")) return "database";
  return null;
}

// Warehouse/QC has "mexico" in its ROLE_TABS, but only for Arrivals and
// Orders - not Growers, which stays reserved for roles with full Mexico
// access. A per-role path allowlist layered on top of the generic tab
// check (see middleware.ts), the same "hardcoded exception alongside the
// tab system" shape as BROKER_CARRIER_PATH/SUPREME_PATH_PREFIX, just
// narrowing one role's access to part of a tab instead of granting/denying
// the whole thing.
const WAREHOUSE_QC_MEXICO_PATHS = ["/mexico/arrivals", "/mexico/orders"];

export function warehouseQcMexicoAllowed(pathname: string): boolean {
  return WAREHOUSE_QC_MEXICO_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// The mirror shape of the exception above: Sales, Buyer/Sales, and
// Operations all have the "crm" tab, but Activity Tracking (per-salesperson
// stats) is narrower - Admin/Exec only, same as the Completed and DNS lists
// it summarizes.
export const CRM_ACTIVITY_PATH_PREFIX = "/crm/activity";

export function crmActivityAllowed(role: Role | null): boolean {
  return role === "admin" || role === "executive";
}

// Logistics Oversight: a read-mostly slice of Logistics (Summary, Freight
// Rates' Rate Summary view, Customer Lumpers) opened up to Sales,
// Buyer/Sales, and Executive - roles that otherwise have no Logistics
// access at all. Admin/Operations already see all of this (and everything
// else in Logistics) via the full "logistics" tab above, so this is
// additive only for roles that lack that tab, same "narrowing exception
// alongside the tab system" shape as the two functions above.
const LOGISTICS_OVERSIGHT_ROLES: Role[] = ["sales", "buyer_sales", "executive"];

export function hasLogisticsOversight(role: Role | null): boolean {
  return !!role && LOGISTICS_OVERSIGHT_ROLES.includes(role);
}

// Freight Rates itself is one page (not split by path) with two internal
// views - Rate Summary and Broker Tracker - so "just rate summary" for
// Oversight is enforced inside the page/RatesTabs, not here. This only
// gates which /logistics/* paths Oversight can reach at all.
export function logisticsOversightPathAllowed(pathname: string): boolean {
  if (pathname === "/logistics") return true;
  if (pathname === "/logistics/rates" || pathname.startsWith("/logistics/rates/")) return true;
  if (pathname === "/logistics/customer-lumpers" || pathname.startsWith("/logistics/customer-lumpers/")) return true;
  return false;
}

// Who may lay a page out for everyone (e.g. resize the columns on QC Inspection
// History) - also enforced in the database.
export function canEditLayouts(role: Role | null, email: string | null): boolean {
  return role === "admin" || isSupremeUser(email);
}
