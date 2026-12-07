"use server";

import { revalidatePath } from "next/cache";
import { withoutAlwaysCc } from "@/lib/carrierCc";
import { createClient } from "@/lib/supabase/server";
import type { Broker, BrokerCategory } from "@/lib/types";

// The carrier profile (Logistics > Carriers). A carrier is a row of the brokers table; the broker contact's email is the
// same "follow-up email" the agents already use, so changing it here changes it everywhere.

export interface CarrierProfileInput {
  name: string;
  category: BrokerCategory;
  active: boolean;
  skip_rate_requests: boolean;
  mc_number: string;
  dot_number: string;
  payment_terms: string;
  broker_contact_name: string;
  followup_email: string;
  broker_contact_phone: string;
  accounting_contact_name: string;
  accounting_contact_email: string;
  accounting_contact_phone: string;
  location_address: string;
  location_city: string;
  location_state: string;
  location_zip: string;
  billing_address: string;
  billing_city: string;
  billing_state: string;
  billing_zip: string;
  profile_notes: string;
}

const blank = (v: string) => (v.trim() === "" ? null : v.trim());
const emails = (v: string) => {
  const list = withoutAlwaysCc([...new Set(v.split(/[;,\s]+/).map((e) => e.trim()).filter(Boolean))]);
  return list.length > 0 ? list.join(", ") : null;
};

function refresh() {
  revalidatePath("/database/carriers");
  revalidatePath("/database");
  revalidatePath("/logistics/board");
  revalidatePath("/logistics/rates");
  revalidatePath("/accounting/logistics-invoicing");
  revalidatePath("/submanagement/agents");
}

export async function saveCarrierProfile(id: string, input: CarrierProfileInput): Promise<{ ok: true; broker: Broker } | { error: string }> {
  const name = input.name.trim();
  if (!name) return { error: "A carrier needs a name." };
  const bad = [input.followup_email, input.accounting_contact_email]
    .flatMap((v) => v.split(/[;,\s]+/).map((e) => e.trim()).filter(Boolean))
    .find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" doesn't look like an email address.` };

  const supabase = await createClient();
  const patch = {
    name,
    category: input.category,
    active: input.active,
    skip_rate_requests: input.skip_rate_requests,
    mc_number: blank(input.mc_number),
    dot_number: blank(input.dot_number),
    payment_terms: blank(input.payment_terms),
    broker_contact_name: blank(input.broker_contact_name),
    followup_email: emails(input.followup_email),
    broker_contact_phone: blank(input.broker_contact_phone),
    accounting_contact_name: blank(input.accounting_contact_name),
    accounting_contact_email: emails(input.accounting_contact_email),
    accounting_contact_phone: blank(input.accounting_contact_phone),
    location_address: blank(input.location_address),
    location_city: blank(input.location_city),
    location_state: blank(input.location_state)?.toUpperCase() ?? null,
    location_zip: blank(input.location_zip),
    billing_address: blank(input.billing_address),
    billing_city: blank(input.billing_city),
    billing_state: blank(input.billing_state)?.toUpperCase() ?? null,
    billing_zip: blank(input.billing_zip),
    profile_notes: blank(input.profile_notes),
  };
  const { data, error } = await supabase.from("brokers").update(patch).eq("id", id).select("*").single();
  if (error) {
    if (/duplicate key|unique/i.test(error.message)) return { error: `There is already a carrier named "${name}".` };
    if (/column .* does not exist|schema cache/i.test(error.message)) return { error: "Carrier profiles aren't set up yet - run migration 198." };
    return { error: error.message };
  }
  refresh();
  return { ok: true, broker: data as Broker };
}

export async function createCarrier(name: string, category: BrokerCategory): Promise<{ ok: true; broker: Broker } | { error: string }> {
  const clean = name.trim();
  if (!clean) return { error: "Enter the carrier's name." };
  const supabase = await createClient();
  const { data: last } = await supabase.from("brokers").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await supabase
    .from("brokers")
    .insert({ name: clean, category, position: ((last?.position as number | undefined) ?? 0) + 1 })
    .select("*")
    .single();
  if (error) return { error: /duplicate key|unique/i.test(error.message) ? `There is already a carrier named "${clean}".` : error.message };
  refresh();
  return { ok: true, broker: data as Broker };
}

// Removes a carrier everywhere: their rate history and Invoicing list go with them; past loads stay but lose the carrier tag.
export async function deleteCarrier(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").delete().eq("id", id);
  if (error) return { error: error.message };
  refresh();
  revalidatePath("/");
  return { ok: true };
}
