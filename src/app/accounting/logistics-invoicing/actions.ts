"use server";

import { revalidatePath } from "next/cache";
import { extractText, getDocumentProxy } from "unpdf";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/auditLog";
import type { InvoiceStatement } from "@/lib/types";

// Carrier name for the Activity Log lines (never throws).
async function carrierName(supabase: Awaited<ReturnType<typeof createClient>>, brokerId: string): Promise<string> {
  const { data } = await supabase.from("brokers").select("name").eq("id", brokerId).maybeSingle();
  return (data?.name as string | undefined) ?? "a carrier";
}

// Called when someone opens Logistics Invoicing (the carrier list, or one carrier's page) - for the Activity Log.
export async function logInvoicingOpened(brokerId?: string) {
  const supabase = await createClient();
  const name = brokerId ? await carrierName(supabase, brokerId) : null;
  await logActivity("li_open", name ? `Opened Logistics Invoicing - ${name}` : "Opened Logistics Invoicing", brokerId ? { broker_id: brokerId } : undefined);
}

function revalidateAll(brokerId: string) {
  revalidatePath(`/accounting/logistics-invoicing/${brokerId}`);
  revalidatePath("/accounting/logistics-invoicing");
}

// unpdf wraps pdf.js specifically for serverless/edge runtimes - duplicated
// per-page rather than shared, matching every other page with a PDF upload.
export async function extractPdfText(formData: FormData): Promise<{ text: string } | { error: string }> {
  const file = formData.get("file");
  if (!(file instanceof Blob)) return { error: "No file received." };
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await getDocumentProxy(data);
    const { text } = await extractText(pdf, { mergePages: true });
    return { text };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getInvoiceStatementsForBroker(brokerId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("invoice_statements").select("*").eq("broker_id", brokerId);
  if (error) throw new Error(error.message);
  return (data ?? []) as InvoiceStatement[];
}

export async function toggleRequestStatement(brokerId: string, value: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").update({ request_statement: value }).eq("id", brokerId);
  if (error) throw new Error(error.message);
  await logActivity("li_change", `${value ? "Turned on" : "Turned off"} Request Statement for ${await carrierName(supabase, brokerId)}`, { broker_id: brokerId, request_statement: value });
  revalidatePath("/accounting/logistics-invoicing");
}

// "Someone should review this carrier" - a flag on the carrier's tile, separate from asking them for a statement.
export async function toggleNeedsReview(brokerId: string, value: boolean) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("brokers")
    .update({ needs_review: value, needs_review_at: value ? new Date().toISOString() : null })
    .eq("id", brokerId);
  if (error) throw new Error(/needs_review/.test(error.message) ? "Flag for review isn't set up yet - run migration 177." : error.message);
  await logActivity("li_change", `${value ? "Flagged" : "Cleared the review flag on"} ${await carrierName(supabase, brokerId)}`, { broker_id: brokerId, needs_review: value });
  revalidatePath("/accounting/logistics-invoicing");
}

// Marks a broker as not-actively-used (or reactivates it) - never deletes
// it, just drops it out of the Board's broker picker and moves its tile
// into the greyed-out "Not Actively Using" section here.
export async function setBrokerActive(brokerId: string, active: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.from("brokers").update({ active }).eq("id", brokerId);
  if (error) throw new Error(error.message);
  await logActivity("li_change", `${await carrierName(supabase, brokerId)}: ${active ? "marked actively used" : "moved to Not Actively Using"}`, { broker_id: brokerId, active });
  revalidatePath("/accounting/logistics-invoicing");
  revalidatePath("/logistics/board");
}

// Persists the broker tile order from the Invoicing home page's "Edit
// Layout" mode. orderedIds is the full broker list in its new top-to-bottom
// order; each broker's position is set to its index in that list.
export async function reorderBrokers(orderedIds: string[]) {
  const supabase = await createClient();
  const results = await Promise.all(
    orderedIds.map((id, index) => supabase.from("brokers").update({ position: index }).eq("id", id)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  await logActivity("li_change", "Rearranged the carrier tiles on Logistics Invoicing");
  revalidatePath("/accounting/logistics-invoicing");
}

// Applies the Statement Checker's confirmed results. The statement is the
// source of truth for what's actually been posted: any invoice matched to
// a Posted row is marked Done regardless of its current status here, then
// - no balance shown -> fully paid, so it's removed entirely
// - still has a balance -> stays Done but gets flagged (posted, not paid)
// Anything on this list that doesn't show up anywhere in the pasted
// statement at all is marked Pending, since accounting hasn't posted it.
export async function applyStatementCheck(
  brokerId: string,
  removeIds: string[],
  doneFlagIds: string[],
  pendingIds: string[],
) {
  const supabase = await createClient();

  // Only rows that are really changing count: a re-run over a statement that was already applied finds the
  // same rows already Done+flagged / Pending, and that must not show up as a "recent change".
  const touched = [...new Set([...removeIds, ...doneFlagIds, ...pendingIds])];
  const current = new Map<string, { status: string | null; flagged: boolean }>();
  if (touched.length > 0) {
    const { data, error } = await supabase.from("invoice_statements").select("id, status, flagged").in("id", touched);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) current.set(String(r.id), { status: (r.status as string | null) ?? null, flagged: Boolean(r.flagged) });
  }
  const realRemove = removeIds.filter((id) => current.has(id));
  const realDoneFlag = doneFlagIds.filter((id) => {
    const c = current.get(id);
    return c && !(c.status === "done" && c.flagged);
  });
  const realPending = pendingIds.filter((id) => {
    const c = current.get(id);
    return c && !(c.status === "pending" && !c.flagged);
  });

  if (realRemove.length > 0) {
    const { error } = await supabase.from("invoice_statements").delete().in("id", realRemove);
    if (error) throw new Error(error.message);
  }
  if (realDoneFlag.length > 0) {
    const { error } = await supabase.from("invoice_statements").update({ status: "done", flagged: true }).in("id", realDoneFlag);
    if (error) throw new Error(error.message);
  }
  if (realPending.length > 0) {
    const { error } = await supabase.from("invoice_statements").update({ status: "pending", flagged: false }).in("id", realPending);
    if (error) throw new Error(error.message);
  }
  if (realRemove.length + realDoneFlag.length + realPending.length > 0) {
    const { error: activityError } = await supabase.from("brokers").update({ last_activity_at: new Date().toISOString() }).eq("id", brokerId);
    if (activityError) throw new Error(activityError.message);
  }

  // Stamped every time this runs, regardless of what (if anything) actually
  // changed - "Last Statement Update" means the last time a statement was checked for this carrier, not the
  // last time it found something to change (that is "Recent changes", above).
  const { error: checkedError } = await supabase
    .from("brokers")
    .update({ last_statement_checked_at: new Date().toISOString() })
    .eq("id", brokerId);
  if (checkedError) throw new Error(checkedError.message);

  const parts = [
    realRemove.length > 0 ? `removed ${realRemove.length} paid` : "",
    realDoneFlag.length > 0 ? `marked ${realDoneFlag.length} Done and flagged` : "",
    realPending.length > 0 ? `marked ${realPending.length} Pending` : "",
  ].filter(Boolean);
  await logActivity("li_upload", `Statement check for ${await carrierName(supabase, brokerId)}: ${parts.length > 0 ? parts.join(", ") : "no changes needed"}`, {
    broker_id: brokerId,
    removed: realRemove.length,
    done_flagged: realDoneFlag.length,
    pending: realPending.length,
  });

  revalidateAll(brokerId);
}
