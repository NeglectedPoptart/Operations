"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { LoadContract } from "@/lib/types";

// Like the Customer Lumpers page, edits don't revalidate this page (a revalidate mid-edit can drop the next field's
// blur). The client's own state already shows changes and the page is force-dynamic.

// The load form's Contract dropdown. Empty (not an error) if migration 193 hasn't been run.
export async function listActiveContracts(): Promise<LoadContract[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("load_contracts").select("*").eq("active", true).order("name", { ascending: true });
  if (error) return [];
  return (data ?? []) as LoadContract[];
}

// A contract added from the load form ("+ New contract"): name, price and details in one go.
export async function createContract(input: { name: string; rate: number; details: string | null }): Promise<LoadContract> {
  const supabase = await createClient();
  const { data: last } = await supabase.from("load_contracts").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase
    .from("load_contracts")
    .insert({ name: input.name.trim(), rate: input.rate, details: input.details?.trim() || null, position: (last?.position ?? 0) + 1 })
    .select()
    .single();
  if (error) throw new Error(error.message);
  return data as LoadContract;
}

export async function addContractRow(nextPosition: number): Promise<LoadContract> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("load_contracts").insert({ position: nextPosition }).select().single();
  if (error) throw new Error(error.message);
  return data as LoadContract;
}

export async function updateContractRow(id: string, patch: Partial<Pick<LoadContract, "name" | "rate" | "details" | "active">>) {
  const supabase = await createClient();
  const { error } = await supabase.from("load_contracts").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
  // Loads carry a copy of the name for their badge: a rename follows.
  if ("name" in patch) await supabase.from("loads").update({ contract_name: patch.name?.trim() || null }).eq("contract_id", id);
  revalidatePath("/logistics", "layout");
}

export async function deleteContractRow(id: string) {
  const supabase = await createClient();
  // The loads keep their price, but are no longer contract loads (price unlocked, no badge).
  await supabase.from("loads").update({ contract_id: null, contract_name: null }).eq("contract_id", id);
  const { error } = await supabase.from("load_contracts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/logistics", "layout");
}
