import { endBatchPass, startBatchPass, takeBatchSlot } from "./pace";
import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { APP_TIMEZONE, addDays, todayISO } from "@/lib/dates";
import { importColdInventoryEmail } from "@/lib/coldInventoryImport";
import { customerKey } from "./customerKey";
import { isAvailabilityEmail, importFobEmail } from "@/lib/fobEmailImport";
import { runDeliveredSheets } from "./deliveredSheets";
import { runFobCampaign } from "./fobCampaign";
import { runStatementRequests } from "./statementRequests";
import { runPodRequests } from "./podRequests";
import { handleAwayEmail, pollSalesAway } from "./awayNotices";
import { runCarrierRates } from "./carrierRates";
import { handleStatementEmail, runFreightStatements } from "./freightStatements";
import { handleQcInspectionEmail } from "./qcInspectionEmail";
import { handleRepackEmail } from "./repackRequests";
import { processFullPhotos } from "@/lib/lotpathFullPhotos";
import { sendPushToTokens } from "@/lib/push";
import { carrierCc } from "@/lib/carrierCc";
import { SUPREME_EMAIL } from "@/lib/roles";
import type { Load } from "@/lib/types";
import {
  agentMailbox,
  graphConfigured,
  listAttachments,
  listInboxSince,
  listXlsxAttachments,
  markRead,
  sendEmail,
  type EmailAttachment,
  type InboxMessage,
} from "./graph";
import { claudeConfigured, parseBuyersReply, parseOrdersReply, parseReply, verifyPod } from "./parseReply";
import { currentSlot } from "./slots";
import type {
  Agent,
  AgentReply,
  AgentThread,
  ProposedBuyerUpdate,
  ProposedOrderUpdate,
  ProposedLoadUpdate,
  ReplyAttachment,
} from "./types";
import type { BuyersListItem } from "@/lib/types";
import { qty, shortDay, type PendingOrder } from "@/lib/pendingOrders";

// The HOPS Agents engine. Everything here takes the Supabase client as a
// parameter so the same code runs from the Agents page (the signed-in
// user's client) and from the scheduled tick (service-role client, no
// session).

export function serviceClient(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function setupStatus() {
  return {
    outlook: graphConfigured(),
    claude: claudeConfigured(),
    scheduler: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.AGENT_CRON_SECRET),
    mailbox: process.env.HOPS_AGENT_MAILBOX ?? null,
  };
}

// Graph, Claude and the Vercel function all have time limits; a tick does
// a bounded amount of work and leaves the rest for the next one.
const MAX_NEW_THREADS_PER_RUN = 10;
const MAX_REPLIES_PER_POLL = 5;

// ---------------------------------------------------------------------------
// Helpers

// Who a drop's customer emails go to. Normally the customer on the drop. On an HBW drop whose "Delivering to"
// customer has its own addresses (Database > Customers > HBW's customers), those get it instead - key "hbw>kroger".
type CustomerEmailRow = {
  name_key: string;
  to_emails: string | null;
  cc_emails: string | null;
  hbw_customer_emails?: Record<string, { to?: string; cc?: string }> | null;
};
function emailsMap(rows: CustomerEmailRow[] | null | undefined): Map<string, { to_emails: string | null; cc_emails: string | null }> {
  const map = new Map<string, { to_emails: string | null; cc_emails: string | null }>();
  for (const r of rows ?? []) {
    map.set(r.name_key, { to_emails: r.to_emails, cc_emails: r.cc_emails });
    for (const [name, v] of Object.entries(r.hbw_customer_emails ?? {})) {
      const k = customerKey(name);
      if (k && (v?.to ?? "").trim()) map.set(`${r.name_key}>${k}`, { to_emails: v.to ?? null, cc_emails: v.cc ?? null });
    }
  }
  return map;
}
function recipientKey(stop: { client_name?: string | null; deliver_to?: string | null }, emails: Map<string, unknown>): string {
  const client = customerKey(stop.client_name);
  if (!client) return "";
  const delivering = customerKey(stop.deliver_to);
  return delivering && emails.has(`${client}>${delivering}`) ? `${client}>${delivering}` : client;
}
function recipientName(stop: { client_name?: string | null; deliver_to?: string | null }, key: string): string {
  return key.includes(">") ? (stop.deliver_to ?? key) : (stop.client_name ?? key);
}

async function logEvent(db: SupabaseClient, agentId: string | null, kind: string, message: string, threadId?: string) {
  await db.from("agent_events").insert({ agent_id: agentId, thread_id: threadId ?? null, kind, message });
}

async function notifyOwner(db: SupabaseClient, title: string, body: string, pagePath = "/submanagement/agents") {
  const { data: owner } = await db.from("profiles").select("id").eq("email", SUPREME_EMAIL).maybeSingle();
  if (!owner) return;
  const { data: tokens } = await db.from("push_tokens").select("token").eq("user_id", owner.id);
  await sendPushToTokens((tokens ?? []).map((t) => t.token as string), title, body, { pagePath });

  // Also the in-app "Attention ..." popup (polled by NotificationPopup on every open tab) - a push alone
  // only reaches a device that has push set up and allowed; this always shows up next time the owner's
  // screen is open.
  const { data: notification } = await db
    .from("notifications")
    .insert({ tab_label: title, subtab_label: "Agents", page_path: pagePath, message: body, target_type: "user" })
    .select("id")
    .single();
  if (notification) await db.from("notification_recipients").insert({ notification_id: notification.id, user_id: owner.id });
}

// The Load ETA and Customer ETA agents have no "never before / never after" hours: they send at their
// set times and, for customers, whenever a carrier replies. This opens the window all day for slot maths.
function openAllDay(config: Agent["config"]): Agent["config"] {
  return { ...config, window_start: "00:00", window_end: "23:59" };
}

function newTag(): string {
  return `HOPS-${crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
}

function currentHour(): number {
  return Number(
    new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, hour: "numeric", hourCycle: "h23" }).format(new Date()),
  );
}

function withinActiveHours(agent: Agent): boolean {
  const hour = currentHour();
  return hour >= agent.active_start_hour && hour < agent.active_end_hour;
}

function shortDate(iso: string | null): string {
  if (!iso) return "no date";
  const [, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}`;
}

// Adds an "[Agent 11/27] ..." line to a load's notes - unless the newest agent line already says the same
// thing (a carrier repeating the same ETA/location shouldn't stack up identical lines).
function addAgentLine(existing: string | null | undefined, stamp: string, text: string): string {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const lines = (existing ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^\s*\[Agent [^\]]*\]\s*(.*)$/.exec(lines[i]);
    if (m) {
      if (norm(m[1]) === norm(text)) return existing ?? "";
      break;
    }
  }
  return [existing, `[Agent ${stamp}] ${text}`].filter(Boolean).join("\n");
}

// Which POD files go with one drop of a load: the files tied to that drop, else - on a load with a single
// customer - the whole-load files. On a multi-drop load for several customers an untied POD is NOT sent to
// everyone (each customer must only get their own paperwork); it waits until someone ties it to a drop, and
// `held` says so.
function podFilesForStop<D extends { stop_id: string | null }>(
  stops: { id: string; client_name: string | null }[],
  stop: { id: string },
  loadDocs: D[],
): { files: D[]; held: boolean } {
  const own = loadDocs.filter((d) => d.stop_id === stop.id);
  if (own.length > 0) return { files: own, held: false };
  const loose = loadDocs.filter((d) => !d.stop_id);
  if (loose.length === 0) return { files: [], held: false };
  const customers = new Set(stops.map((s) => customerKey(s.client_name)).filter(Boolean));
  if (stops.length > 1 && customers.size > 1) return { files: [], held: true };
  return { files: loose, held: false };
}

function splitEmails(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes("@"));
}

function stopLines(load: Load): string[] {
  return [...(load.load_stops ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((s) => {
      const place = [s.client_name, [s.destination_city, s.destination_state].filter(Boolean).join(", ")]
        .filter(Boolean)
        .join(" - ");
      const refs = [s.po_number && `PO ${s.po_number}`, s.order_number && `Order ${s.order_number}`].filter(Boolean).join(", ");
      const when = [s.delivery_date && `deliver ${shortDate(s.delivery_date)}`, s.delivery_time, s.appointment && `appt ${s.appointment}`]
        .filter(Boolean)
        .join(" ");
      return [place || "Stop", refs && `(${refs})`, when].filter(Boolean).join(" ");
    });
}

function loadHeadline(load: Load): string {
  const first = [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position)[0];
  const dest = first ? [first.client_name, first.destination_city, first.destination_state].filter(Boolean).join(" ") : "";
  const po = first?.po_number ? `PO ${first.po_number}` : "";
  return [po, dest].filter(Boolean).join(" / ") || `Load loading ${shortDate(load.loading_date)}`;
}

// ---------------------------------------------------------------------------
// Email content. Templates rather than Claude-written: the ask is always
// the same, and a fixed format keeps replies predictable to read back.

// Whether confident replies are applied to HOPS without a person reviewing them.
function appliesRepliesAutomatically(agent: Agent): boolean {
  return agent.config.auto_apply_replies ?? agent.mode === "auto";
}

function readsReplies(agent: Agent): boolean {
  return agent.config.read_replies !== false;
}

function carrierUpdateEmail(
  carrier: string,
  loads: Load[],
  tag: string,
  readReplies: boolean,
): { subject: string; body: string } {
  const lines = [
    `Hi ${carrier},`,
    "",
    loads.length === 1
      ? "Can you send us a current location and ETA for this load? If it has already been delivered, please say so and attach the signed proof of delivery (POD)."
      : "Can you send us a current location and ETA for each load below? If one has already been delivered, please say so and attach the signed proof of delivery (POD).",
    "",
    ...loads.flatMap((load, i) => [
      `${i + 1}) Loaded ${shortDate(load.loading_date)}${load.source ? ` from ${load.source}` : ""}`,
      ...stopLines(load).map((l, j) => `     Stop ${j + 1}: ${l}`),
      ...(load.pod_pending
        ? ["     ** You told us this one is delivered - we still need the signed POD. Please attach it. **"]
        : []),
    ]),
    "",
    readReplies
      ? loads.length === 1
        ? "Just reply to this email - your answer goes straight into our system."
        : 'Just reply to this email, by number - e.g. "1 - Amarillo, ETA tomorrow 6am. 2 - delivered, POD attached." Your answer goes straight into our system.'
      : "Just reply to this email with an update.",
    "",
    "Thanks,",
    "Harvest Best Logistics",
  ];
  const subject =
    loads.length === 1 ? `ETA update - ${loadHeadline(loads[0])} [${tag}]` : `ETA update - ${loads.length} loads [${tag}]`;
  return { subject, body: lines.join("\n") };
}

// ---------------------------------------------------------------------------
// Outgoing

export async function sendThread(db: SupabaseClient, threadId: string): Promise<void> {
  const { data: thread, error } = await db.from("agent_threads").select("*").eq("id", threadId).single<AgentThread>();
  if (error || !thread) throw new Error(error?.message ?? "Thread not found.");
  if (thread.status !== "draft" && thread.status !== "failed") return;
  const { data: agent } = await db
    .from("agents")
    .select("key, config")
    .eq("id", thread.agent_id)
    .single<Pick<Agent, "key" | "config">>();

  try {
    const attachments: EmailAttachment[] = [];
    for (const file of thread.attachment_paths ?? []) {
      const { data: blob, error: downloadError } = await db.storage.from("load-documents").download(file.path);
      if (downloadError || !blob) throw new Error(`Couldn't read ${file.name}: ${downloadError?.message ?? "file missing"}`);
      attachments.push({ name: file.name, contentType: file.contentType, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    const sent = await sendEmail({
      to: thread.to_emails,
      cc: thread.cc_emails,
      replyTo: agent?.config.reply_to,
      subject: thread.subject,
      body: thread.body,
      ...(attachments.length > 0 ? { attachments } : {}),
    });
    await db
      .from("agent_threads")
      .update({
        status: "sent",
        sent_at: new Date().toISOString(),
        graph_message_id: sent.messageId,
        conversation_id: sent.conversationId,
        error: null,
      })
      .eq("id", thread.id);
    await logEvent(db, thread.agent_id, "sent", `Sent "${thread.subject}" to ${thread.to_emails.join(", ")}`, thread.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await db.from("agent_threads").update({ status: "failed", error: message }).eq("id", thread.id);
    await logEvent(db, thread.agent_id, "error", `Send failed for "${thread.subject}": ${message}`, thread.id);
  }
}

async function createThread(
  db: SupabaseClient,
  agent: Agent,
  input: {
    tag: string;
    recordIds: string[];
    to: string[];
    cc?: string[];
    subject: string;
    body: string;
    attachments?: { name: string; path: string; contentType: string }[];
  },
): Promise<AgentThread> {
  const { data, error } = await db
    .from("agent_threads")
    .insert({
      agent_id: agent.id,
      tag: input.tag,
      record_ids: input.recordIds,
      to_emails: input.to,
      ...(input.cc && input.cc.length > 0 ? { cc_emails: input.cc } : {}),
      ...(input.attachments && input.attachments.length > 0 ? { attachment_paths: input.attachments } : {}),
      subject: input.subject,
      body: input.body,
      status: "draft",
    })
    .select()
    .single<AgentThread>();
  if (error || !data) throw new Error(error?.message ?? "Failed to create thread.");
  return data;
}

async function recentThreads(db: SupabaseClient, agentId: string): Promise<AgentThread[]> {
  const since = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
  const { data } = await db
    .from("agent_threads")
    .select("*")
    .eq("agent_id", agentId)
    .in("status", ["draft", "sent", "replied", "no_reply"])
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  return (data ?? []) as AgentThread[];
}

// One email per carrier per send slot, covering all of that carrier's On the
// Road loads, numbered so a reply can answer by number. force (Run now)
// ignores the clock and the slot, but never stacks a second draft.
async function runLoadEta(db: SupabaseClient, agent: Agent, force: boolean): Promise<number> {
  const slot = force ? null : currentSlot(new Date(), openAllDay(agent.config));
  if (!force && !slot) return 0;

  const { data: loads, error } = await db
    .from("loads")
    .select("*, brokers(*), load_stops(*)")
    .eq("status", "on_the_road")
    .order("loading_date", { ascending: true });
  if (error) throw new Error(error.message);

  type CarrierLoad = Load & { brokers: (Load["brokers"] & { followup_email?: string | null }) | null };
  const byCarrier = new Map<string, CarrierLoad[]>();
  for (const load of (loads ?? []) as CarrierLoad[]) {
    // The carrier already uploaded its POD and it is waiting on our approval: nothing to ask. If the POD is rejected
    // the upload is cleared (pod_submitted_at back to empty), and the load is asked about again.
    if (load.pod_submitted_at) continue;
    // The truck is on site at a drop (the carrier said so on their list, by email, or staff marked it): stop asking
    // until it's delivered, unless we're only waiting on the POD.
    if (!load.pod_pending && ((load as Load).load_stops ?? []).some((s) => s.on_site_at && !s.delivered_at)) continue;
    // Someone updated the load by hand this slot - no need to ask. A load
    // waiting on its POD is always asked.
    if (slot && !load.pod_pending && new Date(load.updated_at) >= slot) continue;
    const key = load.broker_id ?? "none";
    byCarrier.set(key, [...(byCarrier.get(key) ?? []), load]);
  }

  const threads = await recentThreads(db, agent.id);
  const missingEmail = new Set<string>();
  let created = 0;

  for (const carrierLoads of byCarrier.values()) {
    if (created >= MAX_NEW_THREADS_PER_RUN) break;
    const carrier = carrierLoads[0].brokers;
    const to = splitEmails(carrier?.followup_email);
    if (to.length === 0) {
      missingEmail.add(carrier?.name ?? "No carrier assigned");
      continue;
    }

    const mine = threads.filter((t) => t.to_emails.join(",") === to.join(","));
    // Already emailed (or drafted) this slot.
    if (slot && mine.some((t) => new Date(t.created_at) >= slot)) continue;
    const draft = mine.find((t) => t.status === "draft");
    if (draft) {
      if (force) continue;
      // A draft nobody approved before the next slot is stale - the new
      // email replaces it.
      await db.from("agent_threads").update({ status: "discarded" }).eq("id", draft.id);
      await logEvent(db, agent.id, "discarded", `Replaced unsent draft "${draft.subject}" with the new slot's email`, draft.id);
    }
    for (const t of mine) {
      if (t.status === "sent") await db.from("agent_threads").update({ status: "no_reply" }).eq("id", t.id);
    }

    if (agent.mode === "auto" && !takeBatchSlot()) break;
    const tag = newTag();
    const email = carrierUpdateEmail(carrier?.name ?? "team", carrierLoads, tag, readsReplies(agent));
    const thread = await createThread(db, agent, { tag, recordIds: carrierLoads.map((l) => l.id), to, cc: carrierCc(to), ...email });
    created++;
    if (agent.mode === "auto") await sendThread(db, thread.id);
    else await draftCreated(db, agent, thread);
  }

  if (missingEmail.size > 0) {
    // Every 15-minute tick of the slot would otherwise repeat this.
    const message = `No follow-up email on file for: ${[...missingEmail].join(", ")}. Add one under Carrier Emails.`;
    const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
    const { data: already } = await db
      .from("agent_events")
      .select("id")
      .eq("agent_id", agent.id)
      .eq("kind", "skipped")
      .eq("message", message)
      .gte("created_at", since)
      .limit(1);
    if (!already || already.length === 0) await logEvent(db, agent.id, "skipped", message);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Customer ETA Updates: each customer gets the latest carrier ETA for their loads on the road.
// One email per customer per send slot, covering all their On the Road drops that have a carrier
// ETA. Nothing goes out unless something is new or changed since the last email to that customer,
// and the customer never sees the carrier name or the freight rate.

function customerStopBlock(load: Load, stop: NonNullable<Load["load_stops"]>[number]): string {
  const refs = [stop.po_number && `PO ${stop.po_number}`, stop.order_number && `Order ${stop.order_number}`].filter(Boolean).join(" - ");
  return [
    refs || "Your order",
    `   Latest from the carrier: ${(load.eta_note ?? "").trim()}`,
  ].join("\n");
}

function customerEtaEmail(blocks: string[]): { subject: string; body: string } {
  const subject = blocks.length === 1 ? "Harvest Best - delivery ETA update" : `Harvest Best - delivery ETA update (${blocks.length} orders)`;
  const body = [
    "Hello,",
    "",
    "Here is the latest delivery update on your Harvest Best order" + (blocks.length === 1 ? ":" : "s:"),
    "",
    blocks.join("\n\n"),
    "",
    "If anything has changed on your end - receiving hours, your appointment or a contact - just reply to this email.",
    "",
    "Thank you,",
    "Harvest Best Logistics",
  ].join("\n");
  return { subject, body };
}

// A carrier's ETA reply has just been applied to these loads: if the Customer ETA agent is on,
// the customers on those loads get their update now instead of at the next scheduled time. Same
// email, same approve-first rule, same "only if something changed" check; it only goes out
// inside the agent's sending window - an answer that arrives later waits for the next scheduled
// time, which picks it up.
export async function triggerCustomerEta(db: SupabaseClient, loadIds: string[]): Promise<void> {
  if (loadIds.length === 0) return;
  const { data: agent } = await db.from("agents").select("*").eq("key", "customer_eta").maybeSingle<Agent>();
  if (!agent || !agent.enabled || agent.config.on_carrier_reply === false) return;
  await runCustomerEta(db, agent, false, [], loadIds);
}

async function runCustomerEta(db: SupabaseClient, agent: Agent, force: boolean, notes: string[], triggerLoadIds?: string[]): Promise<number> {
  const slot = force || triggerLoadIds ? null : currentSlot(new Date(), openAllDay(agent.config));
  if (!force && !triggerLoadIds && !slot) return 0;

  const { data: customerRows, error: customerError } = await db.from("customers").select("name, name_key, to_emails, cc_emails, hbw_customer_emails");
  if (customerError) {
    const why = "Customer emails aren't set up yet (run migration 214).";
    if (force) notes.push(why);
    await logEvent(db, agent.id, "skipped", why);
    return 0;
  }
  const emailsByKey = emailsMap(customerRows as CustomerEmailRow[] | null);

  const { data: loads, error } = await db
    .from("loads")
    .select("*, load_stops(*)")
    .eq("status", "on_the_road")
    .order("loading_date", { ascending: true });
  if (error) throw new Error(error.message);

  // customer -> their stops that have a carrier ETA
  type Entry = { load: Load; stop: NonNullable<Load["load_stops"]>[number] };
  const byCustomer = new Map<string, { name: string; entries: Entry[] }>();
  for (const load of (loads ?? []) as Load[]) {
    if (!(load.eta_note ?? "").trim()) continue;
    for (const stop of [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position)) {
      const key = recipientKey(stop, emailsByKey);
      if (!key) continue;
      const group = byCustomer.get(key) ?? { name: recipientName(stop, key), entries: [] };
      group.entries.push({ load, stop });
      byCustomer.set(key, group);
    }
  }
  if (byCustomer.size === 0) {
    if (force) {
      const why = "No customer emails to send: no On the Road load has a carrier ETA yet.";
      notes.push(why);
      await logEvent(db, agent.id, "skipped", why);
    }
    return 0;
  }

  const threads = await recentThreads(db, agent.id);
  const missingEmail = new Set<string>();
  let created = 0;

  for (const [key, group] of byCustomer) {
    if (created >= MAX_NEW_THREADS_PER_RUN) break;
    // Triggered by a carrier reply: only the customers on the loads that just got an ETA.
    if (triggerLoadIds && !group.entries.some((e) => triggerLoadIds.includes(e.load.id))) continue;
    const row = emailsByKey.get(key);
    const to = splitEmails(row?.to_emails as string | null | undefined);
    if (to.length === 0) {
      missingEmail.add(group.name);
      continue;
    }
    const cc = splitEmails(row?.cc_emails as string | null | undefined);

    const mine = threads.filter((t) => t.to_emails.join(",") === to.join(","));
    // Already emailed (or drafted) this slot.
    if (slot && mine.some((t) => new Date(t.created_at) >= slot)) continue;
    const draft = mine.find((t) => t.status === "draft");
    if (draft) {
      if (force) continue;
      // A draft nobody approved before the next slot is stale - the new email replaces it.
      await db.from("agent_threads").update({ status: "discarded" }).eq("id", draft.id);
      await logEvent(db, agent.id, "discarded", `Replaced unsent draft "${draft.subject}" with the new ${triggerLoadIds ? "ETA" : "slot's"} email`, draft.id);
    }

    // Only worth sending if at least one load's ETA is new or changed since the last email to them.
    const blocks = group.entries.map((e) => customerStopBlock(e.load, e.stop));
    // Emails sent before the scheduled-delivery line was dropped still count as "already sent" for the same ETA.
    const earlier = mine.filter((t) => t.status !== "draft").map((t) => t.body.replace(/\n {3}Scheduled delivery:[^\n]*/g, ""));
    if (blocks.every((b) => earlier.some((body) => body.includes(b)))) continue;

    if (agent.mode === "auto" && !takeBatchSlot()) break;
    const tag = newTag();
    const email = customerEtaEmail(blocks);
    const thread = await createThread(db, agent, {
      tag,
      recordIds: [...new Set(group.entries.map((e) => e.load.id))],
      to,
      cc,
      ...email,
    });
    created++;
    if (agent.mode === "auto") await sendThread(db, thread.id);
    else await draftCreated(db, agent, thread);
  }

  if (missingEmail.size > 0) {
    const message = `No ETA email address on file for: ${[...missingEmail].join(", ")}. Add them under Customer emails.`;
    if (force) notes.push(message);
    // Every 15-minute tick of the slot would otherwise repeat this.
    const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
    const { data: already } = await db
      .from("agent_events")
      .select("id")
      .eq("agent_id", agent.id)
      .eq("kind", "skipped")
      .eq("message", message)
      .gte("created_at", since)
      .limit(1);
    if (!already || already.length === 0) await logEvent(db, agent.id, "skipped", message);
  }
  return created;
}

// ---------------------------------------------------------------------------
// Customer "delivered" emails: once a drop is delivered and its POD is on file, that customer is told
// and gets the POD attached. A single-drop load counts once it is Complete; on a multi-drop load each
// drop goes as soon as it is marked delivered, with its own POD (or the whole-load POD). One email per
// customer per run, covering all their newly delivered drops. Only PODs added after the agent's
// delivered_from time count, so old loads are never emailed. Each drop goes out once (delivered_email_at).

function localDay(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, month: "numeric", day: "numeric" }).format(new Date(iso));
}

function customerDeliveredEmail(blocks: string[], podCount: number): { subject: string; body: string } {
  const subject = blocks.length === 1 ? "Harvest Best - order delivered" : `Harvest Best - orders delivered (${blocks.length} orders)`;
  const body = [
    "Hello,",
    "",
    blocks.length === 1 ? "Your Harvest Best order has been delivered." : "Your Harvest Best orders below have been delivered.",
    "",
    blocks.join("\n\n"),
    "",
    podCount === 1 ? "The signed proof of delivery (POD) is attached." : "The signed proofs of delivery (POD) are attached.",
    "",
    "If you have any questions about this delivery, just reply to this email.",
    "",
    "Thank you,",
    "Harvest Best Logistics",
  ].join("\n");
  return { subject, body };
}

type DeliveredStopInfo = NonNullable<Load["load_stops"]>[number];

function deliveredBlock(s: DeliveredStopInfo, fallbackIso: string): string {
  const refs = [s.po_number && `PO ${s.po_number}`, s.order_number && `Order ${s.order_number}`].filter(Boolean).join(" - ");
  const place = [s.destination_city, s.destination_state].filter(Boolean).join(", ");
  return [refs || "Your order", ...(place ? [`   Delivered to: ${place}`] : []), `   Delivered: ${localDay(s.delivered_at ?? fallbackIso)}`].join("\n");
}

export async function triggerCustomerDelivered(db: SupabaseClient, loadIds: string[]): Promise<void> {
  if (loadIds.length === 0) return;
  const { data: agent } = await db.from("agents").select("*").eq("key", "customer_eta").maybeSingle<Agent>();
  if (!agent || !agent.enabled) return;
  await runCustomerDelivered(db, agent, { loadIds });
}

async function runCustomerDelivered(
  db: SupabaseClient,
  agent: Agent,
  opts: { loadIds?: string[]; notes?: string[] } = {},
): Promise<number> {
  if (agent.config.delivered_emails === false) return 0;
  const from = agent.config.delivered_from;
  if (!from) {
    opts.notes?.push("Delivered emails aren't set up yet (run migration 173).");
    return 0;
  }

  let docQuery = db
    .from("load_documents")
    .select("id, load_id, stop_id, file_name, storage_path, content_type, review_status, created_at")
    .eq("kind", "pod")
    .gte("created_at", from);
  if (opts.loadIds) docQuery = docQuery.in("load_id", opts.loadIds);
  const { data: docRows, error: docError } = await docQuery;
  if (docError) {
    opts.notes?.push(`Delivered emails: ${docError.message}`);
    return 0;
  }
  type PodDoc = { id: string; load_id: string; stop_id: string | null; file_name: string; storage_path: string; content_type: string | null; created_at: string };
  const docs = ((docRows ?? []) as (PodDoc & { review_status: string | null })[]).filter((d) => d.review_status !== "rejected");
  if (docs.length === 0) return 0;

  const { data: loads, error: loadError } = await db
    .from("loads")
    .select("*, load_stops(*)")
    .in("id", [...new Set(docs.map((d) => d.load_id))]);
  if (loadError) {
    opts.notes?.push(`Delivered emails: ${loadError.message}`);
    return 0;
  }

  type Stop = NonNullable<Load["load_stops"]>[number] & { delivered_email_at?: string | null };
  type Entry = { name: string; stops: Stop[]; docs: Map<string, PodDoc>; loadIds: Set<string> };
  const { data: customerRows, error: customerError } = await db.from("customers").select("name_key, to_emails, cc_emails, hbw_customer_emails");
  if (customerError) return 0;
  const emailsByKey = emailsMap(customerRows as CustomerEmailRow[] | null);
  const byCustomer = new Map<string, Entry>();
  const heldLoads = new Set<string>();
  for (const load of (loads ?? []) as Load[]) {
    const loadDocs = docs.filter((d) => d.load_id === load.id);
    for (const stop of [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position) as Stop[]) {
      if (stop.delivered_email_at) continue;
      if (load.status !== "complete" && !stop.delivered_at) continue;
      const { files: podFiles, held } = podFilesForStop(load.load_stops ?? [], stop, loadDocs);
      if (held) heldLoads.add(`(${loadHeadline(load)})`);
      if (podFiles.length === 0) continue;
      const key = recipientKey(stop, emailsByKey);
      if (!key) continue;
      const entry: Entry = byCustomer.get(key) ?? { name: recipientName(stop, key), stops: [], docs: new Map(), loadIds: new Set() };
      entry.stops.push(stop);
      for (const d of podFiles) entry.docs.set(d.id, d);
      entry.loadIds.add(load.id);
      byCustomer.set(key, entry);
    }
  }
  if (heldLoads.size > 0) opts.notes?.push(`Delivered email held for load ${[...heldLoads].join(", ")}: it has several customers and the POD isn't tied to a drop yet (Edit load > Proof of Delivery).`);
  if (byCustomer.size === 0) return 0;

  const missingEmail = new Set<string>();
  let created = 0;
  for (const [key, entry] of byCustomer) {
    if (created >= MAX_NEW_THREADS_PER_RUN) break;
    const row = emailsByKey.get(key);
    const to = splitEmails(row?.to_emails as string | null | undefined);
    if (to.length === 0) {
      missingEmail.add(entry.name);
      continue;
    }
    const cc = splitEmails(row?.cc_emails as string | null | undefined);

    if (agent.mode === "auto" && !takeBatchSlot()) break;
    const podFiles = [...entry.docs.values()];
    const blocks = entry.stops.map((s) => deliveredBlock(s, podFiles[0].created_at));
    const email = customerDeliveredEmail(blocks, podFiles.length);
    const thread = await createThread(db, agent, {
      tag: newTag(),
      recordIds: [...entry.loadIds],
      to,
      cc,
      attachments: podFiles.map((d) => ({ name: d.file_name, path: d.storage_path, contentType: d.content_type ?? "application/octet-stream" })),
      ...email,
    });
    await db.from("load_stops").update({ delivered_email_at: new Date().toISOString() }).in("id", entry.stops.map((s) => s.id));
    created++;
    if (agent.mode === "auto") await sendThread(db, thread.id);
    else await draftCreated(db, agent, thread);
  }

  if (missingEmail.size > 0) {
    const message = `No email address on file for delivered orders: ${[...missingEmail].join(", ")}. Add them under Customer emails.`;
    opts.notes?.push(message);
    const since = new Date(Date.now() - 6 * 3_600_000).toISOString();
    const { data: already } = await db
      .from("agent_events")
      .select("id")
      .eq("agent_id", agent.id)
      .eq("kind", "skipped")
      .eq("message", message)
      .gte("created_at", since)
      .limit(1);
    if (!already || already.length === 0) await logEvent(db, agent.id, "skipped", message);
  }
  return created;
}

// A person clicking "Send delivered notice" on a Delivered load's tile: emails each customer on the load
// the delivered notice with the POD attached, right now. The click is the approval, so it isn't held as a
// draft and works whether or not the Customer ETA agent is switched on; it can be sent again (a resend).
export async function sendDeliveredNotice(
  db: SupabaseClient,
  loadId: string,
): Promise<{ sentTo: string[] } | { error: string }> {
  if (!graphConfigured()) return { error: "Outlook isn't connected yet, so HOPS can't send email." };
  const { data: agent } = await db.from("agents").select("*").eq("key", "customer_eta").maybeSingle<Agent>();
  if (!agent) return { error: "The Customer ETA agent isn't set up yet (HOPS Agents)." };

  const { data: load, error } = await db.from("loads").select("*, load_stops(*)").eq("id", loadId).maybeSingle();
  if (error) return { error: error.message };
  if (!load) return { error: "Load not found." };
  if (load.status !== "complete") return { error: "Only a Delivered load can have a delivered notice sent." };

  const { data: docRows, error: docError } = await db
    .from("load_documents")
    .select("id, stop_id, file_name, storage_path, content_type, review_status, created_at")
    .eq("load_id", loadId)
    .eq("kind", "pod");
  if (docError) return { error: docError.message };
  type NoticeDoc = { id: string; stop_id: string | null; file_name: string; storage_path: string; content_type: string | null; review_status: string | null; created_at: string };
  const docs = ((docRows ?? []) as NoticeDoc[]).filter((d) => d.review_status !== "rejected");
  if (docs.length === 0) return { error: "This load has no POD yet - attach one first." };

  const { data: customerRows } = await db.from("customers").select("name_key, to_emails, cc_emails, hbw_customer_emails");
  const emailsByKey = emailsMap(customerRows as CustomerEmailRow[] | null);

  type Group = { name: string; stops: DeliveredStopInfo[]; docs: Map<string, NoticeDoc> };
  const groups = new Map<string, Group>();
  let heldNoTie = false;
  for (const stop of [...((load as Load).load_stops ?? [])].sort((a, b) => a.position - b.position)) {
    const key = recipientKey(stop, emailsByKey);
    if (!key) continue;
    const { files, held } = podFilesForStop((load as Load).load_stops ?? [], stop, docs);
    if (held) heldNoTie = true;
    if (files.length === 0) continue;
    const group: Group = groups.get(key) ?? { name: recipientName(stop, key), stops: [], docs: new Map() };
    group.stops.push(stop);
    for (const d of files) group.docs.set(d.id, d);
    groups.set(key, group);
  }
  if (groups.size === 0) {
    return { error: heldNoTie ? "This load has several customers and its POD isn't tied to a drop yet - open Edit load > Proof of Delivery and pick the drop each POD belongs to." : "No customer on this load has a POD attached to their drop." };
  }

  const noEmail = [...groups]
    .filter(([key]) => splitEmails(emailsByKey.get(key)?.to_emails as string | null | undefined).length === 0)
    .map(([, g]) => g.name);
  if (noEmail.length > 0) return { error: `No email address on file for ${noEmail.join(", ")}. Add them under HOPS Agents > Customer emails.` };

  const sentTo: string[] = [];
  for (const [key, group] of groups) {
    const row = emailsByKey.get(key);
    const to = splitEmails(row?.to_emails as string | null | undefined);
    const cc = splitEmails(row?.cc_emails as string | null | undefined);
    const podFiles = [...group.docs.values()];
    const email = customerDeliveredEmail(
      group.stops.map((s) => deliveredBlock(s, podFiles[0].created_at)),
      podFiles.length,
    );
    const thread = await createThread(db, agent, {
      tag: newTag(),
      recordIds: [loadId],
      to,
      cc,
      attachments: podFiles.map((d) => ({ name: d.file_name, path: d.storage_path, contentType: d.content_type ?? "application/octet-stream" })),
      ...email,
    });
    await sendThread(db, thread.id);
    const { data: after } = await db.from("agent_threads").select("status, error").eq("id", thread.id).single();
    if (after?.status !== "sent") return { error: after?.error ?? "The email could not be sent." };
    await db.from("load_stops").update({ delivered_email_at: new Date().toISOString() }).in("id", group.stops.map((s) => s.id));
    sentTo.push(...to);
  }
  return { sentTo };
}

// A person clicking "Update customer" on an On the Road load: the customer(s) on it get the carrier's latest ETA,
// the same email the Customer ETA agent sends. The person first sees each email (draftCustomerEtaUpdate), can edit
// it, and clicking Send (sendCustomerEtaUpdate) is the approval - it goes straight out, no agent draft to approve.
export interface CustomerEtaDraft {
  customer: string;
  to: string[];
  cc: string[];
  subject: string;
  body: string;
}

export async function draftCustomerEtaUpdate(db: SupabaseClient, loadId: string): Promise<{ drafts: CustomerEtaDraft[] } | { error: string }> {
  const { data: load, error } = await db.from("loads").select("*, load_stops(*)").eq("id", loadId).maybeSingle();
  if (error) return { error: error.message };
  if (!load) return { error: "Load not found." };
  if (load.status !== "on_the_road") return { error: "Only loads that are On the Road can be sent a customer update." };
  if (!((load as Load).eta_note ?? "").trim()) return { error: "There is no carrier ETA on this load yet - ask the truck for an update first." };

  const { data: customerRows, error: customerError } = await db.from("customers").select("name, name_key, to_emails, cc_emails, hbw_customer_emails");
  if (customerError) return { error: "Customers aren't set up yet (run migration 214)." };
  const emailsByKey = emailsMap(customerRows as CustomerEmailRow[] | null);

  const groups = new Map<string, { name: string; stops: NonNullable<Load["load_stops"]> }>();
  for (const stop of [...((load as Load).load_stops ?? [])].sort((a, b) => a.position - b.position)) {
    const key = recipientKey(stop, emailsByKey);
    if (!key) continue;
    const group = groups.get(key) ?? { name: recipientName(stop, key), stops: [] };
    group.stops.push(stop);
    groups.set(key, group);
  }
  if (groups.size === 0) return { error: "This load has no customer on it." };
  const noEmail = [...groups].filter(([key]) => splitEmails(emailsByKey.get(key)?.to_emails as string | null | undefined).length === 0).map(([, g]) => g.name);
  if (noEmail.length > 0) return { error: `No ETA email address on file for ${noEmail.join(", ")}. Add it under Database > Customers.` };

  const drafts: CustomerEtaDraft[] = [];
  for (const [key, group] of groups) {
    const row = emailsByKey.get(key);
    const email = customerEtaEmail(group.stops.map((s) => customerStopBlock(load as Load, s)));
    drafts.push({
      customer: group.name,
      to: splitEmails(row?.to_emails as string | null | undefined),
      cc: splitEmails(row?.cc_emails as string | null | undefined),
      ...email,
    });
  }
  return { drafts };
}

export async function sendCustomerEtaUpdate(
  db: SupabaseClient,
  loadId: string,
  drafts: CustomerEtaDraft[],
): Promise<{ sentTo: string[] } | { error: string }> {
  if (!graphConfigured()) return { error: "Outlook isn't connected yet, so HOPS can't send email." };
  const { data: agent } = await db.from("agents").select("*").eq("key", "customer_eta").maybeSingle<Agent>();
  if (!agent) return { error: "The Customer ETA agent isn't set up yet (HOPS Agents)." };
  if (drafts.length === 0) return { error: "Nothing to send." };

  const sentTo: string[] = [];
  for (const d of drafts) {
    const to = d.to.map((x) => x.trim()).filter(Boolean);
    if (to.length === 0) return { error: `${d.customer}: add an email address to send to.` };
    if (!d.subject.trim() || !d.body.trim()) return { error: `${d.customer}: the subject and message can't be empty.` };
    const thread = await createThread(db, agent, { tag: newTag(), recordIds: [loadId], to, cc: d.cc.map((x) => x.trim()).filter(Boolean), subject: d.subject.trim(), body: d.body });
    await sendThread(db, thread.id);
    const { data: after } = await db.from("agent_threads").select("status, error").eq("id", thread.id).single();
    if (after?.status !== "sent") return { error: after?.error ?? "The email could not be sent." };
    sentTo.push(...to);
  }
  return { sentTo };
}

// A person clicking "Request update" on an On the Road load in Order Check / the List: sends the
// carrier the same ETA email the Load ETA agent sends (same tag, so the reply is read back and
// applied the same way), for that one load, right now. The click is the approval, so it is not
// held as a draft - but the overnight window still applies, and a load asked in the last 20
// minutes is not asked again.
export async function requestLoadUpdate(
  db: SupabaseClient,
  loadId: string,
): Promise<{ sentTo: string[]; carrier: string } | { error: string }> {
  if (!graphConfigured()) return { error: "Outlook isn't connected yet, so HOPS can't send email." };

  const { data: agent } = await db.from("agents").select("*").eq("key", "load_eta").maybeSingle<Agent>();
  if (!agent) return { error: "The Load ETA agent isn't set up yet (HOPS Agents)." };

  const { data: load, error } = await db
    .from("loads")
    .select("*, brokers(*), load_stops(*)")
    .eq("id", loadId)
    .maybeSingle();
  if (error) return { error: error.message };
  if (!load) return { error: "Load not found." };
  if (load.status !== "on_the_road") return { error: "Only loads that are On the Road can be asked for an update." };
  const onSiteStop = ((load as Load).load_stops ?? []).find((s) => s.on_site_at && !s.delivered_at);
  if (onSiteStop && !(load as Load).pod_pending) return { error: `The truck is on site${onSiteStop.client_name ? ` at ${onSiteStop.client_name}` : ""} - update requests are paused until it's delivered. Clear "On site" on the load first if that isn't right.` };

  type CarrierLoad = Load & { brokers: (Load["brokers"] & { followup_email?: string | null }) | null };
  const carrierLoad = load as CarrierLoad;
  const carrier = carrierLoad.brokers;
  const carrierName = carrier?.name ?? "the carrier";
  const to = splitEmails(carrier?.followup_email);
  if (to.length === 0) return { error: `No follow-up email on file for ${carrierName}. Add one under HOPS Agents > Carrier Emails.` };

  const threads = await recentThreads(db, agent.id);
  const recent = threads.find(
    (t) => t.status !== "draft" && t.status !== "discarded" && t.record_ids.includes(loadId) && t.sent_at && Date.now() - new Date(t.sent_at).getTime() < 20 * 60_000,
  );
  if (recent) {
    const minutes = Math.max(1, Math.round((Date.now() - new Date(recent.sent_at!).getTime()) / 60_000));
    return { error: `${carrierName} was already asked about this load ${minutes} minute${minutes === 1 ? "" : "s"} ago.` };
  }

  const tag = newTag();
  const email = carrierUpdateEmail(carrier?.name ?? "team", [carrierLoad], tag, readsReplies(agent));
  const thread = await createThread(db, agent, { tag, recordIds: [loadId], to, cc: carrierCc(to), ...email });
  await sendThread(db, thread.id);

  const { data: after } = await db.from("agent_threads").select("status, error").eq("id", thread.id).single();
  if (after?.status !== "sent") return { error: after?.error ?? "The email could not be sent." };
  return { sentTo: to, carrier: carrierName };
}

// The Buyers List, numbered, to the buyers. One email per send slot.
function buyersListEmail(
  items: BuyersListItem[],
  tag: string,
  readReplies: boolean,
): { subject: string; body: string } {
  const lines = [
    "Here is the current Buyers List - these are the lines we still need to buy.",
    "",
    ...items.map((item, i) => {
      const what = [item.comm, item.variety, item.pstyle, item.size, item.label].filter(Boolean).join(" - ");
      const extra = [
        `need ${item.qty_needed.toLocaleString()}`,
        item.whse && `whse ${item.whse}`,
        item.notes && `notes: ${item.notes.replace(/\s+/g, " ").slice(0, 120)}`,
      ]
        .filter(Boolean)
        .join(" | ");
      return `${i + 1}) ${what}  (${extra})`;
    }),
    "",
    readReplies
      ? 'Please reply with an update on each line by number, e.g. "1 - quote pending from Rio Farms, call Thurs. 2 - purchased. 3 - bought half, still need 200." HOPS reads your reply: your update goes into that line\'s notes, and a line you say is purchased is taken off the list.'
      : "Please reply with an update on each line by number.",
    "",
    "- HOPS Agent",
  ];
  return {
    subject: `Buyers List update - ${items.length} line${items.length === 1 ? "" : "s"} [${tag}]`,
    body: lines.join("\n"),
  };
}

async function runBuyersList(db: SupabaseClient, agent: Agent, force: boolean): Promise<number> {
  const slot = force ? null : currentSlot(new Date(), agent.config);
  if (!force && !slot) return 0;

  const { data: items, error } = await db.from("buyers_list_items").select("*").order("position", { ascending: true });
  if (error) throw new Error(error.message);
  if (!items || items.length === 0) return 0;

  const to = await operationsRecipients(db, agent);
  if (to.length === 0) {
    await logEvent(db, agent.id, "skipped", "No recipients set for the Buyers List agent.");
    return 0;
  }

  const threads = await recentThreads(db, agent.id);
  if (slot && threads.some((t) => new Date(t.created_at) >= slot)) return 0; // already this slot
  const draft = threads.find((t) => t.status === "draft");
  if (draft) {
    if (force) return 0;
    await db.from("agent_threads").update({ status: "discarded" }).eq("id", draft.id);
    await logEvent(db, agent.id, "discarded", `Replaced unsent draft "${draft.subject}" with the new slot's email`, draft.id);
  }
  for (const t of threads) {
    if (t.status === "sent") await db.from("agent_threads").update({ status: "no_reply" }).eq("id", t.id);
  }

  const tag = newTag();
  const email = buyersListEmail(items as BuyersListItem[], tag, readsReplies(agent));
  const thread = await createThread(db, agent, { tag, recordIds: (items as BuyersListItem[]).map((i) => i.id), to, ...email });
  if (agent.mode === "auto") await sendThread(db, thread.id);
  else await draftCreated(db, agent, thread);
  return 1;
}

// The pending orders (Warehouse > Orders), numbered, to the operations team.
// Greyed-out (shipped) orders and orders moved to a later day are left out.
function ordersEmail(
  orders: PendingOrder[],
  tag: string,
  readReplies: boolean,
  labelNames: Map<string, string>,
): { subject: string; body: string } {
  const lines: string[] = ["Here are the orders still pending. Please send an update on each one.", ""];
  let n = 0;
  let lastDate: string | null | undefined;
  for (const o of orders) {
    if (o.ship_date !== lastDate) {
      lastDate = o.ship_date;
      lines.push(`Ship date ${shortDay(o.ship_date)}`);
    }
    n++;
    const who = [o.customer_code, o.customer_name && o.customer_name !== o.customer_code ? o.customer_name : ""].filter(Boolean).join(" - ");
    const label = o.legend_id ? labelNames.get(o.legend_id) : undefined;
    const extra = [
      label && `[${label}]`,
      o.status,
      `${qty(o.ordered)} ordered`,
      o.terms && o.terms,
      o.freight && `freight: ${o.freight}`,
      o.notes && `notes: ${o.notes.replace(/\s+/g, " ").slice(0, 120)}`,
    ]
      .filter(Boolean)
      .join(" | ");
    lines.push(`${n}) Order ${o.order_no} - ${who}  (${extra})`);
  }
  lines.push(
    "",
    readReplies
      ? 'Please reply with an update on each order by its number, e.g. "1 - loading at 3pm, truck 118. 2 - shipped. 3 - moving to tomorrow, waiting on product." HOPS reads your reply: your update goes into that order\'s notes, an order you say has shipped is greyed out, and one moving to tomorrow goes to the tomorrow list.'
      : "Please reply with an update on each order by its number.",
    "",
    "- HOPS Agent",
  );
  return {
    subject: `Orders update - ${n} pending order${n === 1 ? "" : "s"} [${tag}]`,
    body: lines.join("\n"),
  };
}

async function runOrdersPending(db: SupabaseClient, agent: Agent, force: boolean, notes: string[]): Promise<number> {
  const slot = force ? null : currentSlot(new Date(), agent.config);
  if (!force && !slot) return 0;

  const today = todayISO();
  const { data, error } = await db
    .from("pending_orders")
    .select("*")
    .order("ship_date", { ascending: true })
    .order("order_no", { ascending: true });
  if (error) throw new Error(error.message);
  // Only the Orders-legend labels ticked on the agent's card (unset = every order).
  const { data: legendRows } = await db.from("order_legend").select("id, name");
  const labelNames = new Map((legendRows ?? []).map((l) => [l.id as string, l.name as string]));
  const wanted = agent.config.order_labels ? new Set(agent.config.order_labels) : null;
  const all = (data ?? []) as PendingOrder[];
  const live = all.filter((o) => !o.greyed && !(o.moved_to && o.moved_to > today));
  const orders = live.filter((o) => !wanted || wanted.has(o.legend_id && labelNames.has(o.legend_id) ? o.legend_id : "none"));
  // Said out loud on a manual "Run now", so it's clear why nothing was made.
  const skip = async (why: string) => {
    if (!force) return;
    notes.push(why);
    await logEvent(db, agent.id, "skipped", why);
  };
  if (orders.length === 0) {
    await skip(
      all.length === 0
        ? "There are no orders on the Orders page - upload the report first."
        : `No orders to send: ${all.length} on the page, ${all.length - live.length} greyed out or moved to tomorrow, ${live.length - orders.length} left out by the label tick boxes.`,
    );
    return 0;
  }

  const to = await operationsRecipients(db, agent);
  if (to.length === 0) {
    await logEvent(db, agent.id, "skipped", "No recipients set for the Orders agent.");
    if (force) notes.push("No recipients - tick a role or person under Send to.");
    return 0;
  }

  const threads = await recentThreads(db, agent.id);
  if (slot && threads.some((t) => new Date(t.created_at) >= slot)) return 0; // already this slot
  const draft = threads.find((t) => t.status === "draft");
  if (draft) {
    if (force) {
      await skip(`An email is already waiting for approval ("${draft.subject}") - approve or discard it first.`);
      return 0;
    }
    await db.from("agent_threads").update({ status: "discarded" }).eq("id", draft.id);
    await logEvent(db, agent.id, "discarded", `Replaced unsent draft "${draft.subject}" with the new slot's email`, draft.id);
  }
  for (const t of threads) {
    if (t.status === "sent") await db.from("agent_threads").update({ status: "no_reply" }).eq("id", t.id);
  }

  const tag = newTag();
  const email = ordersEmail(orders, tag, readsReplies(agent), labelNames);
  const thread = await createThread(db, agent, { tag, recordIds: orders.map((o) => o.id), to, ...email });
  if (agent.mode === "auto") await sendThread(db, thread.id);
  else await draftCreated(db, agent, thread);
  return 1;
}

// ---------------------------------------------------------------------------
// Approve by email. A draft waiting for approval is also emailed to the
// owner; replying APPROVE sends it, SKIP throws it away (see
// handleApprovalReply). The Agents page keeps working as the fallback.

async function draftCreated(db: SupabaseClient, agent: Agent, thread: AgentThread): Promise<void> {
  await logEvent(db, agent.id, "draft", `Drafted "${thread.subject}" - waiting for approval`, thread.id);
  if (!graphConfigured()) return;
  try {
    await sendEmail({
      to: [SUPREME_EMAIL],
      // Carries the draft's [HOPS-XXXXXX] tag, which is how the reply is matched back to it.
      subject: `Approve? ${thread.subject}`,
      body: [
        "This email is ready to go out. Nothing is sent until you reply.",
        "",
        "Reply APPROVE to send it as written, or SKIP to throw it away.",
        "",
        `To: ${thread.to_emails.join(", ")}`,
        `Subject: ${thread.subject}`,
        "----------------------------------------",
        thread.body,
      ].join("\n"),
    });
  } catch (err) {
    await logEvent(db, agent.id, "error", `Couldn't email the approval request: ${err instanceof Error ? err.message : String(err)}`, thread.id);
  }
}

async function operationsRecipients(db: SupabaseClient, agent: Agent): Promise<string[]> {
  const emails = new Set((agent.config.recipients ?? []).map((e) => e.trim()).filter((e) => e.includes("@")));
  const roles = agent.config.recipient_roles ?? [];
  if (roles.length > 0) {
    const { data } = await db.from("profiles").select("email").in("role", roles);
    for (const p of data ?? []) {
      const email = ((p.email as string | null) ?? "").trim();
      if (email.includes("@")) emails.add(email);
    }
  }
  if (emails.size > 0) return [...emails];
  // Nobody chosen: every Operations login.
  const { data } = await db.from("profiles").select("email").eq("role", "operations");
  return (data ?? []).map((p) => (p.email as string | null) ?? "").filter((e) => e.includes("@"));
}

export async function runAgents(
  db: SupabaseClient,
  opts: { agentId?: string; ignoreHours?: boolean } = {},
): Promise<{ created: number; skipped: string[] }> {
  let query = db.from("agents").select("*");
  query = opts.agentId ? query.eq("id", opts.agentId) : query.eq("enabled", true);
  const { data: agents, error } = await query;
  if (error) throw new Error(error.message);

  let created = 0;
  const skipped: string[] = [];
  const notes: string[] = [];
  startBatchPass();
  for (const agent of (agents ?? []) as Agent[]) {
    if (agent.key !== "load_eta" && agent.key !== "customer_eta" && agent.key !== "buyers_list" && agent.key !== "orders_pending" && agent.key !== "delivered_sheets" && agent.key !== "fob_campaign" && agent.key !== "carrier_rates" && agent.key !== "statement_requests" && agent.key !== "pod_requests" && agent.key !== "freight_statements" && !opts.ignoreHours && !withinActiveHours(agent)) {
      skipped.push(`${agent.name}: outside ${agent.active_start_hour}:00-${agent.active_end_hour}:00`);
      continue;
    }
    try {
      if (agent.key === "load_eta") created += await runLoadEta(db, agent, opts.ignoreHours === true);
      else if (agent.key === "customer_eta") {
        created += await runCustomerEta(db, agent, opts.ignoreHours === true, notes);
        created += await runCustomerDelivered(db, agent, { notes });
      }
      else if (agent.key === "buyers_list") created += await runBuyersList(db, agent, opts.ignoreHours === true);
      else if (agent.key === "orders_pending") created += await runOrdersPending(db, agent, opts.ignoreHours === true, notes);
      else if (agent.key === "freight_statements") {
        created += await runFreightStatements(db, agent, {
          force: opts.ignoreHours === true,
          deps: { log: (agentId, kind, message) => logEvent(db, agentId, kind, message), notify: (title, body) => notifyOwner(db, title, body) },
          notes,
        });
      } else if (agent.key === "carrier_rates") {
        created += await runCarrierRates(db, agent, {
          force: opts.ignoreHours === true,
          log: (kind, message) => logEvent(db, agent.id, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
          notes,
        });
      } else if (agent.key === "pod_requests") {
        created += await runPodRequests(db, agent, {
          force: opts.ignoreHours === true,
          log: (kind, message) => logEvent(db, agent.id, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
          notes,
        });
      } else if (agent.key === "statement_requests") {
        created += await runStatementRequests(db, agent, {
          force: opts.ignoreHours === true,
          log: (kind, message) => logEvent(db, agent.id, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
          notes,
        });
      } else if (agent.key === "fob_campaign") {
        created += await runFobCampaign(db, agent, {
          force: opts.ignoreHours === true,
          log: (kind, message) => logEvent(db, agent.id, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
          notes,
        });
      } else if (agent.key === "delivered_sheets") {
        created += await runDeliveredSheets(db, agent, {
          force: opts.ignoreHours === true,
          log: (kind, message) => logEvent(db, agent.id, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
          notes,
        });
      }
      await db.from("agents").update({ last_run_at: new Date().toISOString() }).eq("id", agent.id);
    } catch (err) {
      const failure = `Run failed: ${err instanceof Error ? err.message : String(err)}`;
      await logEvent(db, agent.id, "error", failure);
      if (opts.ignoreHours) notes.push(failure);
    }
  }

  endBatchPass();

  if (created > 0 && (agents ?? []).some((a) => (a as Agent).mode === "approve")) {
    await notifyOwner(db, "HOPS Agents", `${created} follow-up email${created === 1 ? "" : "s"} ready to review.`);
  }
  return { created, skipped: [...skipped, ...notes] };
}

// ---------------------------------------------------------------------------
// Incoming

const TAG_RE = /\[(HOPS-[0-9A-F]{6})\]/i;

function safeFileName(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "file";
}

async function storeAttachments(db: SupabaseClient, messageId: string, thread: AgentThread, replyText: string): Promise<ReplyAttachment[]> {
  const files = await listAttachments(messageId);
  if (files.length === 0) return [];

  const { data: loads } = await db.from("loads").select("*, load_stops(*)").in("id", thread.record_ids);
  const byId = new Map(((loads ?? []) as Load[]).map((l) => [l.id, l]));
  const numbered = thread.record_ids.map((id, i) => {
    const load = byId.get(id);
    return {
      number: i + 1,
      description: load ? [loadHeadline(load), ...stopLines(load).map((l, n, all) => (all.length > 1 ? `Drop ${n + 1}: ${l}` : l))].join(" | ") : "unknown load",
    };
  });

  const out: ReplyAttachment[] = [];
  for (const file of files) {
    const base = {
      file_name: file.fileName,
      storage_path: `email/${thread.id}/${crypto.randomUUID()}-${safeFileName(file.fileName)}`,
      content_type: file.contentType,
      size_bytes: file.data.length,
    };
    const { error: uploadError } = await db.storage
      .from("load-documents")
      .upload(base.storage_path, file.data, { contentType: file.contentType });
    if (uploadError) {
      out.push({ ...base, storage_path: "", is_pod: false, load_number: null, load_id: null, confident: false, note: `Could not save the file: ${uploadError.message}` });
      continue;
    }

    if (!claudeConfigured()) {
      out.push({ ...base, is_pod: false, load_number: null, load_id: null, confident: false, note: "Claude isn't set up - check this file by hand." });
      continue;
    }
    try {
      const verdict = await verifyPod({ data: file.data, contentType: file.contentType, loads: numbered, replyText });
      const loadId = verdict.load_number ? (thread.record_ids[verdict.load_number - 1] ?? null) : null;
      const matchedStops = loadId ? [...(byId.get(loadId)?.load_stops ?? [])].sort((a, b) => a.position - b.position) : [];
      const stopId = matchedStops.length > 1 && verdict.drop_number ? (matchedStops[verdict.drop_number - 1]?.id ?? null) : null;
      out.push({
        ...base,
        is_pod: verdict.is_pod,
        load_number: loadId ? verdict.load_number : null,
        load_id: loadId,
        stop_id: stopId,
        // A file that isn't a POD needs no review; one that is must be matched.
        confident: verdict.is_pod ? verdict.confident && loadId !== null : true,
        note: verdict.note,
      });
    } catch (err) {
      out.push({
        ...base,
        is_pod: false,
        load_number: null,
        load_id: null,
        confident: false,
        note: `Could not read this file: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
  return out;
}

// A POD proves delivery even when the email text never says "delivered" (or
// has no text at all), so every matched POD gets an update of its own.
function withPodUpdates(proposed: ProposedLoadUpdate[], attachments: ReplyAttachment[]): ProposedLoadUpdate[] {
  const out = proposed.map((u) => ({ ...u }));
  for (const a of attachments) {
    if (!a.is_pod || !a.load_id || !a.load_number) continue;
    const existing = out.find((u) => u.load_id === a.load_id);
    if (existing) {
      existing.delivered = true;
    } else {
      out.push({
        load_id: a.load_id,
        load_number: a.load_number,
        eta_note: null,
        append_note: null,
        ready_to_load: null,
        new_status: null,
        delivered: true,
        confident: a.confident,
      });
    }
  }
  return out;
}

export async function pollInbox(
  db: SupabaseClient,
  // Reports what it is doing for the live status card (see status.ts).
  onStep?: (text: string) => Promise<void>,
): Promise<{ processed: number; seen: number; left: number }> {
  if (!graphConfigured()) return { processed: 0, seen: 0, left: 0 };
  const started = Date.now();
  const step = async (text: string) => {
    await onStep?.(text).catch(() => {});
  };

  await step("Checking the HOP@ inbox");
  const { data: state } = await db.from("agent_state").select("value").eq("key", "inbox_cursor").maybeSingle();
  const since = (state?.value as string | null) ?? new Date(Date.now() - 24 * 3_600_000).toISOString();
  const mailbox = agentMailbox().toLowerCase();

  const messages = await listInboxSince(since, 25);
  let cursor = since;
  let processed = 0;
  // New emails looked at this pass, and the ones nothing recognised (left unread for a person).
  let seen = 0;
  let left = 0;

  for (const msg of messages) {
    if (processed >= MAX_REPLIES_PER_POLL || Date.now() - started > 40_000) break;
    cursor = msg.receivedAt;
    if (msg.fromEmail === mailbox) continue;
    // The newest email is re-read every pass (the cursor is "at or after"), so only a later one counts as new.
    const isNew = msg.receivedAt > since;
    if (isNew) seen++;
    await step(`Reading email from ${msg.fromEmail}: ${msg.subject}`.slice(0, 160));

    // The morning Availability pricing email: applied to today's FOB Pharr sheet, not an agent reply.
    if (isAvailabilityEmail(msg)) {
      const handled = await importFobEmail(db, msg).catch(async (err) => {
        await logEvent(db, null, "error", `Availability email could not be read: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      });
      if (handled) {
        processed++;
        await logEvent(db, null, "info", `Availability email from ${msg.fromEmail} read for FOB Pharr (see the banner on FOB Pharr)`);
        await markRead(msg.id).catch(() => {});
      }
      continue;
    }

    const { data: existing } = await db.from("agent_replies").select("id").eq("graph_message_id", msg.id).maybeSingle();
    if (existing) continue;

    let { data: thread } = await db
      .from("agent_threads")
      .select("*")
      .eq("conversation_id", msg.conversationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<AgentThread>();
    if (!thread) {
      const tag = msg.subject.match(TAG_RE)?.[1]?.toUpperCase();
      if (tag) ({ data: thread } = await db.from("agent_threads").select("*").eq("tag", tag).maybeSingle<AgentThread>());
    }
    if (!thread) {
      // An out-of-office reply to a price sheet that reached this mailbox: note the day they're back (the sheets skip them until then).
      if (
        await handleAwayEmail(db, msg, "HOP@ mailbox", (kind, message) => logEvent(db, null, kind, message)).catch(() => false)
      ) {
        processed++;
        await markRead(msg.id).catch(() => {});
        continue;
      }
      // A carrier's freight statement (PDF, Excel, CSV or a table in the email) sent in by a HOPS user: added to that
      // carrier's invoice list on Accounting > Logistics Invoicing.
      if (
        await handleStatementEmail(db, msg, {
          log: (agentId, kind, message) => logEvent(db, agentId, kind, message),
          notify: (title, body) => notifyOwner(db, title, body),
        }).catch(async (err) => {
          await logEvent(db, null, "error", `Statement email could not be read: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        })
      ) {
        processed++;
        continue;
      }
      // A repack request / the warehouse's price / the confirmation, with HOP@ copied: entered on Warehouse > Repacks.
      if (
        await handleRepackEmail(db, msg, {
          log: (agentId, kind, message) => logEvent(db, agentId, kind, message),
          notify: (title, body) => notifyOwner(db, title, body, "/warehouse/repacks"),
        }).catch(async (err) => {
          await logEvent(db, null, "error", `Repack email could not be read: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        })
      ) {
        processed++;
        continue;
      }
      // A third-party inspector's LotPath report (PDF) forwarded by a HOPS user: added to QC > Inspections with its photos.
      if (
        await handleQcInspectionEmail(db, msg, {
          log: (kind, message) => logEvent(db, null, kind, message),
          notify: (title, body) => notifyOwner(db, title, body, "/qc/inspections"),
        }).catch(async (err) => {
          await logEvent(db, null, "error", `LotPath report email could not be read: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        })
      ) {
        processed++;
        continue;
      }
      // The warehouse's morning Inventory Report (.xlsx): loaded into Warehouse > Cold Inventory.
      if (msg.hasAttachments) {
        try {
          const named = /inventory/i.test(msg.subject) ? undefined : /inventory/i;
          if (await importColdInventoryEmail(db, msg, () => listXlsxAttachments(msg.id, named))) {
            processed++;
            await logEvent(db, null, "info", `Inventory Report from ${msg.fromEmail} read for Cold Inventory (see the banner on Cold Inventory)`);
            await markRead(msg.id).catch(() => {});
          }
        } catch (err) {
          await logEvent(db, null, "error", `Inventory email could not be read: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      // Not a reply to an agent email - left unread for a person. Said out loud once, so it's clear HOPS did see it.
      if (isNew) {
        left++;
        await logEvent(db, null, "inbox", `Email from ${msg.fromEmail} "${msg.subject}" - not a reply to a HOPS email or a statement/report HOPS reads, so it was left in the mailbox for a person`);
      }
      continue;
    }

    // The owner answering an "Approve?" email - never a carrier/buyer reply.
    if (msg.fromEmail === SUPREME_EMAIL.toLowerCase() && /approve\?/i.test(msg.subject)) {
      // Each poll re-reads the newest message (the cursor is "at or after"),
      // and approval replies leave no agent_replies row to dedupe on, so
      // remember them here - otherwise the owner is answered every 15 minutes.
      const handledKey = `approval:${msg.id}`;
      const { data: handled } = await db.from("agent_state").select("key").eq("key", handledKey).maybeSingle();
      if (handled) continue;
      processed++;
      await db.from("agent_state").upsert({ key: handledKey, value: msg.receivedAt, updated_at: new Date().toISOString() });
      await handleApprovalReply(db, thread, msg).catch(async (err) => {
        await logEvent(db, thread!.agent_id, "error", `Approval reply failed: ${err instanceof Error ? err.message : String(err)}`, thread!.id);
      });
      await markRead(msg.id).catch(() => {});
      continue;
    }

    const { data: agent } = await db.from("agents").select("*").eq("id", thread.agent_id).single<Agent>();
    // Notify-only agent - the reply stays unread in the mailbox for a person.
    if (agent && !readsReplies(agent)) {
      // Still note who answered and when (no message text kept) so the
      // Activity Log can show who responded to each email.
      await db.from("agent_replies").insert({
        thread_id: thread.id,
        graph_message_id: msg.id,
        from_email: msg.fromEmail,
        received_at: msg.receivedAt,
        proposed: [],
        status: "no_update",
      });
      await db.from("agent_threads").update({ last_reply_at: msg.receivedAt }).eq("id", thread.id);
      // A customer answering an ETA email can matter (a changed appointment, a problem) - tell the owner.
      if (agent.key === "customer_eta") {
        await logEvent(db, agent.id, "reply", `Customer replied to "${thread.subject}" (${msg.fromEmail}) - read it in the HOP@ mailbox`, thread.id);
        await notifyOwner(db, "HOPS Agents", `A customer replied to an ETA email: ${msg.subject}`);
      }
      continue;
    }
    processed++;

    if (agent?.key === "orders_pending") {
      await handleOrdersReply(db, agent, thread, msg);
      continue;
    }

    if (agent?.key === "buyers_list") {
      await handleBuyersReply(db, agent, thread, msg);
      continue;
    }

    let summary: string | null = null;
    let proposed: ProposedLoadUpdate[] = [];
    let parseError: string | null = null;
    if (!claudeConfigured()) {
      parseError = "Claude isn't set up (ANTHROPIC_API_KEY) - read and apply this one by hand.";
    } else {
      try {
        await step(`Reading ${msg.fromEmail}'s reply to "${thread.subject}"`.slice(0, 160));
        const result = await parseReply({
          agentKey: agent?.key ?? "",
          originalBody: thread.body,
          replyText: msg.text,
          loadCount: thread.record_ids.length,
          receivedAt: msg.receivedAt,
        });
        summary = result.summary;
        proposed = result.updates.map((u) => {
          const loadId = thread!.record_ids[u.load_number - 1] ?? "";
          return { ...u, load_id: loadId, confident: u.confident && loadId !== "" };
        });
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err);
      }
    }

    // Carrier files (the signed POD): stored on the load, each one read by
    // Claude to see whether it really is a POD and which load it belongs to.
    let attachments: ReplyAttachment[] = [];
    // Always looked for on a carrier reply, not only when the mailbox says it has attachments: a photo pasted into
    // the body of the reply doesn't set that flag (listAttachments keeps the ones big enough to be a scan).
    if (agent?.key === "load_eta") {
      try {
        await step(`Looking for a POD file with ${msg.fromEmail}'s reply`);
        attachments = await storeAttachments(db, msg.id, thread, msg.text);
        proposed = withPodUpdates(proposed, attachments);
        // Said out loud, so it's clear what HOPS found and decided about each file.
        await logEvent(
          db,
          thread.agent_id,
          "inbox",
          attachments.length === 0
            ? `No POD file found with ${msg.fromEmail}'s reply to "${thread.subject}"`
            : `Files with ${msg.fromEmail}'s reply: ${attachments
                .map((a) => `${a.file_name} - ${a.is_pod ? `POD${a.load_number ? ` for load #${a.load_number}` : " (couldn't tell which load)"}` : "not a POD"}${a.note ? ` (${a.note})` : ""}`)
                .join("; ")}`.slice(0, 600),
          thread.id,
        );
      } catch (err) {
        parseError = parseError ?? `Could not read the attachments: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    // A file came with the carrier's reply but none of it was accepted as a signed POD, and the text itself has no
    // load update: don't file it away as "no update" - put it in Review with the file open, so a person can tick
    // "This is the signed POD" if it is one.
    if (agent?.key === "load_eta" && !parseError && proposed.length === 0 && attachments.length > 0 && !attachments.some((a) => a.is_pod)) {
      const why = attachments.map((a) => a.note).filter(Boolean).join(" / ");
      summary = `${summary ? summary + " - " : ""}Sent a file that wasn't accepted as a POD${why ? ` (${why})` : ""} - open it below and tick "This is the signed POD" if it is.`;
    }

    const { data: reply, error: insertError } = await db
      .from("agent_replies")
      .insert({
        thread_id: thread.id,
        graph_message_id: msg.id,
        from_email: msg.fromEmail,
        received_at: msg.receivedAt,
        body_text: msg.text,
        summary,
        proposed,
        attachments,
        error: parseError,
        status: !parseError && proposed.length === 0 && !(agent?.key === "load_eta" && attachments.length > 0 && !attachments.some((a) => a.is_pod)) ? "no_update" : "pending_review",
      })
      .select()
      .single<AgentReply>();
    if (insertError || !reply) continue;

    await db.from("agent_threads").update({ status: "replied", last_reply_at: msg.receivedAt }).eq("id", thread.id);
    await markRead(msg.id).catch(() => {});

    const podsOk = attachments.every((a) => !a.is_pod || (a.confident && a.load_id !== null));
    // Carrier ETA replies (Load ETA agent) go straight onto the load whatever the agent's
    // auto-apply setting says - the ETA and notes are low-risk and the point is not to make
    // someone click Apply. A reply Claude was unsure about (or that raises a problem like damage
    // or a claim) is still applied, and the owner is told to take a look. A POD Claude could not
    // match with confidence, or anything Claude could not read, still goes to Review.
    const carrierEta = agent?.key === "load_eta";
    const autoOk =
      !!agent &&
      !parseError &&
      proposed.length > 0 &&
      podsOk &&
      (carrierEta
        ? true
        : appliesRepliesAutomatically(agent) && proposed.every((u) => u.confident && !u.new_status));
    if (autoOk) {
      await applyReply(db, reply.id, proposed, "auto_applied");
      // A file came with the reply but none of it counted as a signed POD - say so instead of leaving
      // the load quietly on Pending POD.
      if (carrierEta && attachments.length > 0 && !attachments.some((a) => a.is_pod)) {
        const why = attachments.map((a) => a.note).filter(Boolean).join(" / ");
        await notifyOwner(db, "HOPS Agents", `${msg.fromEmail} sent a file that wasn't accepted as a POD${why ? ` (${why})` : ""} - check "${msg.subject}" in the HOP@ mailbox`);
      }
      if (carrierEta && proposed.some((u) => !u.confident)) {
        await notifyOwner(db, "HOPS Agents", `Carrier reply applied, but worth a look: ${summary ?? msg.subject}`);
      }
    } else if (reply.status === "pending_review") {
      await logEvent(db, thread.agent_id, "reply", `Reply from ${msg.fromEmail} needs review: ${summary ?? parseError}`, thread.id);
      await notifyOwner(db, "HOPS Agents", `Reply to review: ${summary ?? msg.subject}`);
    } else {
      await logEvent(db, thread.agent_id, "reply", `Reply from ${msg.fromEmail} had no load updates: ${summary ?? ""}`, thread.id);
    }
  }

  if (messages.length > 0) {
    await db.from("agent_state").upsert({ key: "inbox_cursor", value: cursor, updated_at: new Date().toISOString() });
  }
  // Out-of-office replies that landed in the Sales mailbox (read only).
  if (Date.now() - started < 38_000) {
    await step("Checking the Sales mailbox for out-of-office replies");
    await pollSalesAway(db, (kind, message) => logEvent(db, null, kind, message)).catch(() => {});
  }
  // Full-size photos for LotPath reports imported earlier (their PDFs only carry thumbnails) - a few each pass.
  const photoBudget = Math.min(20_000, 42_000 - (Date.now() - started));
  if (photoBudget > 5_000) {
    await step("Fetching full-size LotPath photos");
    await processFullPhotos(db, photoBudget).catch(async (err) => {
      await logEvent(db, null, "error", `Full-size LotPath photos could not be fetched: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
  return { processed, seen, left };
}

// Writes a reply's updates to the loads. A load only goes Complete when a POD
// is attached to it (attachments with is_pod + a load_id - in auto mode only
// ones Claude was confident about, in Review whatever the owner left ticked).
// "Delivered" with no POD raises the Pending POD flag instead and the load
// stays On the Road.
async function tellOwner(subject: string, body: string): Promise<void> {
  // No [HOPS-...] tag in these, so a reply to one is never mistaken for a carrier reply.
  await sendEmail({ to: [SUPREME_EMAIL], subject, body }).catch(() => {});
}

async function handleApprovalReply(db: SupabaseClient, thread: AgentThread, msg: InboxMessage): Promise<void> {
  const plainSubject = thread.subject.replace(TAG_RE, "").trim();
  const answer = msg.text.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 100);
  const approve = /^(approve|approved|yes|y|ok|okay|send|go)\b/.test(answer);
  const skip = /^(skip|no|n|cancel|discard|reject|stop)\b/.test(answer);

  if (thread.status !== "draft" && thread.status !== "failed") {
    await tellOwner(
      `Already handled: ${plainSubject}`,
      `That email is already ${thread.status === "discarded" ? "discarded" : "sent"} - nothing more was done.`,
    );
    return;
  }
  if (!approve && !skip) {
    await tellOwner(
      `Couldn't read your answer: ${plainSubject}`,
      "Reply to the approval email with APPROVE to send it or SKIP to discard it. Nothing was sent.",
    );
    return;
  }

  if (skip) {
    await db.from("agent_threads").update({ status: "discarded" }).eq("id", thread.id);
    await logEvent(db, thread.agent_id, "discarded", `Discarded "${thread.subject}" by email`, thread.id);
    await tellOwner(`Discarded: ${plainSubject}`, "Okay - that email was thrown away and not sent.");
    return;
  }

  await sendThread(db, thread.id);
  const { data: after } = await db.from("agent_threads").select("status, error").eq("id", thread.id).single();
  if (after?.status === "sent") {
    await logEvent(db, thread.agent_id, "approved", `Approved by email: "${thread.subject}"`, thread.id);
    await tellOwner(`Sent: ${plainSubject}`, `Sent to ${thread.to_emails.join(", ")}.`);
  } else {
    await tellOwner(
      `Couldn't send: ${plainSubject}`,
      `It wasn't sent: ${after?.error ?? "unknown error"}\n\nReply APPROVE again to retry.`,
    );
  }
}

// Buyers List replies: Claude proposes a note / new quantity / "purchased"
// per numbered line. Same Approve vs Auto rules as the carrier agent, except
// there is nothing to verify - a confident "purchased" removes the line.
async function handleBuyersReply(db: SupabaseClient, agent: Agent, thread: AgentThread, msg: InboxMessage) {
  let summary: string | null = null;
  let proposed: ProposedBuyerUpdate[] = [];
  let parseError: string | null = null;
  if (!claudeConfigured()) {
    parseError = "Claude isn't set up (ANTHROPIC_API_KEY) - read and apply this one by hand.";
  } else {
    try {
      const result = await parseBuyersReply({ originalBody: thread.body, replyText: msg.text });
      summary = result.summary;
      proposed = result.updates.map((u) => {
        const itemId = thread.record_ids[u.item_number - 1] ?? "";
        return { ...u, item_id: itemId, confident: u.confident && itemId !== "" };
      });
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    }
  }

  const { data: reply, error: insertError } = await db
    .from("agent_replies")
    .insert({
      thread_id: thread.id,
      graph_message_id: msg.id,
      from_email: msg.fromEmail,
      received_at: msg.receivedAt,
      body_text: msg.text,
      summary,
      proposed,
      error: parseError,
      status: !parseError && proposed.length === 0 ? "no_update" : "pending_review",
    })
    .select()
    .single<AgentReply>();
  if (insertError || !reply) return;

  // Stays "sent" (not "replied") so the second and third person's replies
  // to the same email are read too.
  await db.from("agent_threads").update({ last_reply_at: msg.receivedAt }).eq("id", thread.id);
  await markRead(msg.id).catch(() => {});

  const autoOk = appliesRepliesAutomatically(agent) && !parseError && proposed.length > 0 && proposed.every((u) => u.confident);
  if (autoOk) {
    await applyBuyersReply(db, reply.id, proposed, "auto_applied");
  } else if (reply.status === "pending_review") {
    await logEvent(db, agent.id, "reply", `Reply from ${msg.fromEmail} needs review: ${summary ?? parseError}`, thread.id);
    await notifyOwner(db, "HOPS Agents", `Buyers List reply to review: ${summary ?? msg.subject}`);
  } else {
    await logEvent(db, agent.id, "reply", `Reply from ${msg.fromEmail} had no list updates: ${summary ?? ""}`, thread.id);
  }
}

export async function applyBuyersReply(
  db: SupabaseClient,
  replyId: string,
  updates: ProposedBuyerUpdate[],
  status: "applied" | "auto_applied" = "applied",
): Promise<void> {
  const { data: reply, error } = await db
    .from("agent_replies")
    .select("*, agent_threads(agent_id)")
    .eq("id", replyId)
    .single<AgentReply & { agent_threads: { agent_id: string } | null }>();
  if (error || !reply) throw new Error(error?.message ?? "Reply not found.");

  const stamp = shortDate(todayISO());
  const applied: string[] = [];
  for (const u of updates) {
    if (!u.item_id) continue;
    const { data: item } = await db.from("buyers_list_items").select("*").eq("id", u.item_id).maybeSingle<BuyersListItem>();
    if (!item) continue; // already removed (or the list was cleared)
    const name = [item.comm, item.variety].filter(Boolean).join(" ") || `line ${u.item_number}`;

    if (u.purchased === true) {
      const { error: deleteError } = await db.from("buyers_list_items").delete().eq("id", u.item_id);
      if (deleteError) throw new Error(deleteError.message);
      applied.push(`${name}: purchased, removed`);
      continue;
    }

    const patch: Record<string, unknown> = {};
    if (u.note) patch.notes = [item.notes, `[Agent ${stamp}] ${u.note}`].filter(Boolean).join("\n");
    if (u.qty_needed !== null && Number.isFinite(u.qty_needed)) patch.qty_needed = u.qty_needed;
    if (Object.keys(patch).length === 0) continue;
    const { error: updateError } = await db.from("buyers_list_items").update(patch).eq("id", u.item_id);
    if (updateError) throw new Error(updateError.message);
    applied.push(`${name}: ${Object.keys(patch).map((k) => (k === "notes" ? "note" : "qty")).join(" + ")}`);
  }

  await db
    .from("agent_replies")
    .update({ status, proposed: updates, applied_at: new Date().toISOString() })
    .eq("id", replyId);
  await logEvent(
    db,
    reply.agent_threads?.agent_id ?? null,
    status,
    `${status === "auto_applied" ? "Auto-applied" : "Applied"} reply from ${reply.from_email}: ${applied.join("; ") || "nothing to change"}`,
    reply.thread_id,
  );
}

// Orders follow-up replies: Claude proposes a note / "shipped" / "moving to
// tomorrow" per numbered order. Same Approve vs Auto rules as the Buyers List.
async function handleOrdersReply(db: SupabaseClient, agent: Agent, thread: AgentThread, msg: InboxMessage) {
  let summary: string | null = null;
  let proposed: ProposedOrderUpdate[] = [];
  let parseError: string | null = null;
  if (!claudeConfigured()) {
    parseError = "Claude isn't set up (ANTHROPIC_API_KEY) - read and apply this one by hand.";
  } else {
    try {
      const result = await parseOrdersReply({ originalBody: thread.body, replyText: msg.text });
      summary = result.summary;
      proposed = result.updates.map((u) => {
        const orderId = thread.record_ids[u.order_number - 1] ?? "";
        return { ...u, order_id: orderId, confident: u.confident && orderId !== "" };
      });
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
    }
  }

  const { data: reply, error: insertError } = await db
    .from("agent_replies")
    .insert({
      thread_id: thread.id,
      graph_message_id: msg.id,
      from_email: msg.fromEmail,
      received_at: msg.receivedAt,
      body_text: msg.text,
      summary,
      proposed,
      error: parseError,
      status: !parseError && proposed.length === 0 ? "no_update" : "pending_review",
    })
    .select()
    .single<AgentReply>();
  if (insertError || !reply) return;

  // Stays "sent" so the second and third person's replies to the same email are read too.
  await db.from("agent_threads").update({ last_reply_at: msg.receivedAt }).eq("id", thread.id);
  await markRead(msg.id).catch(() => {});

  const autoOk = appliesRepliesAutomatically(agent) && !parseError && proposed.length > 0 && proposed.every((u) => u.confident);
  if (autoOk) {
    await applyOrdersReply(db, reply.id, proposed, "auto_applied");
  } else if (reply.status === "pending_review") {
    await logEvent(db, agent.id, "reply", `Reply from ${msg.fromEmail} needs review: ${summary ?? parseError}`, thread.id);
    await notifyOwner(db, "HOPS Agents", `Orders reply to review: ${summary ?? msg.subject}`);
  } else {
    await logEvent(db, agent.id, "reply", `Reply from ${msg.fromEmail} had no order updates: ${summary ?? ""}`, thread.id);
  }
}

export async function applyOrdersReply(
  db: SupabaseClient,
  replyId: string,
  updates: ProposedOrderUpdate[],
  status: "applied" | "auto_applied" = "applied",
): Promise<void> {
  const { data: reply, error } = await db
    .from("agent_replies")
    .select("*, agent_threads(agent_id)")
    .eq("id", replyId)
    .single<AgentReply & { agent_threads: { agent_id: string } | null }>();
  if (error || !reply) throw new Error(error?.message ?? "Reply not found.");

  const stamp = shortDate(todayISO());
  const applied: string[] = [];
  for (const u of updates) {
    if (!u.order_id) continue;
    const { data: order } = await db.from("pending_orders").select("*").eq("id", u.order_id).maybeSingle<PendingOrder>();
    if (!order) continue; // removed since the email went out

    const patch: Record<string, unknown> = {};
    const did: string[] = [];
    if (u.note) {
      patch.notes = [order.notes, `[Agent ${stamp}] ${u.note}`].filter(Boolean).join("\n");
      did.push("note");
    }
    if (u.shipped === true) {
      patch.greyed = true;
      did.push("shipped");
    }
    if (u.move_to_tomorrow === true && u.shipped !== true) {
      patch.moved_to = addDays(todayISO(), 1);
      did.push("moved to tomorrow");
    }
    if (Object.keys(patch).length === 0) continue;
    patch.updated_at = new Date().toISOString();
    const { error: updateError } = await db.from("pending_orders").update(patch).eq("id", u.order_id);
    if (updateError) throw new Error(updateError.message);
    applied.push(`${order.order_no}: ${did.join(" + ")}`);
  }

  await db
    .from("agent_replies")
    .update({ status, proposed: updates, applied_at: new Date().toISOString() })
    .eq("id", replyId);
  await logEvent(
    db,
    reply.agent_threads?.agent_id ?? null,
    status,
    `${status === "auto_applied" ? "Auto-applied" : "Applied"} reply from ${reply.from_email}: ${applied.join("; ") || "nothing to change"}`,
    reply.thread_id,
  );
}

export async function applyReply(
  db: SupabaseClient,
  replyId: string,
  updates: ProposedLoadUpdate[],
  status: "applied" | "auto_applied" = "applied",
  attachmentsOverride?: ReplyAttachment[],
): Promise<void> {
  const { data: reply, error } = await db
    .from("agent_replies")
    .select("*, agent_threads(agent_id)")
    .eq("id", replyId)
    .single<AgentReply & { agent_threads: { agent_id: string } | null }>();
  if (error || !reply) throw new Error(error?.message ?? "Reply not found.");

  const attachments = attachmentsOverride ?? reply.attachments ?? [];
  const pods = attachments.filter((a) => a.is_pod && a.load_id && a.storage_path);

  // A POD for a load the reply otherwise says nothing about still counts.
  const work = [...updates];
  for (const a of pods) {
    if (!work.some((u) => u.load_id === a.load_id)) {
      work.push({
        load_id: a.load_id!,
        load_number: a.load_number ?? 0,
        eta_note: null,
        append_note: null,
        ready_to_load: null,
        new_status: null,
        delivered: true,
        confident: true,
      });
    }
  }

  const stamp = shortDate(todayISO());
  const applied: string[] = [];
  for (const u of work) {
    if (!u.load_id) continue;
    const { data: load } = await db.from("loads").select("notes, status").eq("id", u.load_id).single();
    const loadPods = pods.filter((a) => a.load_id === u.load_id);
    const patch: Record<string, unknown> = {};
    if (u.eta_note) patch.eta_note = u.eta_note;
    if (u.append_note) patch.notes = addAgentLine(load?.notes, stamp, u.append_note);
    if (u.ready_to_load !== null) patch.ready_to_load = u.ready_to_load;
    if (u.new_status) patch.status = u.new_status;

    if (loadPods.length > 0) {
      // A POD matched to one drop of a multi-drop load marks that drop delivered; the load itself only goes
      // Complete once every drop is. A POD that covers the whole load (or whose drop wasn't clear) completes it.
      const tied = loadPods.filter((a) => a.stop_id);
      const loose = loadPods.filter((a) => !a.stop_id);
      const { data: have } = await db.from("load_documents").select("storage_path").eq("load_id", u.load_id);
      const haveSet = new Set((have ?? []).map((d) => d.storage_path as string));
      const fresh = loadPods.filter((a) => !haveSet.has(a.storage_path));
      if (fresh.length > 0) {
        const { error: docError } = await db.from("load_documents").insert(
          fresh.map((a) => ({
            load_id: u.load_id,
            stop_id: a.stop_id ?? null,
            kind: "pod",
            file_name: a.file_name,
            storage_path: a.storage_path,
            content_type: a.content_type,
            size_bytes: a.size_bytes,
            source: "email",
          })),
        );
        if (docError) throw new Error(docError.message);
      }
      let allDelivered = loose.length > 0;
      const dropNames: string[] = [];
      if (tied.length > 0) {
        const { data: stopRows } = await db.from("load_stops").select("id, client_name, position, delivered_at").eq("load_id", u.load_id).order("position");
        const tiedIds = new Set(tied.map((a) => a.stop_id));
        const nowIso = new Date().toISOString();
        for (const st of stopRows ?? []) {
          if (!tiedIds.has(st.id as string)) continue;
          dropNames.push(String(st.client_name ?? "a drop"));
          if (!st.delivered_at) await db.from("load_stops").update({ delivered_at: nowIso, delivered_by: "HOPS (carrier email)" }).eq("id", st.id);
        }
        if (!allDelivered) allDelivered = (stopRows ?? []).every((st) => st.delivered_at || tiedIds.has(st.id as string));
      }
      if (allDelivered) {
        patch.status = "complete";
        patch.pod_pending = false;
      }
      const podLine = dropNames.length > 0 && loose.length === 0
        ? `POD received by email for ${dropNames.join(" and ")}${allDelivered ? " - all drops delivered." : " - other drops still to deliver."}`
        : "POD received by email - delivered.";
      patch.notes = addAgentLine((patch.notes as string | undefined) ?? load?.notes, stamp, podLine);
    } else if (u.delivered === true && load?.status !== "complete") {
      patch.pod_pending = true;
      patch.notes = addAgentLine((patch.notes as string | undefined) ?? load?.notes, stamp, "Carrier says delivered - waiting on POD.");
    } else if (patch.status === "complete") {
      patch.pod_pending = false;
    }

    if (u.on_site === true && loadPods.length === 0) {
      const { data: siteStops } = await db.from("load_stops").select("id, client_name, position, on_site_at, delivered_at").eq("load_id", u.load_id).order("position");
      const open = (siteStops ?? []).filter((s) => !s.delivered_at);
      const target = (u.on_site_drop ? (siteStops ?? [])[u.on_site_drop - 1] : null) ?? open.find((s) => !s.on_site_at) ?? open[0];
      if (target && !target.delivered_at) {
        if (!target.on_site_at) await db.from("load_stops").update({ on_site_at: new Date().toISOString(), on_site_by: "HOPS (carrier email)" }).eq("id", target.id);
        patch.notes = addAgentLine((patch.notes as string | undefined) ?? load?.notes, stamp, `Truck on site${target.client_name ? ` at ${target.client_name}` : ""}.`);
        applied.push(`load #${u.load_number}: on site${target.client_name ? ` at ${target.client_name}` : ""}`);
      }
    }

    if (Object.keys(patch).length === 0) continue;
    const { error: updateError } = await db.from("loads").update(patch).eq("id", u.load_id);
    if (updateError) throw new Error(updateError.message);
    const changes = Object.keys(patch).filter((k) => k !== "notes" || patch.notes !== load?.notes);
    applied.push(`load #${u.load_number}: ${loadPods.length > 0 ? (patch.status === "complete" ? "POD received, Complete" : "POD received for a drop") : changes.join(", ")}`);
  }

  await db
    .from("agent_replies")
    .update({ status, proposed: updates, attachments, applied_at: new Date().toISOString() })
    .eq("id", replyId);
  await logEvent(
    db,
    reply.agent_threads?.agent_id ?? null,
    status,
    `${status === "auto_applied" ? "Auto-applied" : "Applied"} reply from ${reply.from_email}: ${applied.join("; ") || "nothing to change"}`,
    reply.thread_id,
  );

  // The carrier has finally answered with an ETA: the customer on that load hears about it now
  // rather than at the next scheduled time (see triggerCustomerEta).
  const podLoadIds = [...new Set(pods.map((a) => a.load_id!))];
  if (podLoadIds.length > 0) {
    await triggerCustomerDelivered(db, podLoadIds).catch(async (err) => {
      await logEvent(db, null, "error", `Customer delivered email could not be prepared: ${err instanceof Error ? err.message : String(err)}`);
    });
  }

  const etaLoadIds = work.filter((u) => u.eta_note && u.load_id).map((u) => u.load_id);
  if (etaLoadIds.length > 0) {
    await triggerCustomerEta(db, etaLoadIds).catch(async (err) => {
      await logEvent(db, null, "error", `Customer ETA email could not be prepared: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
}
