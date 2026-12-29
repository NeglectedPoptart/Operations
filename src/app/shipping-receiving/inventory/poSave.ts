// Saves a purchase order's charges and each line's cost price (migration 242). Used by the save actions only.
import type { createClient } from "@/lib/supabase/server";
import { inAndOut, palletsFor, poCost, type ChargeType, type MoneyLine, type PoCharge, type Warehouse, type WarehousePrice } from "@/lib/orderCharges";
import type { SrItem, SrPoLine } from "@/lib/types";

export async function savePoCharges(db: Awaited<ReturnType<typeof createClient>>, poId: string, warehouse: string, manual: PoCharge[]) {
  const [lineRes, types, houses, prices, old] = await Promise.all([
    db.from("sr_po_lines").select("*").eq("po_id", poId).order("position", { ascending: true }),
    db.from("charge_types").select("*"),
    db.from("warehouses").select("*"),
    db.from("warehouse_charge_prices").select("*"),
    db.from("sr_po_charges").select("id").eq("po_id", poId),
  ]);
  if (old.error) throw new Error("Run migration 242 first.");
  if (lineRes.error) throw new Error(lineRes.error.message);
  const rows = (lineRes.data ?? []) as SrPoLine[];
  const { data: items } = await db.from("sr_items").select("*").in("id", rows.map((l) => l.item_id).filter(Boolean) as string[]);
  const item = new Map(((items ?? []) as SrItem[]).map((i) => [i.id, i]));
  const lines: MoneyLine[] = rows.map((l, i) => ({ position: i + 1, product: "", cases: Number(l.qty_ordered ?? 0), price: l.unit_cost == null ? null : Number(l.unit_cost), perPallet: item.get(l.item_id ?? "")?.qty_per_pallet ?? null }));

  const auto = inAndOut(warehouse, palletsFor(lines), (types.data ?? []) as ChargeType[], (houses.data ?? []) as Warehouse[], (prices.data ?? []) as WarehousePrice[]);
  const charges = [...(auto ? [auto] : []), ...manual.filter((c) => !c.auto_key)];

  // New charges in before the old ones come out.
  if (charges.length > 0) {
    const { error } = await db.from("sr_po_charges").insert(charges.map((c, n) => ({ po_id: poId, position: n + 1, charge_type_id: c.charge_type_id, name: c.name, vendor: c.vendor, qty: c.qty, rate: c.rate, auto_key: c.auto_key })));
    if (error) throw new Error(error.message);
  }
  if ((old.data ?? []).length > 0) {
    const { error } = await db.from("sr_po_charges").delete().in("id", old.data!.map((c) => c.id as string));
    if (error) throw new Error(error.message);
  }

  for (const [n, c] of poCost(lines, charges).entries()) {
    const { error } = await db.from("sr_po_lines").update({ cost_price: c.costPrice }).eq("id", rows[n].id);
    if (error) throw new Error(error.message);
    // Stock already received from this PO is carried at the new cost.
    if (c.costPrice !== null && rows[n].item_id) await db.from("sr_inventory_lots").update({ unit_cost: c.costPrice }).eq("po_id", poId).eq("item_id", rows[n].item_id!);
  }
}
