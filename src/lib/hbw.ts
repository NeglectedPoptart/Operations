// Accounting > HBW (migration 187). The money rules from the "HB-HBW 2026.xlsx" workbook, in one place.
//
// HB -> HBW ledger ("hb"): what HB sells to HBW.
//   Total Sale      = price x cases
//   Product Cost    = price x 90%               (so Gross Profit is 10% of the sale)
//                     PUR line with the vendor cost entered: product cost = that vendor cost per case
//                     REAL GROSS PROFIT MONTHS (see REAL_GROSS_MONTHS): every line, Grower or PUR - no 10% rule, product cost = the
//                     vendor cost entered (nothing entered yet = no profit counted until it is)
//   Gross Profit    = (price - product cost) x cases
//   HB Cost         = Grower:  cases x $0.50 + Customs + QC + Admin + In&Out
//                     PUR:     Admin + In&Out, plus Customs / QC only if they are entered (blank = N/A); no per-case charge
//   Net             = Gross Profit - HB Cost    split  40% HB / 60% HBW
//   Invoice / case  = (Total Sale - |HBW share|) / cases     HBW is invoiced the sale less its share
//   Invoice Total   = Invoice / case (rounded to the cent) x cases + Temp Recorder + Other Expenses
//
// HBW -> HBI ledger ("hbi"): what HBW sells to HBI.
//   Total Sale      = FOB price x cases
//   Acquisition     = HBW PO unit price x cases
//   HBW Cost        = Grower: cases x $0.50 + acquisition,  other: cases x $0.25 + acquisition
//   Net             = Total Sale - HBW Cost     split  40% HBW / 60% HBI
//   Final price     = (Total Sale - |HBI share|) / cases
//   Total           = Final price x cases + Additional Charges

// The tabs of the workbook that can be imported.
export const HBW_IMPORT_SHEETS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "HBW-HBI"];

export type HbwLedger = "hb" | "hbi";
export type HbwStatus = "active" | "void" | "freight_only";

export interface HbwLine {
  id: string;
  ledger: HbwLedger;
  status: HbwStatus;
  order_ref: string | null;
  po_ref: string | null;
  so_ref: string | null;
  so2_ref: string | null;
  sale_date: string | null;
  cases: number | null;
  commodity: string;
  rate_group: string | null;
  source: string;
  price: number | null;
  customs: number | null;
  qc: number | null;
  admin: number | null;
  in_out: number | null;
  temp_recorder: number | null;
  other_expenses: number | null;
  unit_price: number | null;
  // hb ledger, PUR lines: what the product cost per case (required on a purchase-order line)
  product_cost?: number | null;
  // PUR lines (either ledger), optional: freight and warehouse cost, $ for the line
  freight_cost?: number | null;
  warehouse_cost?: number | null;
  additional_charges: number | null;
  cooling_carton: boolean | null;
  notes: string | null;
  imported_from: string | null;
  created_at: string;
}

export interface HbwRate {
  id: string;
  name: string;
  position: number;
  customs: number;
  qc: number;
  admin: number;
  in_out: number;
}

export const HBW_TERMS = {
  productCostPct: 0.9,
  growerPerCase: 0.5,
  otherPerCase: 0.25,
  // hb ledger: HB keeps 40%, HBW 60%.   hbi ledger: HBW keeps 40%, HBI 60%.
  smallShare: 0.4,
  bigShare: 0.6,
};

// Months whose gross profit is the real one: price - vendor cost, for every line (no 10% rule). Every other month keeps the
// sheet's rules above. Add "YYYY-MM" here to switch another month over.
export const REAL_GROSS_MONTHS = ["2026-08", "2026-09", "2026-10"];
export const usesRealGross = (saleDate: string | null | undefined): boolean => !!saleDate && REAL_GROSS_MONTHS.includes(saleDate.slice(0, 7));

const n = (v: number | null | undefined): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// Excel's ROUND: half away from zero.
export function round2(x: number): number {
  return (Math.sign(x) * Math.round((Math.abs(x) + 1e-9) * 100)) / 100;
}

export const isGrower = (source: string | null | undefined) => (source ?? "").trim().toLowerCase() === "grower";

export interface HbCalc {
  totalSale: number;
  productCostPerCase: number;
  grossProfit: number;
  hbCost: number;
  net: number;
  hbNet: number;
  hbwNet: number;
  invoicePerCase: number;
  invoiceTotal: number;
}

export function calcHb(l: Pick<HbwLine, "cases" | "price" | "product_cost" | "sale_date" | "source" | "customs" | "qc" | "admin" | "in_out" | "temp_recorder" | "other_expenses" | "freight_cost" | "warehouse_cost">): HbCalc {
  const cases = n(l.cases);
  const price = n(l.price);
  const totalSale = price * cases;
  // A purchase-order (PUR) line with its real vendor cost entered: profit is price - that cost. Otherwise the sheet's rule, 90% of the price.
  const real = usesRealGross(l.sale_date);
  const vendorCost = (real || !isGrower(l.source)) && n(l.product_cost) > 0 ? n(l.product_cost) : null;
  // Real-gross months: only the vendor cost counts (none entered yet = no profit counted). Other months: the 90% rule as before.
  const productCostPerCase = vendorCost ?? (real ? price : price * HBW_TERMS.productCostPct);
  const grossProfit = (price - productCostPerCase) * cases;
  const hbCost = isGrower(l.source)
    ? cases * HBW_TERMS.growerPerCase + n(l.customs) + n(l.qc) + n(l.admin) + n(l.in_out)
    : n(l.admin) + n(l.in_out) + n(l.customs) + n(l.qc) + n(l.freight_cost) + n(l.warehouse_cost); // a purchase-order (PUR) line: Admin and In & Out, plus Customs / QC / Freight / Warehouse when entered (blank = N/A)
  const net = grossProfit - hbCost;
  const hbNet = net * HBW_TERMS.smallShare;
  const hbwNet = net * HBW_TERMS.bigShare;
  const invoicePerCase = cases === 0 ? 0 : hbwNet < 0 ? (totalSale + hbwNet) / cases : (totalSale - hbwNet) / cases;
  const invoiceTotal = round2(invoicePerCase) * cases + n(l.temp_recorder) + n(l.other_expenses);
  return { totalSale, productCostPerCase, grossProfit, hbCost, net, hbNet, hbwNet, invoicePerCase, invoiceTotal };
}

export interface HbiCalc {
  totalSale: number;
  acquisition: number;
  hbwCost: number;
  net: number;
  hbwProfit: number;
  hbiProfit: number;
  finalPrice: number;
  total: number;
}

export function calcHbi(l: Pick<HbwLine, "cases" | "price" | "unit_price" | "source" | "additional_charges" | "freight_cost" | "warehouse_cost">): HbiCalc {
  const cases = n(l.cases);
  const totalSale = n(l.price) * cases;
  const acquisition = n(l.unit_price) * cases;
  // PUR lines also carry their freight and warehouse cost (blank = 0); grower lines have neither.
  const hbwCost = cases * (isGrower(l.source) ? HBW_TERMS.growerPerCase : HBW_TERMS.otherPerCase) + acquisition + (isGrower(l.source) ? 0 : n(l.freight_cost) + n(l.warehouse_cost));
  const net = totalSale - hbwCost;
  const hbwProfit = net * HBW_TERMS.smallShare;
  const hbiProfit = net * HBW_TERMS.bigShare;
  const finalPrice = cases === 0 ? 0 : hbiProfit < 0 ? (totalSale + hbiProfit) / cases : (totalSale - hbiProfit) / cases;
  const total = finalPrice * cases + n(l.additional_charges);
  return { totalSale, acquisition, hbwCost, net, hbwProfit, hbiProfit, finalPrice, total };
}

// Fees for a new hb-ledger line: the commodity's per-case rate x cases.
export function feesFromRate(rate: HbwRate | undefined, cases: number | null): { customs: number | null; qc: number | null; admin: number | null; in_out: number | null } {
  if (!rate || !cases) return { customs: null, qc: null, admin: null, in_out: null };
  const f = (r: number) => round2(r * cases);
  return { customs: f(rate.customs), qc: f(rate.qc), admin: f(rate.admin), in_out: f(rate.in_out) };
}

// "Broccoli Asian Cut FCG" -> Broccoli, "Bell Pepper Red 25lbs" -> Bell Peppers 25lbs ... a best guess, always editable.
export function guessRateGroup(commodity: string, groups: string[]): string | null {
  const c = commodity.toLowerCase();
  if (!c.trim()) return null;
  const find = (re: RegExp) => groups.find((g) => re.test(g.toLowerCase())) ?? null;
  if (/pepper/.test(c)) return /\b11\s*(lb|#)|11lb/.test(c) ? find(/11/) : find(/25/) ?? find(/pepper/);
  if (/lettuce|iceberg|romaine|green leaf|spring mix|spinach|arcadia|celebrity|kale/.test(c)) return find(/lettuce/);
  for (const g of groups) {
    const base = g.toLowerCase().replace(/\s*\d.*$/, "").replace(/s$/, "");
    if (base && c.includes(base)) return g;
  }
  return null;
}

export const fmtMoney = (v: number | null | undefined): string => {
  if (v === null || v === undefined || !Number.isFinite(v)) return "";
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${s})` : s;
};
