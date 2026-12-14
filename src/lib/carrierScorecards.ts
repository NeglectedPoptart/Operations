import type { SupabaseClient } from "@supabase/supabase-js";
import { stopClient } from "@/lib/stopClient";

export interface ScoreIssueLoad {
  loadId: string;
  label: string;
  loadingDate: string | null;
  // Hours the item has been open (pending rate con) - null where it doesn't apply.
  ageHours: number | null;
  note?: string;
}

export interface CarrierScore {
  brokerId: string;
  name: string;
  loads: number;
  // Rate confirmation: sent -> carrier signed (hours), and sent -> carrier confirmed the rate.
  signed: number;
  avgSignHours: number | null;
  avgConfirmHours: number | null;
  pendingSign: ScoreIssueLoad[];
  // Load ETA update emails: asked, answered, and how long the first answer took.
  updatesSent: number;
  updatesReplied: number;
  avgReplyHours: number | null;
  canceled: ScoreIssueLoad[];
  canceledByCarrier: number;
  // Trucks that fell out and were recovered with a different carrier.
  fellOut: ScoreIssueLoad[];
  deliveredLoads: number;
  missingPod: ScoreIssueLoad[];
  avgPodHours: number | null;
}

const HOUR = 3_600_000;

// Supabase returns at most 1000 rows a call; read a big table in pages.
async function fetchAll<T>(make: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function inChunks<T>(ids: string[], run: (chunk: string[]) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await run(ids.slice(i, i + 150));
    out.push(...(data ?? []));
  }
  return out;
}

const avg = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

interface StopRow {
  id: string;
  position: number;
  order_number: string | null;
  po_number: string | null;
  client_name: string | null;
  deliver_to: string | null;
  delivered_at: string | null;
}
interface LoadRow {
  id: string;
  broker_id: string | null;
  status: string;
  loading_date: string | null;
  canceled_at: string | null;
  cancel_reason: string | null;
  cancel_note: string | null;
  rate_con_sent: boolean | null;
  ratecon_signed_at: string | null;
  created_at: string;
  load_stops: StopRow[];
}
interface EventRow {
  broker_id: string;
  load_id: string | null;
  kind: string;
  occurred_at: string;
  meta: Record<string, unknown> | null;
}

function loadLabel(l: LoadRow): string {
  const s = [...(l.load_stops ?? [])].sort((a, b) => a.position - b.position)[0];
  const ref = s?.order_number ? `#${s.order_number}` : s?.po_number ? `PO ${s.po_number}` : "";
  const client = stopClient(s);
  return [ref, client].filter(Boolean).join(" - ") || "(no reference)";
}

// Every carrier's numbers for loads/events in the last `days` days (0 = all time). "Pending" items are as of right now.
export async function loadCarrierScores(db: SupabaseClient, days: number): Promise<CarrierScore[]> {
  const since = days > 0 ? new Date(Date.now() - days * 86_400_000) : null;
  const sinceIso = since?.toISOString() ?? null;
  const sinceDate = sinceIso ? sinceIso.slice(0, 10) : null;
  const now = Date.now();

  const { data: brokerRows } = await db.from("brokers").select("id, name").order("name");
  const brokers = (brokerRows ?? []) as { id: string; name: string }[];
  const byId = new Map<string, CarrierScore>();
  for (const b of brokers) {
    byId.set(b.id, {
      brokerId: b.id, name: b.name, loads: 0, signed: 0, avgSignHours: null, avgConfirmHours: null, pendingSign: [],
      updatesSent: 0, updatesReplied: 0, avgReplyHours: null, canceled: [], canceledByCarrier: 0, fellOut: [],
      deliveredLoads: 0, missingPod: [], avgPodHours: null,
    });
  }

  const LOAD_COLS = "id, broker_id, status, loading_date, canceled_at, cancel_reason, cancel_note, rate_con_sent, ratecon_signed_at, created_at, load_stops(id, position, order_number, po_number, client_name, deliver_to, delivered_at)";
  // Loads in the window, plus every load still waiting on a rate con signature (that is "now", not a period).
  const windowLoads = await fetchAll<LoadRow>((from, to) => {
    let q = db.from("loads").select(LOAD_COLS).not("broker_id", "is", null).order("loading_date", { ascending: false }).range(from, to);
    if (sinceDate) q = q.gte("loading_date", sinceDate);
    return q as unknown as PromiseLike<{ data: LoadRow[] | null; error: { message: string } | null }>;
  });
  const pendingLoads = await fetchAll<LoadRow>(
    (from, to) =>
      db.from("loads").select(LOAD_COLS).not("broker_id", "is", null).eq("rate_con_sent", true).is("ratecon_signed_at", null).not("status", "in", "(canceled,complete)").range(from, to) as unknown as PromiseLike<{ data: LoadRow[] | null; error: { message: string } | null }>,
  );

  // The carrier-event log (migration 219). Missing table = nothing logged yet.
  let events: EventRow[] = [];
  try {
    events = await fetchAll<EventRow>((from, to) => db.from("carrier_events").select("broker_id, load_id, kind, occurred_at, meta").order("occurred_at", { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: EventRow[] | null; error: { message: string } | null }>);
  } catch {
    events = [];
  }
  const inWindow = (iso: string) => !sinceIso || iso >= sinceIso;

  // Loads per carrier.
  for (const l of windowLoads) {
    const s = l.broker_id ? byId.get(l.broker_id) : null;
    if (s) s.loads += 1;
  }

  // Rate con: sent -> signed / confirmed, matched on the same load (the latest "sent" before each).
  const sentByLoad = new Map<string, EventRow[]>();
  for (const e of events) if (e.kind === "ratecon_sent" && e.load_id) sentByLoad.set(e.load_id, [...(sentByLoad.get(e.load_id) ?? []), e]);
  const signHours = new Map<string, number[]>();
  const confirmHours = new Map<string, number[]>();
  for (const e of events) {
    if ((e.kind !== "ratecon_signed" && e.kind !== "rate_confirmed") || !e.load_id || !inWindow(e.occurred_at)) continue;
    const sent = (sentByLoad.get(e.load_id) ?? []).filter((x) => x.broker_id === e.broker_id && x.occurred_at <= e.occurred_at).pop();
    if (!sent) continue;
    const hrs = (new Date(e.occurred_at).getTime() - new Date(sent.occurred_at).getTime()) / HOUR;
    const map = e.kind === "ratecon_signed" ? signHours : confirmHours;
    map.set(e.broker_id, [...(map.get(e.broker_id) ?? []), Math.max(0, hrs)]);
  }
  for (const s of byId.values()) {
    const sh = signHours.get(s.brokerId) ?? [];
    s.signed = sh.length;
    s.avgSignHours = avg(sh);
    s.avgConfirmHours = avg(confirmHours.get(s.brokerId) ?? []);
  }
  for (const l of pendingLoads) {
    const s = l.broker_id ? byId.get(l.broker_id) : null;
    if (!s) continue;
    const sent = (sentByLoad.get(l.id) ?? []).filter((x) => x.broker_id === l.broker_id).pop();
    const sentAt = sent ? new Date(sent.occurred_at).getTime() : new Date(l.created_at).getTime();
    s.pendingSign.push({ loadId: l.id, label: loadLabel(l), loadingDate: l.loading_date, ageHours: (now - sentAt) / HOUR });
  }

  // Cancels and trucks that fell out.
  for (const l of windowLoads) {
    const s = l.broker_id ? byId.get(l.broker_id) : null;
    if (!s || l.status !== "canceled") continue;
    s.canceled.push({ loadId: l.id, label: loadLabel(l), loadingDate: l.loading_date, ageHours: null, note: `${l.cancel_reason === "carrier" ? "Carrier's end" : "Our end"}${l.cancel_note ? ` - ${l.cancel_note}` : ""}` });
    if (l.cancel_reason === "carrier") s.canceledByCarrier += 1;
  }
  const replaced = events.filter((e) => e.kind === "carrier_replaced" && inWindow(e.occurred_at));
  const replacedLoadIds = [...new Set(replaced.map((e) => e.load_id).filter(Boolean) as string[])];
  const replacedLoads = new Map<string, LoadRow>();
  for (const l of await inChunks<LoadRow>(replacedLoadIds, (ids) => db.from("loads").select(LOAD_COLS).in("id", ids) as unknown as PromiseLike<{ data: LoadRow[] | null }>)) replacedLoads.set(l.id, l);
  for (const e of replaced) {
    const s = byId.get(e.broker_id);
    const l = e.load_id ? replacedLoads.get(e.load_id) : null;
    if (!s) continue;
    s.fellOut.push({ loadId: e.load_id ?? "", label: l ? loadLabel(l) : "(load removed)", loadingDate: l?.loading_date ?? null, ageHours: null, note: (e.meta?.reason as string | null) || undefined });
  }

  // Delivered loads without a POD, and how long the POD took after delivery.
  const loadIds = windowLoads.map((l) => l.id);
  const podDocs = await inChunks<{ load_id: string; stop_id: string | null; created_at: string }>(loadIds, (ids) => db.from("load_documents").select("load_id, stop_id, created_at").eq("kind", "pod").is("archived_at", null).in("load_id", ids) as unknown as PromiseLike<{ data: { load_id: string; stop_id: string | null; created_at: string }[] | null }>);
  const podsByLoad = new Map<string, { stop_id: string | null; created_at: string }[]>();
  for (const d of podDocs) podsByLoad.set(d.load_id, [...(podsByLoad.get(d.load_id) ?? []), d]);
  const podHours = new Map<string, number[]>();
  for (const l of windowLoads) {
    const s = l.broker_id ? byId.get(l.broker_id) : null;
    if (!s || l.status === "canceled") continue;
    const docs = podsByLoad.get(l.id) ?? [];
    const delivered = (l.load_stops ?? []).filter((x) => x.delivered_at);
    if (delivered.length === 0 && l.status !== "complete") continue;
    s.deliveredLoads += 1;
    let missing = false;
    if (delivered.length === 0) missing = docs.length === 0;
    for (const st of delivered) {
      const mine = docs.filter((d) => !d.stop_id || d.stop_id === st.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
      if (mine.length === 0) missing = true;
      else podHours.set(s.brokerId, [...(podHours.get(s.brokerId) ?? []), Math.max(0, (new Date(mine[0].created_at).getTime() - new Date(st.delivered_at as string).getTime()) / HOUR)]);
    }
    if (missing) s.missingPod.push({ loadId: l.id, label: loadLabel(l), loadingDate: l.loading_date, ageHours: null });
  }
  for (const s of byId.values()) s.avgPodHours = avg(podHours.get(s.brokerId) ?? []);

  // Update emails (the Load ETA agent): asked -> first reply.
  const { data: agent } = await db.from("agents").select("id").eq("key", "load_eta").maybeSingle();
  if (agent) {
    const threads = await fetchAll<{ id: string; record_ids: string[]; sent_at: string }>((from, to) => {
      let q = db.from("agent_threads").select("id, record_ids, sent_at").eq("agent_id", agent.id).in("status", ["sent", "replied", "no_reply"]).not("sent_at", "is", null).order("sent_at", { ascending: false }).range(from, to);
      if (sinceIso) q = q.gte("sent_at", sinceIso);
      return q as unknown as PromiseLike<{ data: { id: string; record_ids: string[]; sent_at: string }[] | null; error: { message: string } | null }>;
    });
    const threadLoadIds = [...new Set(threads.map((t) => t.record_ids?.[0]).filter(Boolean))] as string[];
    const loadBroker = new Map<string, string | null>();
    for (const l of windowLoads) loadBroker.set(l.id, l.broker_id);
    const missing = threadLoadIds.filter((id) => !loadBroker.has(id));
    for (const l of await inChunks<{ id: string; broker_id: string | null }>(missing, (ids) => db.from("loads").select("id, broker_id").in("id", ids) as unknown as PromiseLike<{ data: { id: string; broker_id: string | null }[] | null }>)) loadBroker.set(l.id, l.broker_id);
    const replies = await inChunks<{ thread_id: string; received_at: string | null }>(threads.map((t) => t.id), (ids) => db.from("agent_replies").select("thread_id, received_at").in("thread_id", ids).not("received_at", "is", null) as unknown as PromiseLike<{ data: { thread_id: string; received_at: string | null }[] | null }>);
    const firstReply = new Map<string, string>();
    for (const r of replies) if (r.received_at && (!firstReply.get(r.thread_id) || r.received_at < (firstReply.get(r.thread_id) as string))) firstReply.set(r.thread_id, r.received_at);
    const replyHours = new Map<string, number[]>();
    for (const t of threads) {
      const brokerId = loadBroker.get(t.record_ids?.[0] ?? "");
      const s = brokerId ? byId.get(brokerId) : null;
      if (!s) continue;
      s.updatesSent += 1;
      const r = firstReply.get(t.id);
      if (r) {
        s.updatesReplied += 1;
        replyHours.set(s.brokerId, [...(replyHours.get(s.brokerId) ?? []), Math.max(0, (new Date(r).getTime() - new Date(t.sent_at).getTime()) / HOUR)]);
      }
    }
    for (const s of byId.values()) s.avgReplyHours = avg(replyHours.get(s.brokerId) ?? []);
  }

  return [...byId.values()]
    .filter((s) => s.loads > 0 || s.updatesSent > 0 || s.pendingSign.length > 0 || s.fellOut.length > 0 || s.signed > 0)
    .sort((a, b) => b.loads - a.loads || a.name.localeCompare(b.name));
}
