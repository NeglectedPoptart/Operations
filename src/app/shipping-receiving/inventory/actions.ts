"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/dates";
import { personName } from "@/lib/displayName";
import type { BagPlan, OrderCharge, OrderNote, PoCharge } from "@/lib/orderCharges";
import { applyTruck, rideAlone } from "./trucks";
import type { LoadPlan } from "@/lib/loadPlan";
import { savePoCharges } from "./poSave";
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
  // itemId when the product wasn't touched; otherwise spec says what it is now.
  lines: { id: string | null; itemId: string | null; spec: ItemSpec | null; qty: number; unitCost: number | null }[];
  removed: string[];
  warehouse: string;
  charges: PoCharge[];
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
  let known: SrItem[] = [];
  if (input.lines.some((l) => l.spec)) {
    try {
      await addToProduce(input.lines.flatMap((l) => (l.spec ? [{ commodity: l.spec.commodity, variety: l.spec.variety.trim() || null }] : [])));
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Couldn't save the product." };
    }
    const { data, error } = await supabase.from("sr_items").select("*");
    if (error) return { error: error.message };
    known = (data ?? []) as SrItem[];
  }
  for (const l of input.lines) {
    let itemId = l.itemId;
    if (l.spec) {
      try {
        itemId = (await findOrCreateItem(supabase, l.spec, known)).id;
      } catch (e) {
        return { error: e instanceof Error ? e.message : "Couldn't save the product." };
      }
    }
    if (!itemId) return { error: "Every line needs a product." };
    const values = { item_id: itemId, qty_ordered: l.qty, unit_cost: l.unitCost };
    if (l.id && l.spec) {
      const { data: was } = await supabase.from("sr_po_lines").select("item_id").eq("id", l.id).maybeSingle();
      if (was && was.item_id !== itemId) await supabase.from("sr_so_line_lots").delete().eq("po_line_id", l.id);
    }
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
  const { error: houseError } = await supabase.from("sr_purchase_orders").update({ warehouse: input.warehouse || null }).eq("id", input.id);
  if (houseError) return { error: /column/i.test(houseError.message) ? "Run migration 242 first." : houseError.message };
  try {
    await savePoCharges(supabase, input.id, input.warehouse, input.charges);
  } catch (e) {
    return { error: `The PO saved, but the charges didn't: ${e instanceof Error ? e.message : "try again"}` };
  }
  revalidateAll();
  return { ok: true };
}

// Entering and editing a sales order -------------------------------------

export interface SalesOrderInput {
  id: string | null;
  orderNumber: string;
  customerName: string; // from Database > Customers
  customerPo: string;
  shipDate: string | null;
  warehouseId: string | null;
  shipTo: string;
  buyer: string;
  payTerms: string;
  delivered: boolean;
  deliveryType: "appt" | "fcfs" | null;
  deliveryDate: string | null;
  deliveryTime: string;
  freightVendor: string;
  freightCost: number | null;
  temp: "gps" | "nongps" | null;
  bags: BagPlan | null;
  notes: OrderNote[];
  charges: OrderCharge[];
  removed: string[]; // saved line ids taken off the order
  // A new line with lots takes exactly those; otherwise the oldest lots fill it.
  lines: { id: string | null; itemId: string; price: number | null; qty: number; pallets: number | null; lots: { lotId: string; qty: number }[] }[];
  // Other orders riding with this one; orderId null is this order.
  truck: { totalFreight: number; members: { orderId: string | null; drop: number; date: string | null; time: string }[]; plan: LoadPlan } | null;
}

// Links, re-splits or unlinks the order's truck after it is saved.
async function saveTruck(supabase: Awaited<ReturnType<typeof createClient>>, orderId: string, input: SalesOrderInput) {
  const { data: me, error } = await supabase.from("sr_sales_orders").select("truck_id").eq("id", orderId).single();
  if (error) throw new Error(error.message);
  const before = me.truck_id as string | null;
  const members = input.delivered ? (input.truck?.members ?? []).map((m) => ({ ...m, orderId: m.orderId ?? orderId })) : [];

  if (!input.truck || members.length < 2) {
    if (before) {
      await rideAlone(supabase, [orderId]);
      await applyTruck(supabase, before);
    }
    return;
  }
  let truckId = before;
  if (truckId) {
    const { error: e } = await supabase.from("sr_trucks").update({ total_freight: input.truck.totalFreight }).eq("id", truckId);
    if (e) throw new Error(e.message);
  } else {
    const { data, error: e } = await supabase.from("sr_trucks").insert({ total_freight: input.truck.totalFreight }).select("id").single();
    if (e) throw new Error(e.message);
    truckId = data.id as string;
  }
  const { data: on } = await supabase.from("sr_sales_orders").select("id").eq("truck_id", truckId);
  const dropped = (on ?? []).map((o) => o.id as string).filter((id) => !members.some((m) => m.orderId === id));
  for (const m of members) {
    const { error: e } = await supabase.from("sr_sales_orders").update({ truck_id: truckId, drop_no: m.drop, delivery_date: m.date, delivery_time: m.time.trim() || null, freight_vendor: input.freightVendor || null }).eq("id", m.orderId);
    if (e) throw new Error(e.message);
  }
  // The pallet map, with this order's own spots under its saved id.
  const plan = { spots: input.truck.plan.spots, load: input.truck.plan.load.map((s) => ({ ...s, orderId: s.orderId ?? orderId })) };
  const { error: planError } = await supabase.from("sr_trucks").update({ load_plan: plan }).eq("id", truckId);
  if (planError) throw new Error(planError.message);
  await rideAlone(supabase, dropped);
  await applyTruck(supabase, truckId, { temp: input.temp, vendor: input.freightVendor });
}

// Takes an order off its truck before it is deleted, so the others pick up its share.
export async function leaveTruck(orderId: string): Promise<void> {
  const supabase = await createClient();
  const { data } = await supabase.from("sr_sales_orders").select("truck_id").eq("id", orderId).maybeSingle();
  if (!data?.truck_id) return;
  await rideAlone(supabase, [orderId]);
  await applyTruck(supabase, data.truck_id as string);
  revalidateAll();
}

export async function saveOrder(input: SalesOrderInput): Promise<{ ok: true; id: string } | { error: string }> {
  const supabase = await createClient();
  const orderNumber = input.orderNumber.trim();
  const SETUP = "Run migrations 240 and 241 first (charges, documents and trucks on orders).";

  const { data: customer } = await supabase.from("customers").select("id, name, terms").eq("name", input.customerName).maybeSingle();
  if (!customer) return { error: "Pick the customer from the list." };
  // The rest of ERP knows customers through its own table: keep a matching row there.
  const { data: known } = await supabase.from("sr_customers").select("id").ilike("name", customer.name.replace(/[%_\\]/g, "\\$&")).limit(1);
  let customerId = known?.[0]?.id as string | undefined;
  if (!customerId) {
    const { data, error } = await supabase.from("sr_customers").insert({ name: customer.name, terms: customer.terms }).select("id").single();
    if (error) return { error: error.message };
    customerId = data.id as string;
  }

  const { data: current, error: readError } = input.id ? await supabase.from("sr_so_lines").select("id, item_id, qty_ordered, qty_shipped").eq("so_id", input.id) : { data: [], error: null };
  if (readError) return { error: readError.message };
  const before = new Map((current ?? []).map((l) => [l.id as string, l]));
  if (input.lines.some((l) => l.id && l.qty < Number(before.get(l.id)?.qty_shipped ?? 0))) return { error: "A line can't go below what already shipped." };
  if (input.removed.some((id) => Number(before.get(id)?.qty_shipped ?? 0) > 0)) return { error: "A line with product shipped can't be removed." };

  // Picked lots are checked before anything is saved.
  const picked = input.lines.flatMap((l) => (l.id ? [] : l.lots));
  if (picked.length > 0) {
    const lotIds = picked.filter((l) => !l.lotId.startsWith("po:")).map((l) => l.lotId);
    const poLineIds = picked.filter((l) => l.lotId.startsWith("po:")).map((l) => l.lotId.slice(3));
    const { data: open } = await supabase.from("sr_sales_orders").select("id").eq("status", "open");
    const openIds = new Set((open ?? []).map((o) => o.id as string));
    const free = new Map<string, number>();
    type Alloc = { lot_id: string | null; po_line_id?: string | null; qty: number; sr_so_lines: { so_id: string } | null };
    const take = (rows: unknown, key: (a: Alloc) => string) => {
      for (const a of (rows ?? []) as Alloc[]) if (a.sr_so_lines && openIds.has(a.sr_so_lines.so_id)) free.set(key(a), (free.get(key(a)) ?? 0) - Number(a.qty));
    };
    if (lotIds.length > 0) {
      const [{ data: lots }, { data: alloc }] = await Promise.all([supabase.from("sr_inventory_lots").select("id, qty_on_hand").in("id", lotIds), supabase.from("sr_so_line_lots").select("lot_id, qty, sr_so_lines(so_id)").in("lot_id", lotIds)]);
      for (const l of lots ?? []) free.set(l.id as string, Number(l.qty_on_hand ?? 0));
      take(alloc, (a) => a.lot_id!);
    }
    if (poLineIds.length > 0) {
      const { data: alloc, error: allocError } = await supabase.from("sr_so_line_lots").select("po_line_id, qty, sr_so_lines(so_id)").in("po_line_id", poLineIds);
      if (allocError) return { error: "Run migration 244 first (lots from purchase orders)." };
      const { data: poLines } = await supabase.from("sr_po_lines").select("id, qty_ordered, qty_received").in("id", poLineIds);
      for (const l of poLines ?? []) free.set(`po:${l.id}`, Number(l.qty_ordered ?? 0) - Number(l.qty_received ?? 0));
      take(alloc, (a) => `po:${a.po_line_id}`);
    }
    for (const l of picked) {
      if (l.qty > (free.get(l.lotId) ?? 0)) return { error: "One of the lots doesn't have that many cases left - lower its quantity." };
      free.set(l.lotId, (free.get(l.lotId) ?? 0) - l.qty);
    }
  }

  const header = {
    order_number: orderNumber,
    customer_id: customerId,
    db_customer_id: customer.id as string,
    customer_po: input.customerPo.trim() || null,
    ship_date: input.shipDate,
    warehouse_id: input.warehouseId,
    ship_to: input.shipTo.trim() || null,
    buyer: input.buyer.trim() || null,
    pay_terms: input.payTerms.trim() || null,
    sales_terms: input.delivered ? "delivered" : "fob",
    delivery_type: input.deliveryType,
    delivery_date: input.deliveryDate,
    delivery_time: input.deliveryTime.trim() || null,
    freight_vendor: input.freightVendor || null,
    freight_cost: input.freightCost,
    temp_recorder: input.temp,
    bags: input.bags,
    order_notes: input.notes,
    notes: input.notes.map((n) => n.text.trim()).filter(Boolean).join("\n") || null,
  };
  let soId = input.id;
  if (soId) {
    const { error } = await supabase.from("sr_sales_orders").update(header).eq("id", soId);
    if (error) return { error: /duplicate|unique/i.test(error.message) ? `Order "${orderNumber}" already exists.` : /column/i.test(error.message) ? SETUP : error.message };
  } else {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const salesperson = user ? await personName(supabase, user) : null;
    const { data, error } = await supabase.from("sr_sales_orders").insert({ ...header, salesperson, order_date: todayISO() }).select("id").single();
    if (error) return { error: /duplicate|unique/i.test(error.message) ? `Order "${orderNumber}" already exists.` : /column/i.test(error.message) ? SETUP : error.message };
    soId = data.id as string;
  }

  if (input.removed.length > 0) {
    // Their lot assignments go with them.
    const { error } = await supabase.from("sr_so_lines").delete().in("id", input.removed);
    if (error) return { error: error.message };
  }
  for (const [n, l] of input.lines.entries()) {
    const old = l.id ? before.get(l.id) : undefined;
    const values = { position: n + 1, item_id: l.itemId, qty_ordered: l.qty, unit_price: l.price, pallets: l.pallets };
    let lineId = l.id;
    if (lineId) {
      const { error } = await supabase.from("sr_so_lines").update(values).eq("id", lineId);
      if (error) return { error: error.message };
    } else {
      const { data, error } = await supabase.from("sr_so_lines").insert({ so_id: soId, ...values }).select("id").single();
      if (error) return { error: error.message };
      lineId = data.id as string;
    }
    // A different product can't keep the old one's lots.
    if (old && old.item_id !== l.itemId) await supabase.from("sr_so_line_lots").delete().eq("so_line_id", lineId!);
    if (!old && l.lots.length > 0) {
      const { error } = await supabase.from("sr_so_line_lots").insert(l.lots.map((x) => (x.lotId.startsWith("po:") ? { so_line_id: lineId, lot_id: null, po_line_id: x.lotId.slice(3), qty: x.qty } : { so_line_id: lineId, lot_id: x.lotId, qty: x.qty })));
      if (error) return { error: error.message };
    } else if (!old || old.item_id !== l.itemId || Number(old.qty_ordered ?? 0) !== l.qty) {
      // Lots are re-picked only when the product or the cases changed.
      const problem = await assignLots(supabase, lineId!, l.itemId, l.qty - Number(old?.qty_shipped ?? 0));
      if (problem) return { error: problem };
    }
  }

  // The new charges go in before the old ones come out, so a failed save can't lose them.
  const { data: oldCharges, error: chargeReadError } = await supabase.from("sr_so_charges").select("id").eq("so_id", soId);
  if (chargeReadError) return { error: SETUP };
  if (input.charges.length > 0) {
    const { error } = await supabase.from("sr_so_charges").insert(
      input.charges.map((c, n) => ({ so_id: soId, position: n + 1, charge_type_id: c.charge_type_id, name: c.name, method: c.method, qty: c.qty, price: c.price, vendor: c.vendor, cost: c.cost, auto_key: c.auto_key, applies_to: c.applies_to, split: c.split ?? "cases" })),
    );
    if (error) return { error: error.message };
  }
  if ((oldCharges ?? []).length > 0) {
    const { error } = await supabase.from("sr_so_charges").delete().in("id", oldCharges!.map((c) => c.id as string));
    if (error) return { error: error.message };
  }
  try {
    await saveTruck(supabase, soId, input);
  } catch (e) {
    revalidateAll();
    return { error: `The order saved, but the truck didn't: ${e instanceof Error ? e.message : "try again"}` };
  }
  revalidateAll();
  return { ok: true, id: soId };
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
  // Cases picked from a PO that hasn't arrived stay as they are, trimmed if the line got smaller.
  const { data: onPo } = await supabase.from("sr_so_line_lots").select("id, qty").eq("so_line_id", lineId).is("lot_id", null);
  for (const a of onPo ?? []) {
    const keep = Math.max(0, Math.min(left, Number(a.qty)));
    left -= keep;
    if (keep === Number(a.qty)) continue;
    const change = keep === 0 ? supabase.from("sr_so_line_lots").delete().eq("id", a.id) : supabase.from("sr_so_line_lots").update({ qty: keep }).eq("id", a.id);
    const { error: poError } = await change;
    if (poError) return poError.message;
  }
  for (const lot of [...lots].sort((a, b) => Number(had.has(b.id)) - Number(had.has(a.id)))) {
    if (left <= 0) break;
    const take = Math.min(left, Number(lot.qty_on_hand ?? 0) - (taken.get(lot.id) ?? 0));
    if (take <= 0) continue;
    assign.push({ so_line_id: lineId, lot_id: lot.id, qty: take });
    left -= take;
  }
  const { error: delError } = await supabase.from("sr_so_line_lots").delete().eq("so_line_id", lineId).not("lot_id", "is", null);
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
  warehouse: string;
  charges: PoCharge[];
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
      .insert({ po_number: poNumber, vendor_id: input.vendorId, order_date: todayISO(), notes: input.notes.trim() || null, warehouse: input.warehouse || null })
      .select()
      .single();
    if (poError) return { error: /duplicate|unique/i.test(poError.message) ? `PO "${poNumber}" already exists.` : poError.message };
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n];
      const item = await findOrCreateItem(supabase, l, itemList);
      const { error } = await supabase.from("sr_po_lines").insert({ po_id: po.id, position: n + 1, item_id: item.id, qty_ordered: l.qty, unit_cost: l.unit_cost });
      if (error) return { error: error.message };
    }
    await savePoCharges(supabase, po.id as string, input.warehouse, input.charges);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't save the PO." };
  }
  revalidateAll();
  return { ok: true };
}

