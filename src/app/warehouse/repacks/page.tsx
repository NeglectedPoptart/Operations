import { createClient } from "@/lib/supabase/server";
import { loadRepacks } from "@/lib/repacksLoad";
import { REPACK_EMAILS_KEY, type RepackRequest } from "@/lib/repackRequests";
import type { RepackItem } from "@/lib/types";
import RepacksClient from "./RepacksClient";

export const dynamic = "force-dynamic";

export default async function RepacksPage() {
  const supabase = await createClient();
  const [loaded, { data: items }, { data: requests }, { data: emails }] = await Promise.all([
    loadRepacks(supabase),
    supabase.from("repack_items").select("*").order("position", { ascending: true }),
    // Read from emails (migration 184) - the page still loads before that has been run.
    supabase.from("repack_requests").select("*").order("created_at", { ascending: false }).limit(200),
    // The warehouse emails last used for a new repack request.
    supabase.from("agent_state").select("value").eq("key", REPACK_EMAILS_KEY).maybeSingle(),
  ]);

  if ("error" in loaded) {
    return <p className="text-red-600">Failed to load Repacks: {loaded.error}. If this says the table is missing, run migration 157 first.</p>;
  }
  return <RepacksClient initialRepacks={loaded.repacks} supplyItems={(items ?? []) as RepackItem[]} requests={(requests ?? []) as RepackRequest[]} warehouseEmails={(emails?.value as string | null) ?? ""} />;
}
