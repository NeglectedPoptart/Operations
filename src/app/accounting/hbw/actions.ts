"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { HbwLedger } from "@/lib/hbw";
import { parseHbwWorkbook, type ParsedHbwLine } from "@/lib/hbwImport";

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
