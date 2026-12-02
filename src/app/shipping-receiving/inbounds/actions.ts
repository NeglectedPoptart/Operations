"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/dates";
import { warehouseName } from "@/lib/warehouse";
import { SR_INBOUND_TERMS, type SrInboundOrigin, type SrInboundTerms } from "@/lib/types";

function revalidateAll() {
  revalidatePath("/shipping-receiving/inbounds");
  revalidatePath("/shipping-receiving/inventory");
  revalidatePath("/buyers/local-inbounds");
  revalidatePath("/mexico/arrivals");
}

export interface InboundLineInput {
  itemId: string;
  qty: number;
  unitCost: number | null;
}

export interface NewInboundInput {
  origin: SrInboundOrigin;
  terms: SrInboundTerms;
  vendorId: string | null;
  growerId: string | null;
  reference: string;
  expectedDate: string | null;
  warehouse: string;
  notes: string;
  linkedLocalInboundId: string | null;
  linkedMxArrivalId: string | null;
  lines: InboundLineInput[];
  // Already on the dock: receive every line as soon as it's saved.
  receiveNow: boolean;
}

type Result = { ok: true; id: string } | { error: string };

const MIGRATION_MESSAGE = "Inbounds aren't set up yet - run migration 183.";

export async function createInbound(input: NewInboundInput): Promise<Result> {
  const supabase = await createClient();
  const termsOk = SR_INBOUND_TERMS[input.origin]?.some((t) => t.value === input.terms);
  if (!termsOk) return { error: "Pick how this inbound is being paid for." };
  if (input.origin === "local" && !input.vendorId) return { error: "Pick the vendor." };
  if (input.origin === "mexican" && !input.growerId) return { error: "Pick the grower." };
  const lines = input.lines.filter((l) => l.itemId && Number.isFinite(l.qty) && l.qty > 0);
  if (lines.length === 0) return { error: "Add at least one item with a quantity." };
  const priced = SR_INBOUND_TERMS[input.origin].find((t) => t.value === input.terms)?.priced ?? false;

  const { data: userData } = await supabase.auth.getUser();
  const { data: inbound, error } = await supabase
    .from("sr_inbounds")
    .insert({
      origin: input.origin,
      terms: input.terms,
      vendor_id: input.origin === "local" ? input.vendorId : null,
      grower_id: input.origin === "mexican" ? input.growerId : null,
      reference: input.reference.trim() || null,
      expected_date: input.expectedDate || null,
      warehouse: warehouseName(input.warehouse),
      notes: input.notes.trim() || null,
      linked_local_inbound_id: input.origin === "local" ? input.linkedLocalInboundId : null,
      linked_mx_arrival_id: input.origin === "mexican" ? input.linkedMxArrivalId : null,
      created_by: userData.user?.email ?? null,
    })
    .select("id")
    .single();
  if (error) return { error: /sr_inbounds/.test(error.message) ? MIGRATION_MESSAGE : error.message };

  const { error: lineError } = await supabase.from("sr_inbound_lines").insert(
    lines.map((l, i) => ({
      inbound_id: inbound.id,
      position: i + 1,
      item_id: l.itemId,
      qty_expected: l.qty,
      unit_cost: priced ? l.unitCost : null,
    })),
  );
  if (lineError) {
    await supabase.from("sr_inbounds").delete().eq("id", inbound.id);
    return { error: lineError.message };
  }

  if (input.receiveNow) {
    const r = await receiveInbound(inbound.id, { lotNumber: "", fullQty: true });
    if ("error" in r) return r;
  }
  revalidateAll();
  return { ok: true, id: inbound.id as string };
}

// Receives an inbound into inventory: one lot per line for what's still outstanding (or the quantities given),
// stamped with where it came from and the terms. Consignment / PAS lots carry no cost until they're priced.
export async function receiveInbound(
  inboundId: string,
  opts: { lotNumber: string; fullQty?: boolean; quantities?: Record<string, number>; warehouse?: string },
): Promise<Result> {
  const supabase = await createClient();
  const { data: inbound } = await supabase.from("sr_inbounds").select("*").eq("id", inboundId).maybeSingle();
  if (!inbound) return { error: "That inbound isn't there any more." };
  if (inbound.status === "cancelled") return { error: "That inbound was cancelled." };
  const { data: lineRows } = await supabase.from("sr_inbound_lines").select("*").eq("inbound_id", inboundId).order("position");
  const lines = lineRows ?? [];

  // Mexican lots are tracked under the grower's name in the vendor list so Inventory shows who they came from.
  let vendorId: string | null = inbound.vendor_id;
  if (inbound.origin === "mexican" && inbound.grower_id) {
    const { data: grower } = await supabase.from("mx_growers").select("name").eq("id", inbound.grower_id).maybeSingle();
    if (grower?.name) {
      const { data: existing } = await supabase.from("sr_vendors").select("id").eq("name", grower.name).maybeSingle();
      if (existing) vendorId = existing.id;
      else {
        const { data: created } = await supabase.from("sr_vendors").insert({ name: grower.name }).select("id").single();
        vendorId = created?.id ?? null;
      }
    }
  }

  const warehouse = warehouseName(opts.warehouse ?? inbound.warehouse);
  const today = todayISO();
  let receivedAny = false;
  for (const line of lines) {
    const outstanding = Math.max(0, Number(line.qty_expected ?? 0) - Number(line.qty_received ?? 0));
    const qty = opts.fullQty ? outstanding : Number(opts.quantities?.[line.id] ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const { error: lotError } = await supabase.from("sr_inventory_lots").insert({
      item_id: line.item_id,
      lot_number: opts.lotNumber.trim() || inbound.reference || null,
      vendor_id: vendorId,
      received_date: today,
      qty_received: qty,
      qty_on_hand: qty,
      unit_cost: line.unit_cost,
      warehouse,
      status: "available",
      inbound_id: inbound.id,
      origin: inbound.origin,
      terms: inbound.terms,
      notes: inbound.terms === "consignment" || inbound.terms === "pas" ? "Price set when sold" : null,
    });
    if (lotError) return { error: /inbound_id|origin|terms/.test(lotError.message) ? MIGRATION_MESSAGE : lotError.message };
    await supabase
      .from("sr_inbound_lines")
      .update({ qty_received: Number(line.qty_received ?? 0) + qty })
      .eq("id", line.id);
    line.qty_received = Number(line.qty_received ?? 0) + qty;
    receivedAny = true;
  }
  if (!receivedAny) return { error: "Nothing to receive - enter a quantity." };

  const totalExpected = lines.reduce((s, l) => s + Number(l.qty_expected ?? 0), 0);
  const totalReceived = lines.reduce((s, l) => s + Number(l.qty_received ?? 0), 0);
  const status = totalExpected > 0 && totalReceived >= totalExpected ? "received" : "partial";
  await supabase.from("sr_inbounds").update({ status, received_date: today, warehouse }).eq("id", inboundId);

  // Whatever sheet it was already on stops showing it as still coming.
  if (status === "received") {
    if (inbound.linked_local_inbound_id) await supabase.from("local_inbounds").update({ status: "arrived" }).eq("id", inbound.linked_local_inbound_id);
    if (inbound.linked_mx_arrival_id) await supabase.from("mx_arrivals").update({ arrived: true }).eq("id", inbound.linked_mx_arrival_id);
  }
  revalidateAll();
  return { ok: true, id: inboundId };
}

export async function cancelInbound(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data } = await supabase.from("sr_inbounds").select("status").eq("id", id).maybeSingle();
  if (data && data.status !== "expected") return { error: "Part of this inbound is already in inventory - adjust those lots in Inventory instead." };
  const { error } = await supabase.from("sr_inbounds").update({ status: "cancelled" }).eq("id", id);
  if (error) return { error: error.message };
  revalidateAll();
  return { ok: true };
}

// Prices consignment / PAS product once it has sold: sets the cost on the lots it created.
export async function priceInboundLines(inboundId: string, costs: Record<string, number>): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  for (const [lineId, cost] of Object.entries(costs)) {
    if (!Number.isFinite(cost) || cost < 0) continue;
    const { error } = await supabase.from("sr_inbound_lines").update({ unit_cost: cost }).eq("id", lineId).eq("inbound_id", inboundId);
    if (error) return { error: error.message };
  }
  const { data: lines } = await supabase.from("sr_inbound_lines").select("item_id, unit_cost").eq("inbound_id", inboundId);
  for (const l of lines ?? []) {
    if (l.unit_cost === null || !l.item_id) continue;
    await supabase.from("sr_inventory_lots").update({ unit_cost: l.unit_cost, notes: null }).eq("inbound_id", inboundId).eq("item_id", l.item_id);
  }
  revalidateAll();
  return { ok: true };
}
