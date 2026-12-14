import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/dates";
import { isSupremeUser } from "@/lib/roles";
import type { LocalInbound } from "@/lib/types";
import LocalInboundsClient from "./LocalInboundsClient";

export const dynamic = "force-dynamic";

export default async function LocalInboundsPage() {
  const supabase = await createClient();
  const today = todayISO();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data, error } = await supabase
    .from("local_inbounds")
    .select("*")
    .eq("entry_date", today)
    .order("position", { ascending: true });

  if (error) {
    return <p className="text-red-600">Failed to load Local Inbounds: {error.message}</p>;
  }

  // In-house transfer approvals held for later (time-release email, migration 220) - blank if that isn't set up yet.
  const { data: held } = await supabase.from("scheduled_emails").select("ref, send_at").eq("kind", "iht_approval").eq("status", "scheduled");
  const scheduledTransfers: Record<string, string> = {};
  for (const h of held ?? []) {
    const id = (h.ref as { inbound_id?: string } | null)?.inbound_id;
    if (id) scheduledTransfers[id] = h.send_at as string;
  }

  return <LocalInboundsClient initialItems={(data ?? []) as LocalInbound[]} entryDate={today} canApproveTransfer={isSupremeUser(user?.email ?? null)} scheduledTransfers={scheduledTransfers} />;
}
