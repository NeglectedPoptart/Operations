import { takeBatchSlot } from "./pace";
import type { SupabaseClient } from "@supabase/supabase-js";
import { stopClient } from "@/lib/stopClient";
import { APP_TIMEZONE, todayISO } from "../dates";
import { appBaseUrl } from "../carrierRates/token";
import { awayEmails } from "../mail/away";
import { carrierCc } from "@/lib/carrierCc";
import { sendEmail } from "./graph";
import type { Agent } from "./types";

// The POD Requests agent. Once a day (9:00 AM Central by default, never on Sundays) it emails each carrier one message
// listing every load they have marked delivered where we still don't have the signed proof of delivery (POD).
// A load drops off the list the moment its POD is in (the carrier uploads it, it arrives by email, or staff mark it done).

export interface PodRequestsContext {
  // Run now from the Agents page: send immediately, whatever day and time it is.
  force: boolean;
  log: (kind: string, message: string) => Promise<void>;
  notify: (title: string, body: string) => Promise<void>;
  notes: string[];
}

type Row = Record<string, unknown>;

function splitEmails(value: string | null | undefined): string[] {
  return [...new Set((value ?? "").split(/[;,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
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

function shortDate(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "";
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function loadLines(load: Row, n: number): string[] {
  const stops = [...((load.load_stops as Row[]) ?? [])].sort((a, b) => (a.position as number) - (b.position as number));
  const orders = stops.map((s) => (s.order_number ? `#${s.order_number}` : null)).filter(Boolean);
  const pos = stops.map((s) => s.po_number).filter(Boolean);
  const head = `${n}) ${orders.join(", ") || "Load"}${pos.length ? ` (PO ${pos.join(", ")})` : ""}${load.loading_date ? ` - loaded ${shortDate(load.loading_date)}` : ""}`;
  const drops = stops.map((s) => {
    const where = [stopClient(s), [s.destination_city, s.destination_state].filter(Boolean).join(", ")].filter(Boolean).join(" - ");
    const when = shortDate(s.delivery_date);
    return where ? `     Delivered to: ${where}${when ? ` (${when})` : ""}` : "";
  });
  return [head, ...drops.filter(Boolean)];
}

interface CarrierGroup {
  name: string;
  to: string[];
  loads: Row[];
}

function buildEmail(g: CarrierGroup, test: boolean): { subject: string; body: string } {
  const [y, m, d] = todayISO().split("-").map(Number);
  const one = g.loads.length === 1;
  const subject = `${test ? "[TEST] " : ""}POD needed - ${one ? "1 load" : `${g.loads.length} loads`} - ${g.name} - ${m}/${d}/${y}`;
  const body = [
    `Hi ${g.name},`,
    "",
    one
      ? "This load is marked delivered, but we don't have the signed proof of delivery (POD) yet:"
      : "These loads are marked delivered, but we don't have the signed proof of delivery (POD) yet:",
    "",
    ...g.loads.flatMap((load, i) => [...loadLines(load, i + 1), ""]),
    `Please reply to this email with the signed POD attached, or upload it in HOPS: ${appBaseUrl()}/logistics/broker-pending`,
    "",
    "Thank you,",
    "Harvest Best Inc. Logistics",
  ];
  return { subject, body: body.join("\n") };
}

export async function runPodRequests(db: SupabaseClient, agent: Agent, ctx: PodRequestsContext): Promise<number> {
  const now = new Date();
  const { weekday, minutes } = centralNow(now);
  const today = todayISO();
  const startMin = minutesOf(agent.config.window_start, 9 * 60);
  const testTo = (agent.config.test_to ?? []).filter((e) => e.includes("@"));

  // Not on Sundays, and not before the send time. Catches up later in the day if a run was missed.
  if (!ctx.force && (weekday === "Sun" || minutes < startMin)) return 0;

  const stateKey = `pod_requests:${testTo.length > 0 ? "test:" : ""}${today}`;
  if (!ctx.force) {
    const { data: done } = await db.from("agent_state").select("key").eq("key", stateKey).maybeSingle();
    if (done) return 0;
  }

  // Marked delivered, waiting on the POD. A POD the carrier already uploaded (waiting on our review) isn't missing.
  const { data: loads, error } = await db
    .from("loads")
    .select("id, broker_id, loading_date, pod_pending, pod_submitted_at, brokers(name, followup_email), load_stops(position, order_number, po_number, client_name, deliver_to, destination_city, destination_state, delivery_date)")
    .eq("status", "on_the_road")
    .eq("pod_pending", true)
    .is("pod_submitted_at", null)
    .order("loading_date", { ascending: true });
  if (error) {
    await ctx.log("error", `Couldn't read loads: ${error.message}`);
    if (ctx.force) ctx.notes.push(error.message);
    return 0;
  }

  const groups = new Map<string, CarrierGroup>();
  const noCarrier: string[] = [];
  const noEmail = new Set<string>();
  for (const load of (loads ?? []) as unknown as Row[]) {
    const broker = (Array.isArray(load.brokers) ? load.brokers[0] : load.brokers) as { name?: string; followup_email?: string | null } | null;
    if (!load.broker_id || !broker) {
      noCarrier.push(String(load.id));
      continue;
    }
    const to = splitEmails(broker.followup_email);
    if (to.length === 0) {
      noEmail.add(broker.name ?? "a carrier");
      continue;
    }
    const key = load.broker_id as string;
    const g = groups.get(key) ?? { name: broker.name ?? "there", to, loads: [] };
    g.loads.push(load);
    groups.set(key, g);
  }

  const stamp = () => db.from("agent_state").upsert({ key: stateKey, value: now.toISOString(), updated_at: now.toISOString() });

  if (groups.size === 0) {
    const why = noEmail.size > 0 ? `No email on file for: ${[...noEmail].join(", ")} (add one on Logistics > Carriers).` : "No delivered loads are waiting on a POD.";
    if (noEmail.size > 0) await ctx.log("skipped", why);
    if (ctx.force) ctx.notes.push(why);
    await stamp();
    return 0;
  }

  // ---- test mode: one sample to the test address, nothing goes to a carrier ----
  if (testTo.length > 0) {
    const sample = [...groups.values()][0];
    const email = buildEmail(sample, true);
    await sendEmail({ to: testTo, subject: email.subject, body: email.body });
    await stamp();
    await ctx.log("sent", `Test POD request (as ${sample.name}, ${sample.loads.length} load${sample.loads.length === 1 ? "" : "s"}) sent to ${testTo.join(", ")} - no carrier was emailed.`);
    return 1;
  }

  // Carriers already asked today: when one pass is full, the next one carries on with the rest.
  const sentKey = `pod_sent:${today}`;
  const { data: sentRow } = await db.from("agent_state").select("value").eq("key", sentKey).maybeSingle();
  const asked = new Set<string>(((sentRow?.value as string | null) ?? "").split(",").filter(Boolean));
  let cutShort = false;
  let sent = 0;
  for (const [brokerId, g] of groups) {
    if (!ctx.force && asked.has(brokerId)) continue;
    try {
      const away = await awayEmails(db, g.to);
      const to = g.to.filter((e) => !away.has(e));
      if (to.length === 0) {
        await ctx.log("skipped", `${g.name}: ${g.to.join(", ")} ${g.to.length === 1 ? "is" : "are"} out of the office - not emailed today.`);
        continue;
      }
      if (!takeBatchSlot()) {
        cutShort = true;
        break;
      }
      const email = buildEmail(g, false);
      await sendEmail({ to, cc: carrierCc(to), subject: email.subject, body: email.body });
      sent++;
      asked.add(brokerId);
      await db.from("agent_state").upsert({ key: sentKey, value: [...asked].join(","), updated_at: new Date().toISOString() });
      await ctx.log("sent", `POD request sent to ${g.name} (${to.join(", ")}) for ${g.loads.length} load${g.loads.length === 1 ? "" : "s"}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await ctx.log("error", `POD request to ${g.name} failed: ${message}`);
      if (ctx.force) ctx.notes.push(`${g.name}: ${message}`);
    }
  }
  if (noEmail.size > 0) await ctx.log("skipped", `No email on file for: ${[...noEmail].join(", ")} - their delivered loads still need a POD.`);
  if (!cutShort) await stamp();
  return sent;
}
