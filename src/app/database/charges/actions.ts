"use server";

import { revalidatePath } from "next/cache";
import { canOpenPage } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";

async function staff(path: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, ok: await canOpenPage(supabase, user, path) };
}

type Result = { ok: true } | { error: string };
const done = (path: string, error: { message: string } | null): Result => {
  if (error) return { error: /duplicate|unique/i.test(error.message) ? "That name is already there." : error.message };
  revalidatePath(path);
  return { ok: true };
};

export interface ChargeForm {
  id: string | null;
  name: string;
  method: "flat" | "net";
  basis: "each" | "case" | "pallet" | "hour";
  price: number;
  cost: number;
  needs_vendor: boolean;
  active: boolean;
}

export async function saveChargeType(f: ChargeForm): Promise<Result> {
  const { supabase, ok } = await staff("/database/charges");
  if (!ok) return { error: "You don't have access to this page." };
  if (!f.name.trim()) return { error: "Give the charge a name." };
  const row = { name: f.name.trim(), method: f.method, basis: f.basis, price: f.price || 0, cost: f.cost || 0, needs_vendor: f.needs_vendor, active: f.active };
  const { error } = f.id ? await supabase.from("charge_types").update(row).eq("id", f.id) : await supabase.from("charge_types").insert(row);
  return done("/database/charges", error);
}

export interface WarehouseForm {
  id: string | null;
  name: string;
  address: string;
  phone: string;
  fax: string;
  directions: string;
  hours: string;
  // charge type id -> what this warehouse charges us; blank = the charge's usual cost
  prices: Record<string, string>;
}

export async function saveWarehouse(f: WarehouseForm): Promise<Result> {
  const { supabase, ok } = await staff("/database/warehouses");
  if (!ok) return { error: "You don't have access to this page." };
  if (!f.name.trim()) return { error: "Give the warehouse a name." };
  const t = (v: string) => v.trim() || null;
  const row = { name: f.name.trim(), address: t(f.address), phone: t(f.phone), fax: t(f.fax), directions: t(f.directions), hours: t(f.hours) };
  const saved = f.id ? await supabase.from("warehouses").update(row).eq("id", f.id).select("id").single() : await supabase.from("warehouses").insert(row).select("id").single();
  if (saved.error) return done("/database/warehouses", saved.error);
  const warehouseId = saved.data.id as string;
  for (const [chargeId, value] of Object.entries(f.prices)) {
    const { error } =
      value.trim() === ""
        ? await supabase.from("warehouse_charge_prices").delete().eq("warehouse_id", warehouseId).eq("charge_type_id", chargeId)
        : await supabase.from("warehouse_charge_prices").upsert({ warehouse_id: warehouseId, charge_type_id: chargeId, cost: Number(value) || 0 }, { onConflict: "warehouse_id,charge_type_id" });
    if (error) return { error: error.message };
  }
  return done("/database/warehouses", null);
}
