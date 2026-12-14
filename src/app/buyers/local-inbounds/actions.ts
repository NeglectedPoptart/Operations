"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { LocalInbound } from "@/lib/types";
import { personName } from "@/lib/displayName";
import { graphConfigured } from "@/lib/agents/graph";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { buildInHouseTransferEmail } from "@/lib/inHouseTransferEmail";
import { REPACK_WAREHOUSES } from "@/lib/repackRequests";
import { isSupremeUser } from "@/lib/roles";
import { readInboundScreenshot } from "@/lib/agents/inboundScreenshot";

function revalidateAll() {
  revalidatePath("/buyers/local-inbounds");
  revalidatePath("/");
}

export async function addLocalInboundRow(
  entryDate: string,
  nextPosition: number,
  status: LocalInbound["status"] = "pending",
) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("local_inbounds")
    .insert({ entry_date: entryDate, position: nextPosition, status })
    .select()
    .single();
  if (error) throw new Error(error.message);
  revalidateAll();
  return data;
}

export async function updateLocalInboundRow(id: string, patch: Partial<Omit<LocalInbound, "id" | "created_at" | "updated_at">>) {
  const supabase = await createClient();
  const { error } = await supabase.from("local_inbounds").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

// Emails Envision (same list as repack requests) approving an in-house transfer. Only Travis can do this for now.
export async function approveInHouseTransfer(id: string, sendAt?: string): Promise<{ ok: true; approvedAt: string; approvedBy: string } | { ok: true; scheduledFor: string; sendAtIso: string } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) return { error: "Only Travis can approve a transfer." };
  const { data: row, error: readError } = await supabase.from("local_inbounds").select("*").eq("id", id).single();
  if (readError || !row) return { error: readError?.message ?? "Inbound not found." };
  const r = row as LocalInbound;
  const ourPo = r.po?.trim();
  // Their PO is the PU on the row ("IHT 268777" -> 268777).
  const theirPo = r.pu_info?.trim().replace(/^iht\s*[-#:]?\s*/i, "");
  if (!ourPo) return { error: "Enter our PO first." };
  if (!theirPo) return { error: "Enter their PO in the PU field first." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const approvedBy = await personName(supabase, user);
  const email = buildInHouseTransferEmail({ ourPo, theirPo, approvedBy });
  const to = [...new Set([...REPACK_WAREHOUSES[0].emails, "invoice@harvestbestinc.com"])];
  try {
    const sent = await sendOrSchedule(supabase, { to, subject: email.subject, body: email.text, html: email.html }, { sendAtLocal: sendAt, kind: "iht_approval", ref: { inbound_id: id, approved_by: approvedBy }, createdBy: approvedBy });
    // Held for later: the row is marked approved when the email actually goes out.
    if (sent.scheduled) {
      revalidateAll();
      return { ok: true, scheduledFor: sent.when, sendAtIso: sent.sendAtIso };
    }
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }
  const approvedAt = new Date().toISOString();
  const { error } = await supabase.from("local_inbounds").update({ transfer_approved_at: approvedAt, transfer_approved_by: approvedBy }).eq("id", id);
  if (error) return { error: `The email went out, but it couldn't be marked approved: ${error.message}` };
  revalidateAll();
  return { ok: true, approvedAt, approvedBy };
}

export async function deleteLocalInboundRow(id: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("local_inbounds").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidateAll();
}

export type InboundDraft = Pick<LocalInbound, "po" | "pu_info" | "vendor" | "loading_warehouse" | "eta" | "notes">;

// Reads a screenshot of the inbound grid into draft rows (nothing is saved yet). Rows whose PO is already on today's list are flagged.
export async function readInboundsScreenshot(base64: string, mediaType: string, entryDate: string): Promise<{ rows: (InboundDraft & { duplicate: boolean })[] } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };
  const read = await readInboundScreenshot(base64, mediaType);
  if ("error" in read) return read;
  const { data: existing } = await supabase.from("local_inbounds").select("po").eq("entry_date", entryDate);
  const have = new Set((existing ?? []).map((r) => (r.po ?? "").trim().toLowerCase()).filter(Boolean));
  const md = (d: string | null) => d?.replace(/\/\d{4}$/, "") ?? "";
  return {
    rows: read.rows.map((r) => {
      const po = r.document?.trim() || null;
      const notes = [r.qty !== null ? `${r.qty.toLocaleString("en-US")} cases` : "", r.type && !/^po$/i.test(r.type) ? r.type : "", r.whse && r.whse !== "01" ? `Whse ${r.whse}` : ""].filter(Boolean).join(" · ");
      return { po, pu_info: r.truck_ref?.trim() || null, vendor: r.name?.trim() || null, loading_warehouse: r.from?.trim() || null, eta: r.eta?.trim() || md(r.rec_date) || null, notes: notes || null, duplicate: !!po && have.has(po.toLowerCase()) };
    }),
  };
}

export async function addLocalInboundRows(entryDate: string, startPosition: number, rows: InboundDraft[]): Promise<LocalInbound[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("local_inbounds")
    .insert(rows.map((r, n) => ({ ...r, entry_date: entryDate, position: startPosition + n, status: "pending" })))
    .select();
  if (error) throw new Error(error.message);
  revalidateAll();
  return (data ?? []) as LocalInbound[];
}
