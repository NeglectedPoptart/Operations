import type { DashboardData } from "@/lib/dashboardTypes";

// What the Web shows when you hover a bubble: a one-line summary of the section or page, plus live numbers where the
// dashboard already has them.

export const SECTION_INFO: Record<string, string> = {
  Messages: "Chat with the team.",
  Logistics: "Loads, carriers, freight rates, charges and the calculators.",
  Warehouse: "Orders going out, holdovers, repacks and the cold room.",
  QC: "Agenda, inspections, the quality dashboard and old-age product.",
  Sales: "FOB and Delivered price sheets and the sales calculator.",
  CRM: "Customer companies and sales activity.",
  Buyers: "Vendor price sheets, the buyers list and local inbounds.",
  Management: "Callouts, schedules, reviews, employee files and costs.",
  SubManagement: "The HOPS agents, WhatsApp groups and the activity log.",
  Documents: "Company documents.",
  Compliance: "PAS files and food safety.",
  Accounting: "Receivables, payables, pay lists and logistics invoicing.",
  Marketing: "Brand assets and email campaigns.",
  Meetings: "The weekly company call.",
  Mexico: "Arrivals, orders, growers and cartons out of Mexico.",
  ERP: "Inventory, inbounds, order entry, PO entry and shipping.",
  Games: "Just for fun.",
  "Supreme Tab": "Owner-only tools: users, security, devices, reports.",
};

export const PAGE_INFO: Record<string, string> = {
  "/messages": "Chat with the team.",
  "/documents": "Company documents.",
  "/logistics": "Summary of every load by status.",
  "/logistics/board": "The load list: every load on the road, with ETAs and PODs.",
  "/logistics/rates": "Freight rates by lane, carriers' rates and local freight.",
  "/logistics/broker-pending": "Loads waiting on a broker.",
  "/logistics/charges": "Extra charges added to loads.",
  "/logistics/broker-rate-entry": "Enter a broker's rates.",
  "/logistics/freight-calculator": "Work out freight cost for a trip.",
  "/logistics/weight-calculator": "Pallet and load weight calculator.",
  "/logistics/customer-lumpers": "Customers' lumper (unloading) details.",
  "/logistics/contracts": "Carrier and customer contracts.",
  "/warehouse/orders": "Orders to ship today, tomorrow and later.",
  "/warehouse/am-holdovers": "Product held over from the morning.",
  "/warehouse/repack-inventory": "What's in repack inventory.",
  "/warehouse/repacks": "Repack jobs and requests.",
  "/warehouse/cold-inventory": "Cold room stock and any issues.",
  "/warehouse/broccoli-inventory": "Broccoli on hand.",
  "/qc/agenda": "Today's inbounds to inspect.",
  "/qc/inspections/new": "Start a new quality inspection.",
  "/qc/inspections": "Every past inspection and its report.",
  "/qc/dashboard": "Quality trends and results over time.",
  "/qc/plans": "Set up inspection plans.",
  "/qc/old-age": "Product getting old and what to do about it.",
  "/sales/fob-pharr": "Today's FOB Pharr prices.",
  "/sales/delivered/houston": "Houston delivered price sheet.",
  "/sales/delivered/dallas": "Dallas delivered price sheet.",
  "/sales/delivered/east-coast": "East Coast delivered price sheet.",
  "/sales/calculator": "Price a load for a customer.",
  "/sales/custom-sheets": "Customer-specific price sheets.",
  "/crm/companies": "Customer and prospect companies.",
  "/crm/activity": "Who talked to whom, and when.",
  "/buyers/price-sheets": "Vendors' price sheets compared.",
  "/buyers/vendor-catalog": "What each vendor sells.",
  "/buyers/buyers-list": "What the buyers still need to buy.",
  "/buyers/local-inbounds": "Local product coming in.",
  "/management/callout-sheet": "Who called out and who is on PTO.",
  "/management/schedules": "Employee schedules.",
  "/management/performance-reviews": "Performance reviews.",
  "/management/employee-files": "Employee files.",
  "/management/org-chart": "Who reports to whom.",
  "/management/employee-hours": "Hours worked.",
  "/management/costs": "Company costs.",
  "/submanagement/agents": "The HOPS agents: what they sent and what is waiting.",
  "/submanagement/whatsapp": "WhatsApp group tools.",
  "/submanagement/activity-log": "Audit trail of what people did in HOPS.",
  "/compliance/pas-files": "PAS files and what needs contact.",
  "/compliance/food-safety": "Food safety records.",
  "/accounting/ar": "Accounts receivable: who owes us, by age.",
  "/accounting/pending-to-invoice": "Loads ready to be invoiced.",
  "/accounting/ap": "Accounts payable.",
  "/accounting/pay-lists": "Pay lists.",
  "/accounting/logistics-invoicing": "Carrier invoices and statements.",
  "/accounting/hbw": "HBW accounting.",
  "/marketing/assets": "Brand assets and packaging.",
  "/marketing/email": "Email campaigns and the audience list.",
  "/meetings/weekly-company-call": "Weekly company call lanes and notes.",
  "/mexico/arrivals": "This week's arrivals from Mexico.",
  "/mexico/orders": "Mexico orders.",
  "/mexico/growers": "Growers.",
  "/mexico/carton-inventory": "Carton inventory.",
  "/mexico/ap-summary": "Mexico payables summary.",
  "/shipping-receiving/inventory": "ERP inventory.",
  "/shipping-receiving/inbounds": "Enter and receive inbounds.",
  "/shipping-receiving/order-entry": "Enter customer orders.",
  "/shipping-receiving/po-entry": "Enter purchase orders.",
  "/shipping-receiving/shipping": "Shipping.",
  "/games/mancala": "Mancala.",
  "/database": "The shared database every part of HOPS reads from.",
  "/database/carriers": "Every carrier's profile: contacts, locations, billing address and statements.",
  "/database/produce": "Commodities, varieties, sizes, cartons and product labels.",
  "/supreme/weekly-reports": "Weekly reports.",
  "/supreme/upper-management-activity": "What upper management has been doing in HOPS.",
  "/supreme/workflow": "Workflow.",
  "/supreme/meal-plans": "Meal plans.",
  "/supreme/users": "Users and what each role can see.",
  "/supreme/security": "Security alerts and logins.",
  "/supreme/notifications": "Notifications.",
  "/supreme/devices": "Company devices.",
  "/supreme/reset": "Reset tools.",
  "/supreme/scare": "Scare.",
};

const n = (x: number) => x.toLocaleString("en-US");
const money = (x: number) => `$${Math.round(x).toLocaleString("en-US")}`;

// Live numbers for a section label or a page path, when the dashboard has them.
export function liveLine(key: string, d: DashboardData | null): string | null {
  if (!d) return null;
  switch (key) {
    case "Logistics":
    case "/logistics":
    case "/logistics/board":
      return d.loads ? `${n(d.loads.onRoad)} on the road · ${n(d.loads.podPending)} waiting on a POD` : null;
    case "Warehouse":
    case "/warehouse/orders":
      return d.orders ? `${n(d.orders.today)} orders today · ${n(d.orders.tomorrow)} tomorrow · ${n(d.orders.all)} open` : null;
    case "/warehouse/cold-inventory":
      return d.cold ? `${n(d.cold.items)} items · ${n(d.cold.issues)} issues · ${n(d.cold.dumps)} to dump` : null;
    case "QC":
    case "/qc/inspections":
    case "/qc/dashboard":
      return d.qc ? `${n(d.qc.total)} inspections today · ${n(d.qc.pass)} pass · ${n(d.qc.caution)} caution · ${n(d.qc.fail)} fail` : null;
    case "Mexico":
    case "/mexico/arrivals":
      return d.arrivals ? `${n(d.arrivals.arrived)} of ${n(d.arrivals.total)} arrivals in today` : null;
    case "Accounting":
    case "/accounting/ar":
      return d.ar ? `${money(d.ar.total)} receivable · ${n(d.ar.escalated)} escalated` : null;
    case "Buyers":
    case "/buyers/buyers-list":
      return d.buyers ? `${n(d.buyers.count)} lines still to buy` : null;
    case "SubManagement":
    case "/submanagement/agents":
      return d.agents ? `${n(d.agents.drafts)} emails to approve · ${n(d.agents.replies)} replies to review` : null;
    case "Management":
    case "/management/callout-sheet":
      return d.out ? `${n(d.out.today.length)} out today · ${n(d.out.startingThisWeek)} starting PTO this week` : null;
    case "/supreme/devices":
      return d.devices ? `${n(d.devices.total)} devices · ${n(d.devices.flagged)} flagged` : null;
    default:
      return null;
  }
}
