"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import { personName } from "@/lib/displayName";
import { serviceClient } from "@/lib/agents/run";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { templateBlocks, type Block } from "@/lib/mail/blocks";
import { audienceCount, campaignProgress, mailConfigured, processCampaign, sendTest, startCampaign, type CampaignRow, type Progress } from "@/lib/mail/send";

const PATH = "/marketing/email";

export type Result = { ok: true; id?: string; message?: string; progress?: Progress; added?: number; updated?: number; invalid?: number } | { error: string };

async function allowed() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, PATH))) return null;
  return { supabase, user: user! };
}

// A server action's uncaught error reaches the browser as a generic message with the real reason hidden, so
// everything here returns { error } instead of throwing.
async function guarded(fn: (ctx: NonNullable<Awaited<ReturnType<typeof allowed>>>) => Promise<Result>): Promise<Result> {
  try {
    const ctx = await allowed();
    if (!ctx) return { error: "Not allowed." };
    const result = await fn(ctx);
    revalidatePath(PATH);
    revalidatePath(`${PATH}/audience`);
    return result;
  } catch (e) {
    console.error("email campaign action failed", e);
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

function cleanTags(tags: string[]): string[] {
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
}

// ---- campaigns ----------------------------------------------------------------------------------------------

export interface CampaignFields {
  name: string;
  subject: string;
  preview_text: string;
  from_name: string;
  reply_to: string;
  mode: "blocks" | "html";
  blocks: Block[];
  html: string;
  audience_tags: string[];
}

export async function createCampaign(kind: "blank" | "price-sheet" | "spotlight"): Promise<Result> {
  return guarded(async (ctx) => {
    const who = await personName(ctx.supabase, ctx.user);
    const names = { blank: "New campaign", "price-sheet": "FOB price sheet", spotlight: "Product spotlight" };
    const { data, error } = await ctx.supabase
      .from("mail_campaigns")
      .insert({ name: names[kind], blocks: templateBlocks(kind, `${appBaseUrl()}/logo-hbi-2025.png`), created_by: who })
      .select("id")
      .single();
    if (error || !data) return { error: error?.message ?? "Couldn't create the campaign." };
    return { ok: true, id: data.id as string };
  });
}

export async function saveCampaign(id: string, f: CampaignFields): Promise<Result> {
  return guarded(async (ctx) => {
    const { data: cur } = await ctx.supabase.from("mail_campaigns").select("status").eq("id", id).maybeSingle();
    if (!cur) return { error: "That campaign wasn't found." };
    if (cur.status === "sending" || cur.status === "sent") return { error: "This campaign has already gone out - duplicate it to make changes." };
    const { error } = await ctx.supabase
      .from("mail_campaigns")
      .update({
        name: f.name.trim() || "Untitled campaign",
        subject: f.subject,
        preview_text: f.preview_text,
        from_name: f.from_name.trim() || "Harvest Best",
        reply_to: f.reply_to.trim(),
        mode: f.mode,
        blocks: f.blocks,
        html: f.html,
        audience_tags: cleanTags(f.audience_tags),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    return error ? { error: error.message } : { ok: true };
  });
}

export async function duplicateCampaign(id: string): Promise<Result> {
  return guarded(async (ctx) => {
    const { data: c } = await ctx.supabase.from("mail_campaigns").select("*").eq("id", id).maybeSingle();
    if (!c) return { error: "That campaign wasn't found." };
    const who = await personName(ctx.supabase, ctx.user);
    const { data, error } = await ctx.supabase
      .from("mail_campaigns")
      .insert({
        name: `${c.name} (copy)`,
        subject: c.subject,
        preview_text: c.preview_text,
        from_name: c.from_name,
        reply_to: c.reply_to,
        mode: c.mode,
        blocks: c.blocks,
        html: c.html,
        audience_tags: c.audience_tags,
        created_by: who,
      })
      .select("id")
      .single();
    if (error || !data) return { error: error?.message ?? "Couldn't duplicate." };
    return { ok: true, id: data.id as string };
  });
}

export async function deleteCampaign(id: string): Promise<Result> {
  return guarded(async (ctx) => {
    const { data: cur } = await ctx.supabase.from("mail_campaigns").select("status").eq("id", id).maybeSingle();
    if (cur?.status === "sending") return { error: "This campaign is going out right now." };
    const { error } = await ctx.supabase.from("mail_campaigns").delete().eq("id", id);
    return error ? { error: error.message } : { ok: true };
  });
}

export async function sendTestEmail(f: CampaignFields, toText: string): Promise<Result> {
  return guarded(async () => {
    const to = [...new Set((toText.match(/[^\s<>;,"']+@[^\s<>;,"']+\.[^\s<>;,"']+/g) ?? []).map((e) => e.toLowerCase()))];
    if (to.length === 0) return { error: "Enter at least one email address to send the test to." };
    if (to.length > 5) return { error: "Test emails go to 5 addresses at most." };
    const r = await sendTest({ mode: f.mode, blocks: f.blocks, html: f.html, preview_text: f.preview_text, subject: f.subject, from_name: f.from_name, reply_to: f.reply_to }, to);
    if ("error" in r) return { error: r.error };
    return { ok: true, message: `Test sent to ${to.join(", ")}.` };
  });
}

export async function countAudience(tags: string[]): Promise<number> {
  const ctx = await allowed();
  if (!ctx) return 0;
  return audienceCount(ctx.supabase, cleanTags(tags));
}

async function loadCampaign(id: string): Promise<CampaignRow | null> {
  const { data } = await serviceClient().from("mail_campaigns").select("*").eq("id", id).maybeSingle();
  return (data as CampaignRow | null) ?? null;
}

// Sends now, or (with `at`) holds it for the scheduler. The page saves the campaign first.
export async function launchCampaign(id: string, at: string | null): Promise<Result> {
  return guarded(async () => {
    if (!mailConfigured()) return { error: "Email sending isn't connected yet - see the setup checklist on the Email Campaigns page." };
    const campaign = await loadCampaign(id);
    if (!campaign) return { error: "That campaign wasn't found." };
    if (campaign.status !== "draft" && campaign.status !== "scheduled" && campaign.status !== "failed") return { error: "This campaign has already gone out." };
    if (!campaign.subject.trim()) return { error: "Add a subject line first." };
    const db = serviceClient();
    if (at) {
      const when = new Date(at);
      if (Number.isNaN(when.getTime()) || when.getTime() < Date.now() + 60_000) return { error: "Pick a time in the future." };
      await db.from("mail_campaigns").update({ status: "scheduled", scheduled_at: when.toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
      return { ok: true, progress: await campaignProgress(db, id) };
    }
    const started = await startCampaign(db, campaign);
    if ("error" in started) return { error: started.error };
    return { ok: true, progress: await processCampaign(db, id, 40_000) };
  });
}

export async function unscheduleCampaign(id: string): Promise<Result> {
  return guarded(async (ctx) => {
    const { error } = await ctx.supabase.from("mail_campaigns").update({ status: "draft", scheduled_at: null, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "scheduled");
    return error ? { error: error.message } : { ok: true };
  });
}

// The page calls this in a loop while a campaign is going out, to keep it moving and show progress.
export async function continueCampaign(id: string): Promise<Result> {
  return guarded(async () => ({ ok: true, progress: await processCampaign(serviceClient(), id, 40_000) }));
}

export async function retryFailed(id: string): Promise<Result> {
  return guarded(async () => {
    const db = serviceClient();
    await db.from("mail_sends").update({ status: "queued", error: null }).eq("campaign_id", id).eq("status", "failed").not("error", "ilike", "Skipped%");
    await db.from("mail_campaigns").update({ status: "sending", updated_at: new Date().toISOString() }).eq("id", id);
    return { ok: true };
  });
}

// ---- audience -----------------------------------------------------------------------------------------------

export interface ImportRow {
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  tags: string[];
}

// Mailchimp exports subscribed, unsubscribed and cleaned (bounced) people as separate files - import each with
// its own status. An import never re-subscribes someone who had unsubscribed or bounced.
export async function importContacts(rows: ImportRow[], status: "subscribed" | "unsubscribed" | "bounced", tags: string[], source: string): Promise<Result> {
  return guarded(async (ctx) => {
    const extra = cleanTags(tags);
    const byEmail = new Map<string, ImportRow>();
    let invalid = 0;
    for (const r of rows) {
      const email = r.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) {
        invalid++;
        continue;
      }
      const prev = byEmail.get(email);
      byEmail.set(email, { email, first_name: r.first_name || prev?.first_name || "", last_name: r.last_name || prev?.last_name || "", company: r.company || prev?.company || "", tags: cleanTags([...(prev?.tags ?? []), ...r.tags, ...extra]) });
    }
    const emails = [...byEmail.keys()];
    const now = new Date().toISOString();
    let added = 0;
    let updated = 0;

    for (let i = 0; i < emails.length; i += 300) {
      const slice = emails.slice(i, i + 300);
      const { data: existing, error } = await ctx.supabase.from("mail_contacts").select("id, email, first_name, last_name, company, tags, status").in("email", slice);
      if (error) return { error: error.message };
      const have = new Map((existing ?? []).map((c) => [c.email as string, c]));

      const fresh = slice.filter((e) => !have.has(e)).map((e) => {
        const r = byEmail.get(e)!;
        return { email: e, first_name: r.first_name, last_name: r.last_name, company: r.company, tags: r.tags, status, status_at: status === "subscribed" ? null : now, source };
      });
      if (fresh.length > 0) {
        const { error: insErr } = await ctx.supabase.from("mail_contacts").insert(fresh);
        if (insErr) return { error: insErr.message };
        added += fresh.length;
      }

      for (const e of slice) {
        const cur = have.get(e);
        if (!cur) continue;
        const r = byEmail.get(e)!;
        const patch: Record<string, unknown> = {
          first_name: cur.first_name || r.first_name,
          last_name: cur.last_name || r.last_name,
          company: cur.company || r.company,
          tags: cleanTags([...((cur.tags as string[]) ?? []), ...r.tags]),
          updated_at: now,
        };
        // Only ever moves toward "off the list".
        if (status !== "subscribed" && cur.status === "subscribed") {
          patch.status = status;
          patch.status_at = now;
        }
        const { error: upErr } = await ctx.supabase.from("mail_contacts").update(patch).eq("id", cur.id);
        if (upErr) return { error: upErr.message };
        updated++;
      }
    }
    return { ok: true, added, updated, invalid };
  });
}

export async function addContact(input: { email: string; first_name: string; last_name: string; company: string; tags: string }): Promise<Result> {
  const tags = input.tags.split(",");
  const r = await importContacts([{ email: input.email, first_name: input.first_name.trim(), last_name: input.last_name.trim(), company: input.company.trim(), tags: [] }], "subscribed", tags, "manual");
  if ("error" in r) return r;
  if (r.added === 0 && r.updated === 0) return { error: "That doesn't look like an email address." };
  return { ok: true };
}

export async function updateContact(id: string, patch: { first_name: string; last_name: string; company: string; tags: string[] }): Promise<Result> {
  return guarded(async (ctx) => {
    const { error } = await ctx.supabase
      .from("mail_contacts")
      .update({ first_name: patch.first_name.trim(), last_name: patch.last_name.trim(), company: patch.company.trim(), tags: cleanTags(patch.tags), updated_at: new Date().toISOString() })
      .eq("id", id);
    return error ? { error: error.message } : { ok: true };
  });
}

export async function setContactStatus(id: string, status: "subscribed" | "unsubscribed"): Promise<Result> {
  return guarded(async (ctx) => {
    const { error } = await ctx.supabase.from("mail_contacts").update({ status, status_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", id);
    return error ? { error: error.message } : { ok: true };
  });
}

export async function deleteContacts(ids: string[]): Promise<Result> {
  return guarded(async (ctx) => {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await ctx.supabase.from("mail_contacts").delete().in("id", ids.slice(i, i + 200));
      if (error) return { error: error.message };
    }
    return { ok: true };
  });
}

export async function addTagToContacts(ids: string[], tag: string, remove: boolean): Promise<Result> {
  return guarded(async (ctx) => {
    const t = tag.trim();
    if (!t) return { error: "Enter a tag." };
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await ctx.supabase.from("mail_contacts").select("id, tags").in("id", ids.slice(i, i + 200));
      for (const c of data ?? []) {
        const cur = (c.tags as string[]) ?? [];
        const next = remove ? cur.filter((x) => x !== t) : cleanTags([...cur, t]);
        if (next.length !== cur.length || !remove) await ctx.supabase.from("mail_contacts").update({ tags: next, updated_at: new Date().toISOString() }).eq("id", c.id);
      }
    }
    return { ok: true };
  });
}

// ---- promo banners (the picture library in the editor) -------------------------------------------------------

export async function addMailPromo(name: string, imageUrl: string): Promise<Result> {
  return guarded(async ({ supabase, user }) => {
    const url = imageUrl.trim();
    if (!/^https?:\/\//i.test(url)) return { error: "The picture didn't upload." };
    const { error } = await supabase.from("mail_promos").insert({ name: name.trim().slice(0, 80) || "Promo banner", image_url: url, created_by: user.email ?? null });
    if (error) return { error: /mail_promos/.test(error.message) ? "Run migration 195 (supabase/migration_195_mail_promos.sql) in Supabase first." : error.message };
    return { ok: true };
  });
}

export async function deleteMailPromo(id: string): Promise<Result> {
  return guarded(async ({ supabase }) => {
    const { error } = await supabase.from("mail_promos").delete().eq("id", id);
    if (error) return { error: error.message };
    return { ok: true };
  });
}

// ---- who did what -------------------------------------------------------------------------------------------

export type RecipientKind = "sent" | "opened" | "clicked" | "unsubscribed" | "bounced";

export interface Recipient {
  email: string;
  name: string;
  company: string;
  at: string | null;
  count: number; // times opened / clicked
  links: string[];
}

type Contact = { first_name: string; last_name: string; company: string } | null;

// The people behind one of the number boxes on a sent campaign.
export async function campaignRecipients(campaignId: string, kind: RecipientKind): Promise<{ ok: true; people: Recipient[] } | { error: string }> {
  try {
    const ctx = await allowed();
    if (!ctx) return { error: "Not allowed." };
    const db = ctx.supabase;
    const PAGE = 1000;
    const person = (email: string, c: Contact, at: string | null, count = 0): Recipient => ({
      email,
      name: c ? `${c.first_name} ${c.last_name}`.trim() : "",
      company: c?.company ?? "",
      at,
      count,
      links: [],
    });

    if (kind === "unsubscribed") {
      const { data, error } = await db
        .from("mail_contacts")
        .select("email, first_name, last_name, company, status_at")
        .eq("unsubscribed_campaign_id", campaignId)
        .order("status_at", { ascending: false })
        .limit(PAGE);
      if (error) return { error: error.message };
      return { ok: true, people: (data ?? []).map((c) => person(c.email as string, c as unknown as Contact, c.status_at as string | null)) };
    }

    const column = kind === "opened" ? "first_opened_at" : kind === "clicked" ? "first_clicked_at" : "sent_at";
    const people: Recipient[] = [];
    const bySend = new Map<string, Recipient>();
    for (let from = 0; ; from += PAGE) {
      let q = db
        .from("mail_sends")
        .select("id, email, sent_at, first_opened_at, first_clicked_at, open_count, click_count, contact:mail_contacts(first_name, last_name, company)")
        .eq("campaign_id", campaignId);
      if (kind === "sent") q = q.in("status", ["sent", "delivered", "bounced", "complained"]);
      else if (kind === "bounced") q = q.in("status", ["bounced", "complained"]);
      else q = q.not(column, "is", null);
      const { data, error } = await q.order(column, { ascending: false }).order("id").range(from, from + PAGE - 1);
      if (error) return { error: error.message };
      for (const r of data ?? []) {
        const contact = (Array.isArray(r.contact) ? r.contact[0] : r.contact) as Contact;
        const count = kind === "opened" ? r.open_count : kind === "clicked" ? r.click_count : 0;
        const p = person(r.email as string, contact, r[column] as string | null, Number(count));
        people.push(p);
        bySend.set(r.id as string, p);
      }
      if ((data?.length ?? 0) < PAGE) break;
    }

    if (kind === "clicked") {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from("mail_events").select("send_id, url").eq("campaign_id", campaignId).eq("kind", "click").order("id").range(from, from + PAGE - 1);
        if (error) return { error: error.message };
        for (const e of data ?? []) {
          const p = bySend.get(e.send_id as string);
          if (p && e.url && !p.links.includes(e.url as string)) p.links.push(e.url as string);
        }
        if ((data?.length ?? 0) < PAGE) break;
      }
    }
    return { ok: true, people };
  } catch (e) {
    console.error("campaign recipients failed", e);
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
