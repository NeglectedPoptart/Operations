"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { SrLotStatus } from "@/lib/types";

function revalidateAll() {
  revalidatePath("/shipping-receiving/inventory");
  revalidatePath("/shipping-receiving/po-entry");
  revalidatePath("/shipping-receiving/order-entry");
  revalidatePath("/shipping-receiving/shipping");
}

// Items ---------------------------------------------------------------------------

export async function createItem(fields: {
  name: string;
  commodity?: string | null;
  variety?: string | null;
  grade?: string | null;
  label?: string | null;
  pack_style?: string | null;
  size?: string | null;
  qty_per_pallet?: number | null;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("sr_items").insert(fields).select().single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateItem(
  id: string,
  patch: {
    name?: string;
    commodity?: string | null;
    variety?: string | null;
    grade?: string | null;
    label?: string | null;
    pack_style?: string | null;
    size?: string | null;
    qty_per_pallet?: number | null;
    unit?: string | null;
    category?: string | null;
    active?: boolean;
  },
) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_items").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function deleteItem(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

// Vendors -------------------------------------------------------------------------

export async function createVendor(name: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("sr_vendors").insert({ name }).select().single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateVendor(
  id: string,
  patch: { name?: string; contact_name?: string | null; phone?: string | null; email?: string | null; notes?: string | null },
) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_vendors").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function deleteVendor(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_vendors").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

// Inventory Lots ------------------------------------------------------------------

export async function addLot() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("sr_inventory_lots").insert({}).select().single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateLot(
  id: string,
  patch: {
    item_id?: string | null;
    lot_number?: string | null;
    vendor_id?: string | null;
    received_date?: string | null;
    qty_received?: number | null;
    qty_on_hand?: number | null;
    unit_cost?: number | null;
    warehouse?: string | null;
    status?: SrLotStatus;
    notes?: string | null;
  },
) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_inventory_lots").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function deleteLot(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("sr_inventory_lots").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

// Produce list (mx_commodities) -----------------------------------------------------
// Inventory items take their Commodity and Variety from the Produce list (Supreme > Produce). This adds any pair that
// isn't there yet - the commodity group and/or the variety - copying the group's temperatures when it already exists.
export async function addToProduce(pairs: { commodity: string; variety: string | null }[]) {
  const supabase = await createClient();
  const { data: existing, error: readError } = await supabase.from("mx_commodities").select("*");
  if (readError) throw new Error(readError.message);
  const rows = (existing ?? []) as { name: string; commodity_group: string | null; variety: string | null; temp_low: number | null; temp_high: number | null }[];
  const lc = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const have = new Set(rows.map((r) => lc(r.name)));
  const toInsert: { commodity_group: string; variety: string | null; name: string; temp_low: number | null; temp_high: number | null }[] = [];
  for (const p of pairs) {
    const group = p.commodity.trim();
    const variety = p.variety?.trim() || null;
    if (!group) continue;
    const inGroup = rows.filter((r) => lc(r.commodity_group) === lc(group));
    const sameGroupAdded = toInsert.some((r) => lc(r.commodity_group) === lc(group) && lc(r.variety) === lc(variety));
    if (sameGroupAdded) continue;
    if (inGroup.length > 0 && (variety === null || inGroup.some((r) => lc(r.variety) === lc(variety)))) continue;
    const name = [group, variety].filter(Boolean).join(" ");
    if (have.has(lc(name))) continue;
    toInsert.push({ commodity_group: inGroup[0]?.commodity_group ?? group, variety, name, temp_low: inGroup[0]?.temp_low ?? null, temp_high: inGroup[0]?.temp_high ?? null });
  }
  if (toInsert.length === 0) return [];
  const { data, error } = await supabase.from("mx_commodities").insert(toInsert).select();
  if (error) throw new Error(error.message);
  revalidateAll();
  revalidatePath("/database/produce");
  return data ?? [];
}
