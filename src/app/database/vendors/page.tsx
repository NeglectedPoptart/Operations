import { pageChecker } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";
import type { SrVendor } from "@/lib/types";
import VendorsClient from "./VendorsClient";

export const dynamic = "force-dynamic";

export default async function VendorsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const canOpen = await pageChecker(supabase, user);
  // The same people who could edit vendors when the list sat under Inventory.
  if (!canOpen("/shipping-receiving/inventory")) return <p>You don't have access to Vendors.</p>;
  const { data, error } = await supabase.from("sr_vendors").select("*").order("name", { ascending: true });
  if (error) return <p className="text-red-600">Failed to load vendors: {error.message}</p>;
  return <VendorsClient initialVendors={(data ?? []) as SrVendor[]} />;
}
