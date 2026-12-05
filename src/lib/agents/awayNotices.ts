import type { SupabaseClient } from "@supabase/supabase-js";
import { todayISO } from "../dates";
import { looksLikeAwayNotice, readAwayNotice, recordAway } from "../mail/away";
import { graphConfigured, listInboxSince, type InboxMessage } from "./graph";

// Out-of-office replies to the price sheets. The sheets say "reply to Sales", so the auto-replies land in the Sales
// mailbox: this reads it (read only - nothing is marked read or moved) for out-of-office messages and notes each sender's
// return day in away_contacts, which the Delivered and FOB sends then respect. Any that reach the HOP@ mailbox instead
// (a forwarding rule, or a sender that replies to the From address) are handled the same way through handleAwayEmail.

const MAX_PER_RUN = 15;

type Log = (kind: string, message: string) => Promise<void>;

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${m}/${d}/${y}`;
};

// One message. Returns true when it was an out-of-office and has been noted.
export async function handleAwayEmail(db: SupabaseClient, msg: InboxMessage, source: string, log: Log): Promise<boolean> {
  const away = { subject: msg.subject, fromEmail: msg.fromEmail, receivedAt: msg.receivedAt, text: msg.text, autoReplied: msg.autoReplied };
  if (!looksLikeAwayNotice(away)) return false;
  const reading = await readAwayNotice(away);
  if (!reading.away) return false;
  const backOn = await recordAway(db, away, reading, source);
  await log("info", `${msg.fromEmail} is out of the office - the price sheets skip them until ${dayLabel(backOn)}${reading.backOn ? "" : " (no return date in the reply, so a week)"}.`);
  return true;
}

export async function pollSalesAway(db: SupabaseClient, log: Log): Promise<void> {
  if (!graphConfigured()) return;
  const mailbox = process.env.HOPS_SALES_MAILBOX || "sales@harvestbestinc.com";
  const { data: state } = await db.from("agent_state").select("value").eq("key", "away_cursor").maybeSingle();
  const since = (state?.value as string | null) ?? new Date(Date.now() - 3 * 24 * 3_600_000).toISOString();

  let messages: InboxMessage[];
  try {
    messages = await listInboxSince(since, 100, mailbox);
  } catch (err) {
    // Not allowed to read the Sales mailbox (or it isn't there): say so once a day.
    const failKey = `away_mailbox_failed:${todayISO()}`;
    const { data: told } = await db.from("agent_state").select("key").eq("key", failKey).maybeSingle();
    if (!told) {
      await db.from("agent_state").upsert({ key: failKey, value: "1", updated_at: new Date().toISOString() });
      await log(
        "error",
        `Couldn't read the ${mailbox} mailbox for out-of-office replies (${err instanceof Error ? err.message.slice(0, 160) : "error"}). Either let HOPS read that mailbox, or add an Outlook rule there that forwards automatic replies to the HOP@ mailbox.`,
      );
    }
    return;
  }

  let cursor = since;
  let handled = 0;
  for (const msg of messages) {
    // The newest message is re-read each pass (the cursor is "at or after"), so only a later one counts.
    if (msg.receivedAt <= since) {
      cursor = msg.receivedAt;
      continue;
    }
    if (handled >= MAX_PER_RUN) break;
    cursor = msg.receivedAt;
    try {
      if (await handleAwayEmail(db, msg, "sales mailbox", log)) handled++;
    } catch {
      // one bad message never stops the rest
    }
  }
  if (messages.length > 0) await db.from("agent_state").upsert({ key: "away_cursor", value: cursor, updated_at: new Date().toISOString() });
}
