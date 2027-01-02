import { ihtKey } from "@/lib/ihtTransfer";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail, type EmailAttachment } from "@/lib/agents/graph";
import { localToUtcIso, formatSendAt } from "@/lib/scheduleTime";

// Time-release email (migration 220): every send button can either send now or save the finished email here to go out later.
// Server-side only.
export interface EmailInput {
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  body: string;
  html?: string;
  attachments?: EmailAttachment[];
}

export type EmailKind = "repack_request" | "iht_approval" | "price_sheet" | "weekly_reports" | "qc_report" | "ot_request" | "eta_update" | "old_age" | "order_document" | "list_update";

const BUCKET = "load-documents";
const SETUP = "Scheduling email isn't set up yet - run migration 220.";

export type SendResult = { scheduled: false; messageId: string; conversationId: string } | { scheduled: true; id: string; sendAtIso: string; when: string };

// "Send now" when sendAtLocal is empty or in the next minute; otherwise saves it to go out at that company-time moment.
// Throws on a real failure (the caller shows the message).
export async function sendOrSchedule(db: SupabaseClient, input: EmailInput, opts: { sendAtLocal?: string | null; kind: EmailKind; ref?: Record<string, unknown>; createdBy?: string | null }): Promise<SendResult> {
  const iso = opts.sendAtLocal ? localToUtcIso(opts.sendAtLocal) : null;
  if (opts.sendAtLocal && !iso) throw new Error("That send time isn't valid.");
  if (!iso || new Date(iso).getTime() <= Date.now() + 60_000) {
    const sent = await sendEmail(input);
    return { scheduled: false, ...sent };
  }
  const id = crypto.randomUUID();
  const attachments: { name: string; contentType: string; path: string; contentId?: string }[] = [];
  let n = 0;
  for (const f of input.attachments ?? []) {
    const path = `scheduled-email/${id}/${n++}-${f.name.replace(/[^\w.\-]+/g, "_")}`;
    const { error } = await db.storage.from(BUCKET).upload(path, f.data, { contentType: f.contentType });
    if (error) throw new Error(`Couldn't hold the attachment for later: ${error.message}`);
    attachments.push({ name: f.name, contentType: f.contentType, path, ...(f.contentId ? { contentId: f.contentId } : {}) });
  }
  const { error } = await db.from("scheduled_emails").insert({
    id,
    send_at: iso,
    kind: opts.kind,
    ref: opts.ref ?? {},
    to_emails: input.to,
    cc_emails: input.cc ?? [],
    bcc_emails: input.bcc ?? [],
    reply_to: input.replyTo ?? [],
    subject: input.subject,
    body: input.body,
    html: input.html ?? null,
    attachments,
    created_by: opts.createdBy ?? null,
  });
  if (error) {
    if (attachments.length) await db.storage.from(BUCKET).remove(attachments.map((a) => a.path)).catch(() => {});
    throw new Error(/scheduled_emails/.test(error.message) ? SETUP : error.message);
  }
  return { scheduled: true, id, sendAtIso: iso, when: formatSendAt(iso) };
}

interface Row {
  id: string;
  kind: string;
  ref: Record<string, unknown>;
  to_emails: string[];
  cc_emails: string[];
  bcc_emails: string[];
  reply_to: string[];
  subject: string;
  body: string;
  html: string | null;
  attachments: { name: string; contentType: string; path: string; contentId?: string }[];
  created_by: string | null;
}

// What to update once a held email is actually out (the same follow-up each button does after an immediate send).
async function afterSend(db: SupabaseClient, row: Row, sent: { messageId: string; conversationId: string }): Promise<void> {
  const ref = row.ref;
  const now = new Date().toISOString();
  if (row.kind === "repack_request" && ref.repack_id) {
    const { data } = await db.from("repack_requests").select("timeline").eq("id", ref.repack_id as string).maybeSingle();
    const timeline = [...(((data?.timeline as unknown[] | null) ?? []) as object[]), { at: now, kind: "note", by: row.created_by ?? "HOPS", text: `Scheduled email went out to ${row.to_emails.join(", ")}` }];
    await db.from("repack_requests").update({ conversation_id: sent.conversationId, request_message_id: sent.messageId, timeline }).eq("id", ref.repack_id as string);
  } else if (row.kind === "iht_approval" && ref.inbound_id) {
    await db.from("local_inbounds").update({ transfer_approved_at: now, transfer_approved_by: (ref.approved_by as string | null) ?? row.created_by }).eq("id", ref.inbound_id as string);
  } else if (row.kind === "iht_approval" && ref.transfer_po) {
    // from the In/Out list
    await db.from("agent_state").upsert({ key: ihtKey(ref.transfer_po as string), value: { at: now, by: (ref.approved_by as string | null) ?? row.created_by, theirPo: ref.their_po }, updated_at: now });
  } else if (row.kind === "price_sheet" && ref.lane) {
    await db.from("delivered_email_lists").update({ last_sent_at: now, last_sent_by: row.created_by }).eq("lane", ref.lane as string);
  } else if (row.kind === "weekly_reports") {
    const to = row.to_emails;
    await db.from("app_settings").upsert({ key: "weekly_report_recipients", value: { emails: to }, updated_at: now });
    await db.from("report_sends").insert({ sent_by: row.created_by, to_emails: to, reports: (ref.reports as string[]) ?? [], range_start: ref.range_start ?? null, range_end: ref.range_end ?? null });
  } else if (row.kind === "qc_report" && Array.isArray(ref.inspection_ids)) {
    await db.from("qc_inspections").update({ mail: true }).in("lot_inspection_id", ref.inspection_ids as string[]);
  }
}

async function sendRow(db: SupabaseClient, row: Row): Promise<void> {
  try {
    const attachments: EmailAttachment[] = [];
    for (const a of row.attachments ?? []) {
      const { data, error } = await db.storage.from(BUCKET).download(a.path);
      if (error || !data) throw new Error(`Attachment ${a.name} couldn't be read back: ${error?.message ?? "missing"}`);
      attachments.push({ name: a.name, contentType: a.contentType, data: new Uint8Array(await data.arrayBuffer()), ...(a.contentId ? { contentId: a.contentId } : {}) });
    }
    const sent = await sendEmail({
      to: row.to_emails,
      cc: row.cc_emails.length ? row.cc_emails : undefined,
      bcc: row.bcc_emails.length ? row.bcc_emails : undefined,
      replyTo: row.reply_to.length ? row.reply_to : undefined,
      subject: row.subject,
      body: row.body,
      html: row.html ?? undefined,
      attachments,
    });
    await db.from("scheduled_emails").update({ status: "sent", sent_at: new Date().toISOString(), message_id: sent.messageId, conversation_id: sent.conversationId, error: null }).eq("id", row.id);
    try {
      await afterSend(db, row, sent);
    } catch {
      // the email is out; the follow-up bookkeeping must never turn that into a failure
    }
    if (row.attachments?.length) await db.storage.from(BUCKET).remove(row.attachments.map((a) => a.path)).catch(() => {});
  } catch (e) {
    await db.from("scheduled_emails").update({ status: "failed", error: e instanceof Error ? e.message : "Couldn't send." }).eq("id", row.id);
  }
}

// Sends every held email whose time has come. Called by the 15-minute tick (and by "Send now" on the Scheduled Emails page).
export async function dispatchScheduledEmails(db: SupabaseClient, onlyId?: string): Promise<{ sent: number; failed: number }> {
  let q = db.from("scheduled_emails").select("*").eq("status", "scheduled").order("send_at", { ascending: true }).limit(25);
  q = onlyId ? q.eq("id", onlyId) : q.lte("send_at", new Date().toISOString());
  const { data, error } = await q;
  if (error || !data) return { sent: 0, failed: 0 };
  let sent = 0;
  let failed = 0;
  for (const r of data as Row[]) {
    // Claim it first so two overlapping runs can't both send it.
    const { data: claimed } = await db.from("scheduled_emails").update({ status: "sending" }).eq("id", r.id).eq("status", "scheduled").select("id");
    if (!claimed || claimed.length === 0) continue;
    await sendRow(db, r);
    const { data: after } = await db.from("scheduled_emails").select("status").eq("id", r.id).maybeSingle();
    if (after?.status === "sent") sent++;
    else failed++;
  }
  return { sent, failed };
}
