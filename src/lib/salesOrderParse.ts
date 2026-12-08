// Parses the ERP's "Orders Summary" report (pasted as text, or extracted
// from an uploaded PDF via unpdf) for the Weekly Company Call's Operations
// Coordinator breakdown (orders/cases/terms by salesperson).
//
// The report's underlying PDF draws each row's cells in a fixed but
// visually-scrambled order (confirmed against a real export): extracting
// the text layer straight through yields
//   <OrderNo> <Status> <Salesperson> <Delivered|FOB> [Freight] <Shipped> [Truck] <Ordered><CustomerCode - Customer Name>
// with no separator at all between a number and whatever text immediately
// follows it (so "998DELFINO - Delfino..." is genuinely "998" glued to
// "DELFINO..."). Freight/Truck are free text and never contain digits in
// practice, so rather than try to delimit every column, this only pulls
// out what the aggregates actually need: status, salesperson, terms, and
// the two order-quantity numbers - found as the last one or two digit-runs
// on the line, whatever text sits around them. Status is a single token
// (no internal whitespace) - if the ERP ever emits a multi-word status this
// regex would need to change, but every real export seen so far is one word
// (or a code) per status.
export interface SalesOrderRow {
  orderNo: string;
  status: string;
  salesperson: string;
  terms: "Delivered" | "FOB";
  ordered: number;
  shipped: number;
}

export interface ParseSalesOrderResult {
  rows: SalesOrderRow[];
  error?: string;
  // Order numbers skipped because their Shipped/Ordered figure came out
  // implausibly large - see MAX_PLAUSIBLE_QTY below. Non-fatal (the rest of
  // the report still parses), but worth surfacing since it means that
  // order's real quantity is missing from every total.
  warnings?: string[];
}

const ROW_RE = /^(\d{5,10})\s+(\S+)\s+(.+?)\s+(Delivered|FOB)\s+(.*)$/;

// A real per-order case count on this report has never gone past the low
// thousands. When Freight or Truck is itself a bare numeric reference code
// (e.g. "14938426") sitting immediately against a real Shipped/Ordered
// digit with no separator, the digit-run regex below glues them into one
// huge bogus number - confirmed against a real export where order 0035177
// (Shipped 56, Freight "14938426", no separate Truck) extracted as a single
// "5614938426" token. There's no reliable way to un-glue that after the
// fact (the split point isn't knowable), so a row producing a number past
// this ceiling is dropped rather than silently reported as a real quantity.
const MAX_PLAUSIBLE_QTY = 999_999;

function parseNum(raw: string): number {
  return Number(raw.replace(/,/g, ""));
}

export function parseSalesOrderText(raw: string): ParseSalesOrderResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows: SalesOrderRow[] = [];
  const warnings: string[] = [];
  // The report totals each ship date ("9 2,028Total for Ship Date: ..."): the rows read for that day have to add up to it.
  let dayStart = 0;
  for (const line of lines) {
    const dayTotal = line.match(/^(\d+)\s+([\d,]+)\s*Total for Ship Date.*?(\d{1,2}\/\d{1,2}\/\d{4})/i);
    if (dayTotal) {
      const expected = parseNum(dayTotal[2]);
      const got = rows.slice(dayStart).reduce((n, r) => n + r.shipped, 0);
      if (Number.isFinite(expected) && got !== expected) {
        warnings.push(`Ship date ${dayTotal[3]}: the orders read add up to ${got.toLocaleString("en-US")} cases but the report says ${expected.toLocaleString("en-US")} - check that day's orders.`);
      }
      dayStart = rows.length;
      continue;
    }
    const match = line.match(ROW_RE);
    if (!match) continue;
    const [, orderNo, status, salespersonRaw, terms, remainder] = match;

    const numberMatches = [...remainder.matchAll(/\d[\d,]*/g)];
    let shipped: number | null = null;
    let ordered: number | null = null;

    if (numberMatches.length >= 2) {
      // Shipped is the first number after Freight and Ordered the last; a truck name between them can hold digits
      // of its own ("A22 INC", "5 BROTHERS"), so the two are not just the last two numbers on the line.
      const shippedMatch = numberMatches[0];
      const orderedMatch = numberMatches[numberMatches.length - 1];
      shipped = parseNum(shippedMatch[0]);
      ordered = parseNum(orderedMatch[0]);
      // A truck whose name starts with a number ("22 FARMS", "5 BROTHERS") glues its digits onto the end of Shipped:
      // 280 shipped + "22 FARMS" reads as 28022. When the Shipped run is just the Ordered figure with extra digits
      // after it, the order shipped what was ordered and the extra digits belong to the truck.
      const sd = shippedMatch[0].replace(/,/g, "");
      const od = orderedMatch[0].replace(/,/g, "");
      if (sd.length > od.length && sd.startsWith(od) && !shippedMatch[0].includes(",")) shipped = ordered;
    } else if (numberMatches.length === 1) {
      // Freight and Truck were both blank, so Shipped and Ordered sit
      // glued together with nothing between them at all.
      const digits = numberMatches[0][0].replace(/,/g, "");
      if (digits.length > 1 && digits[0] === "0") {
        // An order that hasn't shipped yet (Confirmed, Quote, etc.) prints
        // Shipped as a literal "0" - and since a real quantity is never
        // printed with a leading zero, a leading "0" here unambiguously
        // marks that single digit as Shipped, with everything after it as
        // Ordered ("0492" -> Shipped 0, Ordered 492 - not a 50/50 "04"/"92"
        // split, which is what naively halving the string used to give).
        shipped = 0;
        ordered = Number(digits.slice(1));
      } else if (digits.length >= 2 && digits.length % 2 === 0) {
        // Otherwise guess a fully-shipped order (Ordered === Shipped) and
        // split down the middle - this recovers the right answer whenever
        // that guess holds, even though it's still a guess about exactly
        // where the split falls.
        const half = digits.length / 2;
        shipped = Number(digits.slice(0, half));
        ordered = Number(digits.slice(half));
      } else {
        shipped = ordered = Number(digits);
      }
    }

    if (ordered === null || shipped === null) continue;
    if (shipped > MAX_PLAUSIBLE_QTY || ordered > MAX_PLAUSIBLE_QTY) {
      warnings.push(
        `Order ${orderNo}: skipped - Shipped/Ordered read as an implausibly large number (likely a numeric Freight/Truck reference glued to it).`,
      );
      continue;
    }
    rows.push({
      orderNo,
      status: status.trim(),
      salesperson: salespersonRaw.trim(),
      terms: terms as "Delivered" | "FOB",
      ordered,
      shipped,
    });
  }

  if (rows.length === 0) {
    return {
      rows: [],
      error: "Couldn't find any order rows - make sure this is the ERP's \"Orders Summary\" report.",
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  }
  return { rows, warnings: warnings.length > 0 ? warnings : undefined };
}
