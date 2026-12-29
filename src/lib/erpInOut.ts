// ERP > Inbounds/Outbounds: the lines come from the sales orders and purchase orders entered on ERP, not from screenshots.
// Each list day keeps its own rows (erp_order_rows / erp_inbound_rows) so marks and notes stay put while the figures follow the source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { todayISO } from "@/lib/dates";
import { DEFAULT_WAREHOUSE, warehouseName } from "@/lib/warehouse";
import type { SrCustomer, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrVendor } from "@/lib/types";

interface SourceRow {
  list_date: string;
  source_key: string;
  values: Record<string, string | number | boolean | null>;
  done: boolean; // shipped, or fully received
}

const short = (iso: string | null | undefined) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(0, 4)}` : null);

// Every row, in pages: a cut-off read would look like documents had been deleted and drop their marks.
async function read<T>(supabase: SupabaseClient, table: string): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select("*").order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) return all;
  }
}

// The main warehouse prints as 01 (the main tables); any other as 02 (Loading direct).
const whCode = (name: string) => (name === DEFAULT_WAREHOUSE ? "01" : "02");

// Where an item mostly sits, for documents that don't name a warehouse.
function itemWarehouse(lots: SrInventoryLot[]) {
  const byItem = new Map<string, Map<string, number>>();
  for (const l of lots) {
    if (!l.item_id) continue;
    const m = byItem.get(l.item_id) ?? new Map<string, number>();
    const w = warehouseName(l.warehouse);
    m.set(w, (m.get(w) ?? 0) + (l.qty_on_hand ?? 0));
    byItem.set(l.item_id, m);
  }
  return (itemId: string | null | undefined) => [...(byItem.get(itemId ?? "") ?? new Map<string, number>()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_WAREHOUSE;
}

// Cases and pallets for a set of document lines (pallets only when the items say how many go on one).
function totals(lines: { item_id: string | null; qty: number }[], items: Map<string, SrItem>) {
  let cases = 0;
  let pallets = 0;
  for (const l of lines) {
    cases += l.qty;
    const per = Number(items.get(l.item_id ?? "")?.qty_per_pallet ?? 0);
    if (per > 0) pallets += l.qty / per;
  }
  return { qty: cases ? String(cases) : null, pallets: pallets ? String(Math.ceil(pallets)) : null };
}

async function orderSources(supabase: SupabaseClient): Promise<SourceRow[]> {
  // Orders linked to one truck show with the same tag (migration 241).
  const { data: truckRows } = await supabase.from("sr_trucks").select("id, number");
  const truckNo = new Map((truckRows ?? []).map((t) => [t.id as string, Number(t.number)]));
  const [orders, lines, customers, items, lots] = await Promise.all([
    read<SrSalesOrder>(supabase, "sr_sales_orders"),
    read<SrSoLine>(supabase, "sr_so_lines"),
    read<SrCustomer>(supabase, "sr_customers"),
    read<SrItem>(supabase, "sr_items"),
    read<SrInventoryLot>(supabase, "sr_inventory_lots"),
  ]);
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const customer = new Map(customers.map((c) => [c.id, c]));
  const whOf = itemWarehouse(lots);
  return orders.flatMap((o) => {
    const date = o.ship_date ?? o.order_date;
    if (!date || o.status === "cancelled") return [];
    const mine = lines.filter((l) => l.so_id === o.id);
    const c = o.customer_id ? customer.get(o.customer_id) : undefined;
    const shipped = o.status === "shipped" || o.status === "invoiced";
    return [
      {
        list_date: date,
        source_key: `so:${o.id}`,
        done: shipped,
        values: {
          wh: whCode(whOf(mine[0]?.item_id)),
          order_no: o.order_number,
          po: o.customer_po ?? null,
          customer: c?.name ?? null,
          name: c?.name ?? null,
          terms: c?.terms ?? null,
          // The day it was due, so an order carried onto today is recognisable.
          orig_ship: short(date),
          status: shipped ? "Shipped" : "Open",
          ...totals(mine.map((l) => ({ item_id: l.item_id, qty: Number(l.qty_ordered ?? 0) })), itemMap),
          // Shipped on ERP moves it to the Shipped list; the button on the list can still mark one by hand.
          ...(shipped ? { shipped: true } : {}),
          truck_group: (o.truck_id && truckNo.get(o.truck_id)) || null,
        },
      },
    ];
  });
}

async function inboundSources(supabase: SupabaseClient): Promise<SourceRow[]> {
  const [pos, poLines, vendors, items, lots] = await Promise.all([
    read<SrPurchaseOrder>(supabase, "sr_purchase_orders"),
    read<SrPoLine>(supabase, "sr_po_lines"),
    read<SrVendor>(supabase, "sr_vendors"),
    read<SrItem>(supabase, "sr_items"),
    read<SrInventoryLot>(supabase, "sr_inventory_lots"),
  ]);
  const itemMap = new Map(items.map((i) => [i.id, i]));
  const vendor = new Map(vendors.map((v) => [v.id, v.name]));
  const whOf = itemWarehouse(lots);
  const name = (id: string | null) => (id ? (vendor.get(id) ?? null) : null);

  const fromPos: SourceRow[] = pos.flatMap((po) => {
    if (!po.order_date || String(po.status) === "cancelled") return [];
    const mine = poLines.filter((l) => l.po_id === po.id);
    const received = mine.length > 0 && mine.every((l) => Number(l.qty_received ?? 0) >= Number(l.qty_ordered ?? 0));
    return [
      {
        list_date: po.order_date,
        source_key: `po:${po.id}`,
        done: received,
        values: {
          whse: whCode(po.warehouse ? warehouseName(po.warehouse) : whOf(mine[0]?.item_id)),
          type: "PO",
          document: po.po_number,
          sender: name(po.vendor_id),
          eta: short(po.order_date),
          name: name(po.vendor_id),
          status: received ? "Received" : "Open",
          ...totals(mine.map((l) => ({ item_id: l.item_id, qty: Number(l.qty_ordered ?? 0) })), itemMap),
        },
      },
    ];
  });
  return fromPos;
}

// What was typed on an earlier list comes along when a line is carried onto today.
const CARRIED = { orders: ["mark", "note", "hidden"], inbounds: ["mark", "note", "hidden", "direct_override", "mexico_override"] };

// Marked finished by hand on the list itself (Shipped, or Arrived on an inbound).
function finishedByHand(tab: "orders" | "inbounds", row: Record<string, unknown>) {
  if (tab === "orders") return !!row.shipped;
  const direct = (row.direct_override as boolean | null) ?? !/^0*1$/.test(String(row.whse ?? "01").trim());
  return direct ? !!row.direct_shipped : row.mark === "green";
}

// Brings one day's rows in line with what is on ERP, and returns every day that has something on it (for the arrows).
// Today's list also holds everything from earlier days that hasn't shipped or been received.
export async function syncErpList(supabase: SupabaseClient, tab: "orders" | "inbounds", listDate: string): Promise<string[]> {
  const table = tab === "orders" ? "erp_order_rows" : "erp_inbound_rows";
  const sources = tab === "orders" ? await orderSources(supabase) : await inboundSources(supabase);
  const isToday = listDate === todayISO();

  const { data, error } = await supabase.from(table).select("*").eq("list_date", listDate);
  if (error) throw new Error(error.message);
  const have = new Map(((data ?? []) as Record<string, unknown>[]).map((r) => [r.source_key as string, r]));

  // A line already on this day's list stays on it, even once it's finished or the day has passed.
  const wanted = sources
    .filter((s) => s.list_date === listDate || (s.list_date < listDate && (have.has(s.source_key) || (isToday && !s.done))))
    .sort((a, b) => a.source_key.localeCompare(b.source_key));

  // The latest earlier row of each line being carried over.
  const carrying = wanted.filter((s) => s.list_date < listDate && !have.has(s.source_key)).map((s) => s.source_key);
  const earlier = new Map<string, Record<string, unknown>>();
  for (let i = 0; i < carrying.length; i += 100) {
    const { data: past, error: pastError } = await supabase.from(table).select("*").in("source_key", carrying.slice(i, i + 100)).lt("list_date", listDate).order("list_date", { ascending: false });
    if (pastError) throw new Error(pastError.message);
    for (const r of (past ?? []) as Record<string, unknown>[]) if (!earlier.has(r.source_key as string)) earlier.set(r.source_key as string, r);
  }

  let position = Math.max(-1, ...[...have.values()].map((r) => Number(r.position ?? 0)));
  for (const s of wanted) {
    if (have.has(s.source_key)) continue;
    const past = earlier.get(s.source_key);
    if (past && finishedByHand(tab, past)) continue;
    const kept = past ? Object.fromEntries(CARRIED[tab].map((k) => [k, past[k]])) : {};
    const row = { list_date: listDate, source_key: s.source_key, position: ++position, ...s.values, ...kept };
    const { error: addError } = await supabase.from(table).upsert(row, { onConflict: "list_date,source_key", ignoreDuplicates: true });
    if (addError) throw new Error(addError.message);
  }

  for (const s of wanted) {
    const old = have.get(s.source_key);
    if (!old || Object.entries(s.values).every(([k, v]) => (old[k] ?? null) === v)) continue;
    const { error: changeError } = await supabase.from(table).update(s.values).eq("id", old.id as string);
    if (changeError) throw new Error(changeError.message);
  }

  // Deleted on ERP, or moved to a later day.
  const keep = new Set(wanted.map((s) => s.source_key));
  const gone = [...have.values()].filter((r) => !keep.has(r.source_key as string)).map((r) => r.id as string);
  if (gone.length > 0) {
    const { error: removeError } = await supabase.from(table).delete().in("id", gone);
    if (removeError) throw new Error(removeError.message);
  }

  return [...new Set(sources.map((s) => s.list_date))].sort().reverse();
}
