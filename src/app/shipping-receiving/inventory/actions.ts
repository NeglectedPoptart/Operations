"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/dates";
import type { SrItem } from "@/lib/types";

function revalidateAll() {
  revalidatePath("/shipping-receiving/inventory");
  revalidatePath("/shipping-receiving/po-entry");
  revalidatePath("/shipping-receiving/order-entry");
  revalidatePath("/shipping-receiving/shipping");
}

// Items ---------------------------------------------------------------------------
// There is no item list to maintain: entering a PO names the product (Commodity, Variety, Carton or Plastic, Qty per
// pallet, Label, Size, Grade) and the item is found - or made - from that.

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

export interface ItemSpec {
  commodity: string;
  variety: string;
  pack_style: "Carton" | "Plastic";
  qty_per_pallet: number | null;
  label: string;
  size: string;
  grade: string;
}

const lc = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

async function findOrCreateItem(supabase: Awaited<ReturnType<typeof createClient>>, spec: ItemSpec, known: SrItem[]): Promise<SrItem> {
  const hit = known.find(
    (i) =>
      lc(i.commodity) === lc(spec.commodity) &&
      lc(i.variety) === lc(spec.variety) &&
      lc(i.pack_style) === lc(spec.pack_style) &&
      lc(i.label) === lc(spec.label) &&
      lc(i.size) === lc(spec.size) &&
      lc(i.grade) === lc(spec.grade),
  );
  if (hit) {
    if (spec.qty_per_pallet !== null && hit.qty_per_pallet !== spec.qty_per_pallet) {
      await supabase.from("sr_items").update({ qty_per_pallet: spec.qty_per_pallet }).eq("id", hit.id);
      hit.qty_per_pallet = spec.qty_per_pallet;
    }
    return hit;
  }
  const t = (v: string) => v.trim() || null;
  const name = [spec.commodity, spec.variety, spec.pack_style, spec.label, spec.size].map((v) => v.trim()).filter(Boolean).join(" ");
  const { data, error } = await supabase
    .from("sr_items")
    .insert({ name, commodity: t(spec.commodity), variety: t(spec.variety), pack_style: spec.pack_style, label: t(spec.label), size: t(spec.size), grade: t(spec.grade), qty_per_pallet: spec.qty_per_pallet })
    .select()
    .single();
  if (error) throw new Error(`Couldn't add "${name}": ${error.message}`);
  known.push(data as SrItem);
  return data as SrItem;
}

// Editing a purchase order from the Inventory grid ----------------------------------

export async function savePurchaseOrder(input: {
  id: string;
  poNumber: string;
  vendorId: string | null;
  orderDate: string | null;
  notes: string;
  lines: { id: string | null; itemId: string; qty: number; unitCost: number | null }[];
  removed: string[];
}): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("sr_po_lines").select("id, position, qty_received").eq("po_id", input.id);
  if (readError) return { error: readError.message };
  const received = new Map((current ?? []).map((l) => [l.id as string, Number(l.qty_received ?? 0)]));
  if (input.lines.some((l) => l.id && l.qty < (received.get(l.id) ?? 0))) return { error: "A line can't go below what is already received." };
  if (input.removed.some((id) => (received.get(id) ?? 0) > 0)) return { error: "A line with product received can't be removed." };

  const { error: poError } = await supabase
    .from("sr_purchase_orders")
    .update({ po_number: input.poNumber.trim(), vendor_id: input.vendorId, order_date: input.orderDate, notes: input.notes.trim() || null })
    .eq("id", input.id);
  if (poError) return { error: poError.message };

  let position = Math.max(0, ...(current ?? []).map((l) => Number(l.position ?? 0)));
  for (const l of input.lines) {
    const values = { item_id: l.itemId, qty_ordered: l.qty, unit_cost: l.unitCost };
    const { error } = l.id
      ? await supabase.from("sr_po_lines").update(values).eq("id", l.id)
      : await supabase.from("sr_po_lines").insert({ po_id: input.id, position: ++position, ...values });
    if (error) return { error: error.message };
  }
  if (input.removed.length > 0) {
    const { error } = await supabase.from("sr_po_lines").delete().in("id", input.removed);
    if (error) return { error: error.message };
  }

  // Changing quantities can open a received PO again, or finish a partial one.
  const { data: after } = await supabase.from("sr_po_lines").select("qty_ordered, qty_received").eq("po_id", input.id);
  const ordered = (after ?? []).reduce((s, l) => s + Number(l.qty_ordered ?? 0), 0);
  const got = (after ?? []).reduce((s, l) => s + Number(l.qty_received ?? 0), 0);
  const status = ordered > 0 && got >= ordered ? "received" : got > 0 ? "partial" : "open";
  const { error: statusError } = await supabase.from("sr_purchase_orders").update({ status }).eq("id", input.id).neq("status", "cancelled");
  if (statusError) return { error: statusError.message };
  revalidateAll();
  return { ok: true };
}

// Editing a sales order from the Inventory grid -------------------------------------

export async function saveSalesOrder(input: {
  id: string;
  orderNumber: string;
  customerId: string | null;
  customerPo: string;
  shipDate: string | null;
  notes: string;
  lines: { id: string | null; itemId: string; qty: number; price: number | null }[];
  removed: string[];
}): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("sr_so_lines").select("id, position, item_id, qty_ordered, qty_shipped").eq("so_id", input.id);
  if (readError) return { error: readError.message };
  const before = new Map((current ?? []).map((l) => [l.id as string, l]));
  if (input.lines.some((l) => l.id && l.qty < Number(before.get(l.id)?.qty_shipped ?? 0))) return { error: "A line can't go below what already shipped." };
  if (input.removed.some((id) => Number(before.get(id)?.qty_shipped ?? 0) > 0)) return { error: "A line with product shipped can't be removed." };

  const { error: soError } = await supabase
    .from("sr_sales_orders")
    .update({ order_number: input.orderNumber.trim(), customer_id: input.customerId, customer_po: input.customerPo.trim() || null, ship_date: input.shipDate, notes: input.notes.trim() || null })
    .eq("id", input.id);
  if (soError) return { error: /duplicate|unique/i.test(soError.message) ? `Order "${input.orderNumber.trim()}" already exists.` : soError.message };

  if (input.removed.length > 0) {
    // Their lot assignments go with them.
    const { error } = await supabase.from("sr_so_lines").delete().in("id", input.removed);
    if (error) return { error: error.message };
  }

  let position = Math.max(0, ...(current ?? []).map((l) => Number(l.position ?? 0)));
  for (const l of input.lines) {
    const old = l.id ? before.get(l.id) : undefined;
    const values = { item_id: l.itemId, qty_ordered: l.qty, unit_price: l.price };
    let lineId = l.id;
    if (lineId) {
      const { error } = await supabase.from("sr_so_lines").update(values).eq("id", lineId);
      if (error) return { error: error.message };
    } else {
      const { data, error } = await supabase.from("sr_so_lines").insert({ so_id: input.id, position: ++position, ...values }).select("id").single();
      if (error) return { error: error.message };
      lineId = data.id as string;
    }
    // Lots are re-picked only when the product or the cases changed.
    if (!old || old.item_id !== l.itemId || Number(old.qty_ordered ?? 0) !== l.qty) {
      const problem = await assignLots(supabase, lineId!, l.itemId, l.qty - Number(old?.qty_shipped ?? 0));
      if (problem) return { error: problem };
    }
  }
  revalidateAll();
  return { ok: true };
}

// Gives a line its lots: the ones it already had first (as picked), then the oldest, skipping what other open orders hold.
async function assignLots(supabase: Awaited<ReturnType<typeof createClient>>, lineId: string, itemId: string, need: number): Promise<string | null> {
  const { data: lotRows, error } = await supabase.from("sr_inventory_lots").select("id, qty_on_hand").eq("item_id", itemId).eq("status", "available").gt("qty_on_hand", 0).order("received_date", { ascending: true });
  if (error) return error.message;
  const lots = (lotRows ?? []) as { id: string; qty_on_hand: number | null }[];
  const { data: alloc } = lots.length > 0 ? await supabase.from("sr_so_line_lots").select("so_line_id, lot_id, qty").in("lot_id", lots.map((l) => l.id)) : { data: [] };
  const otherIds = [...new Set((alloc ?? []).filter((a) => a.so_line_id !== lineId).map((a) => a.so_line_id as string))];
  const { data: otherLines } = otherIds.length > 0 ? await supabase.from("sr_so_lines").select("id, so_id").in("id", otherIds) : { data: [] };
  const { data: open } = await supabase.from("sr_sales_orders").select("id").eq("status", "open");
  const openIds = new Set((open ?? []).map((o) => o.id as string));
  const openLines = new Set((otherLines ?? []).filter((l) => openIds.has(l.so_id as string)).map((l) => l.id as string));
  const taken = new Map<string, number>();
  for (const a of alloc ?? []) if (openLines.has(a.so_line_id as string)) taken.set(a.lot_id as string, (taken.get(a.lot_id as string) ?? 0) + Number(a.qty));

  const had = new Set((alloc ?? []).filter((a) => a.so_line_id === lineId).map((a) => a.lot_id as string));
  const assign: { so_line_id: string; lot_id: string; qty: number }[] = [];
  let left = need;
  for (const lot of [...lots].sort((a, b) => Number(had.has(b.id)) - Number(had.has(a.id)))) {
    if (left <= 0) break;
    const take = Math.min(left, Number(lot.qty_on_hand ?? 0) - (taken.get(lot.id) ?? 0));
    if (take <= 0) continue;
    assign.push({ so_line_id: lineId, lot_id: lot.id, qty: take });
    left -= take;
  }
  const { error: delError } = await supabase.from("sr_so_line_lots").delete().eq("so_line_id", lineId);
  if (delError) return delError.message;
  if (assign.length > 0) {
    const { error: insError } = await supabase.from("sr_so_line_lots").insert(assign);
    if (insError) return insError.message;
  }
  return null;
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

// Produce list (mx_commodities) -----------------------------------------------------
// Inventory items take their Commodity and Variety from the Produce list (Supreme > Produce). This adds any pair that
// isn't there yet - the commodity group and/or the variety - copying the group's temperatures when it already exists.
export async function addToProduce(pairs: { commodity: string; variety: string | null }[]) {
  const supabase = await createClient();
  const { data: existing, error: readError } = await supabase.from("mx_commodities").select("*");
  if (readError) throw new Error(readError.message);
  const rows = (existing ?? []) as { name: string; commodity_group: string | null; variety: string | null; temp_low: number | null; temp_high: number | null }[];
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

// Enter Purchase Order ---------------------------------------------------------------

export interface PurchaseOrderInput {
  poNumber: string;
  vendorId: string | null;
  notes: string;
  lines: (ItemSpec & { qty: number; unit_cost: number | null })[];
}

export async function enterPurchaseOrder(input: PurchaseOrderInput): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const poNumber = input.poNumber.trim();
  if (!poNumber) return { error: "Enter the PO number." };
  const lines = input.lines.filter((l) => l.commodity.trim());
  if (lines.length === 0) return { error: "Add at least one line with a commodity." };
  if (lines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) return { error: "Every line needs a quantity." };
  try {
    // Commodities / varieties that aren't on the Produce list yet go onto it.
    await addToProduce(lines.map((l) => ({ commodity: l.commodity, variety: l.variety.trim() || null })));
    const { data: known, error: itemsError } = await supabase.from("sr_items").select("*");
    if (itemsError) return { error: itemsError.message };
    const itemList = (known ?? []) as SrItem[];
    const { data: po, error: poError } = await supabase
      .from("sr_purchase_orders")
      .insert({ po_number: poNumber, vendor_id: input.vendorId, order_date: todayISO(), notes: input.notes.trim() || null })
      .select()
      .single();
    if (poError) return { error: /duplicate|unique/i.test(poError.message) ? `PO "${poNumber}" already exists.` : poError.message };
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n];
      const item = await findOrCreateItem(supabase, l, itemList);
      const { error } = await supabase.from("sr_po_lines").insert({ po_id: po.id, position: n + 1, item_id: item.id, qty_ordered: l.qty, unit_cost: l.unit_cost });
      if (error) return { error: error.message };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't save the PO." };
  }
  revalidateAll();
  return { ok: true };
}

// Enter Sales Order (from Inventory) -----------------------------------------------

export interface SalesOrderInput {
  orderNumber: string;
  customerId: string | null;
  customerPo: string;
  shipDate: string | null;
  notes: string;
  lines: {
    itemId: string;
    price: number | null;
    // The cases ordered when no specific lots are ticked - the oldest lots fill it.
    qty: number;
    // The specific lots (and cases from each) ticked on Inventory; the line's quantity is their total.
    lots: { lotId: string; qty: number }[];
  }[];
}

export async function createSalesOrderFromInventory(input: SalesOrderInput): Promise<{ ok: true; id: string } | { error: string }> {
  const supabase = await createClient();
  const orderNumber = input.orderNumber.trim();
  if (!orderNumber) return { error: "Enter the order number." };
  if (input.lines.length === 0) return { error: "Add at least one line." };

  const { data: lotRows, error: lotsError } = await supabase
    .from("sr_inventory_lots")
    .select("id, item_id, qty_on_hand")
    .gt("qty_on_hand", 0)
    .eq("status", "available")
    .order("received_date", { ascending: true });
  if (lotsError) return { error: lotsError.message };
  const lots = (lotRows ?? []) as { id: string; item_id: string | null; qty_on_hand: number | null }[];

  // Cases already promised to other open orders - a lot only has what is left.
  const taken = new Map<string, number>();
  const { data: openOrders } = await supabase.from("sr_sales_orders").select("id").eq("status", "open");
  const openIds = (openOrders ?? []).map((o) => o.id as string);
  if (openIds.length > 0) {
    const { data: openLines } = await supabase.from("sr_so_lines").select("id").in("so_id", openIds);
    const lineIds = (openLines ?? []).map((l) => l.id as string);
    if (lineIds.length > 0) {
      const { data: alloc } = await supabase.from("sr_so_line_lots").select("lot_id, qty").in("so_line_id", lineIds);
      for (const a of alloc ?? []) taken.set(a.lot_id as string, (taken.get(a.lot_id as string) ?? 0) + Number(a.qty));
    }
  }
  const free = new Map(lots.map((l) => [l.id, (l.qty_on_hand ?? 0) - (taken.get(l.id) ?? 0)]));

  // Work out every line's lot assignments before anything is saved.
  const planned: { itemId: string; price: number | null; qty: number; assign: { lotId: string; qty: number }[] }[] = [];
  for (const line of input.lines) {
    const assign: { lotId: string; qty: number }[] = [];
    let qty = line.qty;
    if (line.lots.length > 0) {
      for (const l of line.lots) {
        if (!(l.qty > 0)) continue;
        if (l.qty > (free.get(l.lotId) ?? 0)) return { error: "One of the lots doesn't have that many cases left - lower its quantity." };
        free.set(l.lotId, (free.get(l.lotId) ?? 0) - l.qty);
        assign.push(l);
      }
      qty = assign.reduce((s, l) => s + l.qty, 0);
    } else {
      let left = qty;
      for (const lot of lots.filter((l) => l.item_id === line.itemId)) {
        if (left <= 0) break;
        const take = Math.min(left, free.get(lot.id) ?? 0);
        if (take <= 0) continue;
        free.set(lot.id, (free.get(lot.id) ?? 0) - take);
        assign.push({ lotId: lot.id, qty: take });
        left -= take;
      }
    }
    if (!(qty > 0)) return { error: "Every line needs a quantity." };
    planned.push({ itemId: line.itemId, price: line.price, qty, assign });
  }

  const { data: so, error: soError } = await supabase
    .from("sr_sales_orders")
    .insert({ order_number: orderNumber, customer_id: input.customerId, customer_po: input.customerPo.trim() || null, order_date: todayISO(), ship_date: input.shipDate || null, notes: input.notes.trim() || null })
    .select()
    .single();
  if (soError) {
    if (/customer_po/.test(soError.message)) return { error: "Run migration 211 first (customer PO and lots on orders)." };
    return { error: /duplicate|unique/i.test(soError.message) ? `Order "${orderNumber}" already exists.` : soError.message };
  }
  for (let n = 0; n < planned.length; n++) {
    const p = planned[n];
    const { data: line, error } = await supabase.from("sr_so_lines").insert({ so_id: so.id, position: n + 1, item_id: p.itemId, qty_ordered: p.qty, unit_price: p.price }).select().single();
    if (error) return { error: error.message };
    if (p.assign.length > 0) {
      const { error: allocError } = await supabase.from("sr_so_line_lots").insert(p.assign.map((a) => ({ so_line_id: line.id, lot_id: a.lotId, qty: a.qty })));
      if (allocError) return { error: allocError.message };
    }
  }
  revalidateAll();
  return { ok: true, id: so.id as string };
}
