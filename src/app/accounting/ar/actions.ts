"use server";

import { revalidatePath } from "next/cache";
// unpdf wraps pdf.js specifically for serverless/edge runtimes (avoids a
// worker-file path Vercel's bundler can't resolve at runtime) - same
// extraction used by every other PDF-upload page in this app, each keeping
// its own copy in its own actions.ts.
import { extractText, getDocumentProxy } from "unpdf";
import { computeArSummaryTotals } from "@/lib/arShared";
import { logActivity } from "@/lib/auditLog";
import { AR_UPLOAD_DENIED, canUploadAr } from "@/lib/arUpload";
import { personName } from "@/lib/displayName";
import { createClient } from "@/lib/supabase/server";
import type { ParsedArInvoice } from "@/lib/arReportParse";
import { addDaysIso, arInvoiceNoForOrder, pendingCustomerCode, pendingCustomerName, planArSync, termsDaysByCustomer, type PendingInvoicingRow } from "@/lib/arPending";
import type { ArCustomer, ArInvoice, ArSummarySnapshot } from "@/lib/types";

function revalidateAll() {
  revalidatePath("/accounting/ar");
  revalidatePath("/");
}

// Only the person allowed to upload the AR report may use the upload actions - checked here on the server, not just by
// hiding the button.
async function requireArUploader(): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!canUploadAr(user?.email)) throw new Error(AR_UPLOAD_DENIED);
}

export async function extractPdfText(formData: FormData): Promise<{ text: string } | { error: string }> {
  try {
    await requireArUploader();
  } catch (err) {
    return { error: err instanceof Error ? err.message : AR_UPLOAD_DENIED };
  }
  const file = formData.get("file");
  if (!(file instanceof Blob)) return { error: "No file received." };

  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await getDocumentProxy(data);
    const { text } = await extractText(pdf, { mergePages: true });
    return { text: Array.isArray(text) ? text.join("\n") : text };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

// Syncs the open-invoice list against a fresh AR Aging pull: an invoice
// already here (matched on invoice_no) has its balance/dates/flags/customer
// refreshed, but keeps whatever collections follow-up (last_contact/notes/
// highlight) was already on it. One missing from the new import (paid off
// or closed) is deleted. A new one is inserted.
//
// `invoicing` is the Pending to Invoice report's Invoicing rows, loaded together with the AR report: an invoice that is
// not on the AR report but is Invoicing there is kept (notes and all) instead of deleted, and one that was never on the
// list is added. Null = no Pending to Invoice report was loaded (nothing is protected from removal).
export async function importArReport(
  rows: ParsedArInvoice[],
  // What the PDF says about itself - saved so the next upload can be compared with this one.
  meta: { reportAt: string | null; asOf: string | null; runBy: string | null; fileName: string | null } | null = null,
  invoicing: PendingInvoicingRow[] | null = null,
): Promise<{ customers: ArCustomer[]; invoices: ArInvoice[] }> {
  await requireArUploader();
  const supabase = await createClient();

  // Checked before anything is changed, so a missing migration can't leave the list half-synced.
  if (invoicing) {
    const { error: columnError } = await supabase.from("ar_invoices").select("pending_invoicing").limit(1);
    if (columnError) throw new Error("Run supabase/migration_191_ar_pending_invoicing.sql in the Supabase SQL editor first, then upload again.");
  }

  const customerByCode = new Map<
    string,
    { customer_code: string; customer_name: string; credit_limit: number | null; bb_rating: string | null }
  >();
  for (const row of rows) {
    customerByCode.set(row.customerCode, {
      customer_code: row.customerCode,
      customer_name: row.customerName,
      credit_limit: row.creditLimit,
      bb_rating: row.bbRating,
    });
  }
  const { error: customerError } = await supabase
    .from("ar_customers")
    .upsert(Array.from(customerByCode.values()), { onConflict: "customer_code" });
  if (customerError) throw new Error(customerError.message);

  const { data: customers, error: customersFetchError } = await supabase.from("ar_customers").select("*");
  if (customersFetchError) throw new Error(customersFetchError.message);
  const customerIdByCode = new Map((customers ?? []).map((c) => [c.customer_code, c.id]));

  const { data: existing, error: existingError } = await supabase.from("ar_invoices").select("id, invoice_no, position");
  if (existingError) throw new Error(existingError.message);

  const existingByInvoiceNo = new Map((existing ?? []).map((r) => [r.invoice_no, r]));

  // Anything open before that isn't in this pull has been paid off/closed - unless it is still Invoicing on the
  // Pending to Invoice report, in which case it stays.
  const plan = planArSync(existing ?? [], rows.map((r) => r.invoiceNo), invoicing ?? []);
  const toRemove = plan.remove.map((r) => r.id);
  // Chunked so a large one-time removal doesn't build an .in() filter long
  // enough to blow past request URL length limits.
  const REMOVE_CHUNK_SIZE = 200;
  for (let i = 0; i < toRemove.length; i += REMOVE_CHUNK_SIZE) {
    const chunk = toRemove.slice(i, i + REMOVE_CHUNK_SIZE);
    const { error: deleteError } = await supabase.from("ar_invoices").delete().in("id", chunk);
    if (deleteError) throw new Error(deleteError.message);
  }

  let nextPosition = (existing ?? []).reduce((max, r) => Math.max(max, r.position), 0) + 1;
  const newRows: Record<string, unknown>[] = [];
  const updateRows: Record<string, unknown>[] = [];

  for (const row of rows) {
    const existingRow = existingByInvoiceNo.get(row.invoiceNo);
    const customerId = customerIdByCode.get(row.customerCode);
    if (!customerId) continue; // shouldn't happen - every row's customer was just upserted above

    // Only balance/dates/flags/customer are refreshed here - last_contact/
    // notes/highlight are left untouched by omitting them entirely.
    const base = {
      customer_id: customerId,
      invoice_no: row.invoiceNo,
      po: row.po,
      invoice_date: row.invoiceDate,
      due_date: row.dueDate,
      doc_amount: row.docAmount,
      balance: row.balance,
      has_partial_credit: row.hasPartialCredit,
      // null when the PDF is the older report (it doesn't list credits).
      credits_total: row.creditsTotal,
      payments_total: row.paymentsTotal,
      trouble_status: row.troubleStatus,
      // It is on the AR report now, so it is no longer waiting on Invoicing.
      ...(invoicing ? { pending_invoicing: false } : {}),
    };
    if (existingRow) {
      updateRows.push({ id: existingRow.id, ...base });
    } else {
      newRows.push({ ...base, position: nextPosition++ });
    }
  }

  // Kept because they are Invoicing: flagged so the list shows why they are not on the AR report yet.
  const keptIds = plan.keep.map((r) => r.id);
  for (let i = 0; i < keptIds.length; i += REMOVE_CHUNK_SIZE) {
    const { error } = await supabase.from("ar_invoices").update({ pending_invoicing: true }).in("id", keptIds.slice(i, i + REMOVE_CHUNK_SIZE));
    if (error) throw new Error(error.message);
  }

  // Invoicing orders that were never on the list: added like any other invoice. Their customer is looked up by code
  // (made if it is new), the due date comes from that customer's usual terms on this AR report.
  if (plan.addFromPending.length > 0) {
    const codeKey = (c: string) => c.toLowerCase();
    let customerIdByLowerCode = new Map((customers ?? []).map((c) => [codeKey(c.customer_code as string), c.id as string]));
    const missing = new Map<string, { customer_code: string; customer_name: string; credit_limit: null; bb_rating: null }>();
    for (const p of plan.addFromPending) {
      const code = pendingCustomerCode(p.customer);
      if (code && !customerIdByLowerCode.has(codeKey(code))) missing.set(codeKey(code), { customer_code: code, customer_name: pendingCustomerName(p.customer), credit_limit: null, bb_rating: null });
    }
    if (missing.size > 0) {
      const { error: newCustomerError } = await supabase.from("ar_customers").upsert([...missing.values()], { onConflict: "customer_code" });
      if (newCustomerError) throw new Error(newCustomerError.message);
      const { data: refreshed, error: refreshError } = await supabase.from("ar_customers").select("*");
      if (refreshError) throw new Error(refreshError.message);
      customerIdByLowerCode = new Map((refreshed ?? []).map((c) => [codeKey(c.customer_code as string), c.id as string]));
    }
    const terms = termsDaysByCustomer(rows);
    for (const p of plan.addFromPending) {
      const code = pendingCustomerCode(p.customer);
      const customerId = customerIdByLowerCode.get(codeKey(code));
      if (!customerId) continue;
      const invoiceDate = p.ship_date ?? p.order_date;
      const termDays = terms.get(codeKey(code));
      newRows.push({
        customer_id: customerId,
        invoice_no: arInvoiceNoForOrder(p.order_no),
        po: p.po.trim() || null,
        invoice_date: invoiceDate,
        due_date: invoiceDate && termDays !== undefined ? addDaysIso(invoiceDate, termDays) : null,
        doc_amount: p.fob_amt,
        balance: p.fob_amt ?? 0,
        has_partial_credit: false,
        credits_total: null,
        payments_total: null,
        trouble_status: "none",
        pending_invoicing: true,
        position: nextPosition++,
      });
    }
  }

  if (newRows.length > 0) {
    const { error } = await supabase.from("ar_invoices").insert(newRows);
    if (error) throw new Error(error.message);
  }
  if (updateRows.length > 0) {
    const { error } = await supabase.from("ar_invoices").upsert(updateRows);
    if (error) throw new Error(error.message);
  }

  const { data: finalInvoices, error: finalError } = await supabase.from("ar_invoices").select("*");
  if (finalError) throw new Error(finalError.message);
  const { data: customersAfterImport, error: finalCustomersError } = await supabase.from("ar_customers").select("*");
  if (finalCustomersError) throw new Error(finalCustomersError.message);
  let finalCustomers = customersAfterImport;

  // Sweeps up nameless customers left behind by an earlier parser bug that
  // mistook the report's "run by" username for a customer. Only removed once
  // they own no invoices (the import above moves every invoice back to its
  // real customer first) - ar_invoices cascades on customer delete, so this
  // must never touch a customer that still has any.
  const customerIdsWithInvoices = new Set((finalInvoices ?? []).map((i) => i.customer_id as string));
  const strayIds = (finalCustomers ?? [])
    .filter((c) => !(c.customer_name as string | null)?.trim() && !customerIdsWithInvoices.has(c.id as string))
    .map((c) => c.id as string);
  if (strayIds.length > 0) {
    const { error: strayError } = await supabase.from("ar_customers").delete().in("id", strayIds);
    if (strayError) throw new Error(strayError.message);
    finalCustomers = (finalCustomers ?? []).filter((c) => !strayIds.includes(c.id as string));
  }

  // Remember when this report was generated. Never lets a hiccup here undo the sync.
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    await supabase.from("report_uploads").insert({
      kind: "ar",
      report_at: meta?.reportAt ?? null,
      as_of: meta?.asOf ?? null,
      run_by: meta?.runBy ?? null,
      file_name: meta?.fileName ?? null,
      record_count: rows.length,
      uploaded_by: user ? await personName(supabase, user) : null,
    });
  } catch {
    // intentionally swallowed
  }

  await logActivity(
    "ar_upload",
    `Uploaded AR report: ${rows.length} invoices (${newRows.length} new, ${updateRows.length} updated, ${toRemove.length} removed${invoicing ? `, ${plan.keep.length} kept as Invoicing, ${plan.addFromPending.length} added from Pending to Invoice` : ""})`,
    { invoices: rows.length, added: newRows.length, updated: updateRows.length, removed: toRemove.length, keptInvoicing: plan.keep.length, addedFromPending: plan.addFromPending.length },
  );

  revalidateAll();
  return { customers: (finalCustomers ?? []) as ArCustomer[], invoices: (finalInvoices ?? []) as ArInvoice[] };
}

// Manually-set comparison checkpoint for "Show Changes" - deliberately not
// touched by importArReport above. A snapshot taken automatically on every
// sync only ever showed the diff for one moment (right after that sync,
// before it got overwritten by the same sync) and disappeared for good on
// the next page load or sync, which wasn't legible as a persistent feature.
// This only moves when someone explicitly resets it, so the comparison
// stays available and meaningful until they choose to start over.
export async function saveArBaseline(): Promise<ArSummarySnapshot> {
  const supabase = await createClient();

  const { data: invoices, error: invoicesError } = await supabase.from("ar_invoices").select("*");
  if (invoicesError) throw new Error(invoicesError.message);
  const totals = computeArSummaryTotals((invoices ?? []) as ArInvoice[]);

  const { error: deleteError } = await supabase.from("ar_summary_snapshot").delete().not("id", "is", null);
  if (deleteError) throw new Error(deleteError.message);
  const { data: row, error: insertError } = await supabase
    .from("ar_summary_snapshot")
    .insert({
      total: totals.total,
      customers: totals.customers,
      escalated: totals.escalated,
      needs_contact: totals.needsContact,
      trouble_claims: totals.troubleClaims,
      short_total: totals.shortTotal,
      over_total: totals.overTotal,
    })
    .select()
    .single();
  if (insertError) throw new Error(insertError.message);

  await logActivity("ar_change", "Reset the AR comparison baseline");

  revalidateAll();
  return row as ArSummarySnapshot;
}

// Describes which invoice an edit touched, for the activity log. Best-effort -
// a lookup failure just yields a vaguer line rather than blocking the edit.
async function describeInvoice(supabase: Awaited<ReturnType<typeof createClient>>, id: string) {
  const { data } = await supabase
    .from("ar_invoices")
    .select("invoice_no, last_contact, notes, highlight, ar_customers(customer_name)")
    .eq("id", id)
    .maybeSingle();
  if (!data) return null;
  const customer = (data.ar_customers as unknown as { customer_name: string } | null)?.customer_name ?? "?";
  return { label: `${data.invoice_no} (${customer})`, before: data as Record<string, unknown> };
}

export async function updateArInvoiceRow(
  id: string,
  patch: Partial<Pick<ArInvoice, "last_contact" | "notes" | "highlight">>,
) {
  const supabase = await createClient();
  const info = await describeInvoice(supabase, id);
  const { error } = await supabase.from("ar_invoices").update(patch).eq("id", id);
  if (error) throw new Error(error.message);

  const changes = Object.entries(patch)
    .filter(([key, value]) => (info?.before[key] ?? null) !== (value === "" ? null : value))
    .map(([key, value]) => ({ field: key, from: info?.before[key] ?? null, to: value }));
  if (changes.length > 0) {
    await logActivity(
      "ar_change",
      `Invoice ${info?.label ?? id}: ${changes.map((c) => `${c.field} "${c.from ?? ""}" -> "${c.to ?? ""}"`).join("; ")}`,
      { invoice_id: id, changes },
    );
  }
  revalidateAll();
}

export async function deleteArInvoiceRow(id: string) {
  const supabase = await createClient();
  const info = await describeInvoice(supabase, id);
  const { error } = await supabase.from("ar_invoices").delete().eq("id", id);
  if (error) throw new Error(error.message);
  await logActivity("ar_change", `Removed invoice ${info?.label ?? id}`, { invoice_id: id });
  revalidateAll();
}

// Called once when someone opens the AR page (from the client, since a
// server render also fires on every background refresh).
export async function logArOpened() {
  await logActivity("ar_open", "Opened Accounts Receivable");
}
