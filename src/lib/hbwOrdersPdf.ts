// Reads the iSolve "Orders summary" PDF (report Pds0013, run for Customer = Harvest Best West) into one row per order.
// Only what the sheet can use is kept: the order number, the order date, the cases and the total amount.

export interface HbwOrderRow {
  order_no: string; // as printed, leading zeros included
  status: string;
  order_date: string; // YYYY-MM-DD
  ship_date: string | null;
  qty: number;
  total: number;
}

export interface HbwOrdersReport {
  orders: HbwOrderRow[];
  // What the report's own "Orders Total" line says, to check nothing was missed.
  reportedCount: number | null;
  reportedQty: number | null;
  reportedTotal: number | null;
  rangeFrom: string | null;
  rangeTo: string | null;
}

const money = (s: string) => Number(s.replace(/,/g, ""));
const iso = (us: string): string | null => {
  const m = us.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

export function parseHbwOrdersText(raw: string): HbwOrdersReport {
  const text = raw.replace(/\r/g, "");
  const orders: HbwOrderRow[] = [];
  const seen = new Set<string>();
  const add = (order_no: string, status: string, d1: string, d2: string, qty: string, total: string) => {
    const order_date = iso(d1);
    if (!order_date || seen.has(order_no)) return;
    seen.add(order_no);
    orders.push({ order_no, status, order_date, ship_date: iso(d2), qty: money(qty), total: money(total) });
  };
  const STATUS = "Invoiced|Invoicing|Shipped|Shipping|Open|Picking|Packing|Entered|Confirmed|Released";
  // How the PDF's text comes out of the reader, columns run together:
  // 0035856 JR 11/02/2026 11/03/2026HBW Harvest Best West, LLC. 440Normal NormalHB 44001 9,310.00Invoiced
  const glued = new RegExp(`\\b(\\d{6,8})\\s+[A-Z]{2}\\s+(\\d{1,2}/\\d{1,2}/\\d{4})\\s+(\\d{1,2}/\\d{1,2}/\\d{4})[^\\n]*?([\\d,]+)Normal\\s+Normal[A-Z]{1,3}\\s+[\\d,]+\\d{2}\\s+([\\d,]+\\.\\d{2})(${STATUS})\\b`, "g");
  for (const m of text.matchAll(glued)) add(m[1], m[6], m[2], m[3], m[4], m[5]);
  // Or one row per line, in the order the report prints them:
  // 0035856 HB Invoiced HBW Harvest Best West, LLC. JR 01 Normal Normal 11/02/2026 11/03/2026 440 9,310.00 440
  if (orders.length === 0) {
    const plain = new RegExp(`\\b(\\d{6,8})\\s+[A-Z]{1,3}\\s+(${STATUS})\\b[^\\n]*?(\\d{1,2}/\\d{1,2}/\\d{4})\\s+(\\d{1,2}/\\d{1,2}/\\d{4})\\s+([\\d,]+)\\s+([\\d,]+\\.\\d{2})\\s+[\\d,]+`, "g");
    for (const m of text.matchAll(plain)) add(m[1], m[2], m[3], m[4], m[5], m[6]);
  }

  // The report's own totals line, to check nothing was missed.
  let reportedCount: number | null = null;
  let reportedQty: number | null = null;
  let reportedTotal: number | null = null;
  const plainTot = text.match(/Orders Total\s+(\d+)\s+([\d,]+)\s+([\d,]+\.\d{2})/i);
  const gluedTot = text.match(/([\d,]+)\s+(\S+)Orders Total\s+(\d+)/i);
  if (plainTot) {
    reportedCount = Number(plainTot[1]);
    reportedQty = money(plainTot[2]);
    reportedTotal = money(plainTot[3]);
  } else if (gluedTot) {
    reportedCount = Number(gluedTot[3]);
    reportedQty = money(gluedTot[1]);
    // "8,393143,672.00" = the shipped qty "8,393" run into the total "143,672.00"
    const rest = gluedTot[2].startsWith(gluedTot[1]) ? gluedTot[2].slice(gluedTot[1].length) : gluedTot[2];
    reportedTotal = /^[\d,]+\.\d{2}$/.test(rest) ? money(rest) : null;
  }
  const range = text.match(/Order Date From\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*;\s*To\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
  return { orders, reportedCount, reportedQty, reportedTotal, rangeFrom: range ? iso(range[1]) : null, rangeTo: range ? iso(range[2]) : null };
}
