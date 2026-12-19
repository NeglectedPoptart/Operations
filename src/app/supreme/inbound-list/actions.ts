"use server";

import { revalidatePath } from "next/cache";
import { personName } from "@/lib/displayName";
import { DAILY_INBOUND_COLUMNS, readDailyInboundScreenshot } from "@/lib/agents/dailyInboundScreenshot";
import { DAILY_ORDER_COLUMNS, readDailyOrdersScreenshot } from "@/lib/agents/dailyOrdersScreenshot";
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

// Lines that are already finished don't belong on the day's list: a PO that says Received, an order that says Shipped.
const saysDone = (status: unknown, word: RegExp) => {
  const s = String(status ?? "");
  return word.test(s) && !/\bnot\b/i.test(s);
};

const keyOf = (r: { whse?: string | null; type?: string | null; document?: string | null; truck_ref?: string | null }) => [r.whse, r.type, r.document, r.truck_ref].map((v) => (v ?? "").trim().toLowerCase()).join("|");

// Reads the pasted screenshot and makes it the list for that day: the rows replace what was there, but a line that is still on the list
// keeps its colour and note.
export async function saveInboundScreenshot(listDate: string, base64: string, mediaType: string): Promise<{ ok: true; rows: number; kept: number; skipped: number } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyInboundScreenshot(base64, mediaType);
  if ("error" in read) return read;
  const all = read.rows;
  read.rows = all.filter((c) => !(/^po$/i.test(String(c.type ?? "").trim()) && saysDone(c.status, /\breceived\b/i)));
  const skipped = all.length - read.rows.length;

  const { data: old, error: oldError } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_inbound_rows/.test(oldError.message) ? SETUP : oldError.message };
  const carried = new Map<string, { mark: string; note: string | null; ot: boolean; truck: number | null; tomorrow: boolean; direct: boolean | null; mexico: boolean | null; need: boolean | null; shipped: boolean }[]>();
  for (const o of (old ?? []) as { whse: string | null; type: string | null; document: string | null; truck_ref: string | null; mark: string; note: string | null; ot_required?: boolean; truck_group?: number | null; for_tomorrow?: boolean; direct_override?: boolean | null; mexico_override?: boolean | null; need_today?: boolean | null; direct_shipped?: boolean }[]) {
    if (o.mark === "none" && !o.note && !o.ot_required && !o.truck_group && !o.for_tomorrow && o.direct_override == null && o.mexico_override == null && o.need_today == null && !o.direct_shipped) continue;
    const k = keyOf(o);
    carried.set(k, [...(carried.get(k) ?? []), { mark: o.mark, note: o.note, ot: !!o.ot_required, truck: o.truck_group ?? null, tomorrow: !!o.for_tomorrow, direct: o.direct_override ?? null, mexico: o.mexico_override ?? null, need: o.need_today ?? null, shipped: !!o.direct_shipped }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(keyOf(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null, ...(carry?.ot ? { ot_required: true } : {}), ...(carry?.truck ? { truck_group: carry.truck } : {}), ...(carry?.tomorrow ? { for_tomorrow: true } : {}), ...(carry?.direct != null ? { direct_override: carry.direct } : {}), ...(carry?.mexico != null ? { mexico_override: carry.mexico } : {}), ...(carry?.need != null ? { need_today: carry.need } : {}), ...(carry?.shipped ? { direct_shipped: true } : {}) };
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
  return { ok: true, rows: rows.length, kept, skipped };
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

// Moves a line to the "For tomorrow" table at the bottom of the page (or back).
export async function setInboundTomorrow(id: string, on: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ for_tomorrow: on }).eq("id", id);
  return error ? { error: /for_tomorrow/.test(error.message) ? "Run migration 227 first (For tomorrow)." : error.message } : { ok: true };
}

// Moves a line to the Loading direct table, or back to the Warehouse 01 table (overrides the warehouse it prints).
export async function setInboundDirect(id: string, direct: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ direct_override: direct }).eq("id", id);
  return error ? { error: /direct_override/.test(error.message) ? "Run migration 228 first (move to Loading direct)." : error.message } : { ok: true };
}

// Moves a line to the Mexico table, or back to Purchases (overrides the document number it prints).
export async function setInboundMexico(id: string, mexico: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ mexico_override: mexico }).eq("id", id);
  return error ? { error: /mexico_override/.test(error.message) ? "Run migration 230 first (Purchases / Mexico split)." : error.message } : { ok: true };
}

// Marks a line as needed that day (true), not needed that day (false), or clears it (null).
export async function setInboundNeed(id: string, need: boolean | null): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ need_today: need }).eq("id", id);
  return error ? { error: /need_today/.test(error.message) ? "Run migration 231 first (Need / No need)." : error.message } : { ok: true };
}

// Marks a Loading direct line as shipped (it moves to the Shipped list at the bottom), or puts it back.
export async function setInboundShipped(id: string, shipped: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ direct_shipped: shipped }).eq("id", id);
  return error ? { error: /direct_shipped/.test(error.message) ? "Run migration 232 first (Loading direct shipped)." : error.message } : { ok: true };
}

// Puts the chosen lines on one truck (they share a number), or - with group false - takes them off their truck. Billing is per truck.
export async function setInboundTruck(listDate: string, ids: string[], group: boolean): Promise<{ ok: true; truck: number | null } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (ids.length === 0) return { error: "Tick the lines first." };
  let truck: number | null = null;
  if (group) {
    if (ids.length < 2) return { error: "Tick at least two lines that came on the same truck." };
    const { data, error: maxError } = await supabase.from("daily_inbound_rows").select("truck_group").eq("list_date", listDate).not("truck_group", "is", null).order("truck_group", { ascending: false }).limit(1);
    if (maxError) return { error: /truck_group/.test(maxError.message) ? "Run migration 225 first (same-truck lines)." : maxError.message };
    truck = ((data?.[0] as { truck_group?: number } | undefined)?.truck_group ?? 0) + 1;
  }
  const { error } = await supabase.from("daily_inbound_rows").update({ truck_group: truck }).in("id", ids);
  if (error) return { error: /truck_group/.test(error.message) ? "Run migration 225 first (same-truck lines)." : error.message };
  return { ok: true, truck };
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
  id?: string;
  for_tomorrow?: boolean;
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
  truck_group?: number | null;
}

const docOf = (r: OtRow) => (/^po$/i.test((r.type ?? "").trim()) ? `PO${r.document ?? ""}` : [r.type, r.document].filter(Boolean).join(" "));
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => (x ?? "").trim()).filter(Boolean))];
const numOf = (s: string | null) => (s && /^[\d,]*\.?\d+$/.test(s.trim()) ? Number(s.replace(/,/g, "")) : null);
const sumOf = (rows: OtRow[], f: (r: OtRow) => string | null, digits: number): string => {
  const nums = rows.map((r) => numOf(f(r)));
  if (nums.length === 0 || nums.some((n) => n === null)) return uniq(rows.map(f)).join(" + ");
  return (nums as number[]).reduce((a, b) => a + b, 0).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

const addDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const isSunday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay() === 0;

// When tomorrow is a Sunday, the OT lines marked For tomorrow are Sunday OT: they go in their own email, apart from today's OT.
// On any other day everything marked OT goes in the one email, as before.
function otBatches<T extends { for_tomorrow?: boolean }>(listDate: string, rows: T[]): { sunday: boolean; date: string; rows: T[] }[] {
  if (rows.length === 0) return [];
  const tomorrow = addDay(listDate);
  if (!isSunday(tomorrow)) return [{ sunday: false, date: listDate, rows }];
  const today = rows.filter((r) => !r.for_tomorrow);
  const sunday = rows.filter((r) => r.for_tomorrow);
  return [...(today.length ? [{ sunday: false, date: listDate, rows: today }] : []), ...(sunday.length ? [{ sunday: true, date: tomorrow, rows: sunday }] : [])];
}

// What the OT window shows: one entry per email that will go out.
export type OtBatchPreview = { sunday: boolean; label: string; lines: string[] };

// Lines that came on the same truck are one entry - billing is per truck.
interface OtTruck {
  docs: string;
  truckRef: string;
  names: string;
  from: string;
  qty: string;
  pallets: string;
  status: string;
  note: string;
  loads: number;
}
function otTrucks(rows: OtRow[]): OtTruck[] {
  const groups: OtRow[][] = [];
  const byTruck = new Map<number, OtRow[]>();
  for (const r of rows) {
    if (r.truck_group) {
      const g = byTruck.get(r.truck_group);
      if (g) g.push(r);
      else {
        const n = [r];
        byTruck.set(r.truck_group, n);
        groups.push(n);
      }
    } else groups.push([r]);
  }
  return groups.map((g) => ({
    docs: g.map(docOf).join(" / "),
    truckRef: uniq(g.map((r) => r.truck_ref)).join(" / "),
    names: uniq(g.map((r) => r.name)).join(" / "),
    from: uniq(g.map((r) => r.from_place)).join(" / "),
    qty: sumOf(g, (r) => r.qty, 0),
    pallets: sumOf(g, (r) => r.pallets, 2),
    status: uniq(g.map((r) => r.status)).join(" / "),
    note: uniq(g.map((r) => r.note)).join("; "),
    loads: g.length,
  }));
}

function truckLine(t: OtTruck): string {
  return [t.docs, t.names, t.from && `from ${t.from}`, t.truckRef && `Truck/Ref ${t.truckRef}`, t.qty && `${t.qty} cases`, t.pallets && `${t.pallets} pallets`, t.loads > 1 ? `(${t.loads} loads on one truck)` : null, t.note && `Note: ${t.note}`].filter(Boolean).join(" - ");
}

export async function otEmailPreview(listDate: string): Promise<{ batches: OtBatchPreview[] }> {
  const { supabase, user } = await supreme();
  if (!user) return { batches: [] };
  const { data } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  return { batches: otBatches(listDate, (data ?? []) as OtRow[]).map((b) => ({ sunday: b.sunday, label: `${b.sunday ? "Sunday OT email" : "OT email"} - ${dayName(b.date)}`, lines: otTrucks(b.rows).map(truckLine) })) };
}

// Emails the OT-required lines of the day to the same people the repack requests go to - now, or at the time chosen.
export async function sendOtEmail(listDate: string, input: { to: string; message: string; sendAt?: string }): Promise<{ ok: true; sentTo: string[]; emails: number; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data, error } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  if (error) return { error: error.message };
  const batches = otBatches(listDate, (data ?? []) as OtRow[]);
  if (batches.length === 0) return { error: "No lines are marked OT required for this day." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  let emails = 0;
  let scheduledFor: string | undefined;
  for (const b of batches) {
  const loadRows = b.rows;
  const rows = otTrucks(loadRows);
  const subject = `${b.sunday ? "Sunday " : ""}OT Required - ${dayName(b.date)} (${rows.length} truck${rows.length === 1 ? "" : "s"})`;
  const intro = `${b.sunday ? "Sunday overtime" : "Overtime"} will be required for ${rows.length} truck${rows.length === 1 ? "" : "s"} on ${dayName(b.date)}${loadRows.length !== rows.length ? ` (${loadRows.length} loads - some share a truck)` : ""}. Please plan the crew to receive ${rows.length === 1 ? "it" : "them"}.`;
  const text = ["Hi,", "", intro, "", ...rows.map((t, i) => `${i + 1}. ${truckLine(t)}`), ...(message ? ["", message] : []), "", "Thank you,", by, "Harvest Best Inc."].join("\n");
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p><b>${esc(intro)}</b></p>
<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6">${["#", "Document(s)", "Truck / Ref", "Name", "From", "Qty", "Pallets", "Status", "Note"].map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${rows
    .map((t, i) => `<tr><td style="${cell}">${i + 1}</td><td style="${cell}"><b>${esc(t.docs)}</b>${t.loads > 1 ? `<br><span style="color:#555;font-size:12px">${t.loads} loads, one truck</span>` : ""}</td><td style="${cell}">${esc(t.truckRef)}</td><td style="${cell}">${esc(t.names)}</td><td style="${cell}">${esc(t.from)}</td><td style="${cell}text-align:right">${esc(t.qty)}</td><td style="${cell}text-align:right">${esc(t.pallets)}</td><td style="${cell}">${esc(t.status)}</td><td style="${cell}">${esc(t.note)}</td></tr>`)
    .join("")}</table>
${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(by)}<br>Harvest Best Inc.</p>
</div>`;

  let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
  try {
    sent = await sendOrSchedule(supabase, { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html }, { sendAtLocal: input.sendAt, kind: "ot_request", ref: { list_date: listDate, sunday: b.sunday }, createdBy: by });
  } catch (err) {
    return { error: `${emails > 0 ? "The first email went out, but the next one couldn't be sent: " : "Couldn't send the email: "}${err instanceof Error ? err.message : "try again"}` };
  }
  emails++;
  if (sent.scheduled) scheduledFor = sent.when;
  }
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  return { ok: true, sentTo: to, emails, ...(scheduledFor ? { scheduledFor } : {}) };
}

// ---- ETA email to the warehouse ------------------------------------------------------------------------

// Emails the chosen lines (just the document and the note) to the warehouse's contacts - now, or at the time chosen.
export async function sendEtaEmail(listDate: string, input: { ids: string[]; to: string; message: string; sendAt?: string }): Promise<{ ok: true; sentTo: string[]; count: number; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (input.ids.length === 0) return { error: "Tick at least one line to send." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data, error } = await supabase.from("daily_inbound_rows").select("id, document, note, position").eq("list_date", listDate).in("id", input.ids).order("position", { ascending: true });
  if (error) return { error: error.message };
  const lines = ((data ?? []) as { document: string | null; note: string | null }[]).map((r) => ({ doc: (r.document ?? "").trim(), note: (r.note ?? "").trim() })).filter((l) => l.doc);
  if (lines.length === 0) return { error: "None of the ticked lines has a document number." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  const subject = `Inbound ETAs - ${dayName(listDate)}`;
  const text = ["Hi,", "", `Here are the ETAs for the inbounds on ${dayName(listDate)}:`, "", ...lines.map((l) => `${l.doc}${l.note ? ` - ${l.note}` : ""}`), ...(message ? ["", message] : []), "", "Thank you,", by, "Harvest Best Inc."].join("\n");
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p>Here are the ETAs for the inbounds on <b>${esc(dayName(listDate))}</b>:</p>
<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6"><th style="${cell}">Document</th><th style="${cell}">Notes</th></tr>${lines
    .map((l) => `<tr><td style="${cell}"><b>${esc(l.doc)}</b></td><td style="${cell}">${esc(l.note)}</td></tr>`)
    .join("")}</table>
${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(by)}<br>Harvest Best Inc.</p>
</div>`;

  let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
  try {
    sent = await sendOrSchedule(supabase, { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html }, { sendAtLocal: input.sendAt, kind: "eta_update", ref: { list_date: listDate }, createdBy: by });
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  return { ok: true, sentTo: to, count: lines.length, ...(sent.scheduled ? { scheduledFor: sent.when } : {}) };
}

// ---- OT email for the Orders tab --------------------------------------------------------------------------

interface OtOrder {
  for_tomorrow?: boolean;
  wh: string | null;
  order_no: string | null;
  po: string | null;
  customer: string | null;
  name: string | null;
  ship_to: string | null;
  status: string | null;
  truck_id: string | null;
  eta: string | null;
  door: string | null;
  qty: string | null;
  pallets: string | null;
  note: string | null;
}

const orderLine = (o: OtOrder) =>
  [o.order_no && `Order ${o.order_no}`, o.po && `PO ${o.po}`, o.name || o.customer, o.ship_to && `ship to ${o.ship_to}`, o.truck_id && `Truck ${o.truck_id}`, o.eta && `ETA ${o.eta}`, o.door && `Door ${o.door}`, o.qty && `${o.qty} cases`, o.pallets && `${o.pallets} pallets`, o.note && `Note: ${o.note}`].filter(Boolean).join(" - ");

export async function ordersOtEmailPreview(listDate: string): Promise<{ batches: OtBatchPreview[] }> {
  const { supabase, user } = await supreme();
  if (!user) return { batches: [] };
  const { data } = await supabase.from("daily_order_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  return { batches: otBatches(listDate, (data ?? []) as OtOrder[]).map((b) => ({ sunday: b.sunday, label: `${b.sunday ? "Sunday OT email" : "OT email"} - ${dayName(b.date)}`, lines: b.rows.map(orderLine) })) };
}

// Emails the OT-required orders of the day to the same people the repack requests go to - now, or at the time chosen.
export async function sendOrdersOtEmail(listDate: string, input: { to: string; message: string; sendAt?: string }): Promise<{ ok: true; sentTo: string[]; emails: number; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data, error } = await supabase.from("daily_order_rows").select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  if (error) return { error: error.message };
  const batches = otBatches(listDate, (data ?? []) as OtOrder[]);
  if (batches.length === 0) return { error: "No orders are marked OT required for this day." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  let emails = 0;
  let scheduledFor: string | undefined;
  for (const b of batches) {
  const rows = b.rows;
  const n = rows.length;
  const subject = `${b.sunday ? "Sunday " : ""}OT Required - ${dayName(b.date)} (${n} order${n === 1 ? "" : "s"})`;
  const intro = `${b.sunday ? "Sunday overtime" : "Overtime"} will be required to load ${n} order${n === 1 ? "" : "s"} on ${dayName(b.date)}. Please plan the crew for ${n === 1 ? "it" : "them"}.`;
  const text = ["Hi,", "", intro, "", ...rows.map((o, i) => `${i + 1}. ${orderLine(o)}`), ...(message ? ["", message] : []), "", "Thank you,", by, "Harvest Best Inc."].join("\n");
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p><b>${esc(intro)}</b></p>
<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6">${["#", "Order", "PO", "Customer / Name", "Ship To", "Truck ID", "ETA", "Door", "Qty", "Pallets", "Status", "Note"].map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${rows
    .map((o, i) => `<tr><td style="${cell}">${i + 1}</td><td style="${cell}"><b>${esc(o.order_no ?? "")}</b></td><td style="${cell}">${esc(o.po ?? "")}</td><td style="${cell}">${esc(o.name || o.customer || "")}</td><td style="${cell}">${esc(o.ship_to ?? "")}</td><td style="${cell}">${esc(o.truck_id ?? "")}</td><td style="${cell}">${esc(o.eta ?? "")}</td><td style="${cell}">${esc(o.door ?? "")}</td><td style="${cell}text-align:right">${esc(o.qty ?? "")}</td><td style="${cell}text-align:right">${esc(o.pallets ?? "")}</td><td style="${cell}">${esc(o.status ?? "")}</td><td style="${cell}">${esc(o.note ?? "")}</td></tr>`)
    .join("")}</table>
${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(by)}<br>Harvest Best Inc.</p>
</div>`;

  let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
  try {
    sent = await sendOrSchedule(supabase, { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html }, { sendAtLocal: input.sendAt, kind: "ot_request", ref: { list_date: listDate, tab: "orders", sunday: b.sunday }, createdBy: by });
  } catch (err) {
    return { error: `${emails > 0 ? "The first email went out, but the next one couldn't be sent: " : "Couldn't send the email: "}${err instanceof Error ? err.message : "try again"}` };
  }
  emails++;
  if (sent.scheduled) scheduledFor = sent.when;
  }
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: new Date().toISOString() });
  return { ok: true, sentTo: to, emails, ...(scheduledFor ? { scheduledFor } : {}) };
}

// ---- Orders tab (migration 226) ---------------------------------------------------------------------------

const ORDERS_SETUP = "The Orders tab isn't set up yet - run migration 226.";
const orderKey = (r: { wh?: string | null; order_no?: string | null }) => [r.wh, r.order_no].map((v) => (v ?? "").replace(/\*/g, "").trim().toLowerCase()).join("|");

// Reads the pasted orders screenshot and makes it the list for that day; an order that is still on the list keeps its colour, OT flag and note.
export async function saveOrdersScreenshot(listDate: string, base64: string, mediaType: string): Promise<{ ok: true; rows: number; kept: number; skipped: number } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyOrdersScreenshot(base64, mediaType);
  if ("error" in read) return read;
  const all = read.rows;
  read.rows = all.filter((c) => !saysDone(c.status, /\bshipped\b/i));
  const skipped = all.length - read.rows.length;

  const { data: old, error: oldError } = await supabase.from("daily_order_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_order_rows/.test(oldError.message) ? ORDERS_SETUP : oldError.message };
  const carried = new Map<string, { mark: string; note: string | null; ot: boolean; tomorrow: boolean; onSite: string | null; shipped: boolean }[]>();
  for (const o of (old ?? []) as { wh: string | null; order_no: string | null; mark: string; note: string | null; ot_required: boolean; for_tomorrow?: boolean; on_site?: boolean; on_site_at?: string | null; shipped?: boolean }[]) {
    if (o.mark === "none" && !o.note && !o.ot_required && !o.for_tomorrow && !o.on_site && !o.shipped) continue;
    const k = orderKey(o);
    carried.set(k, [...(carried.get(k) ?? []), { mark: o.mark, note: o.note, ot: !!o.ot_required, tomorrow: !!o.for_tomorrow, onSite: o.on_site ? (o.on_site_at ?? "") : null, shipped: !!o.shipped }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(orderKey(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null, ot_required: carry?.ot ?? false, ...(carry?.shipped ? { shipped: true } : {}), ...(carry?.tomorrow ? { for_tomorrow: true } : {}), ...(carry?.onSite != null ? { on_site: true, on_site_at: carry.onSite || null } : {}) };
    for (const c of DAILY_ORDER_COLUMNS) row[c] = cells[c]?.toString().trim() || null;
    return row;
  });

  const { error: delError } = await supabase.from("daily_order_rows").delete().eq("list_date", listDate);
  if (delError) return { error: delError.message };
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("daily_order_rows").insert(rows.slice(i, i + 200));
    if (error) return { error: error.message };
  }
  revalidatePath("/supreme/inbound-list");
  return { ok: true, rows: rows.length, kept, skipped };
}

export async function setOrderMark(id: string, mark: InboundMark): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!["none", "black", "yellow", "green"].includes(mark)) return { error: "Unknown colour." };
  const { error } = await supabase.from("daily_order_rows").update({ mark }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function setOrderOt(id: string, ot: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").update({ ot_required: ot }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function setOrderTomorrow(id: string, on: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").update({ for_tomorrow: on }).eq("id", id);
  return error ? { error: /for_tomorrow/.test(error.message) ? "Run migration 227 first (For tomorrow)." : error.message } : { ok: true };
}

// The truck for this order is on site (stamped with the time), or - with on false - not.
export async function setOrderOnSite(id: string, on: boolean): Promise<{ ok: true; at: string | null } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const at = on ? new Date().toISOString() : null;
  const { error } = await supabase.from("daily_order_rows").update({ on_site: on, on_site_at: at }).eq("id", id);
  return error ? { error: /on_site/.test(error.message) ? "Run migration 229 first (truck on site)." : error.message } : { ok: true, at };
}

// Marks an order as shipped (it moves to the Shipped list at the bottom), or puts it back.
export async function setOrderShipped(id: string, shipped: boolean): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").update({ shipped }).eq("id", id);
  return error ? { error: /shipped/.test(error.message) ? "Run migration 233 first (order shipped)." : error.message } : { ok: true };
}

export async function setOrderNote(id: string, note: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").update({ note: note.trim() || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function clearOrdersDay(listDate: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").delete().eq("list_date", listDate);
  if (error) return { error: error.message };
  revalidatePath("/supreme/inbound-list");
  return { ok: true };
}
