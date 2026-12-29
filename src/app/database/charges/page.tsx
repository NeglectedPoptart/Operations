import { pageChecker } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";
import type { ChargeType } from "@/lib/orderCharges";
import ChargesClient, { type ReportRow } from "./ChargesClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Charges" };

export default async function ChargesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const canOpen = await pageChecker(supabase, user);
  if (!canOpen("/database/charges")) return <p>You don&apos;t have access to Charges.</p>;
  const [types, charges] = await Promise.all([
    supabase.from("charge_types").select("*").order("name", { ascending: true }),
    supabase.from("sr_so_charges").select("name, method, qty, price, cost, vendor, sr_sales_orders(order_number, order_date, ship_date, status)").limit(10000),
  ]);
  if (types.error) return <p className="text-red-600">Failed to load charges: {types.error.message}. If this says the table is missing, run migration 240 first.</p>;
  const rows = ((charges.data ?? []) as unknown as (Omit<ReportRow, "order" | "date"> & { sr_sales_orders: { order_number: string; order_date: string | null; ship_date: string | null; status: string } | null })[]).flatMap(
    ({ sr_sales_orders: so, ...c }) => (so && so.status !== "cancelled" ? [{ ...c, order: so.order_number, date: so.ship_date ?? so.order_date ?? "" }] : []),
  );
  return <ChargesClient initial={(types.data ?? []) as ChargeType[]} report={rows} />;
}
