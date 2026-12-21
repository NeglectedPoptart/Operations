import { takeBatchSlot } from "./pace";
import type { SupabaseClient } from "@supabase/supabase-js";
import { APP_TIMEZONE, isoDateOf, mondayOf, todayISO } from "../dates";
import { awayEmails } from "../mail/away";
import { carrierCc } from "@/lib/carrierCc";
import { sendEmail } from "./graph";
import type { Agent } from "./types";

// The Statement Requests agent. Every Monday morning (7:00 AM Central by default) it emails each active carrier's
// accounting contact (the broker contact when there is no accounting contact) asking for their statement, then every
// 2 hours until 6:00 PM. If the statement still hasn't come, the next weekday it starts again at 7:00 AM, and so on
// until it arrives. A carrier is done the moment its statement has been read (the Freight Statements agent reads the
// emailed statement, adds the invoices to Accounting > Logistics Invoicing and stamps the carrier's last statement date).

export interface StatementRequestsContext {
  // Run now from the Agents page: send the round immediately, whatever day and time it is.
  force: boolean;
  log: (kind: string, message: string) => Promise<void>;
  notify: (title: string, body: string) => Promise<void>;
  notes: string[];
}

const MAX_PER_RUN = 12;
const MAX_PER_FORCED_RUN = 40;

function splitEmails(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@")))];
}

function minutesOf(hhmm: string | undefined, fallback: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}

function centralNow(now: Date): { weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

interface Carrier {
  id: string;
  name: string;
  to: string[];
  greeting: string;
  viaAccounting: boolean;
  lastStatementAt: string | null;
}

function buildEmail(c: Carrier, round: { sends: number; roundStart: string }, test: boolean): { subject: string; body: string } {
  const [y, m, d] = todayISO().split("-").map(Number);
  const reminder = round.sends > 0;
  const subject = `${test ? "[TEST] " : ""}${reminder ? "Reminder: " : ""}Statement request - ${c.name} - ${m}/${d}/${y}`;
  const body = [
    `Hi ${c.greeting},`,
    "",
    reminder
      ? "We haven't received your statement yet. Could you please send it today?"
      : "Could you please send us your current statement of open invoices for Harvest Best Inc.?",
    "",
    "Just reply to this email with the statement attached (PDF, Excel or CSV all work). It is read automatically and added to our records, so there is nothing else to fill in.",
    "",
    "Thank you,",
    "Harvest Best Inc. Accounting",
  ].join("\n");
  return { subject, body };
}

export async function runStatementRequests(db: SupabaseClient, agent: Agent, ctx: StatementRequestsContext): Promise<number> {
  const now = new Date();
  const { weekday, minutes } = centralNow(now);
  const today = todayISO();
  const startMin = minutesOf(agent.config.window_start, 7 * 60);
  const endMin = minutesOf(agent.config.window_end, 18 * 60);
  const repeatMs = Math.max(15, agent.config.repeat_minutes ?? 120) * 60_000;
  const testTo = (agent.config.test_to ?? []).filter((e) => e.includes("@"));

  const isWeekday = weekday !== "Sat" && weekday !== "Sun";
  const inWindow = minutes >= startMin && minutes <= endMin;
  if (!ctx.force && (!isWeekday || minutes < startMin)) return 0;

  const { data: brokers, error: brokerError } = await db
    .from("brokers")
    .select("id, name, followup_email, accounting_contact_name, accounting_contact_email, broker_contact_name, last_statement_checked_at")
    .eq("active", true)
    .order("name");
  if (brokerError) {
    const why = /column .* does not exist|schema cache/i.test(brokerError.message) ? "Carrier profiles aren't set up yet (run migration 198)." : brokerError.message;
    await ctx.log("skipped", why);
    if (ctx.force) ctx.notes.push(why);
    return 0;
  }

  const carriers: Carrier[] = [];
  const noEmail: string[] = [];
  for (const b of (brokers ?? []) as Record<string, string | null>[]) {
    const accounting = splitEmails(b.accounting_contact_email);
    const to = accounting.length > 0 ? accounting : splitEmails(b.followup_email);
    if (to.length === 0) {
      noEmail.push(b.name as string);
      continue;
    }
    const contact = accounting.length > 0 ? b.accounting_contact_name : b.broker_contact_name;
    carriers.push({ id: b.id as string, name: b.name as string, to, greeting: contact?.trim() || "there", viaAccounting: accounting.length > 0, lastStatementAt: b.last_statement_checked_at });
  }
  if (carriers.length === 0) {
    const why = "No active carrier has an email yet - add an accounting or broker contact on Logistics > Carriers.";
    await ctx.log("skipped", why);
    if (ctx.force) ctx.notes.push(why);
    return 0;
  }

  // ---- test mode: one sample email to the test address, once a day ----
  if (testTo.length > 0) {
    const key = `statement_requests:test:${today}`;
    const { data: done } = await db.from("agent_state").select("key").eq("key", key).maybeSingle();
    if (done && !ctx.force) return 0;
    const sample = carriers[0];
    const email = buildEmail(sample, { sends: 0, roundStart: today }, true);
    await sendEmail({ to: testTo, subject: email.subject, body: email.body });
    await db.from("agent_state").upsert({ key, value: now.toISOString(), updated_at: now.toISOString() });
    await ctx.log("sent", `Test statement request (as ${sample.name}) sent to ${testTo.join(", ")} - no carrier was emailed.`);
    return 1;
  }

  // ---- where each carrier stands ----
  const { data: openRows, error: rowError } = await db.from("statement_requests").select("*").is("completed_at", null);
  if (rowError) {
    const why = "Statement requests aren't set up yet (run migration 198).";
    await ctx.log("skipped", why);
    if (ctx.force) ctx.notes.push(why);
    return 0;
  }
  const openByBroker = new Map((openRows ?? []).map((r) => [r.broker_id as string, r as Record<string, unknown>]));
  const monday = mondayOf(today);

  // Monday (or Run now): a new round for every carrier that doesn't already have one going.
  if (ctx.force || weekday === "Mon") {
    for (const c of carriers) {
      if (openByBroker.has(c.id)) continue;
      // Already sent a statement today or earlier this round: nothing to ask.
      if (c.lastStatementAt && isoDateOf(c.lastStatementAt) >= (ctx.force ? today : monday)) continue;
      const { data: row, error } = await db.from("statement_requests").upsert({ broker_id: c.id, round_start: ctx.force ? today : monday }, { onConflict: "broker_id,round_start", ignoreDuplicates: false }).select("*").single();
      if (!error && row && !row.completed_at) openByBroker.set(c.id, row as Record<string, unknown>);
    }
  }

  const due: { carrier: Carrier; row: Record<string, unknown>; last: number }[] = [];
  const waiting: Carrier[] = [];
  for (const c of carriers) {
    const row = openByBroker.get(c.id);
    if (!row) continue;
    // Their statement has been read since this round began: done.
    if (c.lastStatementAt && isoDateOf(c.lastStatementAt) >= (row.round_start as string)) {
      await db.from("statement_requests").update({ completed_at: now.toISOString() }).eq("id", row.id as string);
      await db.from("brokers").update({ request_statement: false }).eq("id", c.id);
      await ctx.log("info", `${c.name}'s statement arrived - no more requests.`);
      continue;
    }
    waiting.push(c);
    const last = row.last_sent_at ? new Date(row.last_sent_at as string).getTime() : 0;
    if (!ctx.force && (!inWindow || now.getTime() - last < repeatMs)) continue;
    due.push({ carrier: c, row, last });
  }

  // Friday after the window closes: say who still hasn't sent one, once.
  if (!ctx.force && weekday === "Fri" && minutes > endMin) {
    const key = `statement_requests:summary:${today}`;
    const { data: told } = await db.from("agent_state").select("key").eq("key", key).maybeSingle();
    if (!told && (waiting.length > 0 || noEmail.length > 0)) {
      await db.from("agent_state").upsert({ key, value: now.toISOString(), updated_at: now.toISOString() });
      const body = [
        waiting.length > 0 ? `${waiting.length} carrier${waiting.length === 1 ? "" : "s"} still haven't sent a statement: ${waiting.map((c) => c.name).join(", ")}. The requests start again Monday at ${Math.floor(startMin / 60)}:${String(startMin % 60).padStart(2, "0")}.` : "",
        noEmail.length > 0 ? `No email on file for: ${noEmail.join(", ")}.` : "",
      ].filter(Boolean).join(" ");
      await ctx.log("info", body);
      await ctx.notify("Statement requests", body);
    }
  }

  due.sort((a, b) => a.last - b.last);
  let sent = 0;
  for (const d of due.slice(0, ctx.force ? MAX_PER_FORCED_RUN : MAX_PER_RUN)) {
    const { carrier, row } = d;
    try {
      // Someone on an out-of-office reply isn't emailed until they're back.
      const away = await awayEmails(db, carrier.to);
      const to = carrier.to.filter((e) => !away.has(e));
      if (to.length === 0) {
        await ctx.log("skipped", `${carrier.name}: ${carrier.to.join(", ")} ${carrier.to.length === 1 ? "is" : "are"} out of the office - will ask again when back.`);
        continue;
      }
      if (!takeBatchSlot()) break;
      const sends = (row.sends as number | undefined) ?? 0;
      const email = buildEmail(carrier, { sends, roundStart: row.round_start as string }, false);
      await sendEmail({ to, cc: carrierCc(to), subject: email.subject, body: email.body });
      const stamp = new Date().toISOString();
      await db
        .from("statement_requests")
        .update({ sends: sends + 1, first_sent_at: (row.first_sent_at as string | null) ?? stamp, last_sent_at: stamp })
        .eq("id", row.id as string);
      if (sends === 0) await db.from("brokers").update({ request_statement: true }).eq("id", carrier.id);
      sent++;
      await ctx.log("sent", sends === 0 ? `Statement request sent to ${carrier.name} (${to.join(", ")}${carrier.viaAccounting ? "" : " - broker contact, no accounting contact set"}).` : `Reminder ${sends} sent to ${carrier.name} - still no statement.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await ctx.log("error", `Statement request to ${carrier.name} failed: ${message}`);
      if (ctx.force) ctx.notes.push(`${carrier.name}: ${message}`);
    }
  }
  return sent;
}
