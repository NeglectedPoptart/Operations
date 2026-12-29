import { pageChecker } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";
import { itemDocName } from "@/lib/itemName";
import type { OrderCharge, Warehouse } from "@/lib/orderCharges";
import type { Customer, SrItem, SrSalesOrder, SrSoLine } from "@/lib/types";
import DocumentsClient, { type DocOrder } from "./DocumentsClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Documents" };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ order?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const canOpen = await pageChecker(supabase, user);
  if (!canOpen("/shipping-receiving/documents")) return <p>You don&apos;t have access to Documents.</p>;
  const [{ order }, orders, houses, customers] = await Promise.all([
    searchParams,
    supabase.from("sr_sales_orders").select("*").neq("status", "cancelled").order("created_at", { ascending: false }).limit(300),
    supabase.from("warehouses").select("*"),
    supabase.from("customers").select("*"),
  ]);
  if (houses.error) return <p className="text-red-600">Failed to load: {houses.error.message}. If this says the table is missing, run migration 240 first.</p>;
  const list = (orders.data ?? []) as SrSalesOrder[];
  const ids = list.map((o) => o.id);
  const [lines, charges, items] = await Promise.all([
    supabase.from("sr_so_lines").select("*").in("so_id", ids).order("position", { ascending: true }),
    supabase.from("sr_so_charges").select("*").in("so_id", ids).order("position", { ascending: true }),
    supabase.from("sr_items").select("*"),
  ]);
  const itemName = new Map(((items.data ?? []) as SrItem[]).map((i) => [i.id, itemDocName(i)]));
  const docOrders: DocOrder[] = list.map((o) => ({
    order: o,
    customer: ((customers.data ?? []) as Customer[]).find((c) => c.id === o.db_customer_id) ?? null,
    warehouse: ((houses.data ?? []) as Warehouse[]).find((w) => w.id === o.warehouse_id) ?? ((houses.data ?? []) as Warehouse[]).find((w) => w.is_default) ?? null,
    lines: ((lines.data ?? []) as SrSoLine[]).filter((l) => l.so_id === o.id).map((l) => ({ description: itemName.get(l.item_id ?? "") ?? "Item", cases: Number(l.qty_ordered ?? 0), price: l.unit_price == null ? null : Number(l.unit_price) })),
    charges: ((charges.data ?? []) as (OrderCharge & { so_id: string })[]).filter((c) => c.so_id === o.id),
  }));
  return <DocumentsClient orders={docOrders} initialId={order ?? null} />;
}
