import type { SupabaseClient } from "@supabase/supabase-js";
import type { PendingInbound } from "@/lib/pendingInbound";

// The inbound lines an order of this day can be waiting on: that day's inbound list, or the latest one before it if that
// day's hasn't been put in yet.
export async function inboundsFor(supabase: SupabaseClient, listDate: string, book?: "erp"): Promise<PendingInbound[]> {
  const table = book === "erp" ? "erp_inbound_rows" : "daily_inbound_rows";
  const { data: latest } = await supabase.from(table).select("list_date").lte("list_date", listDate).order("list_date", { ascending: false }).limit(1);
  const day = (latest?.[0] as { list_date: string } | undefined)?.list_date;
  if (!day) return [];
  const { data } = await supabase.from(table).select("*").eq("list_date", day).order("position", { ascending: true });
  return ((data ?? []) as (PendingInbound & { hidden?: boolean })[]).filter((r) => !r.hidden);
}
