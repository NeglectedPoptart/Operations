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
  const [carriers, lanes, commodities, cartons, labels] = await Promise.all([
    supabase.from("brokers").select("*", { count: "exact", head: true }).eq("active", true),
    supabase.from("lanes").select("*", { count: "exact", head: true }),
    supabase.from("mx_commodities").select("*", { count: "exact", head: true }),
    supabase.from("carton_types").select("*", { count: "exact", head: true }),
    supabase.from("qc_field_options").select("*", { count: "exact", head: true }).eq("field_key", "product_label"),
  ]);
  const num = (r: { count: number | null; error: unknown }): number | null => (r.error ? null : (r.count ?? 0));
  const stats: MapStats = { carriers: num(carriers), lanes: num(lanes), commodities: num(commodities), cartons: num(cartons), labels: num(labels) };

  return <DatabaseMap stats={stats} isSupreme={isSupremeUser(user?.email ?? null)} />;
}
