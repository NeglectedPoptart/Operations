"use server";

import { revalidatePath } from "next/cache";
import { customerKey } from "@/lib/agents/customerKey";
import { isHbwKey, retargetStops } from "@/lib/customers";
import { createClient } from "@/lib/supabase/server";
import type { Customer } from "@/lib/types";

function refresh() {
  revalidatePath("/database/customers");
  revalidatePath("/database");
  revalidatePath("/logistics/board");
  revalidatePath("/submanagement/agents");
}

export interface CustomerOption {
  name: string;
  is_hbw: boolean;
  hbw_customers: string[];
}

// The active customers, for the pickers on a load's drops.
export async function listCustomerOptions(): Promise<CustomerOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").select("name, is_hbw, hbw_customers").eq("active", true).order("name", { ascending: true });
  if (error) return [];
  return ((data ?? []) as CustomerOption[]).map((c) => ({ ...c, hbw_customers: c.hbw_customers ?? [] }));
}

export type CustomerPatch = Partial<Pick<Customer, "name" | "to_emails" | "cc_emails" | "contact_name" | "phone" | "email" | "terms" | "notes" | "is_hbw" | "hbw_customers" | "hbw_customer_emails" | "active" | "bill_address" | "ship_address" | "buyer">>;

const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

export async function addCustomer(name: string): Promise<{ ok: true; customer: Customer } | { error: string }> {
  const nm = name.trim();
  const key = customerKey(nm);
  if (!key) return { error: "Enter the customer's name." };
  const supabase = await createClient();
  const { data: dup } = await supabase.from("customers").select("name").eq("name_key", key).maybeSingle();
  if (dup) return { error: `Already in the database as "${dup.name}".` };
  const { data, error } = await supabase.from("customers").insert({ name: nm, name_key: key, is_hbw: isHbwKey(key) }).select().single();
  if (error) return { error: error.message };
  refresh();
  return { ok: true, customer: data as Customer };
}

export async function updateCustomer(id: string, patch: CustomerPatch): Promise<{ ok: true; customer: Customer } | { error: string }> {
  const supabase = await createClient();
  const { data: current, error: readError } = await supabase.from("customers").select("*").eq("id", id).maybeSingle();
  if (readError || !current) return { error: readError?.message ?? "Customer not found." };

  const update: Record<string, unknown> = {};
  for (const k of ["to_emails", "cc_emails", "contact_name", "phone", "email", "terms", "notes", "bill_address", "ship_address", "buyer"] as const) if (k in patch) update[k] = clean(patch[k]);
  if ("is_hbw" in patch) update.is_hbw = !!patch.is_hbw;
  if (patch.hbw_customer_emails) {
    const out: Record<string, { to: string; cc: string }> = {};
    for (const [name, v] of Object.entries(patch.hbw_customer_emails)) {
      const n = name.trim();
      if (n && ((v?.to ?? "").trim() || (v?.cc ?? "").trim())) out[n] = { to: (v.to ?? "").trim(), cc: (v.cc ?? "").trim() };
    }
    update.hbw_customer_emails = out;
  }
  if (patch.hbw_customers) update.hbw_customers = [...new Set(patch.hbw_customers.map((s) => s.trim()).filter(Boolean))];
  if ("active" in patch) update.active = !!patch.active;

  let renamed: { oldKey: string; name: string } | null = null;
  if (patch.name !== undefined) {
    const nm = patch.name.trim();
    const key = customerKey(nm);
    if (!key) return { error: "The name can't be empty." };
    if (key !== current.name_key) {
      const { data: dup } = await supabase.from("customers").select("name").eq("name_key", key).neq("id", id).maybeSingle();
      if (dup) return { error: `"${dup.name}" is already in the database - use Merge to combine them.` };
      renamed = { oldKey: current.name_key as string, name: nm };
      update.name_key = key;
    }
    update.name = nm;
  }
  const { data, error } = await supabase.from("customers").update(update).eq("id", id).select().single();
  if (error) return { error: error.message };
  if (renamed) await retargetStops(supabase, renamed.oldKey, renamed.name);
  refresh();
  return { ok: true, customer: data as Customer };
}

// Folds a duplicate into the customer to keep: its drops move over, and any email addresses / details the kept one
// is missing are copied across. The duplicate is then deleted.
export async function mergeCustomers(fromId: string, intoId: string): Promise<{ ok: true; into: Customer; removedId: string } | { error: string }> {
  if (fromId === intoId) return { error: "Pick a different customer to merge into." };
  const supabase = await createClient();
  const { data: rows, error } = await supabase.from("customers").select("*").in("id", [fromId, intoId]);
  if (error || !rows || rows.length < 2) return { error: error?.message ?? "Customer not found." };
  const from = rows.find((r) => r.id === fromId) as Customer;
  const into = rows.find((r) => r.id === intoId) as Customer;

  const fill: Record<string, unknown> = {};
  for (const k of ["to_emails", "cc_emails", "contact_name", "phone", "email", "terms", "notes"] as const) if (!clean(into[k]) && clean(from[k])) fill[k] = from[k];
  if (from.is_hbw && !into.is_hbw) fill.is_hbw = true;
  if (Object.keys(fill).length > 0) {
    const { error: fillError } = await supabase.from("customers").update(fill).eq("id", intoId);
    if (fillError) return { error: fillError.message };
  }
  await retargetStops(supabase, from.name_key, into.name);
  const { error: delError } = await supabase.from("customers").delete().eq("id", fromId);
  if (delError) return { error: delError.message };
  const { data: after } = await supabase.from("customers").select("*").eq("id", intoId).single();
  refresh();
  return { ok: true, into: after as Customer, removedId: fromId };
}

export async function deleteCustomer(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("customers").delete().eq("id", id);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}
