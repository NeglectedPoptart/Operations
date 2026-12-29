// ERP > Inbounds/Outbounds: the lines come from the sales orders, purchase orders and inbounds entered on ERP, not from screenshots.
// Each list day keeps its own rows (erp_order_rows / erp_inbound_rows) so marks and notes stay put while the figures follow the source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_WAREHOUSE, warehouseName } from "@/lib/warehouse";
import type { SrCustomer, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrVendor } from "@/lib/types";

interface SourceRow {
  list_date: string;
  source_key: string;
  values: Record<string, string | boolean | null>;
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
        values: {
          wh: whCode(whOf(mine[0]?.item_id)),
          order_no: o.order_number,
          po: o.customer_po ?? null,
          customer: c?.name ?? null,
          name: c?.name ?? null,
          terms: c?.terms ?? null,
          orig_ship: short(o.ship_date),
          status: shipped ? "Shipped" : "Open",
          ...totals(mine.map((l) => ({ item_id: l.item_id, qty: Number(l.qty_ordered ?? 0) })), itemMap),
          // Shipped on ERP moves it to the Shipped list; the button on the list can still mark one by hand.
          ...(shipped ? { shipped: true } : {}),
        },
      },
    ];
  });
}

async function inboundSources(supabase: SupabaseClient): Promise<SourceRow[]> {
  const [pos, poLines, inbounds, inboundLines, vendors, items, lots] = await Promise.all([
    read<SrPurchaseOrder>(supabase, "sr_purchase_orders"),
    read<SrPoLine>(supabase, "sr_po_lines"),
    read<SrInbound>(supabase, "sr_inbounds"),
    read<SrInboundLine>(supabase, "sr_inbound_lines"),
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
        values: {
          whse: whCode(whOf(mine[0]?.item_id)),
          type: "PO",
          document: po.po_number,
          sender: name(po.vendor_id),
          name: name(po.vendor_id),
          status: received ? "Received" : "Open",
          ...totals(mine.map((l) => ({ item_id: l.item_id, qty: Number(l.qty_ordered ?? 0) })), itemMap),
        },
      },
    ];
  });
  const fromInbounds: SourceRow[] = inbounds.flatMap((i) => {
    const date = i.expected_date ?? i.received_date;
    if (!date || String(i.status) === "cancelled") return [];
    const mine = inboundLines.filter((l) => l.inbound_id === i.id);
    return [
      {
        list_date: date,
        source_key: `in:${i.id}`,
        values: {
          whse: whCode(i.warehouse ? warehouseName(i.warehouse) : whOf(mine[0]?.item_id)),
          type: "Inbound",
          document: i.reference || "Inbound",
          sender: name(i.vendor_id),
          name: name(i.vendor_id),
          rec_date: short(i.received_date),
          status: i.received_date ? "Received" : "Open",
          ...totals(mine.map((l) => ({ item_id: l.item_id, qty: Number(l.qty_expected ?? l.qty_received ?? 0) })), itemMap),
        },
      },
    ];
  });
  return [...fromPos, ...fromInbounds];
}

// Brings one day's rows in line with what is on ERP, and returns every day that has something on it (for the arrows).
export async function syncErpList(supabase: SupabaseClient, tab: "orders" | "inbounds", listDate: string): Promise<string[]> {
  const table = tab === "orders" ? "erp_order_rows" : "erp_inbound_rows";
  const sources = tab === "orders" ? await orderSources(supabase) : await inboundSources(supabase);
  const today = sources.filter((s) => s.list_date === listDate).sort((a, b) => a.source_key.localeCompare(b.source_key));

  const { data, error } = await supabase.from(table).select("*").eq("list_date", listDate);
  if (error) throw new Error(error.message);
  const have = new Map(((data ?? []) as Record<string, unknown>[]).map((r) => [r.source_key as string, r]));

  let position = Math.max(-1, ...[...have.values()].map((r) => Number(r.position ?? 0)));
  const fresh = today.filter((s) => !have.has(s.source_key)).map((s) => ({ list_date: listDate, source_key: s.source_key, position: ++position, ...s.values }));
  for (const row of fresh) {
    const { error: addError } = await supabase.from(table).upsert(row, { onConflict: "list_date,source_key", ignoreDuplicates: true });
    if (addError) throw new Error(addError.message);
  }

  for (const s of today) {
    const old = have.get(s.source_key);
    if (!old || Object.entries(s.values).every(([k, v]) => (old[k] ?? null) === v)) continue;
    const { error: changeError } = await supabase.from(table).update(s.values).eq("id", old.id as string);
    if (changeError) throw new Error(changeError.message);
  }

  // Deleted on ERP, or moved to another day.
  const keep = new Set(today.map((s) => s.source_key));
  const gone = [...have.values()].filter((r) => !keep.has(r.source_key as string)).map((r) => r.id as string);
  if (gone.length > 0) {
    const { error: removeError } = await supabase.from(table).delete().in("id", gone);
    if (removeError) throw new Error(removeError.message);
  }

  return [...new Set(sources.map((s) => s.list_date))].sort().reverse();
}
