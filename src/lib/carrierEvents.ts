import type { SupabaseClient } from "@supabase/supabase-js";

// The carrier events the scorecards are built from (migration 219). Each is logged at the moment it happens, because the
// load row only keeps the latest value (a revised rate con deletes the old one, a re-sign overwrites the signature time).
export type CarrierEventKind = "ratecon_sent" | "ratecon_signed" | "rate_confirmed" | "carrier_replaced";

// Never throws and never blocks the action it is logging: before the migration is run the insert just fails quietly.
export async function logCarrierEvent(
  db: SupabaseClient,
  e: { brokerId: string | null | undefined; loadId: string | null; kind: CarrierEventKind; at?: string; meta?: Record<string, unknown> },
): Promise<void> {
  if (!e.brokerId) return;
  try {
    await db.from("carrier_events").insert({ broker_id: e.brokerId, load_id: e.loadId, kind: e.kind, occurred_at: e.at ?? new Date().toISOString(), meta: e.meta ?? {} });
  } catch {
    // logging only
  }
}
