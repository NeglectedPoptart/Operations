// Reads the iSolve "Orders - Data" PDF (report Pds0126, run for Customer = Harvest Best West, by ship date) into one row per
// order line. The report is a wide table whose cells wrap, so it is read by position: each line is anchored by its order
// number in the first column, and every other piece of text is given to the line it sits under.

export interface PdfTextItem {
  s: string;
  x: number;
  y: number;
}

export interface HbwOrderLine {
  order_no: string; // as printed, leading zeros included
  status: string;
  po: string; // HBW's PO text, e.g. "TUE 5172/70"
  grower: string; // grower code - 800 means a purchase, anything else is a grower
  document: string; // the lot / purchase-order document, e.g. G094.FCON-40 or 15860
  warehouse: string;
  comm: string;
  description: string; // e.g. "Broccoli - Asian Cut"
  pack_style: string;
  size: string;
  label: string;
  grade: string;
  ship_date: string; // YYYY-MM-DD
  qty: number;
  unit_price: number;
  amount: number;
}

export interface HbwOrdersReport {
  lines: HbwOrderLine[];
  rangeFrom: string | null;
  rangeTo: string | null;
}

const money = (s: string) => Number(s.replace(/,/g, ""));
const isoDate = (us: string): string | null => {
  const m = us.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
};

// The report's columns, by where their text starts on the page (the layout is fixed; right-aligned numbers start a little past
// their header, so the edges sit between the columns, not on the headers).
const COLUMN_EDGES: [number, string][] = [
  [40, "Status"],
  [151, "PO"],
  [253, "Grower"],
  [278, "Document"],
  [309, "Whse"],
  [398, "Comm"],
  [433, "Var"],
  [442, "Description"],
  [486, "Pack Style"],
  [526, "Size"],
  [561, "Label"],
  [587, "Grade"],
  [611, "Ship date"],
  [641, "Invoice date"],
  [675, "Ship Qty"],
  [710, "U. Price"],
  [735, "Amount"],
];
type Col = "Status" | "PO" | "Grower" | "Document" | "Whse" | "Comm" | "Var" | "Description" | "Pack Style" | "Size" | "Label" | "Grade" | "Ship date" | "Invoice date" | "Ship Qty" | "U. Price" | "Amount";
// Text in the columns this report does not need (Cust Code, Cust Name, Ship To, Slp, COO, Whse Name, Order Type) comes out as null.
const SKIP: [number, number][] = [
  [80, 151],
  [176, 253],
  [329, 398],
];

export function parseHbwOrdersPages(pages: PdfTextItem[][]): HbwOrdersReport {
  const lines: HbwOrderLine[] = [];
  let rangeFrom: string | null = null;
  let rangeTo: string | null = null;

  for (const items of pages) {
    const all = items.filter((i) => i.s.trim() !== "");
    const joined = all.map((i) => i.s).join(" ");
    const range = joined.match(/Ship Date From\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*;\s*To\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i);
    if (range && !rangeFrom) {
      rangeFrom = isoDate(range[1]);
      rangeTo = isoDate(range[2]);
    }

    // The header row: "Order No" ... "Amount".
    const headerOrder = all.find((i) => i.s === "Order No");
    if (!headerOrder) continue;
    const colOf = (x: number): Col | null => {
      if (SKIP.some(([lo, hi]) => x >= lo && x < hi)) return null;
      let hit: Col | null = null;
      for (const [left, c] of COLUMN_EDGES) if (x >= left) hit = c as Col;
      return hit;
    };

    const anchors = all.filter((i) => i.y < headerOrder.y - 3 && i.x < 40 && /^\d{6,8}$/.test(i.s));
    const body = all.filter((i) => i.y < headerOrder.y - 3);
    const cells = new Map<number, { y: number; items: Map<Col, PdfTextItem[]> }>();
    anchors.forEach((a, idx) => cells.set(idx, { y: a.y, items: new Map() }));
    const anchorYs = anchors.map((a) => a.y);

    for (const it of body) {
      if (it.x < 40) continue;
      // Belongs to the nearest anchor that is not more than a few points below it - wrapped text sits under its line.
      let best = -1;
      for (let k = 0; k < anchors.length; k++) {
        if (anchorYs[k] >= it.y - 4 && (best === -1 || anchorYs[k] < anchorYs[best])) best = k;
      }
      if (best === -1) continue;
      const col = colOf(it.x);
      if (!col) continue;
      const row = cells.get(best)!;
      const arr = row.items.get(col) ?? [];
      arr.push(it);
      row.items.set(col, arr);
    }

    anchors.forEach((a, idx) => {
      const row = cells.get(idx)!;
      // Top to bottom, then left to right, joined.
      const text = (c: Col, glue = " ") =>
        (row.items.get(c) ?? [])
          .slice()
          .sort((p, q) => q.y - p.y || p.x - q.x)
          .map((i) => i.s.trim())
          .join(glue)
          .replace(/\s+/g, glue === "" ? "" : " ")
          .trim();
      const ship = isoDate(text("Ship date"));
      const qty = money(text("Ship Qty") || "x");
      const price = money(text("U. Price") || "x");
      const amount = money(text("Amount") || "x");
      if (!ship || !Number.isFinite(qty) || !Number.isFinite(price) || !Number.isFinite(amount)) return;
      // "PO" runs over several lines ("TUE" / "5172/70"), and "Ship To" (not kept) shares the same wrapped rows.
      lines.push({
        order_no: a.s,
        status: text("Status"),
        po: text("PO"),
        grower: text("Grower"),
        document: text("Document", ""), // a long lot code wraps mid-word: G094.FCO / N-40
        warehouse: text("Whse"),
        comm: text("Comm"),
        description: text("Description"),
        pack_style: text("Pack Style"),
        size: text("Size"),
        label: text("Label"),
        grade: text("Grade"),
        ship_date: ship,
        qty,
        unit_price: price,
        amount,
      });
    });
  }
  return { lines, rangeFrom, rangeTo };
}

// "Broccoli - Asian Cut" + size FCR -> "Broccoli Asian Cut FCR"; "Celery - Celery" -> "Celery 24"; peppers keep their pack (BP11# -> 11lb).
export function hbwCommodityName(l: Pick<HbwOrderLine, "description" | "pack_style" | "size">): string {
  const parts = l.description.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  const name = parts[0] ?? "";
  const variety = parts.slice(1).join(" ");
  const base = variety && variety.toLowerCase() !== name.toLowerCase() ? `${name} ${variety}` : name;
  const bp = l.pack_style.match(/^BP(\d+)#?$/i);
  const pack = bp ? `${bp[1]}lb` : "";
  return [base, pack, l.size].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}
