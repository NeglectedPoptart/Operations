"use server";

import { personName } from "@/lib/displayName";
import { graphConfigured } from "@/lib/agents/graph";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import type { EmailGroup } from "@/lib/emailGroups";
import { buildListEmail, COLOURS, type Colour, type InboundLine, type OrderLine } from "@/lib/listEmail";
import { isReadyOrder, readyKeys } from "@/lib/readyOrders";
import { isSupremeUser } from "@/lib/roles";
import { inboundsFor } from "@/lib/pendingInboundServer";
import { allArrived } from "@/lib/pendingInbound";
import { createClient } from "@/lib/supabase/server";

// The In/Out List breakdown email to an email group (Database > Email Groups). Supreme only.

export interface ListEmailInput {
  listDate: string;
  orders: boolean;
  inbounds: boolean;
  colours: Colour[];
  tomorrow: boolean;
  shipped: boolean;
  groupIds: string[];
  message: string;
  sendAt?: string;
}

async function supreme() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user: user && isSupremeUser(user.email ?? null) ? user : null };
}

const NOT_ALLOWED = "Only the Supreme account can send this.";

export async function listEmailGroups(): Promise<{ groups: EmailGroup[] } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: NOT_ALLOWED };
  const { data, error } = await supabase.from("email_groups").select("id, name, emails").order("name", { ascending: true });
  return error ? { error: error.message } : { groups: (data ?? []) as EmailGroup[] };
}

async function build(input: ListEmailInput) {
  const { supabase, user } = await supreme();
  if (!user) return { error: NOT_ALLOWED };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.listDate)) return { error: "Pick the day this list is for." };
  if (!input.orders && !input.inbounds) return { error: "Tick Orders, Inbounds or both." };
  const colours = COLOURS.filter((c) => input.colours.includes(c));
  if (colours.length === 0) return { error: "Tick at least one colour." };

  const read = (table: string) => supabase.from(table).select("*").eq("list_date", input.listDate).order("position", { ascending: true });
  const [orderRes, inboundRes] = await Promise.all([input.orders ? read("daily_order_rows") : null, input.inbounds ? read("daily_inbound_rows") : null]);
  if (orderRes?.error) return { error: orderRes.error.message };
  if (inboundRes?.error) return { error: inboundRes.error.message };

  let orders = orderRes ? (orderRes.data as OrderLine[]) : null;
  if (orders) {
    // Ready on the Logistics List counts as green, the same as on the page.
    const { data: loads } = await supabase.from("loads").select("load_stops(order_number, po_number)").eq("ready_to_load", true).neq("status", "canceled").order("created_at", { ascending: false }).limit(500);
    const ready = readyKeys((loads ?? []).flatMap((l) => (l.load_stops ?? []) as { order_number: string | null; po_number: string | null }[]));
    orders = orders.map((r) => (r.mark !== "black" && isReadyOrder(ready, r) ? { ...r, mark: "green" } : r));
  }

  const pendingFrom = orders ? await inboundsFor(supabase, input.listDate) : [];
  // A Pending order whose inbounds are all in counts as green, the same as on the page.
  if (orders) orders = orders.map((r) => (r.mark === "yellow" && allArrived(r.pending_on, pendingFrom) ? { ...r, mark: "green" } : r));
  const by = await personName(supabase, user);
  const dayLabel = new Date(`${input.listDate}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  const email = buildListEmail(
    { orders, inbounds: inboundRes ? (inboundRes.data as InboundLine[]) : null, pendingFrom },
    { dayLabel, colours, tomorrow: input.tomorrow, shipped: input.shipped, message: input.message, sentBy: by },
  );
  return { supabase, user, by, email };
}

export async function previewListEmail(input: ListEmailInput): Promise<{ subject: string; html: string; count: number } | { error: string }> {
  const built = await build(input);
  if ("error" in built) return { error: built.error! };
  return { subject: built.email.subject, html: built.email.html, count: built.email.count };
}

export async function sendListEmail(input: ListEmailInput): Promise<{ sentTo: string[]; scheduledFor?: string } | { error: string }> {
  const built = await build(input);
  if ("error" in built) return { error: built.error! };
  const { supabase, user, by, email } = built;
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };
  if (email.count === 0) return { error: "Nothing matches what you ticked." };
  const { data: groups, error } = await supabase.from("email_groups").select("emails").in("id", input.groupIds);
  if (error) return { error: error.message };
  const to = [...new Set((groups ?? []).flatMap((g) => (g.emails as string[]) ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Pick an email group with at least one address." };
  const me = user.email?.toLowerCase();
  try {
    const sent = await sendOrSchedule(
      supabase,
      { to, cc: me && !to.includes(me) ? [me] : undefined, subject: email.subject, body: email.text, html: email.html },
      { sendAtLocal: input.sendAt, kind: "list_update", ref: { list_date: input.listDate }, createdBy: by },
    );
    return { sentTo: to, ...(sent.scheduled ? { scheduledFor: sent.when } : {}) };
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }
}
