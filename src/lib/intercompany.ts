// HBI / HBW intercompany profit split: HBI keeps 60% of the combined profit, HBW 40%. The price HBI sells to HBW at is
// set so that split happens by itself from the normal purchase and sales entries in iSolve.
//
// Money is worked in whole numbers so nothing is lost to floating point: inputs (up to 3 decimals) are held in
// thousandths of a dollar, results in ten-thousandths ("units"). 60% and 40% of a thousandth is always a whole unit,
// so every figure below is exact and nothing is rounded along the way.

export const HBI_PERCENT = 60;
export const HBW_PERCENT = 40;
export const UNITS_PER_DOLLAR = 10_000;
const MAX_PRICE = 100_000;
const MAX_CASES = 1_000_000;

export interface IntercompanyResult {
  cases: number;
  // Per case, in units.
  customerPrice: number;
  productCost: number;
  combinedPerCase: number;
  hbiPerCase: number;
  hbwPerCase: number;
  intercompanyPrice: number;
  // Totals, in units.
  customerInvoice: number;
  totalProductCost: number;
  intercompanyInvoice: number;
  hbiProfit: number;
  hbwProfit: number;
  combinedProfit: number;
  // Percent of the customer price; null when the price is zero.
  marginPercent: number | null;
  isLoss: boolean;
  // For a system that only takes cents: the rounded price, what it invoices, and what must still be billed (+) or
  // credited (-) so the split stays exact.
  roundedPrice: number;
  roundedInvoice: number;
  adjustment: number;
}

export type ParsedInput = { ok: true; value: number } | { ok: false; error: string };

// "13.25", "$1,344" -> thousandths of a dollar.
export function parseMoney(text: string): ParsedInput {
  const s = text.trim().replace(/[$,\s]/g, "");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return { ok: false, error: "Enter a price of 0 or more." };
  const [whole, fraction = ""] = s.split(".");
  if (fraction.replace(/0+$/, "").length > 3) return { ok: false, error: "Use up to 3 decimal places." };
  const value = Number(whole || "0") * 1000 + Number(fraction.padEnd(3, "0").slice(0, 3));
  if (value > MAX_PRICE * 1000) return { ok: false, error: "That price is too large." };
  return { ok: true, value };
}

export function parseCases(text: string): ParsedInput {
  const s = text.trim().replace(/[,\s]/g, "");
  if (!/^\d+$/.test(s) || Number(s) <= 0) return { ok: false, error: "Enter a whole number of cases above 0." };
  if (Number(s) > MAX_CASES) return { ok: false, error: "That case count is too large." };
  return { ok: true, value: Number(s) };
}

// priceMills / costMills are thousandths of a dollar (from parseMoney).
export function calculateIntercompany(priceMills: number, costMills: number, cases: number): IntercompanyResult {
  if (!Number.isInteger(priceMills) || !Number.isInteger(costMills) || priceMills < 0 || costMills < 0 || !Number.isInteger(cases) || cases <= 0) {
    throw new Error("Invalid transaction inputs");
  }
  const customerPrice = priceMills * 10;
  const productCost = costMills * 10;
  const combinedPerCase = customerPrice - productCost;
  const hbiPerCase = ((priceMills - costMills) * HBI_PERCENT) / 10;
  const hbwPerCase = ((priceMills - costMills) * HBW_PERCENT) / 10;
  const intercompanyPrice = productCost + hbiPerCase;
  const roundedPrice = Math.round(intercompanyPrice / 100) * 100;
  const intercompanyInvoice = intercompanyPrice * cases;
  const roundedInvoice = roundedPrice * cases;
  return {
    cases,
    customerPrice,
    productCost,
    combinedPerCase,
    hbiPerCase,
    hbwPerCase,
    intercompanyPrice,
    customerInvoice: customerPrice * cases,
    totalProductCost: productCost * cases,
    intercompanyInvoice,
    hbiProfit: hbiPerCase * cases,
    hbwProfit: hbwPerCase * cases,
    combinedProfit: combinedPerCase * cases,
    marginPercent: customerPrice > 0 ? (combinedPerCase / customerPrice) * 100 : null,
    isLoss: combinedPerCase < 0,
    roundedPrice,
    roundedInvoice,
    adjustment: intercompanyInvoice - roundedInvoice,
  };
}

function format(units: number, decimals: number): string {
  const sign = units < 0 ? "-" : "";
  const abs = Math.abs(units) / UNITS_PER_DOLLAR;
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}
// A total, to the cent.
export const money = (units: number) => format(units, 2);
// A price per case: two decimals, or four when there is a fraction of a cent.
export const unitMoney = (units: number) => format(units, units % 100 === 0 ? 2 : 4);
export const hasFractionOfCent = (units: number) => units % 100 !== 0;

export function breakdownText(r: IntercompanyResult): string {
  const lines = [
    "HBI / HBW INTERCOMPANY PRICING",
    `Cases: ${r.cases}`,
    `Product cost: ${unitMoney(r.productCost)}/CS`,
    `Customer price: ${unitMoney(r.customerPrice)}/CS`,
    `Intercompany price: ${format(r.intercompanyPrice, 4)}/CS`,
    `Intercompany invoice: ${money(r.intercompanyInvoice)}`,
    `HBI profit (${HBI_PERCENT}%): ${money(r.hbiProfit)}`,
    `HBW profit (${HBW_PERCENT}%): ${money(r.hbwProfit)}`,
    `Combined profit: ${money(r.combinedProfit)}`,
  ];
  if (hasFractionOfCent(r.intercompanyPrice)) {
    lines.push(
      `Cents-only entry: ${money(r.roundedPrice)}/CS = ${money(r.roundedInvoice)}, then ${r.adjustment === 0 ? "no adjustment" : `${r.adjustment > 0 ? "add" : "credit"} ${unitMoney(Math.abs(r.adjustment))} to keep the exact split`}`,
    );
  }
  if (r.isLoss) lines.push("NOTE: this transaction is a LOSS.");
  return lines.join("\n");
}
