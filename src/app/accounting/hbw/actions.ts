"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { HbwLedger } from "@/lib/hbw";
import { parseHbwWorkbook, type ParsedHbwLine } from "@/lib/hbwImport";
import { parseHbwOrdersText } from "@/lib/hbwOrdersPdf";
import type { HbwLine } from "@/lib/hbw";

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

export async function addHbwLine(ledger: HbwLedger, fields: HbwLinePatch) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("hbw_lines")
    .insert({ ...fields, ledger, status: fields.status ?? "active", commodity: fields.commodity ?? "" })
    .select()
    .single();
  if (error) fail(error.message);
  revalidatePath("/accounting/hbw");
  return data;
}

export async function updateHbwLine(id: string, patch: HbwLinePatch) {
  const supabase = await createClient();
  const { error } = await supabase.from("hbw_lines").update(patch).eq("id", id);
  if (error) fail(error.message);
  revalidatePath("/accounting/hbw");
}

export async function deleteHbwLine(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("hbw_lines").delete().eq("id", id);
  if (error) fail(error.message);
  revalidatePath("/accounting/hbw");
}

// Fee rates (the "Commodity Formulas" sheet) --------------------------------------------

export async function saveHbwRate(id: string, patch: { name?: string; customs?: number; qc?: number; admin?: number; in_out?: number }) {
  const supabase = await createClient();
  const { error } = await supabase.from("hbw_rates").update(patch).eq("id", id);
  if (error) fail(error.message);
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
  revalidatePath("/accounting/hbw");
}

export async function deleteHbwRate(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("hbw_rates").delete().eq("id", id);
  if (error) fail(error.message);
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
  revalidatePath("/accounting/hbw");
  return { inserted: fresh.length, skipped, notes: parsed.notes };
}

// Import the iSolve "Orders summary" PDF (Harvest Best Inc -> HBW) ----------------------------------------------

export interface HbwOrderPreview {
  order_no: string;
  status: string;
  order_date: string;
  qty: number;
  total: number;
  duplicate: boolean;
}
export interface HbwOrdersPreview {
  orders: HbwOrderPreview[];
  suggestedMonth: string | null;
  reportedCount: number | null;
  reportedQty: number | null;
  reportedTotal: number | null;
}

const stripZeros = (s: string | null | undefined) => (s ?? "").trim().replace(/^0+(?=\d)/, "").toLowerCase();

async function existingHbOrders(supabase: Awaited<ReturnType<typeof createClient>>): Promise<Set<string>> {
  const out = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("hbw_lines").select("order_ref").eq("ledger", "hb").range(from, from + 999);
    if (error) fail(error.message);
    for (const r of (data ?? []) as { order_ref: string | null }[]) if (r.order_ref) out.add(stripZeros(r.order_ref));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Reads the PDF and shows what is in it; nothing is saved yet. Orders already on the HB -> HBW sheet are flagged.
export async function readHbwOrdersPdf(formData: FormData): Promise<HbwOrdersPreview> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose the Orders summary PDF first.");
  if (file.size > 8_000_000) throw new Error("That file is too big to be the Orders summary report.");
  let text: string;
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    text = (await extractText(pdf, { mergePages: true })).text;
  } catch {
    throw new Error("That file could not be read - upload the Orders summary as a PDF.");
  }
  const report = parseHbwOrdersText(text);
  if (report.orders.length === 0) throw new Error("No orders were found in that PDF - is it the iSolve Orders summary (Pds0013) for Harvest Best West?");
  const supabase = await createClient();
  const have = await existingHbOrders(supabase);
  const byMonth = new Map<string, number>();
  for (const o of report.orders) byMonth.set(o.order_date.slice(0, 7), (byMonth.get(o.order_date.slice(0, 7)) ?? 0) + 1);
  const common = [...byMonth.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    orders: report.orders.map((o) => ({ order_no: o.order_no, status: o.status, order_date: o.order_date, qty: o.qty, total: o.total, duplicate: have.has(stripZeros(o.order_no)) })),
    suggestedMonth: report.rangeFrom ? report.rangeFrom.slice(0, 7) : common,
    reportedCount: report.reportedCount,
    reportedQty: report.reportedQty,
    reportedTotal: report.reportedTotal,
  };
}

const NUMERIC = ["cases", "price", "customs", "qc", "admin", "in_out", "temp_recorder", "other_expenses", "unit_price", "product_cost", "freight_cost", "warehouse_cost", "additional_charges"];

// Adds the ticked orders to the HB -> HBW sheet in the chosen month ("YYYY-MM"): order number, date, cases, and the price per
// case worked out from the order total. The commodity and the fees are filled in on the sheet afterwards.
export async function addHbwOrders(input: { month: string; orders: { order_no: string; order_date: string; qty: number; total: number }[] }): Promise<{ inserted: number; skipped: number; lines: HbwLine[] }> {
  const m = input.month.match(/^(\d{4})-(\d{2})$/);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new Error("Pick the month to add these to.");
  if (input.orders.length === 0) throw new Error("Tick at least one order.");
  const supabase = await createClient();
  const have = await existingHbOrders(supabase);
  const daysIn = new Date(Number(m[1]), Number(m[2]), 0).getDate();
  const rows: Record<string, unknown>[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const o of input.orders) {
    const ref = stripZeros(o.order_no);
    if (!ref || have.has(ref) || seen.has(ref) || !(o.qty > 0)) {
      skipped++;
      continue;
    }
    seen.add(ref);
    const d = o.order_date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!d) {
      skipped++;
      continue;
    }
    // An order from another month goes onto the chosen month's sheet on the same day of the month; its real date is kept in Notes.
    const sameMonth = `${d[1]}-${d[2]}` === input.month;
    const sale_date = sameMonth ? o.order_date : `${input.month}-${String(Math.min(Number(d[3]), daysIn)).padStart(2, "0")}`;
    rows.push({
      ledger: "hb",
      status: "active",
      order_ref: o.order_no.trim().replace(/^0+(?=\d)/, ""),
      sale_date,
      cases: o.qty,
      commodity: "",
      source: "Grower",
      price: Math.round((o.total / o.qty) * 1e8) / 1e8,
      notes: sameMonth ? null : `Order date ${Number(d[2])}/${Number(d[3])}/${d[1]}`,
      imported_from: "iSolve Orders summary",
    });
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
  revalidatePath("/accounting/hbw");
  return { inserted: rows.length, skipped, lines };
}
