// Orders sharing a truck (migration 241). Used by the save actions only - not a "use server" file, so the browser can't
// call these directly. Every order on the truck gets its freight, recorder, dispatch and truck note worked out again.
import type { createClient } from "@/lib/supabase/server";
import { autoCharges, autoNotes, linePallets, palletsFor, truckNote, type ChargeType, type MoneyLine, type OrderCharge, type TruckShare, type Warehouse, type WarehousePrice } from "@/lib/orderCharges";
import { itemDocName } from "@/lib/itemName";
import type { SrItem, SrSalesOrder, SrSoLine } from "@/lib/types";

type Db = Awaited<ReturnType<typeof createClient>>;
type Temp = "gps" | "nongps" | null;

interface Ctx {
  total: number; // the truck's freight (this order's own freight when it rides alone)
  temp: Temp;
  vendor: string;
  members: SrSalesOrder[]; // empty when the order rides alone
}

async function loadLines(db: Db, orderIds: string[]) {
  const { data: lines, error } = await db.from("sr_so_lines").select("*").in("so_id", orderIds).order("position", { ascending: true });
  if (error) throw new Error(error.message);
  const ids = [...new Set((lines ?? []).map((l) => l.item_id).filter(Boolean))] as string[];
  const { data: items } = await db.from("sr_items").select("*").in("id", ids);
  const item = new Map(((items ?? []) as SrItem[]).map((i) => [i.id, i]));
  return (orderId: string): MoneyLine[] =>
    ((lines ?? []) as SrSoLine[])
      .filter((l) => l.so_id === orderId)
      .map((l, i) => {
        const it = item.get(l.item_id ?? "");
        return { position: i + 1, product: it ? itemDocName(it) : "Item", cases: Number(l.qty_ordered ?? 0), price: l.unit_price == null ? null : Number(l.unit_price), perPallet: it?.qty_per_pallet ?? null, pallets: l.pallets == null ? null : Number(l.pallets) };
      });
}

async function rewrite(db: Db, orders: SrSalesOrder[], ctx: Ctx) {
  const linesOf = await loadLines(db, orders.map((o) => o.id));
  const [types, houses, prices] = await Promise.all([db.from("charge_types").select("*"), db.from("warehouses").select("*"), db.from("warehouse_charge_prices").select("*")]);
  if (types.error) throw new Error(types.error.message);
  const onTruck = ctx.members.length > 1;
  const allPallets = ctx.members.reduce((s, o) => s + palletsFor(linesOf(o.id)), 0);
  const lastDrop = Math.max(0, ...ctx.members.map((o) => Number(o.drop_no ?? 0)));

  for (const o of orders) {
    const lines = linesOf(o.id);
    const share: TruckShare | null = onTruck ? { orders: ctx.members.length, otherPallets: allPallets - palletsFor(lines), last: Number(o.drop_no ?? 0) === lastDrop } : null;
    const house = ((houses.data ?? []) as Warehouse[]).find((w) => w.name.toLowerCase() === (o.bags?.vendor ?? "").toLowerCase());
    const own = ((types.data ?? []) as ChargeType[]).map((t) => {
      const p = t.code === "bags" ? ((prices.data ?? []) as WarehousePrice[]).find((x) => x.warehouse_id === house?.id && x.charge_type_id === t.id) : undefined;
      return p ? { ...t, cost: Number(p.cost) } : t;
    });
    const delivered = o.sales_terms === "delivered";
    const temp = onTruck ? ctx.temp : ((o.temp_recorder as Temp) ?? null);
    const freight = onTruck ? ctx.total : Number(o.freight_cost ?? 0);
    const charges: OrderCharge[] = autoCharges({ delivered, temp, bags: o.bags ?? null, freightVendor: onTruck ? ctx.vendor : (o.freight_vendor ?? ""), freightCost: freight || null, lines, types: own, truck: share });
    const note = onTruck ? truckNote(ctx.members.map((m) => ({ orderNumber: m.order_number, drop: Number(m.drop_no ?? 0) })), o.order_number) : null;
    const notes = [...(o.order_notes ?? []).filter((n) => !n.auto), ...(note ? [note] : []), ...autoNotes(temp, o.bags ?? null, lines, share)];

    const myFreight = charges.find((c) => c.auto_key === "freight")?.price ?? null;
    const { error: saveError } = await db
      .from("sr_sales_orders")
      .update({ order_notes: notes, notes: notes.map((n) => n.text).join("\n") || null, temp_recorder: temp, ...(onTruck ? { freight_cost: myFreight } : {}) })
      .eq("id", o.id);
    if (saveError) throw new Error(saveError.message);

    // New automatic charges in before the old ones come out.
    const { data: old, error: oldError } = await db.from("sr_so_charges").select("id, position").eq("so_id", o.id).not("auto_key", "is", null);
    if (oldError) throw new Error(oldError.message);
    if (charges.length > 0) {
      const { error } = await db.from("sr_so_charges").insert(charges.map((c, n) => ({ ...c, so_id: o.id, position: n + 1 })));
      if (error) throw new Error(error.message);
    }
    if ((old ?? []).length > 0) {
      const { error } = await db.from("sr_so_charges").delete().in("id", old!.map((c) => c.id as string));
      if (error) throw new Error(error.message);
    }
  }
}

// An order that no longer shares a truck: its recorder and dispatch are its own again, and it keeps its freight.
export async function rideAlone(db: Db, orderIds: string[]) {
  if (orderIds.length === 0) return;
  const { error } = await db.from("sr_sales_orders").update({ truck_id: null, drop_no: null }).in("id", orderIds);
  if (error) throw new Error(error.message);
  const { data } = await db.from("sr_sales_orders").select("*").in("id", orderIds);
  for (const o of (data ?? []) as SrSalesOrder[]) await rewrite(db, [o], { total: Number(o.freight_cost ?? 0), temp: null, vendor: "", members: [] });
}

// choice: what the order being saved says, which applies to the whole truck.
export async function applyTruck(db: Db, truckId: string, choice?: { temp: Temp; vendor: string }) {
  const [{ data: truck }, { data, error }] = await Promise.all([db.from("sr_trucks").select("*").eq("id", truckId).maybeSingle(), db.from("sr_sales_orders").select("*").eq("truck_id", truckId)]);
  if (error) throw new Error(error.message);
  const members = (data ?? []) as SrSalesOrder[];
  const total = Number(truck?.total_freight ?? 0);
  if (members.length < 2) {
    // The last one left carries the whole truck.
    if (members.length === 1) {
      await db.from("sr_sales_orders").update({ freight_cost: total || null }).eq("id", members[0].id);
      await rideAlone(db, [members[0].id]);
    }
    await db.from("sr_trucks").delete().eq("id", truckId);
    return;
  }
  const temp = choice ? choice.temp : ((members.find((m) => m.temp_recorder === "gps") ?? members.find((m) => m.temp_recorder))?.temp_recorder as Temp) || null;
  const vendor = choice?.vendor || members.find((m) => m.freight_vendor)?.freight_vendor || "";
  await rewrite(db, members, { total, temp, vendor, members });
}
