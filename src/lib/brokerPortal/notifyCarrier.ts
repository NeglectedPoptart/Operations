import { graphConfigured, sendEmail } from "@/lib/agents/graph";
import { stopClient } from "@/lib/stopClient";
import { carrierCc } from "@/lib/carrierCc";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { adminClient } from "@/lib/supabase/admin";

// Tells a carrier when staff add something under their company: a load booked with them, or a charge
// put on one of their loads. The mirror of notifyStaff (which tells the owner when a carrier does
// something). Goes to the carrier's follow-up email(s) (HOPS Agents > Carrier Emails) and to their
// portal logins. Never throws - an email failing must not undo what staff just saved.

type Row = Record<string, unknown>;

function splitEmails(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
}

function money(n: number): string {
  return `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

interface CarrierLoad {
  load: Row;
  brokerName: string;
  to: string[];
  ref: string;
  stops: Row[];
  pickups: Row[];
}

async function carrierLoad(loadId: string): Promise<CarrierLoad | null> {
  const db = adminClient();
  const { data } = await db.from("loads").select("*, brokers(name, followup_email), load_stops(*), load_pickups(*)").eq("id", loadId).maybeSingle();
  const load = data as Row | null;
  if (!load || !load.broker_id) return null;
  const broker = load.brokers as { name?: string; followup_email?: string | null } | null;
  const { data: logins } = await db.from("profiles").select("email").eq("broker_id", load.broker_id as string).eq("role", "broker_carrier");
  const to = [...new Set([...splitEmails(broker?.followup_email), ...((logins ?? []) as Row[]).flatMap((p) => splitEmails(p.email as string | null))].map((e) => e.toLowerCase()))];
  if (to.length === 0) return null;
  const byPosition = (a: Row, b: Row) => (a.position as number) - (b.position as number);
  const stops = [...((load.load_stops as Row[]) ?? [])].sort(byPosition);
  const pickups = [...((load.load_pickups as Row[]) ?? [])].sort(byPosition);
  const orders = stops.map((s) => (s.order_number ? `#${s.order_number}` : null)).filter(Boolean);
  const pos = stops.map((s) => s.po_number).filter(Boolean);
  const ref = `${orders.join(", ") || "load"}${pos.length ? ` (PO ${pos.join(", ")})` : ""}`;
  return { load, brokerName: broker?.name ?? "there", to, ref, stops, pickups };
}

function dropLines(stops: Row[]): string[] {
  return stops.map((s, i) => {
    const where = [s.destination_city, s.destination_state].filter(Boolean).join(", ");
    const when = [dateLabel(s.delivery_date as string | null), s.delivery_time as string | null, s.appointment ? `appt ${s.appointment}` : ""].filter(Boolean).join(" ");
    const ids = [s.order_number ? `Order #${s.order_number}` : "", s.po_number ? `PO ${s.po_number}` : ""].filter(Boolean).join(", ");
    return `  ${stops.length > 1 ? `${i + 1}) ` : ""}${[stopClient(s as { client_name?: string | null; deliver_to?: string | null }), where].filter(Boolean).join(" - ") || "Delivery"}${when ? ` - ${when}` : ""}${ids ? ` (${ids})` : ""}`;
  });
}

async function send(c: CarrierLoad, subject: string, lines: string[]): Promise<void> {
  const body = [`Hi ${c.brokerName},`, "", ...lines, "", `You can see everything on your loads in HOPS: ${appBaseUrl()}/logistics/broker-pending`, "", "Thank you,", "Harvest Best Inc."].join("\n");
  await sendEmail({ to: c.to, cc: carrierCc(c.to), subject, body });
}

// The load's pickups as short labels (PU # - vendor - location); the Source City is only the lane, so it is the fallback
// when no pickup has been filled in.
function pickupLabels(pickups: Row[], source: string | null): string[] {
  const labels = pickups.map((p) => [p.pu_number ? `PU# ${p.pu_number}` : null, p.vendor, p.location].filter(Boolean).join(" - ")).filter(Boolean);
  return labels.length > 0 ? labels : source ? [source] : [];
}

// A load was booked under this carrier (created with them, or reassigned to them).
export async function notifyCarrierNewLoad(loadId: string): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c) return;
    const l = c.load;
    const pickup = pickupLabels(c.pickups, l.source as string | null);
    const lines = [
      "We've booked a new load with you.",
      "",
      ...(l.loading_date ? [`Loading: ${dateLabel(l.loading_date as string)}`] : []),
      ...(pickup.length > 0 ? [`Pickup: ${pickup.join(" / ")}`] : []),
      ...(l.rate !== null && l.rate !== undefined ? [`Rate: ${money(Number(l.rate))}`] : []),
      ...(c.stops.length > 0 ? [c.stops.length > 1 ? "Deliveries:" : "Delivery:", ...dropLines(c.stops)] : []),
      "",
      "Your rate confirmation will show on your list once it's ready for you to sign.",
    ];
    await send(c, `New load booked with Harvest Best - ${c.ref}`, lines);
  } catch {
    // the load is saved either way
  }
}

// Staff marked this load Ready to Load: the freight is ready at the pickup, so the carrier can send the truck.
export async function notifyCarrierLoadReady(loadId: string): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c || c.load.status !== "pending_to_load" || !c.load.ready_to_load) return;
    const l = c.load;
    const pickup = pickupLabels(c.pickups, l.source as string | null);
    const lines = [
      `Your load ${c.ref} is ready to load.`,
      "",
      ...(l.loading_date ? [`Loading: ${dateLabel(l.loading_date as string)}`] : []),
      ...(pickup.length > 0 ? [`Pickup: ${pickup.join(" / ")}`] : []),
      ...(c.stops.length > 0 ? ["", c.stops.length > 1 ? "Deliveries:" : "Delivery:", ...dropLines(c.stops)] : []),
      "",
      "Please send your truck and let us know your ETA to the pickup - reply to this email or add it on your list.",
    ];
    await send(c, `Ready to load - ${c.ref}`, lines);
  } catch {
    // marking it ready is saved either way
  }
}

// Staff edited a load that's already with the carrier and picked which of the changes to tell them about.
export async function notifyCarrierChanges(loadId: string, changes: { label: string; from: string; to: string }[]): Promise<void> {
  try {
    if (!graphConfigured() || changes.length === 0) return;
    const c = await carrierLoad(loadId);
    if (!c || c.load.status === "canceled") return;
    const lines = [
      `We've made ${changes.length === 1 ? "a change" : `${changes.length} changes`} to your load ${c.ref}:`,
      "",
      ...changes.map((x) => `  - ${x.label}: ${x.from} -> ${x.to}`),
      "",
      "Please review and let us know if anything doesn't work on your end - reply to this email or add it on your list.",
      "",
      "Deliveries on the truck now:",
      ...dropLines(c.stops),
    ];
    await send(c, `Load updated - ${c.ref}`, lines);
  } catch {
    // the changes are saved either way
  }
}

// Staff canceled this load: tell the carrier it's off, whose end it fell through on, and why.
export async function notifyCarrierCanceled(loadId: string): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c || c.load.status !== "canceled") return;
    const ours = c.load.cancel_reason !== "carrier";
    const note = ((c.load.cancel_note as string | null) ?? "").trim();
    const lines = [
      `Your load ${c.ref} has been canceled.`,
      "",
      ...(ours ? [] : ["It was canceled on your end."]),
      ...(note ? [`Reason: ${note}`] : []),
      "",
      "Please do not send the truck. If it has already been dispatched or loaded, reply to this email or call us right away.",
      "",
      "Deliveries that were on the truck:",
      ...dropLines(c.stops),
    ];
    await send(c, `CANCELED - ${c.ref}`, lines);
  } catch {
    // the cancellation is saved either way
  }
}

// The load was moved to On the Road (the truck has loaded and left).
export async function notifyCarrierOnTheRoad(loadId: string): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c || c.load.status !== "on_the_road") return;
    const lines = [
      `Your load ${c.ref} is now marked on the road.`,
      ...(c.stops.length > 0 ? ["", c.stops.length > 1 ? "Deliveries:" : "Delivery:", ...dropLines(c.stops)] : []),
      "",
      "Please send us your ETA to each delivery, and the signed POD as soon as it's delivered - reply to this email or add it on your list.",
    ];
    await send(c, `On the road - ${c.ref}`, lines);
  } catch {
    // the status change is saved either way
  }
}

// Another order was added to a load that's already on the carrier's list (an updated rate confirmation is attached).
export async function notifyCarrierOrderAdded(loadId: string, added: Row[]): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c) return;
    const lines = [
      `We've added ${added.length === 1 ? "another order" : `${added.length} more orders`} to your load ${c.ref}:`,
      "",
      ...dropLines(added),
      "",
      "The rate confirmation on your list has been updated - please open it and sign it again.",
      "",
      "All deliveries on the truck now:",
      ...dropLines(c.stops),
    ];
    await send(c, `Order added to your load - ${c.ref}`, lines);
  } catch {
    // the order is saved either way
  }
}

// Staff uploaded a revised rate confirmation (something changed that has to be on the physical copy).
export async function notifyCarrierRateConRevised(loadId: string, note: string | null): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c) return;
    const lines = [
      `We've updated the rate confirmation for your load ${c.ref}.`,
      ...(note ? ["", `What changed: ${note}`] : []),
      "",
      "Please open it on your list and sign it again - the earlier version no longer applies.",
      "",
      "Deliveries on the truck:",
      ...dropLines(c.stops),
    ];
    await send(c, `Updated rate confirmation - please re-sign - ${c.ref}`, lines);
  } catch {
    // the rate confirmation is saved either way
  }
}

// A customer rejected (part of) a delivery on this carrier's load and the freight is being redelivered to a new drop.
export async function notifyCarrierRejection(
  loadId: string,
  rejection: { customer: string | null; order: string | null; what: string | null; reason: string | null },
  newDrop: Row,
): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c) return;
    const lines = [
      `A delivery on your load ${c.ref} was rejected${rejection.customer ? ` by ${rejection.customer}` : ""}${rejection.order ? ` (order #${rejection.order})` : ""}.`,
      ...(rejection.what ? [`Rejected: ${rejection.what}`] : []),
      ...(rejection.reason ? [`Reason: ${rejection.reason}`] : []),
      "",
      "That freight is being redelivered to:",
      ...dropLines([newDrop]),
      "",
      "Please wait for the new Delivery BOL from us before redelivering. If this redelivery means extra charges (reconsignment, extra stop), send them through your Broker Pending List so we can review them.",
    ];
    await send(c, `Rejected delivery - redelivery needed - ${c.ref}`, lines);
  } catch {
    // the rejection is saved either way
  }
}

// A charge was added to one of this carrier's loads.
export async function notifyCarrierCharge(loadId: string, charge: { kind: string; amount: number; note: string | null }): Promise<void> {
  try {
    if (!graphConfigured()) return;
    const c = await carrierLoad(loadId);
    if (!c) return;
    const credit = charge.amount < 0;
    const lines = [
      credit ? `We've added a credit to your load ${c.ref}.` : `We've added a charge to your load ${c.ref}.`,
      "",
      `${credit ? "Credit" : "Charge"}: ${charge.kind} - ${money(charge.amount)}`,
      ...(charge.note ? [`Note: ${charge.note}`] : []),
      ...(c.stops.length > 0 ? ["", c.stops.length > 1 ? "Deliveries:" : "Delivery:", ...dropLines(c.stops)] : []),
      "",
      "If this doesn't look right, reply to this email.",
    ];
    await send(c, `${credit ? "Credit" : "Charge"} added to your load - ${c.ref}`, lines);
  } catch {
    // the charge is saved either way
  }
}
