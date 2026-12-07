"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { Lane } from "@/lib/types";

function refresh() {
  revalidatePath("/database/lanes");
  revalidatePath("/database");
  revalidatePath("/logistics/rates");
  revalidatePath("/logistics/broker-rate-entry");
  revalidatePath("/");
}

export async function addLane(fromHub: string, destination: string): Promise<{ ok: true; lane: Lane } | { error: string }> {
  const from = fromHub.trim();
  const to = destination.trim();
  if (!from || !to) return { error: "Enter both the From hub and the Destination." };
  const supabase = await createClient();
  const { data: maxRow } = await supabase.from("lanes").select("position").order("position", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  const position = ((maxRow as { position: number | null } | null)?.position ?? -1) + 1;
  const { data, error } = await supabase.from("lanes").insert({ from_hub: from, destination: to, position }).select().single();
  if (error) return { error: error.message };
  refresh();
  return { ok: true, lane: data as Lane };
}

export async function editLane(id: string, fromHub: string, destination: string): Promise<{ ok: true; lane: Lane } | { error: string }> {
  const from = fromHub.trim();
  const to = destination.trim();
  if (!from || !to) return { error: "Enter both the From hub and the Destination." };
  const supabase = await createClient();
  const { data, error } = await supabase.from("lanes").update({ from_hub: from, destination: to }).eq("id", id).select().single();
  if (error) return { error: error.message };
  refresh();
  return { ok: true, lane: data as Lane };
}

// Rates entered on this lane go with it.
export async function removeLane(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("lanes").delete().eq("id", id);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}
