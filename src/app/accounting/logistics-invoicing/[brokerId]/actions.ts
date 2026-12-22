"use server";

import { revalidatePath } from "next/cache";
import { extractText, getDocumentProxy } from "unpdf";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/auditLog";
import { mergeInvoices } from "@/lib/invoiceImport";
import type { ParsedInvoiceRow } from "@/lib/invoicingParse";
import type { InvoiceStatement, InvoiceStatus } from "@/lib/types";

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

async function carrierName(supabase: Awaited<ReturnType<typeof createClient>>, brokerId: string): Promise<string> {
  const { data } = await supabase.from("brokers").select("name").eq("id", brokerId).maybeSingle();
  return (data?.name as string | undefined) ?? "a carrier";
}

const STATUS_LABEL: Record<string, string> = { pending: "Pending", done: "Done" };
const statusText = (s: string | null | undefined) => (s ? STATUS_LABEL[s] ?? s : "no status");

function revalidateAll(brokerId: string) {
  revalidatePath(`/accounting/logistics-invoicing/${brokerId}`);
  revalidatePath("/accounting/logistics-invoicing");
}

// Merge-only insert, matched on invoice_no within this broker - a row
// already present is left untouched. Same reasoning as PAS Files/Pending
// to Invoice: a broker's statement is a running list, re-pasting the full
// thing should only add what's new. (The merge itself is shared with the
// Freight Statements agent - see lib/invoiceImport.ts.)
export async function importInvoices(brokerId: string, rows: ParsedInvoiceRow[]) {
  const supabase = await createClient();
  const { inserted } = await mergeInvoices(supabase, brokerId, rows);
  if (inserted.length > 0) revalidateAll(brokerId);
  await logActivity("li_upload", `Added ${inserted.length} new invoice${inserted.length === 1 ? "" : "s"} to ${await carrierName(supabase, brokerId)} (${rows.length - inserted.length} already on the list)`, {
    broker_id: brokerId,
    added: inserted.length,
    already_there: rows.length - inserted.length,
  });
  return inserted as unknown as InvoiceStatement[];
}

// "Recent changes" on the broker's Invoicing tile only tracks events that actually mean someone worked the
// account: marking an invoice Pending or Done (or clearing that), or adding/changing a note - and only when the
// value really changed (clicking into a note and leaving it alone, or dismissing a flag, doesn't count).
async function bumpBrokerActivity(supabase: Awaited<ReturnType<typeof createClient>>, brokerId: string) {
  const { error } = await supabase
    .from("brokers")
    .update({ last_activity_at: new Date().toISOString() })
    .eq("id", brokerId);
  if (error) throw new Error(error.message);
}

export async function updateInvoiceStatement(
  id: string,
  brokerId: string,
  patch: Partial<Pick<InvoiceStatement, "status" | "notes" | "flagged">>,
) {
  const supabase = await createClient();
  const { data: before } = await supabase.from("invoice_statements").select("status, notes, flagged, invoice_no").eq("id", id).maybeSingle();
  const { error } = await supabase.from("invoice_statements").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
  const statusChanged = patch.status !== undefined && (patch.status ?? null) !== (before?.status ?? null);
  const notesChanged = patch.notes !== undefined && (patch.notes?.trim() || null) !== ((before?.notes as string | null | undefined)?.trim() || null);
  if (statusChanged || notesChanged) {
    await bumpBrokerActivity(supabase, brokerId);
  }
  const flagChanged = patch.flagged !== undefined && Boolean(patch.flagged) !== Boolean(before?.flagged);
  if (statusChanged || notesChanged || flagChanged) {
    const bits = [
      statusChanged ? `status ${statusText(before?.status as string | null)} -> ${statusText(patch.status)}` : "",
      notesChanged ? `note ${(patch.notes?.trim() ?? "") ? "changed" : "cleared"}` : "",
      flagChanged ? (patch.flagged ? "flagged" : "flag cleared") : "",
    ].filter(Boolean);
    await logActivity("li_change", `${await carrierName(supabase, brokerId)} invoice ${(before?.invoice_no as string | undefined) ?? id}: ${bits.join("; ")}`, {
      broker_id: brokerId,
      invoice_id: id,
      status_from: before?.status ?? null,
      status_to: statusChanged ? patch.status ?? null : undefined,
      note: notesChanged ? patch.notes ?? null : undefined,
    });
  }
  revalidateAll(brokerId);
}

export async function setInvoiceStatus(id: string, brokerId: string, status: InvoiceStatus | null) {
  return updateInvoiceStatement(id, brokerId, { status });
}

// The invoices a carrier's uploaded statement leaves out (ticked in the upload preview) come off the list. Also
// called with none, to stamp that a statement was checked. What was removed stays in Change History.
export async function removeNotOnStatement(brokerId: string, ids: string[]) {
  const supabase = await createClient();
  let numbers: string[] = [];
  if (ids.length > 0) {
    const { data, error } = await supabase.from("invoice_statements").delete().eq("broker_id", brokerId).in("id", ids).select("invoice_no");
    if (error) throw new Error(error.message);
    numbers = (data ?? []).map((r) => String(r.invoice_no));
  }
  const now = new Date().toISOString();
  const { error } = await supabase.from("brokers").update({ last_statement_checked_at: now, ...(numbers.length ? { last_activity_at: now } : {}) }).eq("id", brokerId);
  if (error) throw new Error(error.message);
  if (numbers.length) {
    await logActivity("li_change", `Removed ${numbers.length} ${await carrierName(supabase, brokerId)} invoice${numbers.length === 1 ? "" : "s"} not on their statement: ${numbers.join(", ")}`, { broker_id: brokerId, removed: numbers });
  }
  revalidateAll(brokerId);
}

export async function deleteInvoiceStatement(id: string, brokerId: string) {
  const supabase = await createClient();
  const { data: before } = await supabase.from("invoice_statements").select("invoice_no, status").eq("id", id).maybeSingle();
  const { error } = await supabase.from("invoice_statements").delete().eq("id", id);
  if (error) throw new Error(error.message);
  await logActivity("li_change", `Deleted ${await carrierName(supabase, brokerId)} invoice ${(before?.invoice_no as string | undefined) ?? id} (was ${statusText(before?.status as string | null)})`, { broker_id: brokerId, invoice_id: id });
  revalidateAll(brokerId);
}
