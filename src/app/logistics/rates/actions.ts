"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { sendEmail } from "@/lib/agents/graph";
import { buildLaneRateEmail } from "@/lib/carrierRates/laneEmail";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { compareLanes } from "@/lib/laneSort";
import type { BrokerCategory, Lane } from "@/lib/types";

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

// Request updated rates --------------------------------------------------------------------------

export interface LaneRateRequestResult {
  sent: string[];
  failed: { name: string; error: string }[];
  skipped: string[];
}

const splitEmails = (value: string | null | undefined): string[] =>
  [...new Set((value ?? "").split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];

// Picks lanes on Freight Rates and emails each chosen carrier separately (one message per carrier, not a group
// email) asking for its current rate on those lanes. Replies go to whoever pressed Send; the carrier can also enter
// rates in the portal. The carrier's most recent rate on file is shown next to each lane.
export async function requestLaneRates(laneIds: string[], brokerIds: string[], note: string): Promise<LaneRateRequestResult> {
  if (laneIds.length === 0) throw new Error("Pick at least one lane.");
  if (brokerIds.length === 0) throw new Error("Pick at least one carrier.");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("You need to be signed in.");

  const [lanesRes, brokersRes] = await Promise.all([
    supabase.from("lanes").select("*").in("id", laneIds),
    supabase.from("brokers").select("id, name, followup_email, active, category").in("id", brokerIds),
  ]);
  if (lanesRes.error) throw new Error(lanesRes.error.message);
  if (brokersRes.error) throw new Error(brokersRes.error.message);
  const lanes = ((lanesRes.data ?? []) as Lane[]).sort(compareLanes);
  if (lanes.length === 0) throw new Error("Those lanes no longer exist.");

  // Each carrier's most recent rate on these lanes (last ~10 weeks), newest first.
  const since = new Date(Date.now() - 70 * 86_400_000).toISOString().slice(0, 10);
  const latest = new Map<string, { rate: number; week: string }>();
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabase
      .from("broker_rate_entries")
      .select("lane_id, broker_id, rate, week_start_date")
      .in("lane_id", lanes.map((l) => l.id))
      .in("broker_id", brokerIds)
      .gte("week_start_date", since)
      .not("rate", "is", null)
      .order("week_start_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { lane_id: string; broker_id: string; rate: number; week_start_date: string }[]) {
      const k = `${r.broker_id}|${r.lane_id}`;
      if (!latest.has(k)) latest.set(k, { rate: Number(r.rate), week: r.week_start_date });
    }
    if ((data ?? []).length < 1000) break;
  }

  const result: LaneRateRequestResult = { sent: [], failed: [], skipped: [] };
  const queue = ((brokersRes.data ?? []) as { id: string; name: string; followup_email: string | null; active: boolean; category: string }[]).filter((b) => {
    const emails = splitEmails(b.followup_email);
    if (!b.active || b.category !== "otr" || emails.length === 0) {
      result.skipped.push(b.name);
      return false;
    }
    return true;
  });

  const portalUrl = `${appBaseUrl()}/logistics/broker-rate-entry`;
  const replyTo = user.email ? [user.email] : undefined;
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const b = queue[next++];
      try {
        const email = buildLaneRateEmail({
          carrier: b.name,
          portalUrl,
          note,
          lanes: lanes.map((l) => {
            const last = latest.get(`${b.id}|${l.id}`);
            return { label: `${l.from_hub} → ${l.destination}`, lastRate: last?.rate ?? null, lastWeek: last?.week ?? null };
          }),
        });
        await sendEmail({ to: splitEmails(b.followup_email), replyTo, subject: email.subject, body: "", html: email.html });
        result.sent.push(b.name);
      } catch (err) {
        result.failed.push({ name: b.name, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  result.sent.sort();
  return result;
}

// ---- Local freight: what each local carrier charges per truck size (typed in by the buyer, for our records) ----

export type LocalTruckType = "bobtail" | "med" | "semi";
const LOCAL_TRUCKS: LocalTruckType[] = ["bobtail", "med", "semi"];

// One cell: a price, or "no truck" (the carrier doesn't have that truck), or both cleared. Every change is also logged.
export async function saveLocalFreightCost(brokerId: string, truckType: LocalTruckType, price: number | null, noTruck: boolean) {
  if (!LOCAL_TRUCKS.includes(truckType)) throw new Error("Unknown truck size.");
  if (price !== null && (!Number.isFinite(price) || price < 0)) throw new Error("Enter a price of zero or more.");
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  const by = userData.user?.email ?? "unknown";
  const finalPrice = noTruck ? null : price;
  const { error } = await supabase
    .from("local_freight_costs")
    .upsert(
      { broker_id: brokerId, truck_type: truckType, price: finalPrice, no_truck: noTruck, updated_by: by, updated_at: new Date().toISOString() },
      { onConflict: "broker_id,truck_type" },
    );
  if (error) throw new Error(error.message);
  await supabase.from("local_freight_cost_log").insert({ broker_id: brokerId, truck_type: truckType, price: finalPrice, no_truck: noTruck, changed_by: by });
  revalidatePath("/logistics/rates");
}

export interface LocalFreightLogEntry {
  id: string;
  truck_type: LocalTruckType;
  price: number | null;
  no_truck: boolean;
  changed_by: string | null;
  changed_at: string;
}

export async function listLocalFreightLog(brokerId: string): Promise<LocalFreightLogEntry[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("local_freight_cost_log")
    .select("id, truck_type, price, no_truck, changed_by, changed_at")
    .eq("broker_id", brokerId)
    .order("changed_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as LocalFreightLogEntry[];
}
