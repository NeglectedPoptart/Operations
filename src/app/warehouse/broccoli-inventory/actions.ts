"use server";

import { revalidatePath } from "next/cache";
import { addDays } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { MX_ARRIVAL_DAYS } from "@/lib/types";
import type { BroccoliCrownQuality, BroccoliIceQuality, BroccoliLot, BroccoliLotStatus, BroccoliOrder, MxArrivalDay } from "@/lib/types";

function revalidateAll() {
  revalidatePath("/warehouse/broccoli-inventory");
}

const DAY_INDEX = new Map(MX_ARRIVAL_DAYS.map((d, i) => [d.value, i]));

function parseQty(text: string | null): number | null {
  if (!text) return null;
  const n = Number(text.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

// Cold Inventory's own "commodity" text is a full free-text description
// like "BROCCOLI FUCHOY GREEN #2" - the trailing "#1"/"#2" is the same Grade
// convention used everywhere else in this session, so it's worth pulling
// out; the rest doesn't map cleanly to Label, so it's kept verbatim in notes
// rather than guessed at.
function gradeFromCommodityText(commodity: string): string | null {
  const match = commodity.match(/#(\d+)\s*$/);
  return match ? `#${match[1]}` : null;
}

// Deleted lines that come from Cold Inventory or Mexico Arrivals are remembered, so the next sync doesn't bring them back.
const HIDDEN_KEY = "broccoli_hidden";
type Db = Awaited<ReturnType<typeof createClient>>;

async function hiddenIds(supabase: Db): Promise<Set<string>> {
  const { data } = await supabase.from("agent_state").select("value").eq("key", HIDDEN_KEY).maybeSingle();
  return new Set(Array.isArray(data?.value) ? (data.value as string[]) : []);
}
async function hide(supabase: Db, id: string) {
  const ids = [...(await hiddenIds(supabase)).add(id)].slice(-2000);
  await supabase.from("agent_state").upsert({ key: HIDDEN_KEY, value: ids, updated_at: new Date().toISOString() });
}

// Brings the sheet up to date and returns what to show: On Floor follows Cold Inventory, Inbound follows Mexico
// Arrivals for the chosen week. Lines typed by hand, orders and Crown / Ice ratings are kept.
export async function syncBroccoli(weekStartDate: string): Promise<{ lots: BroccoliLot[]; orders: BroccoliOrder[] } | { error: string }> {
  const supabase = await createClient();
  const [cold, week, existing, hidden] = await Promise.all([
    supabase.from("cold_inventory_items").select("*").ilike("commodity", "%broccoli%").gt("qty", 0),
    supabase.from("mx_arrivals").select("*, mx_grower_labels(name)").eq("week_start_date", weekStartDate).eq("section", "broccoli"),
    supabase.from("broccoli_lots").select("*"),
    hiddenIds(supabase),
  ]);
  const failed = cold.error ?? week.error ?? existing.error;
  if (failed) return { error: failed.message };
  const items = cold.data ?? [];
  const arrivals = week.data ?? [];
  const lots = (existing.data ?? []) as BroccoliLot[];
  const bySource = new Map(lots.flatMap((l) => (l.source_lot_id ? [[l.source_lot_id, l] as const] : [])));
  const byArrival = new Map(lots.flatMap((l) => (l.source_arrival_id ? [[l.source_arrival_id, l] as const] : [])));

  const inserts: Record<string, unknown>[] = [];
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  const change = (lot: BroccoliLot, patch: Record<string, unknown>) => {
    const now = lot as unknown as Record<string, unknown>;
    if (Object.entries(patch).some(([k, v]) => String(now[k] ?? "") !== String(v ?? ""))) updates.push({ id: lot.id, patch });
  };

  for (const item of items) {
    const fields = { lot_number: item.manifest as string, qty: Number(item.qty), ...(item.received_date ? { received_date: item.received_date as string } : {}) };
    const lot = bySource.get(item.id as string);
    if (lot) change(lot, fields);
    else if (!hidden.has(item.id as string))
      inserts.push({
        status: "on_floor", source: "warehouse", source_lot_id: item.id,
        grade: gradeFromCommodityText(item.commodity as string),
        notes: `Cold Inventory: ${item.commodity} (size ${item.size})`,
        received_date: null, ...fields,
      });
  }

  for (const a of arrivals) {
    const day = a.arrival_day ? DAY_INDEX.get(a.arrival_day as MxArrivalDay) : undefined;
    const fields = { lot_number: a.manifesto as string | null, received_date: day === undefined ? null : addDays(weekStartDate, day), qty: parseQty(a.boxes_approx as string | null) };
    const lot = byArrival.get(a.id as string);
    // once it has been moved to On Floor it is left as it is
    if (lot) { if (lot.status === "inbound") change(lot, fields); }
    else if (!hidden.has(a.id as string))
      inserts.push({
        status: "inbound", source: "arrivals", source_arrival_id: a.id,
        label: (a as { mx_grower_labels: { name: string } | null }).mx_grower_labels?.name ?? null,
        grade: a.grade as string | null, ...fields,
      });
  }

  // one at a time: the two kinds of new line fill different columns
  for (const row of inserts) {
    const { error } = await supabase.from("broccoli_lots").insert(row);
    // 23505: another open page added it a moment ago
    if (error && error.code !== "23505") return { error: error.message };
  }
  for (const u of updates) {
    const { error } = await supabase.from("broccoli_lots").update(u.patch).eq("id", u.id);
    if (error) return { error: error.message };
  }

  const after = await supabase.from("broccoli_lots").select("*").order("position", { ascending: true });
  if (after.error) return { error: after.error.message };
  const all = (after.data ?? []) as BroccoliLot[];

  // Orders already tied to a week's arrival on the Mexico side.
  if (arrivals.length) {
    const linked = await supabase.from("mx_orders").select("*").in("linked_arrival_id", arrivals.map((a) => a.id as string));
    const lotId = new Map(all.map((l) => [l.source_arrival_id, l.id]));
    const rows = (linked.data ?? []).flatMap((o) => {
      const id = lotId.get(o.linked_arrival_id as string);
      if (!id || hidden.has(o.id as string)) return [];
      return [{ lot_id: id, source_order_id: o.id as string, order_number: (o.po_number as string | null) ?? (o.reference_number as string | null), qty: o.qty as number | null, notes: o.customer ? `From order: ${o.customer}` : null }];
    });
    if (rows.length) {
      const { error } = await supabase.from("broccoli_orders").upsert(rows, { onConflict: "source_order_id", ignoreDuplicates: true });
      if (error) return { error: error.message };
    }
  }

  const orders = await supabase.from("broccoli_orders").select("*").order("position", { ascending: true });
  if (orders.error) return { error: orders.error.message };

  const coldIds = new Set(items.map((i) => i.id as string));
  const onHand = new Set(items.map((i) => String(i.manifest).trim().toUpperCase()));
  const thisWeek = new Set(arrivals.map((a) => a.id as string));
  const visible = all.filter((l) => {
    if (l.source === "warehouse") return !!l.source_lot_id && coldIds.has(l.source_lot_id); // gone from Cold Inventory = gone from here
    if (l.source !== "arrivals") return true;
    if (onHand.has((l.lot_number ?? "").trim().toUpperCase())) return false; // Cold Inventory has it now
    return l.status === "on_floor" || (!!l.source_arrival_id && thisWeek.has(l.source_arrival_id));
  });
  return { lots: visible, orders: (orders.data ?? []) as BroccoliOrder[] };
}

// Wipes every lot (their orders and ratings go with them). The next sync fills Cold Inventory and arrivals back in.
export async function clearBroccoli(): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("broccoli_lots").delete().not("id", "is", null);
  if (error) return { error: error.message };
  await supabase.from("agent_state").upsert({ key: HIDDEN_KEY, value: [], updated_at: new Date().toISOString() });
  revalidateAll();
  return { ok: true };
}

export async function moveLotToFloor(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("broccoli_lots").update({ status: "on_floor" }).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function addLot(status: BroccoliLotStatus, nextPosition: number) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broccoli_lots")
    .insert({ status, source: "manual", position: nextPosition })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateLot(
  id: string,
  patch: {
    lot_number?: string | null;
    received_date?: string | null;
    label?: string | null;
    grade?: string | null;
    qty?: number | null;
    crown_quality?: BroccoliCrownQuality | null;
    ice_quality?: BroccoliIceQuality | null;
    notes?: string | null;
  },
) {
  const supabase = await createClient();
  const { error } = await supabase.from("broccoli_lots").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function deleteLot(id: string) {
  const supabase = await createClient();
  const { data: lot } = await supabase.from("broccoli_lots").select("source_lot_id, source_arrival_id").eq("id", id).maybeSingle();
  const source = (lot?.source_lot_id ?? lot?.source_arrival_id) as string | null | undefined;
  if (source) await hide(supabase, source);
  const { error } = await supabase.from("broccoli_lots").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function addOrder(lotId: string, nextPosition: number, orderNumber: string, qty: number | null, notes: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("broccoli_orders")
    .insert({ lot_id: lotId, position: nextPosition, order_number: orderNumber || null, qty, notes: notes || null })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateOrder(id: string, patch: { order_number?: string | null; qty?: number | null; notes?: string | null }) {
  const supabase = await createClient();
  const { error } = await supabase.from("broccoli_orders").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export async function deleteOrder(id: string) {
  const supabase = await createClient();
  const { data: order } = await supabase.from("broccoli_orders").select("source_order_id").eq("id", id).maybeSingle();
  if (order?.source_order_id) await hide(supabase, order.source_order_id as string);
  const { error } = await supabase.from("broccoli_orders").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}
