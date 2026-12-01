"use server";

import { revalidatePath } from "next/cache";
import { todayISO } from "@/lib/dates";
import { personName } from "@/lib/displayName";
import { sumQty, type RepackMaterial, type RepackTag } from "@/lib/repackRequests";
import { createClient } from "@/lib/supabase/server";

function revalidateAll() {
  revalidatePath("/warehouse/repacks");
  revalidatePath("/warehouse/repack-inventory");
  revalidatePath("/meetings/weekly-company-call");
}

export interface RepackInput {
  id?: string;
  repack_date: string;
  product_in: string;
  qty_in: number | null;
  product_out: string;
  qty_out: number | null;
  cartons_used: number | null;
  carton_type: string;
  cost: number | null;
  notes: string;
  // Repack Inventory supplies used - taken off the shelf.
  supplies: { itemId: string; qty: number }[];
}

const MISSING = "Repacks aren't set up yet - ask the admin to run migration 157.";

// Saves a repack. Its supply lines become Repack Inventory usage tagged with the repack, so
// editing a repack swaps them out (the old ones are removed, which puts that stock back) and
// deleting it returns everything it used.
export async function saveRepack(input: RepackInput): Promise<{ ok: true; id: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  if (!input.repack_date) return { error: "Pick the date of the repack." };
  if (!input.product_in.trim() && !input.product_out.trim()) return { error: "Enter the product that went in or came out." };

  const row = {
    repack_date: input.repack_date,
    product_in: input.product_in.trim(),
    qty_in: input.qty_in,
    product_out: input.product_out.trim(),
    qty_out: input.qty_out,
    cartons_used: input.cartons_used,
    carton_type: input.carton_type.trim() || null,
    cost: input.cost,
    notes: input.notes.trim() || null,
  };

  let id = input.id;
  if (id) {
    const { error } = await supabase.from("repacks").update(row).eq("id", id);
    if (error) return { error: /repacks/.test(error.message) ? MISSING : error.message };
    // Put the old supplies back before applying the new ones.
    const { error: delError } = await supabase.from("repack_adjustments").delete().eq("repack_id", id);
    if (delError) return { error: delError.message };
  } else {
    const { data, error } = await supabase
      .from("repacks")
      .insert({ ...row, created_by: await personName(supabase, user) })
      .select("id")
      .single();
    if (error) return { error: /repacks/.test(error.message) ? MISSING : error.message };
    id = data.id as string;
  }

  const lines = input.supplies.filter((l) => l.itemId && Number.isFinite(l.qty) && l.qty > 0);
  if (lines.length > 0) {
    const label = [input.product_in.trim(), input.product_out.trim()].filter(Boolean).join(" -> ");
    const { error } = await supabase.from("repack_adjustments").insert(
      lines.map((l) => ({
        item_id: l.itemId,
        entry_date: input.repack_date,
        qty: -Math.abs(l.qty),
        notes: `Repack: ${label || "job"}`,
        repack_id: id,
      })),
    );
    if (error) return { error: error.message };
  }

  revalidateAll();
  return { ok: true, id: id! };
}

export async function deleteRepack(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  // Its supply usage goes with it (the database removes those lines, returning the stock).
  const { error } = await supabase.from("repacks").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidateAll();
  return { ok: true };
}

// ---- Repack requests read from email (migration 184) ----------------------------------------------

const REQUESTS_MISSING = "Repack requests aren't set up yet - run migration 184.";

// Fixes what the email reading got wrong or adds what it couldn't know: status, the warehouse's price, the cases.
export async function updateRepackRequest(
  id: string,
  patch: {
    status?: "requested" | "priced" | "confirmed" | "completed" | "cancelled";
    price_per_case?: number | null;
    total_cases?: number | null;
    product?: string;
    order_no?: string | null;
    tags?: RepackTag[];
    name?: string | null;
    out_notes?: string | null;
    materials?: RepackMaterial[];
  },
): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("repack_requests").update(patch).eq("id", id);
  if (error) {
    if (/name|out_notes|materials/.test(error.message)) return { error: "Run migration 185 first (repack names, OUT quantities, materials)." };
    return { error: /repack_requests/.test(error.message) ? REQUESTS_MISSING : error.message };
  }
  revalidateAll();
  return { ok: true };
}

export async function deleteRepackRequest(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { error } = await supabase.from("repack_requests").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidateAll();
  return { ok: true };
}

// The job is done: logs it as a finished repack (the Repacks log below) with the warehouse's price as its cost, and
// marks the request completed.
export async function completeRepackRequest(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const { data: r, error } = await supabase.from("repack_requests").select("*").eq("id", id).maybeSingle();
  if (error || !r) return { error: error?.message ?? "That request isn't there any more." };
  if (r.repack_id) return { error: "This one is already logged as a repack." };
  const tags = ((r.tags as RepackTag[] | null) ?? []) as RepackTag[];
  const qtyIn = sumQty(tags, "qty") ?? (r.total_cases !== null ? Number(r.total_cases) : null);
  const qtyOut = sumQty(tags, "qty_out");
  if (qtyOut === null) return { error: "Enter the OUT quantity first (the OUT column), then log it." };
  const cost = r.price_per_case !== null && qtyIn !== null ? Math.round(Number(r.price_per_case) * qtyIn * 100) / 100 : null;
  const materials = ((r.materials as RepackMaterial[] | null) ?? []).filter((m) => m.itemId && Number(m.qty) > 0);
  // The repack log row + its materials (taken off the Repack Inventory shelf) go in through the same path as a hand-entered repack.
  const logged = await saveRepack({
    repack_date: todayISO(),
    product_in: r.product ?? "",
    qty_in: qtyIn,
    product_out: r.product ?? "",
    qty_out: qtyOut,
    cartons_used: null,
    carton_type: "",
    cost,
    notes: [r.name, `Repack #${r.repack_no ?? "?"}`, r.order_no ? `order ${r.order_no}` : null, r.instructions, r.out_notes].filter(Boolean).join(" - "),
    supplies: materials.map((m) => ({ itemId: m.itemId, qty: Number(m.qty) })),
  });
  if ("error" in logged) return logged;
  const { error: updateError } = await supabase.from("repack_requests").update({ status: "completed", repack_id: logged.id }).eq("id", id);
  if (updateError) return { error: updateError.message };
  revalidateAll();
  return { ok: true };
}
