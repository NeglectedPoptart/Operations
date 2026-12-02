import * as XLSX from "xlsx";
import { guessRateGroup, type HbwLedger, type HbwStatus } from "./hbw";

// Reads the "HB-HBW 2026.xlsx" workbook into hbw_lines rows. Only the entered values are read - every total, split and
// invoice figure is worked out again by HOPS - so the broken calculated columns on some tabs never come across.

export interface ParsedHbwLine {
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
  additional_charges: number | null;
  cooling_carton: boolean | null;
  notes: string | null;
  imported_from: string;
}


type Cell = string | number | boolean | Date | null | undefined;

const text = (v: Cell): string => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim());
const refText = (v: Cell): string | null => {
  const t = text(v);
  return t === "" ? null : t;
};

function num(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const t = text(v).replace(/[$,\s]/g, "");
  if (t === "" || t === "-") return null;
  const neg = /^\(.*\)$/.test(t);
  const x = Number(t.replace(/[()]/g, ""));
  return Number.isFinite(x) ? (neg ? -x : x) : null;
}

function parseDate(v: Cell): string | null {
  if (typeof v === "number" && v > 30000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    return d ? `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}` : null;
  }
  const m = text(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}

// The workbook stores the fees as $ amounts on some tabs and as per-case rates (0.2, 0.055, ...) on others. Rates are
// never above 0.35, while the amount for more than 8 cases always is, so a row's Customs value tells which one it is.
function feesAreRates(customs: Cell, cases: number | null): boolean {
  const x = num(customs);
  return x !== null && x > 0 && x <= 0.35 && (cases ?? 0) > 8;
}
function feeAmount(v: Cell, cases: number | null, asRate: boolean): number | null {
  const x = num(v);
  if (x === null) return null;
  return asRate ? Math.round(x * (cases as number) * 100) / 100 : x;
}

const sourceOf = (v: Cell): string => (/^pur/i.test(text(v)) ? "PUR" : "Grower");
const norm = (h: Cell) => text(h).toLowerCase().replace(/\s+/g, " ");

function headerIndex(header: Cell[]): Map<string, number> {
  const map = new Map<string, number>();
  header.forEach((h, i) => {
    const k = norm(h);
    if (k && !map.has(k)) map.set(k, i);
  });
  return map;
}

const first = (map: Map<string, number>, ...names: string[]): number => {
  for (const n of names) {
    const i = map.get(n);
    if (i !== undefined) return i;
  }
  return -1;
};

export function parseHbwWorkbook(buffer: ArrayBuffer | Uint8Array, wanted: string[], rateGroups: string[]): { rows: ParsedHbwLine[]; notes: string[] } {
  const wb = XLSX.read(buffer, { type: "array" });
  const rows: ParsedHbwLine[] = [];
  const notes: string[] = [];

  for (const name of wanted) {
    const ws = wb.Sheets[name];
    if (!ws) {
      notes.push(`${name}: sheet not found`);
      continue;
    }
    const data = XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null });
    if (data.length < 2) continue;
    const map = headerIndex(data[0]);
    const get = (row: Cell[], i: number): Cell => (i >= 0 ? row[i] : null);

    if (name === "HBW-HBI") {
      const c = {
        order: first(map, "hbw sale order#"),
        po: first(map, "hbw purchase order#"),
        so: first(map, "hbi purchase order#"),
        so2: first(map, "hbi sales order #"),
        date: first(map, "date"),
        cases: first(map, "cases"),
        cooling: first(map, "cooling and carton"),
        commodity: first(map, "commodity"),
        price: first(map, "hbi fob sales price"),
        unit: first(map, "hbw po unit price"),
        extra: first(map, "additional charges"),
        other: first(map, "other expenses"),
        notes: first(map, "notes"),
      };
      for (const row of data.slice(1)) {
        if (row.every((v) => text(v) === "")) continue;
        const commodity = text(get(row, c.commodity));
        const isVoid = /^void$/i.test(commodity);
        const cases = num(get(row, c.cases));
        const date = parseDate(get(row, c.date));
        if (!isVoid && (cases === null || !date)) continue;
        const otherRaw = get(row, c.other);
        const note = [text(get(row, c.notes)), num(otherRaw) === null ? text(otherRaw) : ""].filter(Boolean).join(" - ");
        const cool = text(get(row, c.cooling)).toLowerCase();
        rows.push({
          ledger: "hbi",
          status: isVoid ? "void" : "active",
          order_ref: refText(get(row, c.order)),
          po_ref: refText(get(row, c.po)),
          so_ref: refText(get(row, c.so)),
          so2_ref: refText(get(row, c.so2)),
          sale_date: date,
          cases: isVoid ? null : cases,
          commodity: isVoid ? "" : commodity,
          rate_group: null,
          source: "PUR",
          price: isVoid ? null : num(get(row, c.price)),
          customs: null,
          qc: null,
          admin: null,
          in_out: null,
          temp_recorder: null,
          other_expenses: null,
          unit_price: isVoid ? null : num(get(row, c.unit)),
          additional_charges: num(get(row, c.extra)),
          cooling_carton: cool === "yes" ? true : cool === "no" ? false : null,
          notes: note || null,
          imported_from: name,
        });
      }
      continue;
    }

    // A monthly tab (HB -> HBW)
    const c = {
      order: first(map, "hb sale order#", "hbi sale order#"),
      po: first(map, "hbw purchase order#"),
      so: first(map, "hbw sales order #"),
      date: first(map, "date"),
      cases: first(map, "cases"),
      customs: first(map, "customs"),
      qc: first(map, "qc"),
      admin: first(map, "admin"),
      inout: first(map, "in & out"),
      source: first(map, "source"),
      commodity: first(map, "commodity"),
      price: first(map, "hbw sales price", "hbw sales order fob price"),
      temp: first(map, "temp recorder"),
      other: first(map, "other expenses"),
      invoice: first(map, "invoice total"),
    };
    for (const row of data.slice(1)) {
      if (row.every((v) => text(v) === "")) continue;
      const first6 = row.slice(0, 8).map((v) => text(v).toLowerCase());
      const isVoid = first6.includes("void");
      const priceCell = text(get(row, c.price));
      const invoiceCell = text(get(row, c.invoice));
      const freightOnly = /freight/i.test(priceCell) || /freight/i.test(invoiceCell);
      const cases = num(get(row, c.cases));
      const date = parseDate(get(row, c.date));
      const commodity = text(get(row, c.commodity));
      if (!isVoid && !freightOnly && (cases === null || !date)) continue; // e.g. a lone PO number waiting for its order
      const sourceCell = get(row, c.source);
      const common = {
        ledger: "hb" as const,
        order_ref: refText(get(row, c.order)),
        po_ref: refText(get(row, c.po)),
        so_ref: refText(get(row, c.so)),
        so2_ref: null,
        sale_date: date,
        imported_from: name,
        unit_price: null,
        additional_charges: null,
        cooling_carton: null,
      };
      if (isVoid) {
        rows.push({ ...common, status: "void", cases: null, commodity: "", rate_group: null, source: "Grower", price: null, customs: null, qc: null, admin: null, in_out: null, temp_recorder: null, other_expenses: null, notes: null });
        continue;
      }
      if (freightOnly) {
        rows.push({
          ...common,
          status: "freight_only",
          cases,
          commodity,
          rate_group: null,
          source: sourceOf(sourceCell),
          price: null,
          customs: null,
          qc: null,
          admin: null,
          in_out: null,
          temp_recorder: null,
          other_expenses: null,
          notes: [priceCell, invoiceCell].filter(Boolean).join(" - ") || null,
        });
        continue;
      }
      const asRate = feesAreRates(get(row, c.customs), cases);
      rows.push({
        ...common,
        status: "active",
        cases,
        commodity,
        rate_group: guessRateGroup(commodity, rateGroups),
        source: sourceOf(sourceCell),
        price: num(get(row, c.price)),
        customs: feeAmount(get(row, c.customs), cases, asRate),
        qc: feeAmount(get(row, c.qc), cases, asRate),
        admin: feeAmount(get(row, c.admin), cases, asRate),
        in_out: feeAmount(get(row, c.inout), cases, asRate),
        temp_recorder: num(get(row, c.temp)),
        other_expenses: num(get(row, c.other)),
        notes: null,
      });
    }
  }
  return { rows, notes };
}
