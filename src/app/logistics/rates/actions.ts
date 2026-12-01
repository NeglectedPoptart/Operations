"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { BrokerCategory } from "@/lib/types";

export async function upsertRateEntry(
  laneId: string,
  brokerId: string,
  weekStartDate: string,
  rate: number | null,
) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("broker_rate_entries")
    .upsert(
      { lane_id: laneId, broker_id: brokerId, week_start_date: weekStartDate, rate },
      { onConflict: "lane_id,broker_id,week_start_date" },
    );
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/");
}

export async function createLane(fromHub: string, destination: string) {
  const supabase = await createClient();
  const { data: maxRow } = await supabase
    .from("lanes")
    .select("position")
    .order("position", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const nextPosition = ((maxRow as { position: number | null } | null)?.position ?? -1) + 1;
  const { data, error } = await supabase
    .from("lanes")
    .insert({ from_hub: fromHub, destination, position: nextPosition })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  return data;
}

export async function reorderLanes(orderedIds: string[]) {
  const supabase = await createClient();
  const results = await Promise.all(
    orderedIds.map((id, index) => supabase.from("lanes").update({ position: index }).eq("id", id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  revalidatePath("/logistics/rates");
}

export async function createBroker(name: string) {
  const supabase = await createClient();
  const { data: maxRow } = await supabase
    .from("brokers")
    .select("position")
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextPosition = ((maxRow as { position: number } | null)?.position ?? -1) + 1;
  const { data, error } = await supabase.from("brokers").insert({ name, position: nextPosition }).select().single();
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/logistics/board");
  revalidatePath("/accounting/logistics-invoicing");
  return data;
}

export async function updateBrokerCategory(id: string, category: BrokerCategory) {
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").update({ category }).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
}

// Renames a broker/carrier. Everything else points at the broker by id, so loads, rates, invoicing and the
// carrier's portal login all follow the new name.
export async function renameBroker(id: string, name: string) {
  const clean = name.trim();
  if (!clean) throw new Error("Enter a name.");
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").update({ name: clean }).eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/logistics/board");
  revalidatePath("/accounting/logistics-invoicing");
  revalidatePath("/");
}

// Deletes a broker everywhere it's referenced: broker_rate_entries and
// invoice_statements both cascade-delete (their FKs are ON DELETE CASCADE),
// so this broker's rate history and invoicing list go with it. loads.broker_id
// is ON DELETE SET NULL instead, so past loads stay intact and just lose the
// broker tag rather than disappearing.
export async function deleteBroker(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/logistics/board");
  revalidatePath("/accounting/logistics-invoicing");
  revalidatePath("/");
}

export async function updateLane(id: string, fromHub: string, destination: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lanes")
    .update({ from_hub: fromHub, destination })
    .eq("id", id)
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/");
  return data;
}

// Marks (or unmarks) a lane as a priority - shown highlighted to carriers on Broker Rate Entry too.
export async function setLanePriority(id: string, priority: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.from("lanes").update({ priority }).eq("id", id);
  if (error) throw new Error(/priority|column/i.test(error.message) ? "Priority lanes aren't set up yet - run migration 179." : error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/logistics/broker-rate-entry");
}

export async function deleteLane(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("lanes").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/");
}

export async function submitWeek(weekStartDate: string, submittedByEmail: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("rate_submissions")
    .upsert(
      { week_start_date: weekStartDate, submitted_by: submittedByEmail, submitted_at: new Date().toISOString() },
      { onConflict: "week_start_date" },
    );
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/");
}

export async function unlockWeek(weekStartDate: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("rate_submissions").delete().eq("week_start_date", weekStartDate);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics/rates");
  revalidatePath("/");
}
