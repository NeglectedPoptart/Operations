import { createClient } from "@/lib/supabase/server";
import type { Customer } from "@/lib/types";
import CustomersClient from "./CustomersClient";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("*").order("name", { ascending: true });
  if (error) return <p className="text-red-600">Failed to load customers: {error.message} (run supabase/migration_214_customers.sql in Supabase first).</p>;
  return <CustomersClient initialCustomers={(data ?? []) as Customer[]} />;
}
