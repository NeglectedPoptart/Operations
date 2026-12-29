import { pageChecker } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";
import type { ChargeType, Warehouse, WarehousePrice } from "@/lib/orderCharges";
import WarehousesClient from "./WarehousesClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Warehouses" };

export default async function WarehousesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const canOpen = await pageChecker(supabase, user);
  if (!canOpen("/database/warehouses")) return <p>You don&apos;t have access to Warehouses.</p>;
  const [houses, types, prices] = await Promise.all([
    supabase.from("warehouses").select("*").order("name", { ascending: true }),
    supabase.from("charge_types").select("*").eq("active", true).eq("needs_vendor", true).order("name", { ascending: true }),
    supabase.from("warehouse_charge_prices").select("*"),
  ]);
  if (houses.error) return <p className="text-red-600">Failed to load warehouses: {houses.error.message}. If this says the table is missing, run migration 240 first.</p>;
  return <WarehousesClient houses={(houses.data ?? []) as Warehouse[]} types={(types.data ?? []) as ChargeType[]} prices={(prices.data ?? []) as WarehousePrice[]} />;
}
