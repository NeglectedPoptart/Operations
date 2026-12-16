"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/auditLog";
import type { HbwLedger } from "@/lib/hbw";
import { parseHbwWorkbook, type ParsedHbwLine } from "@/lib/hbwImport";
import { hbwCommodityName, parseHbwOrdersPages, type PdfTextItem } from "@/lib/hbwOrdersPdf";
import { feesFromRate, guessRateGroup, type HbwLine, type HbwRate } from "@/lib/hbw";

const MIGRATION_HINT = "The HBW tables are missing - run supabase/migration_187_hbw.sql in the Supabase SQL editor first.";

function fail(message: string): never {
  throw new Error(/hbw_(lines|rates)/.test(message) && /(does not exist|schema cache)/i.test(message) ? MIGRATION_HINT : message);
}

export interface HbwLinePatch {
  status?: "active" | "void" | "freight_only";
  order_ref?: string | null;
  po_ref?: string | null;
  so_ref?: string | null;
  so2_ref?: string | null;
  sale_date?: string | null;
  cases?: number | null;
  commodity?: string;
  rate_group?: string | null;
  source?: string;
  price?: number | null;
  customs?: number | null;
  qc?: number | null;
  admin?: number | null;
  in_out?: number | null;
  temp_recorder?: number | null;
  other_expenses?: number | null;
  unit_price?: number | null;
  product_cost?: number | null;
  freight_cost?: number | null;
  warehouse_cost?: number | null;
  additional_charges?: number | null;
  cooling_carton?: boolean | null;
  notes?: string | null;
}

// ---- activity log (SubManagement > Activity Log, same as AR) ---------------------------------------------------

const FIELD_LABEL: Record<string, string> = {
  status: "status", order_ref: "order #", po_ref: "HB Inc PO #", so_ref: "SO #", so2_ref: "HBI SO #", sale_date: "date", cases: "cases", commodity: "commodity",
  rate_group: "fees from", source: "source", price: "price", customs: "customs", qc: "QC", admin: "admin", in_out: "in & out", temp_recorder: "temp recorder",
  other_expenses: "other expenses", unit_price: "unit price", product_cost: "vendor cost", freight_cost: "freight", warehouse_cost: "warehouse",
  additional_charges: "additional charges", cooling_carton: "cooling carton", notes: "notes",
};
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "(blank)" : String(v));
const same = (a: unknown, b: unknown) => (a === null || a === undefined || a === "" ? null : String(a)) === (b === null || b === undefined || b === "" ? null : String(b));
const lineLabel = (r: Record<string, unknown> | null | undefined) =>
  r ? `${r.ledger === "hbi" ? "HBW → HBI" : "HB → HBW"} order ${show(r.order_ref)}${r.commodity ? ` (${r.commodity})` : ""}` : "a line";

export async function logHbwOpened() {
  await logActivity("hbw_open", "Opened Accounting > HBW");
}

export async function addHbwLine(ledger: HbwLedger, fields: HbwLinePatch) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("hbw_lines")
    .insert({ ...fields, ledger, status: fields.status ?? "active", commodity: fields.commodity ?? "" })
    .select()
    .single();
  if (error) fail(error.message);
  await logActivity("hbw_change", `Added a line: ${lineLabel(data as Record<string, unknown>)}, ${show((data as Record<string, unknown>).cases)} cases`, { line_id: (data as { id: string }).id, ledger });
  revalidatePath("/accounting/hbw");
  return data;
}

export async function updateHbwLine(id: string, patch: HbwLinePatch) {
  const supabase = await createClient();
  const { data: before } = await supabase.from("hbw_lines").select("*").eq("id", id).maybeSingle();
  const { error } = await supabase.from("hbw_lines").update(patch).eq("id", id);
  if (error) fail(error.message);
  const b = (before ?? null) as Record<string, unknown> | null;
  const changes = Object.entries(patch)
    .filter(([k, v]) => !same(b?.[k], v))
    .map(([k, v]) => ({ field: k, from: b?.[k] ?? null, to: v ?? null }));
  if (changes.length > 0) {
    await logActivity("hbw_change", `${lineLabel(b)}: ${changes.map((x) => `${FIELD_LABEL[x.field] ?? x.field} ${show(x.from)} -> ${show(x.to)}`).join("; ")}`, { line_id: id, changes });
  }
  revalidatePath("/accounting/hbw");
}

export async function deleteHbwLine(id: string) {
  const supabase = await createClient();
  const { data: before } = await supabase.from("hbw_lines").select("*").eq("id", id).maybeSingle();
  const { error } = await supabase.from("hbw_lines").delete().eq("id", id);
  if (error) fail(error.message);
  await logActivity("hbw_change", `Deleted ${lineLabel(before as Record<string, unknown> | null)}`, { line_id: id });
  revalidatePath("/accounting/hbw");
}

// Fee rates (the "Commodity Formulas" sheet) --------------------------------------------

export async function saveHbwRate(id: string, patch: { name?: string; customs?: number; qc?: number; admin?: number; in_out?: number }) {
  const supabase = await createClient();
  const { data: before } = await supabase.from("hbw_rates").select("*").eq("id", id).maybeSingle();
  const { error } = await supabase.from("hbw_rates").update(patch).eq("id", id);
  if (error) fail(error.message);
  const b = (before ?? null) as Record<string, unknown> | null;
  const changes = Object.entries(patch)
    .filter(([k, v]) => String(b?.[k] ?? "") !== String(v ?? ""))
    .map(([k, v]) => `${k === "in_out" ? "in & out" : k} ${show(b?.[k])} -> ${show(v)}`);
  if (changes.length > 0) await logActivity("hbw_change", `Fee rate ${show(b?.name)}: ${changes.join("; ")}`, { rate_id: id });
  revalidatePath("/accounting/hbw");
}

export async function addHbwRate(name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Give the commodity a name.");
  const supabase = await createClient();
  const { data: last } = await supabase.from("hbw_rates").select("position").order("position", { ascending: false }).limit(1);
  const position = ((last?.[0] as { position?: number } | undefined)?.position ?? 0) + 1;
  const { error } = await supabase.from("hbw_rates").insert({ name: trimmed, position });
  if (error) fail(error.message);
  await logActivity("hbw_change", `Added fee rate ${trimmed}`);
  revalidatePath("/accounting/hbw");
}

export async function deleteHbwRate(id: string) {
  const supabase = await createClient();
  const { data: gone } = await supabase.from("hbw_rates").select("name").eq("id", id).maybeSingle();
  const { error } = await supabase.from("hbw_rates").delete().eq("id", id);
  if (error) fail(error.message);
  await logActivity("hbw_change", `Deleted fee rate ${show((gone as { name?: string } | null)?.name)}`);
  revalidatePath("/accounting/hbw");
}

// Import from the workbook ---------------------------------------------------------------

export interface HbwImportResult {
  inserted: number;
  skipped: number;
  notes: string[];
}

const keyOf = (r: Pick<ParsedHbwLine, "ledger" | "status" | "order_ref" | "po_ref" | "so_ref" | "commodity" | "cases" | "sale_date" | "price" | "unit_price">) =>
  [r.ledger, r.status, r.order_ref ?? "", r.po_ref ?? "", r.so_ref ?? "", r.commodity.toLowerCase(), r.cases ?? "", r.sale_date ?? "", r.price ?? "", r.unit_price ?? ""].join("|");

export async function importHbwWorkbook(formData: FormData): Promise<HbwImportResult> {
  const file = formData.get("file");
  const sheets = formData.getAll("sheet").map(String);
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the HB-HBW workbook (.xlsx) first.");
  if (sheets.length === 0) throw new Error("Tick at least one tab to import.");

  const supabase = await createClient();
  const { data: rates, error: ratesError } = await supabase.from("hbw_rates").select("name");
  if (ratesError) fail(ratesError.message);

  let parsed: { rows: ParsedHbwLine[]; notes: string[] };
  try {
    parsed = parseHbwWorkbook(new Uint8Array(await file.arrayBuffer()), sheets, ((rates ?? []) as { name: string }[]).map((r) => r.name));
  } catch {
    throw new Error("That file could not be read - upload the .xlsx workbook.");
  }

  // Importing the same tab twice must not double it up: skip anything already in the ledger.
  const { data: existing, error: existingError } = await supabase
    .from("hbw_lines")
    .select("ledger, status, order_ref, po_ref, so_ref, commodity, cases, sale_date, price, unit_price");
  if (existingError) fail(existingError.message);
  const have = new Map<string, number>();
  for (const e of (existing ?? []) as Parameters<typeof keyOf>[0][]) {
    const k = keyOf({ ...e, cases: e.cases === null ? null : Number(e.cases), price: e.price === null ? null : Number(e.price), unit_price: e.unit_price === null ? null : Number(e.unit_price) });
    have.set(k, (have.get(k) ?? 0) + 1);
  }

  const fresh: ParsedHbwLine[] = [];
  let skipped = 0;
  for (const r of parsed.rows) {
    const k = keyOf(r);
    const n = have.get(k) ?? 0;
    if (n > 0) {
      have.set(k, n - 1);
      skipped++;
    } else {
      fresh.push(r);
    }
  }

  for (let i = 0; i < fresh.length; i += 200) {
    const { error } = await supabase.from("hbw_lines").insert(fresh.slice(i, i + 200));
    if (error) fail(error.message);
  }
  await logActivity("hbw_upload", `Imported the HB-HBW workbook (${sheets.join(", ")}): ${fresh.length} lines added, ${skipped} already there`, { inserted: fresh.length, skipped, sheets });
  revalidatePath("/accounting/hbw");
  return { inserted: fresh.length, skipped, notes: parsed.notes };
}

// Import the iSolve "Orders - Data" PDF (Harvest Best Inc -> HBW, by ship date) ---------------------------------

export interface HbwLinePreview {
  key: string;
  order_no: string;
  ship_date: string;
  source: "PUR" | "Grower";
  grower: string;
  document: string;
  commodity: string;
  qty: number;
  unit_price: number;
  amount: number;
  duplicate: boolean;
}
export interface HbwOrdersPreview {
  lines: HbwLinePreview[];
  suggestedMonth: string | null;
  // Blank lines an earlier upload of the wrong (Orders summary) report left on the sheet for these orders.
  earlierLines: number;
}

const stripZeros = (s: string | null | undefined) => (s ?? "").trim().replace(/^0+(?=\d)/, "").toLowerCase();
const EARLIER = "iSolve Orders summary";

interface ExistingHb {
  id: string;
  order_ref: string | null;
  cases: number | null;
  imported_from: string | null;
  commodity: string;
  po_ref: string | null;
}
async function existingHbLines(supabase: Awaited<ReturnType<typeof createClient>>): Promise<ExistingHb[]> {
  const out: ExistingHb[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("hbw_lines").select("id, order_ref, cases, imported_from, commodity, po_ref").eq("ledger", "hb").range(from, from + 999);
    if (error) fail(error.message);
    for (const r of (data ?? []) as ExistingHb[]) out.push({ ...r, cases: r.cases === null ? null : Number(r.cases) });
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Reads the PDF and shows what is in it; nothing is saved yet. Lines already on the HB -> HBW sheet are flagged.
export async function readHbwOrdersPdf(formData: FormData): Promise<HbwOrdersPreview> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the HBW Orders - Data PDF first.");
  if (file.size > 8_000_000) throw new Error("That file is too big to be the Orders - Data report.");
  let report;
  try {
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const pages: PdfTextItem[][] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      pages.push(
        (tc.items as { str?: string; transform?: number[] }[])
          .filter((i) => typeof i.str === "string" && i.str.trim() !== "" && i.transform)
          .map((i) => ({ s: i.str as string, x: Math.round((i.transform as number[])[4]), y: Math.round((i.transform as number[])[5]) })),
      );
    }
    report = parseHbwOrdersPages(pages);
  } catch {
    throw new Error("That file could not be read - upload the Orders - Data report as a PDF.");
  }
  if (report.lines.length === 0) throw new Error("No order lines were found in that PDF - is it the iSolve Orders - Data report (Pds0126) for Harvest Best West?");
  const supabase = await createClient();
  const existing = await existingHbLines(supabase);
  const have = new Map<string, number>();
  for (const e of existing) {
    if (e.imported_from === EARLIER && !e.commodity) continue;
    const k = `${stripZeros(e.order_ref)}|${e.cases ?? ""}`;
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  const orders = new Set(report.lines.map((l) => stripZeros(l.order_no)));
  const earlierLines = existing.filter((e) => e.imported_from === EARLIER && !e.commodity && orders.has(stripZeros(e.order_ref))).length;
  const out: HbwLinePreview[] = report.lines.map((l, i) => {
    const k = `${stripZeros(l.order_no)}|${l.qty}`;
    const n = have.get(k) ?? 0;
    if (n > 0) have.set(k, n - 1);
    return {
      key: String(i),
      order_no: l.order_no,
      ship_date: l.ship_date,
      source: l.grower === "800" ? "PUR" : "Grower",
      grower: l.grower,
      document: l.document,
      commodity: hbwCommodityName(l),
      qty: l.qty,
      unit_price: l.unit_price,
      amount: l.amount,
      duplicate: n > 0,
    };
  });
  return { lines: out, suggestedMonth: report.rangeFrom ? report.rangeFrom.slice(0, 7) : report.lines[0].ship_date.slice(0, 7), earlierLines };
}

const NUMERIC = ["cases", "price", "customs", "qc", "admin", "in_out", "temp_recorder", "other_expenses", "unit_price", "product_cost", "freight_cost", "warehouse_cost", "additional_charges"];

// Adds the ticked lines to the HB -> HBW sheet in the chosen month ("YYYY-MM"). Grower code 800 is a purchase (PUR); every other
// code is a grower. The commodity, price and cases come from the report, the fees from the commodity's rate. A purchase line still
// needs the vendor's cost per case filled in on the sheet.
export async function addHbwOrders(input: {
  month: string;
  removeEarlier: boolean;
  lines: Omit<HbwLinePreview, "key" | "duplicate">[];
  // Report lines already on the sheet: only their HB Inc PO # is filled in (from the report's Document).
  fillPo?: Omit<HbwLinePreview, "key" | "duplicate">[];
}): Promise<{ inserted: number; skipped: number; lines: HbwLine[]; removedIds: string[]; poFilled: number }> {
  const m = input.month.match(/^(\d{4})-(\d{2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error("Pick the month to add these to.");
  if (input.lines.length === 0 && !(input.fillPo?.length)) throw new Error("Tick at least one line.");
  const supabase = await createClient();
  const existing = await existingHbLines(supabase);
  const have = new Map<string, number>();
  for (const e of existing) {
    if (e.imported_from === EARLIER && !e.commodity) continue;
    const k = `${stripZeros(e.order_ref)}|${e.cases ?? ""}`;
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  // Lines already on the sheet get their HB Inc PO # from the report's Document (the line is matched by order number + cases).
  let poFilled = 0;
  const used = new Set<string>();
  for (const o of input.fillPo ?? []) {
    const doc = o.document.trim();
    if (!doc) continue;
    const k = `${stripZeros(o.order_no)}|${o.qty}`;
    const match = existing.find((e) => !used.has(e.id) && !(e.imported_from === EARLIER && !e.commodity) && `${stripZeros(e.order_ref)}|${e.cases ?? ""}` === k);
    if (!match) continue;
    used.add(match.id);
    if ((match.po_ref ?? "") === doc) continue;
    const { error } = await supabase.from("hbw_lines").update({ po_ref: doc }).eq("id", match.id);
    if (error) fail(error.message);
    poFilled++;
  }

  const { data: rateRows, error: rateErr } = await supabase.from("hbw_rates").select("*").order("position");
  if (rateErr) fail(rateErr.message);
  const rates = ((rateRows ?? []) as Record<string, unknown>[]).map((r) => ({ ...r, customs: Number(r.customs), qc: Number(r.qc), admin: Number(r.admin), in_out: Number(r.in_out) })) as unknown as HbwRate[];
  const rateNames = rates.map((r) => r.name);

  const daysIn = new Date(Number(m[1]), Number(m[2]), 0).getDate();
  const rows: Record<string, unknown>[] = [];
  let skipped = 0;
  for (const o of input.lines) {
    const k = `${stripZeros(o.order_no)}|${o.qty}`;
    const n = have.get(k) ?? 0;
    const d = o.ship_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!o.order_no.trim() || !(o.qty > 0) || !d || n > 0) {
      if (n > 0) have.set(k, n - 1);
      skipped++;
      continue;
    }
    const isPur = o.grower === "800";
    // A line shipped in another month goes onto the chosen month on the same day of the month; its real ship date is kept in Notes.
    const sameMonth = `${d[1]}-${d[2]}` === input.month;
    const sale_date = sameMonth ? o.ship_date : `${input.month}-${String(Math.min(Number(d[3]), daysIn)).padStart(2, "0")}`;
    const rate_group = guessRateGroup(o.commodity, rateNames);
    const fees = feesFromRate(rates.find((r) => r.name === rate_group), o.qty);
    rows.push({
      ledger: "hb",
      status: "active",
      order_ref: o.order_no.trim().replace(/^0+(?=\d)/, ""),
      // The report's Document: the purchase order's PO number for a purchase (grower 800), the lot number for a grower.
      po_ref: o.document.trim() || null,
      sale_date,
      cases: o.qty,
      commodity: o.commodity,
      rate_group,
      source: isPur ? "PUR" : "Grower",
      price: o.unit_price,
      ...(isPur ? { customs: null, qc: null, admin: fees.admin, in_out: fees.in_out } : fees),
      notes: [isPur ? `Purchase - PO ${o.document}` : `Grower ${o.grower} - lot ${o.document}`, sameMonth ? "" : `shipped ${Number(d[2])}/${Number(d[3])}/${d[1]}`].filter(Boolean).join(" - "),
      imported_from: "iSolve Orders - Data",
    });
  }

  const removedIds: string[] = [];
  if (input.removeEarlier) {
    const orders = new Set(input.lines.map((l) => stripZeros(l.order_no)));
    const ids = existing.filter((e) => e.imported_from === EARLIER && !e.commodity && orders.has(stripZeros(e.order_ref))).map((e) => e.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await supabase.from("hbw_lines").delete().in("id", ids.slice(i, i + 100)).eq("imported_from", EARLIER).eq("commodity", "");
      if (error) fail(error.message);
    }
    removedIds.push(...ids);
  }

  const lines: HbwLine[] = [];
  for (let i = 0; i < rows.length; i += 200) {
    const { data, error } = await supabase.from("hbw_lines").insert(rows.slice(i, i + 200)).select();
    if (error) fail(error.message);
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const out: Record<string, unknown> = { ...r };
      for (const k of NUMERIC) out[k] = r[k] === null || r[k] === undefined ? null : Number(r[k]);
      lines.push(out as unknown as HbwLine);
    }
  }
  await logActivity(
    "hbw_upload",
    `Uploaded the HBW orders report for ${input.month}: ${rows.length} lines added${skipped ? `, ${skipped} already on the sheet` : ""}${poFilled ? `, HB Inc PO # filled in on ${poFilled} existing lines` : ""}${removedIds.length ? `, ${removedIds.length} blank lines from the earlier upload removed` : ""}`,
    { month: input.month, added: rows.length, skipped, poFilled, removed: removedIds.length },
  );
  revalidatePath("/accounting/hbw");
  return { inserted: rows.length, skipped, lines, removedIds, poFilled };
}
