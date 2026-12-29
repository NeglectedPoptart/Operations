import { adminUser } from "@/lib/adminOnly";
import { pageChecker } from "@/lib/pageAccess";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import DatabaseMap, { type MapStats } from "./DatabaseMap";

export const dynamic = "force-dynamic";

export default async function DatabasePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // A row count for each table; a table that can't be read just shows a dash.
  const [carriers, lanes, commodities, cartons, labels, employees, customers, emailGroups, vendors, canOpen, admin] = await Promise.all([
    supabase.from("brokers").select("*", { count: "exact", head: true }).eq("active", true),
    supabase.from("lanes").select("*", { count: "exact", head: true }),
    supabase.from("mx_commodities").select("*", { count: "exact", head: true }),
    supabase.from("carton_types").select("*", { count: "exact", head: true }),
    supabase.from("qc_field_options").select("*", { count: "exact", head: true }).eq("field_key", "product_label"),
    supabase.from("employees").select("*", { count: "exact", head: true }).eq("status", "active"),
    supabase.from("customers").select("*", { count: "exact", head: true }).eq("active", true),
    supabase.from("email_groups").select("*", { count: "exact", head: true }),
    supabase.from("sr_vendors").select("*", { count: "exact", head: true }),
    pageChecker(supabase, user),
    adminUser(),
  ]);
  const num = (r: { count: number | null; error: unknown }): number | null => (r.error ? null : (r.count ?? 0));
  const stats: MapStats = { carriers: num(carriers), lanes: num(lanes), commodities: num(commodities), cartons: num(cartons), labels: num(labels), employees: num(employees), customers: num(customers), emailGroups: num(emailGroups), vendors: num(vendors) };
  const supreme = isSupremeUser(user?.email ?? null);
  // Produce is the Supreme account only; Employee Files keeps the Management rules it always had.
  const open = {
    carriers: canOpen("/database/carriers"),
    lanes: canOpen("/database/lanes"),
    produce: supreme,
    employees: canOpen("/database/employee-files"),
    customers: canOpen("/database/customers"),
    emailGroups: Boolean(admin),
    vendors: canOpen("/shipping-receiving/inventory"),
    charges: canOpen("/database/charges"),
    warehouses: canOpen("/database/warehouses"),
  };

  return <DatabaseMap stats={stats} open={open} />;
}
