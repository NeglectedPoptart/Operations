import { createClient } from "@/lib/supabase/server";
import { loadRepacks } from "@/lib/repacksLoad";
import type { RepackRequest } from "@/lib/repackRequests";
import type { RepackItem } from "@/lib/types";
import RepacksClient from "./RepacksClient";

export const dynamic = "force-dynamic";

export default async function RepacksPage() {
  const supabase = await createClient();
  const [loaded, { data: items }, { data: requests }] = await Promise.all([
    loadRepacks(supabase),
    supabase.from("repack_items").select("*").order("position", { ascending: true }),
    // Read from emails (migration 184) - the page still loads before that has been run.
    supabase.from("repack_requests").select("*").order("created_at", { ascending: false }).limit(200),
  ]);

  if ("error" in loaded) {
    return <p className="text-red-600">Failed to load Repacks: {loaded.error}. If this says the table is missing, run migration 157 first.</p>;
  }
  return <RepacksClient initialRepacks={loaded.repacks} supplyItems={(items ?? []) as RepackItem[]} requests={(requests ?? []) as RepackRequest[]} />;
}
