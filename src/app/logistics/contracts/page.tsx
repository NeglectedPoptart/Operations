import { createClient } from "@/lib/supabase/server";
import type { LoadContract } from "@/lib/types";
import ContractsClient from "./ContractsClient";

export const dynamic = "force-dynamic";

export default async function ContractsPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("load_contracts").select("*").order("position", { ascending: true });
  if (error) {
    return <p className="text-red-600">Failed to load Contracts: {error.message} (run supabase/migration_193_load_contracts.sql if you haven&apos;t yet).</p>;
  }
  return <ContractsClient initialRows={(data ?? []) as LoadContract[]} />;
}
