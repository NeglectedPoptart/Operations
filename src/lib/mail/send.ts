import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { graphConfigured, sendEmail as graphSend } from "@/lib/agents/graph";
import { awayEmails } from "./away";
import { applyMerge, ensureCompliance, htmlToText, renderBlocks, SAMPLE_VARS, type Block, type MergeVars } from "./blocks";

// Campaign sending. Server-side only.
//
// Environment (set in Vercel):
//   RESEND_API_KEY          API key from resend.com (the service that actually delivers the bulk email)
//   MAIL_FROM_ADDRESS       Address the campaigns come from, on a domain verified in Resend (default sales@harvestbestinc.com)
//   RESEND_WEBHOOK_SECRET   Signing secret of the Resend webhook (bounces and spam complaints) - "whsec_..."
//   MAIL_LINK_SECRET        Optional; signs click-tracking links (falls back to AGENT_CRON_SECRET)

export function mailSetup() {
  return {
    apiKey: Boolean(process.env.RESEND_API_KEY),
    from: process.env.MAIL_FROM_ADDRESS || "sales@harvestbestinc.com",
    webhookSecret: Boolean(process.env.RESEND_WEBHOOK_SECRET),
    outlook: graphConfigured(),
  };
}

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

const fromAddress = () => process.env.MAIL_FROM_ADDRESS || "sales@harvestbestinc.com";

// ---- link signing --------------------------------------------------------------------------------------------

function linkSecret(): string {
  return process.env.MAIL_LINK_SECRET || process.env.AGENT_CRON_SECRET || "hops-mail";
}

export function signUrl(url: string): string {
  return crypto.createHmac("sha256", linkSecret()).update(url).digest("hex").slice(0, 24);
}

export function validUrlSignature(url: string, sig: string | null): boolean {
  if (!sig) return false;
  const expected = signUrl(url);
  return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

// ---- per-person email ----------------------------------------------------------------------------------------

export interface CampaignRow {
  id: string;
  name: string;
  subject: string;
  preview_text: string;
  from_name: string;
  reply_to: string;
  mode: "blocks" | "html";
  blocks: Block[];
  html: string;
  audience_tags: string[];
  status: string;
  scheduled_at: string | null;
  total_count: number;
  rendered_html: string | null;
}

export function compileCampaign(c: Pick<CampaignRow, "mode" | "blocks" | "html" | "preview_text" | "subject">): string {
  return c.mode === "html" ? ensureCompliance(c.html) : renderBlocks(c.blocks ?? [], c.preview_text, c.subject);
}

function personalize(template: string, contact: { first_name: string; last_name: string; company: string; email: string; unsub_token: string }, sendId: string): { html: string; text: string; unsubUrl: string } {
  const base = appBaseUrl();
  const unsubPage = `${base}/unsubscribe/${contact.unsub_token}?s=${sendId}`;
  const vars: MergeVars = { first_name: contact.first_name, last_name: contact.last_name, company: contact.company, email: contact.email, unsubscribe_url: unsubPage };
  let html = applyMerge(template, vars);
  // Click tracking: every web link goes through us first (unsubscribe link excluded).
  html = html.replace(/href="(https?:\/\/[^"]+)"/g, (m, url: string) => {
    const raw = url.replace(/&amp;/g, "&");
    if (raw.startsWith(`${base}/unsubscribe/`)) return m;
    return `href="${base}/api/mail/c/${sendId}?u=${encodeURIComponent(raw)}&amp;s=${signUrl(raw)}"`;
  });
  const pixel = `<img src="${base}/api/mail/o/${sendId}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;">`;
  html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${pixel}</body>`) : html + pixel;
  return { html, text: htmlToText(applyMerge(template, vars)), unsubUrl: unsubPage };
}

// ---- Resend ---------------------------------------------------------------------------------------------------

interface OutgoingMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  from: string;
  replyTo: string;
  unsubUrl: string;
}

function payload(m: OutgoingMail) {
  return {
    from: m.from,
    to: [m.to],
    subject: m.subject,
    html: m.html,
    text: m.text,
    reply_to: m.replyTo,
    headers: { "List-Unsubscribe": `<${m.unsubUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function resend(path: string, body: unknown, extraHeaders: Record<string, string> = {}): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.resend.com${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", ...extraHeaders },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status === 429 && attempt < 2) {
      await sleep(1200 * (attempt + 1));
      continue;
    }
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    return { ok: res.ok, status: res.status, json, text };
  }
  return { ok: false, status: 429, json: null, text: "Rate limited" };
}

function errorText(r: { json: unknown; text: string; status: number }): string {
  const j = r.json as { message?: string; error?: { message?: string } } | null;
  return j?.message ?? j?.error?.message ?? (r.text.slice(0, 200) || `HTTP ${r.status}`);
}

// One message at a time - used for a batch that Resend rejected as a whole, to find the bad address.
async function sendSingle(m: OutgoingMail): Promise<{ id: string } | { error: string }> {
  const r = await resend("/emails", payload(m));
  const id = (r.json as { id?: string } | null)?.id;
  return r.ok && id ? { id } : { error: errorText(r) };
}

// Up to 100 messages in one request. Returns one result per message, in order.
async function sendBatch(mails: OutgoingMail[]): Promise<({ id: string } | { error: string })[]> {
  const r = await resend("/emails/batch", mails.map(payload), { "x-batch-validation": "permissive" });
  const j = r.json as { data?: { id: string }[]; errors?: { index: number; message: string }[] } | null;
  if (r.ok && Array.isArray(j?.data)) {
    const errs = new Map((j?.errors ?? []).map((e) => [e.index, e.message]));
    const ids = j?.data ?? [];
    let next = 0;
    return mails.map((_, i) => {
      if (errs.has(i)) return { error: errs.get(i)! };
      const item = ids[next++];
      return item?.id ? { id: item.id } : { error: "No id returned" };
    });
  }
  if (r.status === 429 || r.status >= 500) return mails.map(() => ({ error: errorText(r) }));
  // Rejected as a whole (e.g. one invalid address) - send them one by one so only the bad one fails.
  const out: ({ id: string } | { error: string })[] = [];
  for (const m of mails) {
    out.push(await sendSingle(m));
    await sleep(550);
  }
  return out;
}

// ---- audience + queue -----------------------------------------------------------------------------------------

export async function audienceCount(db: SupabaseClient, tags: string[]): Promise<number> {
  let q = db.from("mail_contacts").select("id", { count: "exact", head: true }).eq("status", "subscribed");
  if (tags.length > 0) q = q.overlaps("tags", tags);
  const { count } = await q;
  return count ?? 0;
}

// Snapshots the email (so edits mid-send don't change it) and queues one row per subscribed contact.
export async function startCampaign(db: SupabaseClient, campaign: CampaignRow): Promise<{ total: number; away?: number } | { error: string }> {
  if (!campaign.subject.trim()) return { error: "Add a subject line first." };
  const html = compileCampaign(campaign);
  const contacts: { id: string; email: string }[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from("mail_contacts").select("id, email").eq("status", "subscribed").order("created_at").range(from, from + 999);
    if (campaign.audience_tags.length > 0) q = q.overlaps("tags", campaign.audience_tags);
    const { data, error } = await q;
    if (error) return { error: error.message };
    contacts.push(...((data ?? []) as { id: string; email: string }[]));
    if (!data || data.length < 1000) break;
  }
  if (contacts.length === 0) return { error: "Nobody is subscribed in that audience." };
  // Left out until they're back: anyone whose out-of-office reply said they are away (migration 197).
  const away = await awayEmails(db, contacts.map((c) => c.email));
  if (away.size > 0) {
    for (let i = contacts.length - 1; i >= 0; i--) if (away.has(contacts[i].email.toLowerCase())) contacts.splice(i, 1);
  }

  for (let i = 0; i < contacts.length; i += 500) {
    const rows = contacts.slice(i, i + 500).map((c) => ({ campaign_id: campaign.id, contact_id: c.id, email: c.email, status: "queued" }));
    const { error } = await db.from("mail_sends").upsert(rows, { onConflict: "campaign_id,contact_id", ignoreDuplicates: true });
    if (error) return { error: error.message };
  }
  const { count } = await db.from("mail_sends").select("id", { count: "exact", head: true }).eq("campaign_id", campaign.id);
  await db
    .from("mail_campaigns")
    .update({ status: "sending", started_at: new Date().toISOString(), rendered_html: html, total_count: count ?? contacts.length, updated_at: new Date().toISOString() })
    .eq("id", campaign.id);
  return { total: count ?? contacts.length, away: away.size };
}

export interface Progress {
  status: string;
  total: number;
  queued: number;
  sent: number;
  failed: number;
}

export async function campaignProgress(db: SupabaseClient, campaignId: string): Promise<Progress> {
  const { data: c } = await db.from("mail_campaigns").select("status, total_count").eq("id", campaignId).maybeSingle();
  const counts = async (statuses: string[]) => {
    const { count } = await db.from("mail_sends").select("id", { count: "exact", head: true }).eq("campaign_id", campaignId).in("status", statuses);
    return count ?? 0;
  };
  const [queued, sent, failed] = await Promise.all([counts(["queued", "sending"]), counts(["sent", "delivered", "bounced", "complained"]), counts(["failed"])]);
  return { status: (c?.status as string) ?? "draft", total: (c?.total_count as number) ?? 0, queued, sent, failed };
}

// Sends queued recipients for a campaign until the time budget runs out. Safe to call from several places at
// once (the page's progress loop and the 15-minute scheduler) - each batch is claimed before it is sent.
export async function processCampaign(db: SupabaseClient, campaignId: string, budgetMs = 45_000): Promise<Progress> {
  const started = Date.now();
  const { data: row } = await db.from("mail_campaigns").select("*").eq("id", campaignId).maybeSingle();
  const campaign = row as CampaignRow | null;
  if (!campaign || campaign.status !== "sending" || !campaign.rendered_html) return campaignProgress(db, campaignId);
  if (!mailConfigured()) return campaignProgress(db, campaignId);

  // A batch claimed by a run that died is put back after 5 minutes.
  await db
    .from("mail_sends")
    .update({ status: "queued", claimed_at: null })
    .eq("campaign_id", campaignId)
    .eq("status", "sending")
    .lt("claimed_at", new Date(Date.now() - 5 * 60_000).toISOString());

  const from = `${campaign.from_name.replace(/[<>"]/g, "") || "Harvest Best"} <${fromAddress()}>`;
  while (Date.now() - started < budgetMs) {
    const { data: queued } = await db.from("mail_sends").select("id").eq("campaign_id", campaignId).eq("status", "queued").order("created_at").limit(100);
    const ids = (queued ?? []).map((r) => r.id as string);
    if (ids.length === 0) break;
    const { data: claimedRows } = await db
      .from("mail_sends")
      .update({ status: "sending", claimed_at: new Date().toISOString() })
      .in("id", ids)
      .eq("status", "queued")
      .select("id, email, contact_id");
    const claimed = (claimedRows ?? []) as { id: string; email: string; contact_id: string | null }[];
    if (claimed.length === 0) continue;

    const contactIds = claimed.map((s) => s.contact_id).filter((x): x is string => Boolean(x));
    const { data: contacts } = await db.from("mail_contacts").select("id, email, first_name, last_name, company, status, unsub_token").in("id", contactIds);
    const byId = new Map((contacts ?? []).map((c) => [c.id as string, c as { id: string; email: string; first_name: string; last_name: string; company: string; status: string; unsub_token: string }]));

    const now = new Date().toISOString();
    const results: { id: string; campaign_id: string; email: string; status: string; provider_id: string | null; error: string | null; sent_at: string | null }[] = [];
    const toSend: { send: (typeof claimed)[number]; mail: OutgoingMail }[] = [];
    for (const s of claimed) {
      const contact = s.contact_id ? byId.get(s.contact_id) : undefined;
      if (!contact || contact.status !== "subscribed") {
        results.push({ id: s.id, campaign_id: campaignId, email: s.email, status: "failed", provider_id: null, error: "Skipped - no longer subscribed", sent_at: null });
        continue;
      }
      const p = personalize(campaign.rendered_html, contact, s.id);
      toSend.push({ send: s, mail: { to: contact.email, subject: applyMerge(campaign.subject, { first_name: contact.first_name, last_name: contact.last_name, company: contact.company, email: contact.email, unsubscribe_url: "" }).replace(/&amp;/g, "&"), html: p.html, text: p.text, from, replyTo: campaign.reply_to || fromAddress(), unsubUrl: p.unsubUrl } });
    }
    if (toSend.length > 0) {
      const sent = await sendBatch(toSend.map((t) => t.mail));
      toSend.forEach((t, i) => {
        const r = sent[i];
        if ("id" in r) results.push({ id: t.send.id, campaign_id: campaignId, email: t.send.email, status: "sent", provider_id: r.id, error: null, sent_at: now });
        else results.push({ id: t.send.id, campaign_id: campaignId, email: t.send.email, status: "failed", provider_id: null, error: r.error.slice(0, 300), sent_at: null });
      });
      await sleep(550);
    }
    await db.from("mail_sends").upsert(results, { onConflict: "id" });
  }

  const progress = await campaignProgress(db, campaignId);
  if (progress.queued === 0) {
    await db.from("mail_campaigns").update({ status: "sent", sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", campaignId).eq("status", "sending");
    return { ...progress, status: "sent" };
  }
  return progress;
}

// Called every 15 minutes by the scheduler: starts campaigns whose time has come and keeps any in-flight one moving.
export async function processMail(db: SupabaseClient): Promise<{ started: number; resumed: number }> {
  if (!mailConfigured()) return { started: 0, resumed: 0 };
  let started = 0;
  const { data: due } = await db.from("mail_campaigns").select("*").eq("status", "scheduled").lte("scheduled_at", new Date().toISOString());
  for (const c of (due ?? []) as CampaignRow[]) {
    const r = await startCampaign(db, c);
    if ("error" in r) await db.from("mail_campaigns").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", c.id);
    else started++;
  }
  const { data: going } = await db.from("mail_campaigns").select("id").eq("status", "sending");
  let resumed = 0;
  for (const c of going ?? []) {
    await processCampaign(db, c.id as string, 40_000);
    resumed++;
  }
  return { started, resumed };
}

// ---- test sends -------------------------------------------------------------------------------------------------

export async function sendTest(campaign: Pick<CampaignRow, "mode" | "blocks" | "html" | "preview_text" | "subject" | "from_name" | "reply_to">, to: string[]): Promise<{ sent: number } | { error: string }> {
  if (!campaign.subject.trim()) return { error: "Add a subject line first." };
  const template = compileCampaign(campaign);
  const base = appBaseUrl();
  const vars: MergeVars = { ...SAMPLE_VARS, unsubscribe_url: `${base}/unsubscribe/test` };
  const html = applyMerge(template, vars);
  const subject = `[TEST] ${campaign.subject}`;
  if (mailConfigured()) {
    const from = `${campaign.from_name.replace(/[<>"]/g, "") || "Harvest Best"} <${fromAddress()}>`;
    let sent = 0;
    for (const addr of to) {
      const r = await sendSingle({ to: addr, subject, html, text: htmlToText(html), from, replyTo: campaign.reply_to || fromAddress(), unsubUrl: vars.unsubscribe_url });
      if ("error" in r) return { error: `${addr}: ${r.error}` };
      sent++;
      await sleep(550);
    }
    return { sent };
  }
  if (graphConfigured()) {
    await graphSend({ to, subject, body: htmlToText(html), html, replyTo: campaign.reply_to ? [campaign.reply_to] : undefined });
    return { sent: to.length };
  }
  return { error: "No email service is connected yet - see the setup checklist." };
}

// ---- unsubscribes / bounces -------------------------------------------------------------------------------------

export async function unsubscribeByToken(db: SupabaseClient, token: string, sendId: string | null): Promise<{ email: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const { data: contact } = await db.from("mail_contacts").select("id, email, status").eq("unsub_token", token).maybeSingle();
  if (!contact) return null;
  let campaignId: string | null = null;
  if (sendId && /^[0-9a-f-]{36}$/i.test(sendId)) {
    const { data: send } = await db.from("mail_sends").select("id, campaign_id").eq("id", sendId).maybeSingle();
    campaignId = (send?.campaign_id as string | undefined) ?? null;
    if (send && contact.status === "subscribed") await db.from("mail_events").insert({ send_id: send.id, campaign_id: campaignId, kind: "unsubscribe" });
  }
  if (contact.status === "subscribed") {
    await db.from("mail_contacts").update({ status: "unsubscribed", status_at: new Date().toISOString(), unsubscribed_campaign_id: campaignId, updated_at: new Date().toISOString() }).eq("id", contact.id);
  }
  return { email: contact.email as string };
}

// Resend's webhook signature (Svix): HMAC-SHA256 of "id.timestamp.body" with the secret's decoded bytes.
export function validResendSignature(rawBody: string, headers: { id: string | null; timestamp: string | null; signature: string | null }): boolean {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret || !headers.id || !headers.timestamp || !headers.signature) return false;
  if (Math.abs(Date.now() / 1000 - Number(headers.timestamp)) > 5 * 60) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = crypto.createHmac("sha256", key).update(`${headers.id}.${headers.timestamp}.${rawBody}`).digest("base64");
  return headers.signature.split(" ").some((part) => {
    const sig = part.split(",")[1];
    return Boolean(sig) && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  });
}
