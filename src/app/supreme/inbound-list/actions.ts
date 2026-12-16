"use server";

import { revalidatePath } from "next/cache";
import { personName } from "@/lib/displayName";
import { DAILY_INBOUND_COLUMNS, readDailyInboundScreenshot } from "@/lib/agents/dailyInboundScreenshot";
import { graphConfigured } from "@/lib/agents/graph";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { REPACK_EMAILS_KEY } from "@/lib/repackRequests";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";

export type InboundMark = "none" | "black" | "yellow" | "green";

const SETUP = "The Inbound List isn't set up yet - run migration 223.";

async function supreme() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) return { supabase, user: null };
  return { supabase, user };
}

const keyOf = (r: { whse?: string | null; type?: string | null; document?: string | null; truck_ref?: string | null }) => [r.whse, r.type, r.document, r.truck_ref].map((v) => (v ?? "").trim().toLowerCase()).join("|");

// Reads the pasted screenshot and makes it the list for that day: the rows replace what was there, but a line that is still on the list
// keeps its colour and note.
export async function saveInboundScreenshot(listDate: string, base64: string, mediaType: string): Promise<{ ok: true; rows: number; kept: number } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyInboundScreenshot(base64, mediaType);
  if ("error" in read) return read;

  const { data: old, error: oldError } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_inbound_rows/.test(oldError.message) ? SETUP : oldError.message };
  const carried = new Map<string, { mark: string; note: string | null; ot: boolean }[]>();
  for (const o of (old ?? []) as { whse: string | null; type: string | null; document: string | null; truck_ref: string | null; mark: string; note: string | null; ot_required?: boolean }[]) {
    if (o.mark === "none" && !o.note && !o.ot_required) continue;
    const k = keyOf(o);
    carried.set(k, [...(carried.get(k) ?? []), { mark: o.mark, note: o.note, ot: !!o.ot_required }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(keyOf(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null, ...(carry?.ot ? { ot_required: true } : {}) };
    for (const c of DAILY_INBOUND_COLUMNS) row[c] = cells[c]?.toString().trim() || null;
    return row;
  });

  const { error: delError } = await supabase.from("daily_inbound_rows").delete().eq("list_date", listDate);
  if (delError) return { error: delError.message };
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("daily_inbound_rows").insert(rows.slice(i, i + 200));
    if (error) return { error: error.message };
  }
  revalidatePath("/supreme/inbound-list");
  return { ok: true, rows: rows.length, kept };
}

export async function setInboundMark(id: string, mark: InboundMark): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!["none", "black", "yellow", "green"].includes(mark)) return { error: "Unknown colour." };
  const { error } = await supabase.from("daily_inbound_rows").update({ mark }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function setInboundOt(id: string, ot: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ ot_required: ot }).eq("id", id);
  return error ? { error: /ot_required/.test(error.message) ? "Run migration 224 first (OT required)." : error.message } : { ok: true };
}

export async function setInboundNote(id: string, note: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ note: note.trim() || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function clearInboundDay(listDate: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").delete().eq("list_date", listDate);
  if (error) return { error: error.message };
  revalidatePath("/supreme/inbound-list");
  return { ok: true };
}

// ---- OT email -------------------------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

interface OtRow {
  whse: string | null;
  type: string | null;
  document: string | null;
  truck_ref: string | null;
  sender: string | null;
  name: string | null;
  from_place: string | null;
  shipped: string | null;
  rec_date: string | null;
  status: string | null;
  qty: string | null;
  pallets: string | null;
  note: string | null;
}

function otLine(r: OtRow): string {
  return [r.type && r.document ? `${r.type} ${r.document}` : r.document || r.type, r.name, r.from_place && `from ${r.from_place}`, r.truck_ref && `Truck/Ref ${r.truck_ref}`, r.qty && `${r.qty} cases`, r.pallets && `${r.pallets} pallets`, r.whse && r.whse !== "01" ? `Whse ${r.whse}` : null, r.note && `Note: ${r.note}`]
    .filter(Boolean)
    .join(" - ");
}

export async function otEmailPreview(listDate: string): Promise<{ lines: string[] }> {
  const { supabase, user } = await supreme();
  if (!user) return { lines: [] };
  const { data } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  return { lines: ((data ?? []) as OtRow[]).map(otLine) };
}

// Emails the OT-required lines of the day to the same people the repack requests go to - now, or at the time chosen.
export async function sendOtEmail(listDate: string, input: { to: string; message: string; sendAt?: string }): Promise<{ ok: true; sentTo: string[]; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data, error } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  if (error) return { error: error.message };
  const rows = (data ?? []) as OtRow[];
  if (rows.length === 0) return { error: "No lines are marked OT required for this day." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  const subject = `OT Required - ${dayName(listDate)}`;
  const intro = `Overtime will be required for the following inbound${rows.length === 1 ? "" : "s"} on ${dayName(listDate)}. Please plan the crew to receive ${rows.length === 1 ? "it" : "them"}.`;
  const text = ["Hi,", "", intro, "", ...rows.map((r, i) => `${i + 1}) ${otLine(r)}`), ...(message ? ["", message] : []), "", "Thank you,", by, "Harvest Best Inc."].join("\n");
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p><b>${esc(intro)}</b></p>
<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6">${["Document", "Truck / Ref", "Name", "From", "Qty", "Pallets", "Status", "Note"].map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${rows
    .map((r) => `<tr><td style="${cell}">${esc([r.type, r.document].filter(Boolean).join(" "))}</td><td style="${cell}">${esc(r.truck_ref ?? "")}</td><td style="${cell}">${esc(r.name ?? "")}</td><td style="${cell}">${esc(r.from_place ?? "")}</td><td style="${cell}text-align:right">${esc(r.qty ?? "")}</td><td style="${cell}text-align:right">${esc(r.pallets ?? "")}</td><td style="${cell}">${esc(r.status ?? "")}</td><td style="${cell}">${esc(r.note ?? "")}</td></tr>`)
    .join("")}</table>
${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(by)}<br>Harvest Best Inc.</p>
</div>`;

  let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
  try {
    sent = await sendOrSchedule(supabase, { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html }, { sendAtLocal: input.sendAt, kind: "ot_request", ref: { list_date: listDate }, createdBy: by });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  return { ok: true, sentTo: to, ...(sent.scheduled ? { scheduledFor: sent.when } : {}) };
}
