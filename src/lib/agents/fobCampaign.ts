import type { SupabaseClient } from "@supabase/supabase-js";
import { todayISO } from "../dates";
import { ensureTodayFobItems } from "../fobDaily";
import { groupFobItems } from "../fobPricing";
import { buildCategoryBlocks } from "../fobPriceSheetImage";
import { renderDeliveredSheetImage } from "../deliveredSheetsServer";
import { appBaseUrl } from "../carrierRates/token";
import { templateBlocks, type Block } from "../mail/blocks";
import { mailConfigured, processCampaign, sendTest, startCampaign, type CampaignRow } from "../mail/send";
import type { FobItem } from "../types";
import type { Agent } from "./types";

// The FOB price sheet email agent: the moment today's FOB Pharr prices are filled in (the same trigger as the Delivered
// price sheet agent) it builds today's FOB sheet picture and sends it as an Email Campaign to the subscribed audience
// (or just the people tagged in the agent's settings). One send a day.

export interface FobCampaignContext {
  force: boolean;
  log: (kind: string, message: string) => Promise<void>;
  notify: (title: string, body: string) => Promise<void>;
  notes: string[];
}

const INTRO =
  "Please find our current price sheet attached for your review, If you have any questions or would like to discuss volume pricing or specific product needs please let us know!";
const EYEBROW = "HarvestBest Inc. - TEXAS FOB - Daily Price Sheet \u{1F966}";
const sentKey = (today: string, test: boolean) => `fob_campaign:${today}${test ? ":test" : ""}`;
const money = (n: number | null) => (n === null ? "" : `$${Number(n).toFixed(2)}`);

export async function runFobCampaign(db: SupabaseClient, agent: Agent, ctx: FobCampaignContext): Promise<number> {
  const today = todayISO();
  const testTo = (agent.config.test_to ?? []).filter((e) => e.includes("@"));
  const testing = testTo.length > 0;
  const stop = (why: string) => {
    if (ctx.force) ctx.notes.push(why);
    return 0;
  };

  // A real send to the list NEVER goes out until today's FOB prices have been applied - not on the timer and not on
  // Run now. Only a test (sent to the test address alone) may be forced before that.
  if (!(testing && ctx.force)) {
    const { data: applied, error } = await db.from("fob_email_imports").select("id").eq("entry_date", today).eq("status", "applied").limit(1);
    if (error || !applied || applied.length === 0) return stop("Today's FOB prices haven't been applied yet, so nothing was sent. It goes out on its own once they are.");
  }
  const { data: done } = await db.from("agent_state").select("key").eq("key", sentKey(today, testing)).maybeSingle();
  if (done) return stop("Today's FOB price sheet email has already gone out.");

  try {
    const items: FobItem[] = await ensureTodayFobItems(db as unknown as Parameters<typeof ensureTodayFobItems>[0], today);
    if (!items.some((i) => i.fob !== null)) return stop("No FOB prices are filled in for today yet - nothing to send.");
    if (!testing && !mailConfigured()) {
      await ctx.log("skipped", "FOB price sheet email: the email service (Resend) isn't connected yet - see Marketing > Email Campaigns.");
      return stop("The email service (Resend) isn't connected yet.");
    }

    // Today's sheet picture - the same one "Copy as Image" makes on FOB Pharr.
    const priceValues = (item: FobItem) => [money(item.fob) || "CALL"];
    const blocks = [...buildCategoryBlocks(groupFobItems(items, "western_veg"), priceValues), ...buildCategoryBlocks(groupFobItems(items, "hot_house"), priceValues)];
    if (blocks.length === 0) return stop("No priced items on the sheet yet.");
    const image = await renderDeliveredSheetImage({ subheaderText: "Texas F.O.B.", priceColumns: ["FOB"], subtitle: INTRO, blocks, showSoldOutSection: true });
    if (image.data.length < 1000) throw new Error("The price sheet picture came out empty.");
    const ext = image.contentType === "image/jpeg" ? "jpg" : "png";
    const path = `email/fob-${today}-${Date.now()}.${ext}`;
    const { error: upErr } = await db.storage.from("marketing-assets").upload(path, new Uint8Array(image.data), { contentType: image.contentType, cacheControl: "31536000" });
    if (upErr) throw new Error(`Couldn't store the sheet picture: ${upErr.message}`);
    const imageUrl = db.storage.from("marketing-assets").getPublicUrl(path).data.publicUrl;

    // The email: logo, the gold line, the date as the headline, the sheet, the FOB note, the availability button.
    const [y, m, d] = today.split("-").map(Number);
    const dateText = `${m}/${d}/${y}`;
    const emailBlocks: Block[] = templateBlocks("price-sheet", `${appBaseUrl()}/logo-hbi-2025.png`).map((b) => {
      if (b.type === "heading") return { ...b, eyebrow: EYEBROW, title: dateText };
      if (b.type === "image") return { ...b, url: imageUrl, alt: `FOB price sheet ${dateText}` };
      return b;
    });
    const fields = {
      name: `FOB price sheet - ${dateText}${testing ? " (test)" : ""}`,
      subject: EYEBROW,
      preview_text: dateText,
      from_name: "Harvest Best",
      reply_to: "sales@harvestbestinc.com",
      mode: "blocks" as const,
      blocks: emailBlocks,
      html: "",
      audience_tags: agent.config.audience_tags ?? [],
    };

    if (testing) {
      const r = await sendTest(fields, testTo);
      if ("error" in r) throw new Error(r.error);
      await db.from("agent_state").upsert({ key: sentKey(today, true), value: `test sent ${new Date().toISOString()}`, updated_at: new Date().toISOString() });
      await ctx.log("sent", `[TEST] ${EYEBROW} sent to the test address only (${testTo.join(", ")}).`);
      await ctx.notify("HOPS Agents", `TEST - FOB price sheet email sent to ${testTo.join(", ")}.`);
      return 1;
    }

    const { data: row, error } = await db.from("mail_campaigns").insert({ ...fields, created_by: "HOPS agent" }).select("*").single();
    if (error || !row) throw new Error(error?.message ?? "Couldn't create the campaign.");
    const started = await startCampaign(db, row as CampaignRow);
    if ("error" in started) {
      await db.from("mail_campaigns").update({ status: "failed", updated_at: new Date().toISOString() }).eq("id", row.id);
      throw new Error(started.error);
    }
    // Marked done now - the 15-minute run keeps sending to everyone (processMail) even if this run runs out of time.
    await db.from("agent_state").upsert({ key: sentKey(today, false), value: `started ${new Date().toISOString()}`, updated_at: new Date().toISOString() });
    const progress = await processCampaign(db, row.id as string, 35_000);
    await ctx.log("sent", `${EYEBROW} - ${progress.sent} of ${started.total} sent so far${progress.queued > 0 ? " (the rest go out on the next runs)" : ""}${started.away ? `; ${started.away} skipped (out of the office)` : ""}.`);
    await ctx.notify("HOPS Agents", `FOB price sheet email sent to ${started.total} contact${started.total === 1 ? "" : "s"}.`);
    return 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await ctx.log("error", `FOB price sheet email could not be sent: ${message}`);
    if (ctx.force) ctx.notes.push(message);
    const failKey = `${sentKey(today, testing)}:failed`;
    const { data: told } = await db.from("agent_state").select("key").eq("key", failKey).maybeSingle();
    if (!told) {
      await db.from("agent_state").upsert({ key: failKey, value: message.slice(0, 500), updated_at: new Date().toISOString() });
      await ctx.notify("HOPS Agents", `The FOB price sheet email could not be sent: ${message}`);
    }
    return 0;
  }
}
