"use server";

import { canOpenPage } from "@/lib/pageAccess";
import { revalidatePath } from "next/cache";
import { personName } from "@/lib/displayName";
import { DAILY_INBOUND_COLUMNS, readDailyInboundScreenshot } from "@/lib/agents/dailyInboundScreenshot";
import { DAILY_ORDER_COLUMNS, readDailyOrdersScreenshot } from "@/lib/agents/dailyOrdersScreenshot";
import { graphConfigured } from "@/lib/agents/graph";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { buildInHouseTransferEmail } from "@/lib/inHouseTransferEmail";
import { IHT_TO, type IhtState, ihtKey } from "@/lib/ihtTransfer";
import { REPACK_EMAILS_KEY } from "@/lib/repackRequests";
import { isSupremeUser } from "@/lib/roles";
import { deleteErpDocument } from "./erpDelete";
import { isVitaOt, VITA } from "@/lib/vitaOt";
import { allArrived, findInbound, inboundState, type PendingInbound, type PendingLink, pendingItems } from "@/lib/pendingInbound";
import { inboundsFor } from "@/lib/pendingInboundServer";
import { createClient } from "@/lib/supabase/server";

export type InboundMark = "none" | "black" | "yellow" | "green";

// The same lists serve ERP > Inbounds/Outbounds ("erp"), which keeps its own rows and marks.
export type Book = "erp" | undefined;
const inboundTable = (book: Book) => (book === "erp" ? "erp_inbound_rows" : "daily_inbound_rows");
const orderTable = (book: Book) => (book === "erp" ? "erp_order_rows" : "daily_order_rows");
const logTab = (tab: "inbounds" | "orders", book: Book): OtTab => (book === "erp" ? `erp_${tab}` : tab);

const SETUP = "The Inbound List isn't set up yet - run migration 223.";

// Anyone who can open the page (User Roles) can work the list. Sending email and clearing a day use supreme().
async function staff(book?: Book) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, book === "erp" ? "/shipping-receiving/in-out-list" : "/warehouse/in-out-list"))) return { supabase, user: null };
  return { supabase, user };
}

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
  const { supabase, user } = await staff();
  if (!user) return { error: "You don't have access to this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyInboundScreenshot(base64, mediaType);
  if ("error" in read) return read;
  const all = read.rows;
  read.rows = all.filter((c) => !(/^po$/i.test(String(c.type ?? "").trim()) && saysDone(c.status, /\breceived\b/i)));
  const skipped = all.length - read.rows.length;

  const { data: old, error: oldError } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_inbound_rows/.test(oldError.message) ? SETUP : oldError.message };
  const carried = new Map<string, { otWh?: string | null; eta?: string | null; mark: string; note: string | null; ot: boolean; truck: number | null; tomorrow: boolean; direct: boolean | null; mexico: boolean | null; need: boolean | null; shipped: boolean }[]>();
  for (const o of (old ?? []) as { whse: string | null; type: string | null; document: string | null; truck_ref: string | null; mark: string; note: string | null; ot_required?: boolean; truck_group?: number | null; for_tomorrow?: boolean; direct_override?: boolean | null; mexico_override?: boolean | null; need_today?: boolean | null; direct_shipped?: boolean; eta?: string | null }[]) {
    if (!o.eta && o.mark === "none" && !o.note && !o.ot_required && !o.truck_group && !o.for_tomorrow && o.direct_override == null && o.mexico_override == null && o.need_today == null && !o.direct_shipped) continue;
    const k = keyOf(o);
    carried.set(k, [...(carried.get(k) ?? []), { otWh: (o as { ot_warehouse?: string | null }).ot_warehouse, eta: o.eta, mark: o.mark, note: o.note, ot: !!o.ot_required, truck: o.truck_group ?? null, tomorrow: !!o.for_tomorrow, direct: o.direct_override ?? null, mexico: o.mexico_override ?? null, need: o.need_today ?? null, shipped: !!o.direct_shipped }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(keyOf(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null, ot_required: carry?.ot ?? false, truck_group: carry?.truck ?? null, for_tomorrow: carry?.tomorrow ?? false, direct_override: carry?.direct ?? null, mexico_override: carry?.mexico ?? null, need_today: carry?.need ?? null, direct_shipped: carry?.shipped ?? false };
    for (const c of DAILY_INBOUND_COLUMNS) row[c] = cells[c]?.toString().trim() || null;
    // ETA is typed on the list, so what is there wins over the screenshot.
    if (carry?.eta) row.eta = carry.eta;
    if (carry?.otWh) row.ot_warehouse = carry.otWh;
    return row;
  });

  // The new list goes in first (all of it or none) and only then do the old lines come out, so a failed save loses nothing.
  if (rows.length > 0) {
    const { error } = await supabase.from("daily_inbound_rows").insert(rows);
    if (error) return { error: error.message };
  }
  const oldIds = ((old ?? []) as unknown as { id: string }[]).map((o) => o.id);
  if (oldIds.length > 0) {
    const { error: delError } = await supabase.from("daily_inbound_rows").delete().in("id", oldIds);
    if (delError) return { error: delError.message };
  }
  revalidatePath("/warehouse/in-out-list");
  return { ok: true, rows: rows.length, kept, skipped };
}

// Writes on each order waiting on this inbound whether it is in, so that is still known after the line leaves the list.
async function notePendingArrival(supabase: Awaited<ReturnType<typeof createClient>>, id: string, book?: Book) {
  const { data: row } = await supabase.from(inboundTable(book)).select("list_date").eq("id", id).maybeSingle();
  const day = (row as { list_date: string } | null)?.list_date;
  if (!day) return;
  const [{ data: inbounds }, { data: orders }] = await Promise.all([
    supabase.from(inboundTable(book)).select("*").eq("list_date", day).order("position", { ascending: true }),
    supabase.from(orderTable(book)).select("id, pending_on").gte("list_date", day).not("pending_on", "is", null),
  ]);
  const lines = (inbounds ?? []) as (PendingInbound & { id: string })[];
  for (const o of (orders ?? []) as { id: string; pending_on: PendingLink[] | null }[]) {
    let changed = false;
    const pending_on = (o.pending_on ?? []).map((link) => {
      const line = findInbound(link, lines);
      if (line?.id !== id) return link;
      const done = inboundState(line) !== null;
      if (done === !!link.done) return link;
      changed = true;
      return { ...link, done };
    });
    if (changed) await supabase.from(orderTable(book)).update({ pending_on }).eq("id", o.id);
  }
}

export async function setInboundMark(id: string, mark: InboundMark, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (!["none", "black", "yellow", "green"].includes(mark)) return { error: "Unknown colour." };
  const { error } = await supabase.from(inboundTable(book)).update({ mark }).eq("id", id);
  if (error) return { error: error.message };
  await notePendingArrival(supabase, id, book);
  return { ok: true };
}

export async function setInboundOt(id: string, ot: boolean, book?: Book, warehouse?: string | null): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ ot_required: ot, ot_warehouse: ot && warehouse === VITA ? VITA : null }).eq("id", id);
  return error ? { error: /ot_warehouse/.test(error.message) ? "Run migration 251 first (OT warehouse)." : error.message } : { ok: true };
}

// Moves a line to the "For tomorrow" table at the bottom of the page (or back).
export async function setInboundTomorrow(id: string, on: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ for_tomorrow: on }).eq("id", id);
  return error ? { error: /for_tomorrow/.test(error.message) ? "Run migration 227 first (For tomorrow)." : error.message } : { ok: true };
}

// Moves a line to the Loading direct table, or back to the Warehouse 01 table (overrides the warehouse it prints).
export async function setInboundDirect(id: string, direct: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ direct_override: direct }).eq("id", id);
  return error ? { error: /direct_override/.test(error.message) ? "Run migration 228 first (move to Loading direct)." : error.message } : { ok: true };
}

// Moves a line to the Mexico table, or back to Purchases (overrides the document number it prints).
export async function setInboundMexico(id: string, mexico: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ mexico_override: mexico }).eq("id", id);
  return error ? { error: /mexico_override/.test(error.message) ? "Run migration 230 first (Purchases / Mexico split)." : error.message } : { ok: true };
}

// Marks a line as needed that day (true), not needed that day (false), or clears it (null).
export async function setInboundNeed(id: string, need: boolean | null, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ need_today: need }).eq("id", id);
  return error ? { error: /need_today/.test(error.message) ? "Run migration 231 first (Need / No need)." : error.message } : { ok: true };
}

// Marks a Loading direct line as shipped (it moves to the Shipped list at the bottom), or puts it back.
export async function setInboundShipped(id: string, shipped: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ direct_shipped: shipped }).eq("id", id);
  return error ? { error: /direct_shipped/.test(error.message) ? "Run migration 232 first (Loading direct shipped)." : error.message } : (await notePendingArrival(supabase, id, book), { ok: true });
}

// Puts the chosen lines on one truck (they share a number), or - with group false - takes them off their truck. Billing is per truck.
export async function setInboundTruck(listDate: string, ids: string[], group: boolean, book?: Book): Promise<{ ok: true; truck: number | null } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (ids.length === 0) return { error: "Tick the lines first." };
  let truck: number | null = null;
  if (group) {
    if (ids.length < 2) return { error: "Tick at least two lines that came on the same truck." };
    const { data, error: maxError } = await supabase.from(inboundTable(book)).select("truck_group").eq("list_date", listDate).not("truck_group", "is", null).order("truck_group", { ascending: false }).limit(1);
    if (maxError) return { error: /truck_group/.test(maxError.message) ? "Run migration 225 first (same-truck lines)." : maxError.message };
    truck = ((data?.[0] as { truck_group?: number } | undefined)?.truck_group ?? 0) + 1;
  }
  const { error } = await supabase.from(inboundTable(book)).update({ truck_group: truck }).in("id", ids);
  if (error) return { error: /truck_group/.test(error.message) ? "Run migration 225 first (same-truck lines)." : error.message };
  return { ok: true, truck };
}

export async function setInboundNote(id: string, note: string, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ note: note.trim() || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function setInboundEta(id: string, eta: string, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(inboundTable(book)).update({ eta: eta.trim().slice(0, 100) || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function deleteInboundRow(id: string, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (book === "erp") {
    const res = await deleteErpDocument(supabase, "erp_inbound_rows", id);
    if ("error" in res) return res;
    revalidatePath("/shipping-receiving", "layout");
    return res;
  }
  const { error } = await supabase.from(inboundTable(book)).delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/warehouse/in-out-list");
  return { ok: true };
}

export async function clearInboundDay(listDate: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").delete().eq("list_date", listDate);
  if (error) return { error: error.message };
  revalidatePath("/warehouse/in-out-list");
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
export type OtBatchPreview = { sunday: boolean; revised: boolean; label: string; lines: { text: string; isNew: boolean }[]; removed: string[] };
// One logged OT send: what went out, when, and who sent it (the "already sent" box in the OT window).
export type OtSentEntry = { at: string; by: string; sunday: boolean; revised: boolean; scheduledFor?: string; keys: string[]; labels: string[] };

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

// ---- Shared OT email core (Inbounds + Orders) ----------------------------------------------------------
// Every OT send is logged per day and tab (agent_state, no migration). The next send for the same day sees what already went
// out: lines it hasn't sent before are the "new" ones, and the email goes out as a REVISED OT with the new lines and the full list.

interface OtItem {
  key: string; // what makes it the same line next time (the document(s) of a truck / the order number)
  short: string; // how it reads in the "already sent" box
  line: string; // the one-line text
  cells: string[];
  loads?: number;
  truck?: number | null; // orders linked to one truck share this
}
interface OtTable {
  headers: string[];
  right: number[];
  bold: number;
}
type OtBatchItems = { sunday: boolean; date: string; items: OtItem[] };
type OtTab = "inbounds" | "orders" | "erp_inbounds" | "erp_orders";

const otLogKey = (tab: OtTab, listDate: string) => `ot_sent:${tab}:${listDate}`;

async function readOtLog(supabase: Awaited<ReturnType<typeof createClient>>, tab: OtTab, listDate: string): Promise<OtSentEntry[]> {
  const { data } = await supabase.from("agent_state").select("value").eq("key", otLogKey(tab, listDate)).maybeSingle();
  try {
    const v = JSON.parse((data?.value as string | null) ?? "[]");
    return Array.isArray(v) ? (v as OtSentEntry[]) : [];
  } catch {
    return [];
  }
}

// What changed since the last send of this kind (regular or Sunday) for the day.
function otPlan(history: OtSentEntry[], sunday: boolean, items: OtItem[]) {
  const last = [...history].reverse().find((h) => h.sunday === sunday);
  if (!last) return { revised: false, newKeys: new Set<string>(), removed: [] as string[] };
  const had = new Set(last.keys);
  const now = new Set(items.map((i) => i.key));
  return {
    revised: true,
    newKeys: new Set(items.filter((i) => !had.has(i.key)).map((i) => i.key)),
    removed: last.keys.map((k, i) => (now.has(k) ? null : last.labels[i] ?? k)).filter((x): x is string => !!x),
  };
}

function otPreview(history: OtSentEntry[], listDate: string, batches: OtBatchItems[]): { batches: OtBatchPreview[]; history: OtSentEntry[] } {
  return {
    history,
    batches: batches.map((b) => {
      const plan = otPlan(history, b.sunday, b.items);
      return {
        sunday: b.sunday,
        revised: plan.revised,
        label: `${plan.revised ? "REVISED " : ""}${b.sunday ? "Sunday OT email" : "OT email"} - ${dayName(b.date)}`,
        lines: b.items.map((i) => ({ text: i.line, isNew: plan.revised && plan.newKeys.has(i.key) })),
        removed: plan.removed,
      };
    }),
  };
}

function otTableHtml(t: OtTable, items: OtItem[], newKeys?: Set<string>): string {
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const heads = ["#", ...t.headers, ...(newKeys ? [""] : [])];
  return `<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6">${heads.map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${items
    .map((it, i) => {
      const isNew = !!newKeys && newKeys.has(it.key);
      return `<tr${isNew ? ' style="background:#fff7d6"' : ""}><td style="${cell}">${i + 1}</td>${it.cells.map((c, j) => `<td style="${cell}${t.right.includes(j) ? "text-align:right;" : ""}">${j === t.bold ? `<b>${esc(c)}</b>` : esc(c)}</td>`).join("")}${newKeys ? `<td style="${cell}"><b>${isNew ? "NEW" : ""}</b></td>` : ""}</tr>`;
    })
    .join("")}</table>`;
}

// Sends one email per batch (today's OT, and Sunday OT when tomorrow is Sunday). A batch that was already sent and hasn't
// changed is skipped; one that was sent before goes out as REVISED with the new lines first and then the full list.
async function sendOtBatches(args: {
  tab: OtTab;
  listDate: string;
  input: { to: string; message: string; sendAt?: string };
  batches: OtBatchItems[];
  table: OtTable;
  noun: string;
  intro: (b: OtBatchItems, n: number) => string;
  none: string;
}): Promise<{ ok: true; sentTo: string[]; emails: number; revised: boolean; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { tab, listDate, input, batches, table, noun } = args;
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };
  if (batches.length === 0) return { error: args.none };

  const history = await readOtLog(supabase, tab, listDate);
  const plans = batches.map((b) => ({ b, plan: otPlan(history, b.sunday, b.items) }));
  const todo = plans.filter(({ plan }) => !plan.revised || plan.newKeys.size > 0 || plan.removed.length > 0);
  if (todo.length === 0) return { error: "Everything marked OT was already sent - mark more lines OT (or take some off) and send again, and it goes out as a revised OT." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  const log: OtSentEntry[] = [];
  let emails = 0;
  let revisedAny = false;
  let scheduledFor: string | undefined;
  for (const { b, plan } of todo) {
    const n = b.items.length;
    const nNew = plan.newKeys.size;
    const prefix = `${plan.revised ? "REVISED - " : ""}${b.sunday ? "Sunday " : ""}`;
    const subject = `${prefix}OT Required - ${dayName(b.date)} (${n} ${noun}${n === 1 ? "" : "s"}${plan.revised ? `, ${nNew} new` : ""})`;
    const baseIntro = args.intro(b, n);
    const intro = plan.revised ? `REVISED OT: ${nNew} ${noun}${nNew === 1 ? "" : "s"} added${plan.removed.length ? ` and ${plan.removed.length} taken off` : ""} since the last email. The full list is now ${n} ${noun}${n === 1 ? "" : "s"}. ${baseIntro}` : baseIntro;
    const newItems = b.items.filter((i) => plan.newKeys.has(i.key));
    const text = [
      "Hi,",
      "",
      intro,
      "",
      ...(plan.revised
        ? [
            ...(newItems.length ? ["NEW ON THIS REVISION:", ...newItems.map((i, k) => `${k + 1}. ${i.line}`), ""] : []),
            ...(plan.removed.length ? ["TAKEN OFF OT:", ...plan.removed.map((r) => `- ${r}`), ""] : []),
            `FULL LIST NOW (${n}):`,
          ]
        : []),
      ...b.items.map((i, k) => `${k + 1}. ${i.line}${plan.revised && plan.newKeys.has(i.key) ? "  (NEW)" : ""}`),
      ...(message ? ["", message] : []),
      "",
      "Thank you,",
      by,
      "Harvest Best Inc.",
    ].join("\n");
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p><b>${esc(intro)}</b></p>
${plan.revised && newItems.length ? `<p style="margin:8px 0 2px"><b>New on this revision</b></p>${otTableHtml(table, newItems)}` : ""}${plan.revised && plan.removed.length ? `<p style="margin:8px 0 2px"><b>Taken off OT</b></p><ul>${plan.removed.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}${plan.revised ? `<p style="margin:8px 0 2px"><b>Full list now (${n})</b></p>` : ""}${otTableHtml(table, b.items, plan.revised ? plan.newKeys : undefined)}
${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}
<p>Thank you,<br>${esc(by)}<br>Harvest Best Inc.</p>
</div>`;

    let sent: Awaited<ReturnType<typeof sendOrSchedule>>;
    try {
      sent = await sendOrSchedule(supabase, { to, cc: user.email && !to.includes(user.email.toLowerCase()) ? [user.email] : undefined, subject, body: text, html }, { sendAtLocal: input.sendAt, kind: "ot_request", ref: { list_date: listDate, tab, sunday: b.sunday, revised: plan.revised }, createdBy: by });
    } catch (err) {
      if (log.length > 0) await supabase.from("agent_state").upsert({ key: otLogKey(tab, listDate), value: JSON.stringify([...history, ...log]), updated_at: new Date().toISOString() });
      return { error: `${emails > 0 ? "The first email went out, but the next one couldn't be sent: " : "Couldn't send the email: "}${err instanceof Error ? err.message : "try again"}` };
    }
    emails++;
    if (plan.revised) revisedAny = true;
    if (sent.scheduled) scheduledFor = sent.when;
    log.push({ at: new Date().toISOString(), by, sunday: b.sunday, revised: plan.revised, ...(sent.scheduled ? { scheduledFor: sent.when } : {}), keys: b.items.map((i) => i.key), labels: b.items.map((i) => i.short) });
  }
  const nowIso = new Date().toISOString();
  await supabase.from("agent_state").upsert({ key: otLogKey(tab, listDate), value: JSON.stringify([...history, ...log]), updated_at: nowIso });
  await supabase.from("agent_state").upsert({ key: REPACK_EMAILS_KEY, value: to.join(", "), updated_at: nowIso });
  return { ok: true, sentTo: to, emails, revised: revisedAny, ...(scheduledFor ? { scheduledFor } : {}) };
}

const inboundOtItems = (rows: OtRow[]): OtItem[] =>
  otTrucks(rows).map((t) => ({
    key: t.docs,
    short: t.docs,
    line: truckLine(t),
    loads: t.loads,
    cells: [`${t.docs}${t.loads > 1 ? ` (${t.loads} loads, one truck)` : ""}`, t.truckRef, t.names, t.from, t.qty, t.pallets, t.status, t.note],
  }));
const INBOUND_OT_TABLE: OtTable = { headers: ["Document(s)", "Truck / Ref", "Name", "From", "Qty", "Pallets", "Status", "Note"], right: [4, 5], bold: 0 };

async function inboundOtBatches(supabase: Awaited<ReturnType<typeof createClient>>, listDate: string, book?: Book): Promise<{ batches: OtBatchItems[]; error?: string }> {
  const { data, error } = await supabase.from(inboundTable(book)).select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  if (error) return { batches: [], error: error.message };
  return { batches: otBatches(listDate, ((data ?? []) as (OtRow & { hidden?: boolean; ot_required?: boolean; ot_warehouse?: string | null })[]).filter((r) => !r.hidden && !isVitaOt(r))).map((b) => ({ sunday: b.sunday, date: b.date, items: inboundOtItems(b.rows) })) };
}

// Which Vita OT messages have gone to WhatsApp for the day.
const vitaKey = (tab: "inbounds" | "orders", listDate: string, book?: Book) => `ot_sent:vita_${logTab(tab, book)}:${listDate}`;

export async function vitaOtLog(tab: "inbounds" | "orders", listDate: string, book?: Book): Promise<{ at: string; by: string; label: string }[]> {
  const { supabase, user } = await supreme();
  if (!user) return [];
  const { data } = await supabase.from("agent_state").select("value").eq("key", vitaKey(tab, listDate, book)).maybeSingle();
  return ((data?.value ?? []) as { at: string; by: string; label: string }[]) || [];
}

export async function logVitaOt(tab: "inbounds" | "orders", listDate: string, label: string, book?: Book): Promise<{ at: string; by: string; label: string }[]> {
  const { supabase, user } = await supreme();
  if (!user) return [];
  const log = [...(await vitaOtLog(tab, listDate, book)), { at: new Date().toISOString(), by: await personName(supabase, user), label: label.slice(0, 200) }];
  await supabase.from("agent_state").upsert({ key: vitaKey(tab, listDate, book), value: log, updated_at: new Date().toISOString() });
  return log;
}

// What OT emails already went out for the day (shown at the top of the page, not only in the OT window).
export async function otSentLog(tab: "inbounds" | "orders", listDate: string, book?: Book): Promise<OtSentEntry[]> {
  const { supabase, user } = await supreme();
  if (!user) return [];
  return readOtLog(supabase, logTab(tab, book), listDate);
}

export async function otEmailPreview(listDate: string, book?: Book): Promise<{ batches: OtBatchPreview[]; history: OtSentEntry[] }> {
  const { supabase, user } = await supreme();
  if (!user) return { batches: [], history: [] };
  const { batches } = await inboundOtBatches(supabase, listDate, book);
  return otPreview(await readOtLog(supabase, logTab("inbounds", book), listDate), listDate, batches);
}

// Emails the OT-required lines of the day to the same people the repack requests go to - now, or at the time chosen.
// A second send for the same day goes out as a REVISED OT (the new lines, then the full list).
export async function sendOtEmail(listDate: string, input: { to: string; message: string; sendAt?: string }, book?: Book): Promise<{ ok: true; sentTo: string[]; emails: number; revised: boolean; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { batches, error } = await inboundOtBatches(supabase, listDate, book);
  if (error) return { error };
  return sendOtBatches({
    tab: logTab("inbounds", book),
    listDate,
    input,
    batches,
    table: INBOUND_OT_TABLE,
    noun: "truck",
    none: "No lines are marked OT required for this day.",
    intro: (b, n) => {
      const loads = b.items.reduce((a, i) => a + (i.loads ?? 1), 0);
      return `${b.sunday ? "Sunday overtime" : "Overtime"} will be required for ${n} truck${n === 1 ? "" : "s"} on ${dayName(b.date)}${loads !== n ? ` (${loads} loads - some share a truck)` : ""}. Please plan the crew to receive ${n === 1 ? "it" : "them"}.`;
    },
  });
}

// ---- ETA email to the warehouse ------------------------------------------------------------------------

// Emails the chosen lines (just the document and the note) to the warehouse's contacts - now, or at the time chosen.
export async function sendEtaEmail(listDate: string, input: { ids: string[]; to: string; message: string; sendAt?: string }, book?: Book): Promise<{ ok: true; sentTo: string[]; count: number; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const to = [...new Set(input.to.split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (to.length === 0) return { error: "Add the email addresses to send it to." };
  const bad = to.find((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (bad) return { error: `"${bad}" isn't a valid email address.` };
  if (input.ids.length === 0) return { error: "Tick at least one line to send." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  const { data, error } = await supabase.from(inboundTable(book)).select("id, document, eta, note, position").eq("list_date", listDate).in("id", input.ids).order("position", { ascending: true });
  if (error) return { error: error.message };
  const lines = ((data ?? []) as { document: string | null; eta: string | null; note: string | null }[]).map((r) => ({ doc: (r.document ?? "").trim(), eta: (r.eta ?? "").trim(), note: (r.note ?? "").trim() })).filter((l) => l.doc);
  if (lines.length === 0) return { error: "None of the ticked lines has a document number." };

  const by = await personName(supabase, user);
  const message = input.message.trim();
  const subject = `Inbound ETAs - ${dayName(listDate)}`;
  const text = ["Hi,", "", `Here are the ETAs for the inbounds on ${dayName(listDate)}:`, "", ...lines.map((l) => [l.doc, l.eta && `ETA ${l.eta}`, l.note].filter(Boolean).join(" - ")), ...(message ? ["", message] : []), "", "Thank you,", by, "Harvest Best Inc."].join("\n");
  const cell = "padding:4px 10px;border:1px solid #d4d4d4;text-align:left;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5">
<p>Hi,</p>
<p>Here are the ETAs for the inbounds on <b>${esc(dayName(listDate))}</b>:</p>
<table style="border-collapse:collapse;margin:0 0 12px;font-size:13px"><tr style="background:#f3f4f6"><th style="${cell}">Document</th><th style="${cell}">ETA</th><th style="${cell}">Notes</th></tr>${lines
    .map((l) => `<tr><td style="${cell}"><b>${esc(l.doc)}</b></td><td style="${cell}">${esc(l.eta)}</td><td style="${cell}">${esc(l.note)}</td></tr>`)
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

// ---- In-house transfer approval (same email as Local Inbounds) ----------------------------------------------

export async function approveListTransfer(rowId: string, theirPoInput: string, sendAt?: string): Promise<{ ok: true; po: string; state: IhtState } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only Travis can approve a transfer." };
  const { data: row, error: readError } = await supabase.from("daily_inbound_rows").select("document").eq("id", rowId).single();
  if (readError || !row) return { error: readError?.message ?? "That line isn't on the list any more - refresh the page." };
  const ourPo = String(row.document ?? "").trim();
  const theirPo = theirPoInput.trim().replace(/^iht\s*[-#:]?\s*/i, "");
  if (!ourPo) return { error: "This line has no PO number." };
  if (!theirPo) return { error: "Enter their PO." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };

  // Never twice for the same PO.
  const [sentBefore, held] = await Promise.all([
    supabase.from("agent_state").select("key").eq("key", ihtKey(ourPo)).maybeSingle(),
    supabase.from("scheduled_emails").select("id").eq("kind", "iht_approval").eq("status", "scheduled").eq("ref->>transfer_po", ourPo),
  ]);
  const onLocal = await supabase.from("local_inbounds").select("id").eq("po", ourPo).not("transfer_approved_at", "is", null).limit(1);
  if (onLocal.data?.length) return { error: `PO ${ourPo} was already approved on Local Inbounds.` };
  if (sentBefore.data) return { error: `PO ${ourPo} was already approved.` };
  if (held.data?.length) return { error: `PO ${ourPo} already has an approval scheduled.` };

  const by = await personName(supabase, user);
  const email = buildInHouseTransferEmail({ ourPo, theirPo, approvedBy: by });
  try {
    const sent = await sendOrSchedule(supabase, { to: IHT_TO, subject: email.subject, body: email.text, html: email.html }, { sendAtLocal: sendAt, kind: "iht_approval", ref: { transfer_po: ourPo, their_po: theirPo, approved_by: by }, createdBy: by });
    if (sent.scheduled) return { ok: true, po: ourPo, state: { theirPo, scheduledFor: sent.when } };
  } catch (err) {
    return { error: `Couldn't send the email: ${err instanceof Error ? err.message : "try again"}` };
  }
  const state: IhtState = { at: new Date().toISOString(), by, theirPo };
  const { error } = await supabase.from("agent_state").upsert({ key: ihtKey(ourPo), value: state, updated_at: state.at });
  if (error) return { error: `The email went out, but it couldn't be marked approved: ${error.message}` };
  revalidatePath("/warehouse/in-out-list");
  return { ok: true, po: ourPo, state };
}

// ---- OT email for the Orders tab --------------------------------------------------------------------------

interface OtOrder {
  truck_group?: number | null;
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
  pending_on?: PendingLink[] | null;
  mark?: string;
}

// A pending (yellow) order shows what it is waiting on and that inbound's ETA, instead of the note typed on the order.
function withPending(o: OtOrder, inbounds: PendingInbound[]): OtOrder {
  if (o.mark !== "yellow" || allArrived(o.pending_on, inbounds)) return o;
  const items = pendingItems(o.pending_on ?? [], inbounds);
  return {
    ...o,
    status: "PENDING",
    eta: items.map((p) => p.eta).filter(Boolean).join(" / ") || o.eta,
    note: items.length ? `PENDING - waiting on ${items.map((p) => (p.state ? `${p.label} (${p.state})` : p.label)).join(" / ")}` : o.note,
  };
}

const orderLine = (o: OtOrder) =>
  [o.order_no && `Order ${o.order_no}`, o.po && `PO ${o.po}`, o.name || o.customer, o.ship_to && `ship to ${o.ship_to}`, o.truck_id && `Truck ${o.truck_id}`, o.eta && `ETA ${o.eta}`, o.door && `Door ${o.door}`, o.qty && `${o.qty} cases`, o.pallets && `${o.pallets} pallets`, o.note && `Note: ${o.note}`].filter(Boolean).join(" - ");

const orderOtItems = (rows: OtOrder[]): OtItem[] =>
  // Notes can run over several lines on the page; in the email they sit on one.
  [...rows]
    .sort((a, b) => (a.truck_group ?? 1e9) - (b.truck_group ?? 1e9))
    .map((r) => ({ ...r, note: r.note?.replace(/\s*\n\s*/g, "; ") ?? null })).map((o) => ({
    truck: o.truck_group ?? null,
    key: (o.order_no ?? o.po ?? o.name ?? "").trim(),
    short: `Order ${o.order_no ?? o.po ?? ""}`.trim(),
    line: orderLine(o) + (o.truck_group ? ` - Same truck T${o.truck_group}` : ""),
    cells: [`${o.order_no ?? ""}${o.truck_group ? ` (truck T${o.truck_group})` : ""}`, o.po ?? "", o.name || o.customer || "", o.ship_to ?? "", o.truck_id ?? "", o.eta ?? "", o.door ?? "", o.qty ?? "", o.pallets ?? "", o.status ?? "", o.note ?? ""],
  }));
const ORDER_OT_TABLE: OtTable = { headers: ["Order", "PO", "Customer / Name", "Ship To", "Truck ID", "ETA", "Door", "Qty", "Pallets", "Status", "Note"], right: [7, 8], bold: 0 };

async function ordersOtBatches(supabase: Awaited<ReturnType<typeof createClient>>, listDate: string, book?: Book): Promise<{ batches: OtBatchItems[]; error?: string }> {
  const { data, error } = await supabase.from(orderTable(book)).select("*").eq("list_date", listDate).eq("ot_required", true).order("position", { ascending: true });
  if (error) return { batches: [], error: error.message };
  const inbounds = await inboundsFor(supabase, listDate, book);
  const rows = ((data ?? []) as (OtOrder & { hidden?: boolean; ot_required?: boolean; ot_warehouse?: string | null })[]).filter((r) => !r.hidden && !isVitaOt(r)).map((r) => withPending(r, inbounds));
  return { batches: otBatches(listDate, rows).map((b) => ({ sunday: b.sunday, date: b.date, items: orderOtItems(b.rows) })) };
}

export async function ordersOtEmailPreview(listDate: string, book?: Book): Promise<{ batches: OtBatchPreview[]; history: OtSentEntry[] }> {
  const { supabase, user } = await supreme();
  if (!user) return { batches: [], history: [] };
  const { batches } = await ordersOtBatches(supabase, listDate, book);
  return otPreview(await readOtLog(supabase, logTab("orders", book), listDate), listDate, batches);
}

// Emails the OT-required orders of the day to the same people the repack requests go to - now, or at the time chosen.
// A second send for the same day goes out as a REVISED OT (the new orders, then the full list).
export async function sendOrdersOtEmail(listDate: string, input: { to: string; message: string; sendAt?: string }, book?: Book): Promise<{ ok: true; sentTo: string[]; emails: number; revised: boolean; scheduledFor?: string } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { batches, error } = await ordersOtBatches(supabase, listDate, book);
  if (error) return { error };
  return sendOtBatches({
    tab: logTab("orders", book),
    listDate,
    input,
    batches,
    table: ORDER_OT_TABLE,
    noun: "order",
    none: "No orders are marked OT required for this day.",
    intro: (b, n) => {
      const trucks = b.items.filter((i) => !i.truck).length + new Set(b.items.filter((i) => i.truck).map((i) => i.truck)).size;
      return `${b.sunday ? "Sunday overtime" : "Overtime"} will be required to load ${n} order${n === 1 ? "" : "s"}${trucks !== n ? ` on ${trucks} truck${trucks === 1 ? "" : "s"}` : ""} on ${dayName(b.date)}. Please plan the crew for ${n === 1 ? "it" : "them"}.`;
    },
  });
}

// ---- Orders tab (migration 226) ---------------------------------------------------------------------------

const ORDERS_SETUP = "The Orders tab isn't set up yet - run migration 226.";
const orderKey = (r: { wh?: string | null; order_no?: string | null }) => [r.wh, r.order_no].map((v) => (v ?? "").replace(/\*/g, "").trim().toLowerCase()).join("|");

// Reads the pasted orders screenshot and makes it the list for that day; an order that is still on the list keeps its colour, OT flag and note.
export async function saveOrdersScreenshot(listDate: string, base64: string, mediaType: string): Promise<{ ok: true; rows: number; kept: number; skipped: number } | { error: string }> {
  const { supabase, user } = await staff();
  if (!user) return { error: "You don't have access to this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyOrdersScreenshot(base64, mediaType);
  if ("error" in read) return read;
  const all = read.rows;
  read.rows = all.filter((c) => !saysDone(c.status, /\bshipped\b/i));
  const skipped = all.length - read.rows.length;

  const { data: old, error: oldError } = await supabase.from("daily_order_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_order_rows/.test(oldError.message) ? ORDERS_SETUP : oldError.message };
  const carried = new Map<string, { mark: string; note: string | null; ot: boolean; tomorrow: boolean; onSite: string | null; shipped: boolean; truck: number | null; direct: boolean | null; important: boolean; pending: PendingLink[] | null; otWh?: string | null }[]>();
  for (const o of (old ?? []) as { wh: string | null; order_no: string | null; mark: string; note: string | null; ot_required: boolean; for_tomorrow?: boolean; on_site?: boolean; on_site_at?: string | null; shipped?: boolean; direct_override?: boolean | null; important?: boolean; pending_on?: PendingLink[] | null }[]) {
    const truck = (o as { truck_group?: number | null }).truck_group ?? null;
    if (o.mark === "none" && !o.note && !o.ot_required && !o.for_tomorrow && !o.on_site && !o.shipped && !truck && o.direct_override == null && !o.important && !o.pending_on) continue;
    const k = orderKey(o);
    carried.set(k, [...(carried.get(k) ?? []), { otWh: (o as { ot_warehouse?: string | null }).ot_warehouse, mark: o.mark, note: o.note, ot: !!o.ot_required, tomorrow: !!o.for_tomorrow, onSite: o.on_site ? (o.on_site_at ?? "") : null, shipped: !!o.shipped, truck, direct: o.direct_override ?? null, important: !!o.important, pending: o.pending_on ?? null }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(orderKey(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null, ot_required: carry?.ot ?? false, truck_group: carry?.truck ?? null, shipped: carry?.shipped ?? false, for_tomorrow: carry?.tomorrow ?? false, on_site: carry?.onSite != null, on_site_at: carry?.onSite || null, direct_override: carry?.direct ?? null, important: carry?.important ?? false, pending_on: carry?.pending ?? null };
    for (const c of DAILY_ORDER_COLUMNS) row[c] = cells[c]?.toString().trim() || null;
    if (carry?.otWh) row.ot_warehouse = carry.otWh;
    return row;
  });

  // The new list goes in first (all of it or none) and only then do the old lines come out, so a failed save loses nothing.
  if (rows.length > 0) {
    const { error } = await supabase.from("daily_order_rows").insert(rows);
    if (error) return { error: error.message };
  }
  const oldIds = ((old ?? []) as unknown as { id: string }[]).map((o) => o.id);
  if (oldIds.length > 0) {
    const { error: delError } = await supabase.from("daily_order_rows").delete().in("id", oldIds);
    if (delError) return { error: delError.message };
  }
  revalidatePath("/warehouse/in-out-list");
  return { ok: true, rows: rows.length, kept, skipped };
}

export async function setOrderMark(id: string, mark: InboundMark, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (!["none", "black", "yellow", "green"].includes(mark)) return { error: "Unknown colour." };
  const { error } = await supabase.from(orderTable(book)).update({ mark }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

// A must-load / top priority order.
export async function setOrderImportant(id: string, important: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ important }).eq("id", id);
  return error ? { error: /important/.test(error.message) ? "Run migration 249 first (important orders)." : error.message } : { ok: true };
}

export async function setOrderOt(id: string, ot: boolean, book?: Book, warehouse?: string | null): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ ot_required: ot, ot_warehouse: ot && warehouse === VITA ? VITA : null }).eq("id", id);
  return error ? { error: /ot_warehouse/.test(error.message) ? "Run migration 251 first (OT warehouse)." : error.message } : { ok: true };
}

export async function setOrderTomorrow(id: string, on: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ for_tomorrow: on }).eq("id", id);
  return error ? { error: /for_tomorrow/.test(error.message) ? "Run migration 227 first (For tomorrow)." : error.message } : { ok: true };
}

// Moves an order to the Loading direct table, or back to the main list (overrides its warehouse).
export async function setOrderDirect(id: string, direct: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ direct_override: direct }).eq("id", id);
  return error ? { error: /direct_override/.test(error.message) ? "Run migration 248 first (move to Loading direct)." : error.message } : { ok: true };
}

// Puts the chosen orders on one truck (they share a number), or - with group false - takes them off their truck.
export async function setOrderTruck(listDate: string, ids: string[], group: boolean, book?: Book): Promise<{ ok: true; truck: number | null } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (ids.length === 0 || (group && ids.length < 2)) return { error: "Tick at least two orders that ship on the same truck." };
  let truck: number | null = null;
  if (group) {
    const { data, error: maxError } = await supabase.from(orderTable(book)).select("truck_group").eq("list_date", listDate).not("truck_group", "is", null).order("truck_group", { ascending: false }).limit(1);
    if (maxError) return { error: /truck_group/.test(maxError.message) ? "Run migration 238 first (same-truck orders)." : maxError.message };
    truck = ((data?.[0] as { truck_group?: number } | undefined)?.truck_group ?? 0) + 1;
  }
  const { error } = await supabase.from(orderTable(book)).update({ truck_group: truck }).in("id", ids);
  if (error) return { error: /truck_group/.test(error.message) ? "Run migration 238 first (same-truck orders)." : error.message };
  return { ok: true, truck };
}

// The truck for this order is on site (stamped with the time), or - with on false - not.
export async function setOrderOnSite(id: string, on: boolean, book?: Book): Promise<{ ok: true; at: string | null } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const at = on ? new Date().toISOString() : null;
  const { error } = await supabase.from(orderTable(book)).update({ on_site: on, on_site_at: at }).eq("id", id);
  return error ? { error: /on_site/.test(error.message) ? "Run migration 229 first (truck on site)." : error.message } : { ok: true, at };
}

// Marks an order as shipped (it moves to the Shipped list at the bottom), or puts it back.
export async function setOrderShipped(id: string, shipped: boolean, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ shipped }).eq("id", id);
  return error ? { error: /shipped/.test(error.message) ? "Run migration 233 first (order shipped)." : error.message } : { ok: true };
}

// Records the inbound line(s) an order is waiting on. Linking one marks the order yellow (Pending).
export async function setOrderPending(id: string, links: PendingLink[] | null, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const text = (v: unknown) => String(v ?? "").slice(0, 200);
  const pending_on = links ? links.slice(0, 20).map((l) => ({ doc: text(l.doc), ref: text(l.ref), label: text(l.label), done: !!l.done })) : null;
  const { error } = await supabase.from(orderTable(book)).update(pending_on?.length ? { pending_on, mark: "yellow" } : { pending_on }).eq("id", id);
  return error ? { error: /pending_on/.test(error.message) ? "Run migration 250 first (Pending)." : error.message } : { ok: true };
}

export async function setOrderNote(id: string, note: string, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  const { error } = await supabase.from(orderTable(book)).update({ note: note.trim() || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function deleteOrderRow(id: string, book?: Book): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await staff(book);
  if (!user) return { error: "You don't have access to this page." };
  if (book === "erp") {
    const res = await deleteErpDocument(supabase, "erp_order_rows", id);
    if ("error" in res) return res;
    revalidatePath("/shipping-receiving", "layout");
    return res;
  }
  const { error } = await supabase.from(orderTable(book)).delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/warehouse/in-out-list");
  return { ok: true };
}

export async function clearOrdersDay(listDate: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_order_rows").delete().eq("list_date", listDate);
  if (error) return { error: error.message };
  revalidatePath("/warehouse/in-out-list");
  return { ok: true };
}
