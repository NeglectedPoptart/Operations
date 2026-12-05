import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_TIMEZONE, addDays, todayISO } from "../dates";
import { calendarFrom, claudeConfigured } from "../agents/parseReply";

// Out-of-office replies to the price sheet emails. The sheets are not sent again to someone who has an out-of-office on
// until the day they're back (the table is away_contacts, migration 197). Nothing here ever throws into a send.

// An out-of-office with no return date holds the address this many days, then sends resume (and if they are still away,
// their next auto-reply pauses them again).
const DEFAULT_HOLD_DAYS = 7;
const MAX_HOLD_DAYS = 120;

export interface AwayMessage {
  subject: string;
  fromEmail: string;
  receivedAt: string;
  text: string;
  // The message carried an "auto-replied" header.
  autoReplied?: boolean;
}

const AUTO_SUBJECT = /automatic reply|auto[\s-]?reply|autoreply|out of (the )?office|\booo\b|away from (the )?office|on vacation|on leave/i;
const AWAY_BODY = /out of (the )?office|not in the office|out of town|(on|out on) (pto|vacation|leave)|away from (my )?(desk|office|email)|i will (be )?return|will be returning|returning (on )?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d)|not have access to (my )?email|limited access/i;

// Cheap first look, before anything is sent to Claude.
export function looksLikeAwayNotice(msg: AwayMessage): boolean {
  if (!msg.fromEmail) return false;
  if (msg.autoReplied || AUTO_SUBJECT.test(msg.subject)) return true;
  return msg.text.length < 3000 && AWAY_BODY.test(msg.text);
}

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_out_of_office", "back_on", "note"],
  properties: {
    is_out_of_office: { type: "boolean", description: "true only for an automatic out-of-office / away reply (or a person clearly saying they are away). false for a normal message." },
    back_on: { anyOf: [{ type: "string" }, { type: "null" }], description: "YYYY-MM-DD: the first day the person is reading email again. null if no return is stated." },
    note: { type: "string", description: "A few words: where they say to go instead, or what they said." },
  },
};

export interface AwayReading {
  away: boolean;
  backOn: string | null;
  note: string;
}

// Month names and numeric dates, for when Claude isn't available: the last date mentioned is taken as the return day.
function guessBackOn(text: string, receivedAt: string): string | null {
  const year = Number(todayISO().slice(0, 4));
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const found: string[] = [];
  const iso = (m: number, d: number) => `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  for (const m of text.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi)) found.push(iso(months.indexOf(m[1].toLowerCase()) + 1, Number(m[2])));
  for (const m of text.matchAll(/\b(\d{1,2})[/-](\d{1,2})(?:st|nd|rd|th)?(?:[/-]\d{2,4})?\b/g)) if (Number(m[1]) <= 12 && Number(m[2]) <= 31) found.push(iso(Number(m[1]), Number(m[2])));
  const sent = receivedAt.slice(0, 10);
  const later = found.filter((d) => d >= sent).sort();
  return later.length > 0 ? later[later.length - 1] : null;
}

export async function readAwayNotice(msg: AwayMessage): Promise<AwayReading> {
  const text = msg.text.slice(0, 4000);
  if (claudeConfigured()) {
    try {
      const sent = new Date(msg.receivedAt).toLocaleString("en-US", { timeZone: APP_TIMEZONE, weekday: "long", month: "numeric", day: "numeric", year: "numeric" });
      const response = await new Anthropic().messages.create({
        model: "claude-haiku-4-5",
        max_tokens: 500,
        output_config: { format: { type: "json_schema", schema: SCHEMA } },
        system:
          "You read one email that came back after we sent a price sheet. Decide if it is an automatic out-of-office / away reply (or a person clearly saying they are away), and when they are back. " +
          "back_on is the first day they will be reading email again: 'back Monday 12/14' is 12/14, 'out through Sunday 12/6' is 12/7, 'out 11/30 to 12/8, back 12/9' is 12/9, 'returning Monday morning' is that coming Monday. " +
          "Use the calendar given to turn weekdays into dates. If no return day is stated, back_on is null. A normal business reply, a question or a complaint is NOT an out-of-office.",
        messages: [{ role: "user", content: `<sent>${sent}</sent>\n<calendar>\n${calendarFrom(msg.receivedAt)}\n</calendar>\n<subject>${msg.subject}</subject>\n<email>\n${text}\n</email>` }],
      });
      const block = response.content.find((b) => b.type === "text");
      if (block && block.type === "text") {
        const r = JSON.parse(block.text) as { is_out_of_office: boolean; back_on: string | null; note: string };
        return { away: r.is_out_of_office, backOn: r.back_on && /^\d{4}-\d{2}-\d{2}$/.test(r.back_on) ? r.back_on : null, note: r.note ?? "" };
      }
    } catch {
      // fall back to the plain reading below
    }
  }
  return { away: AUTO_SUBJECT.test(msg.subject) || msg.autoReplied === true || AWAY_BODY.test(text), backOn: guessBackOn(text, msg.receivedAt), note: "" };
}

// Writes the address down until its return day. Returns that day.
export async function recordAway(db: SupabaseClient, msg: AwayMessage, reading: AwayReading, source: string): Promise<string> {
  const sent = msg.receivedAt.slice(0, 10) || todayISO();
  let backOn = reading.backOn && reading.backOn > sent ? reading.backOn : addDays(sent, DEFAULT_HOLD_DAYS);
  const cap = addDays(todayISO(), MAX_HOLD_DAYS);
  if (backOn > cap) backOn = cap;
  await db.from("away_contacts").upsert({ email: msg.fromEmail.toLowerCase(), back_on: backOn, noted_at: new Date().toISOString(), note: reading.note.slice(0, 300) || null, source });
  return backOn;
}

// Which of these addresses are away right now (before their return day). Quietly empty if the table isn't there yet.
export async function awayEmails(db: SupabaseClient, emails: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const today = todayISO();
    const { data, error } = await db.from("away_contacts").select("email, back_on").gt("back_on", today);
    if (error) return out;
    const wanted = new Set(emails.map((e) => e.toLowerCase()));
    for (const r of (data ?? []) as { email: string; back_on: string }[]) if (wanted.has(r.email.toLowerCase())) out.set(r.email.toLowerCase(), r.back_on);
  } catch {
    // never block a send
  }
  return out;
}
