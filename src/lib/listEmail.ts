// The In/Out List breakdown email: orders and/or inbounds, grouped the way the page shows them, narrowed to the chosen
// colours, with the notes. Pure functions of the saved lines.

import { pendingText, type PendingInbound, type PendingLink } from "./pendingInbound";

export type Colour = "yellow" | "green" | "black" | "none";
export const COLOURS: Colour[] = ["yellow", "green", "black", "none"];

export interface ListRow {
  mark: string;
  note: string | null;
  ot_required?: boolean | null;
  for_tomorrow?: boolean | null;
  direct_override?: boolean | null;
  truck_group?: number | null;
}
export interface InboundLine extends ListRow {
  whse: string | null;
  document: string | null;
  truck_ref: string | null;
  sender: string | null;
  name: string | null;
  eta: string | null;
  qty: string | null;
  mexico_override?: boolean | null;
  need_today?: boolean | null;
  direct_shipped?: boolean | null;
}
export interface OrderLine extends ListRow {
  wh: string | null;
  order_no: string | null;
  po: string | null;
  name: string | null;
  ship_to: string | null;
  qty: string | null;
  pallets: string | null;
  on_site?: boolean | null;
  on_site_at?: string | null;
  shipped?: boolean | null;
  important?: boolean | null;
  pending_on?: PendingLink[] | null;
}

export interface ListEmailOptions {
  dayLabel: string;
  colours: Colour[];
  tomorrow: boolean; // the For tomorrow tables too
  shipped: boolean; // what has already shipped too
  message: string;
  sentBy: string;
}

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colourOf = (m: string): Colour => (m === "yellow" || m === "green" || m === "black" ? m : "none");
const ROW_STYLE: Record<Colour, string> = { yellow: "background:#fef08a", green: "background:#bbf7d0", black: "background:#4b5563;color:#fff;text-decoration:line-through", none: "" };
const BADGE = "display:inline-block;padding:0 5px;border-radius:3px;font-size:11px;font-weight:bold;color:#fff;";

const inboundDirect = (r: InboundLine) => {
  if (r.direct_override != null) return r.direct_override;
  const w = (r.whse ?? "").trim();
  return w !== "" && !/^0*1$/.test(w);
};
const inboundMexico = (r: InboundLine) => r.mexico_override ?? /^G\d{3}/i.test((r.document ?? "").trim());
const orderDirect = (r: OrderLine) => r.direct_override ?? (r.wh ?? "").replace(/\*/g, "").trim().padStart(2, "0") === "02";

function inboundStatus(r: InboundLine): string[] {
  const direct = inboundDirect(r);
  const colour = colourOf(r.mark);
  return [
    direct && r.direct_shipped ? "Shipped" : colour === "green" ? (direct ? "Ready" : "Arrived") : colour === "yellow" ? "Inbound" : colour === "black" ? "Not coming" : "",
    r.need_today === true ? "Needed today" : r.need_today === false ? "Not needed today" : "",
    r.ot_required ? "OT" : "",
  ].filter(Boolean);
}

const checkedIn = (r: OrderLine) =>
  r.on_site ? `Checked in${r.on_site_at ? " " + new Date(r.on_site_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) : ""}` : "";

function orderStatus(r: OrderLine): string[] {
  const colour = colourOf(r.mark);
  return [
    r.shipped ? "Shipped" : colour === "green" ? "Ready" : colour === "yellow" ? "In progress" : colour === "black" ? "Not happening" : "Not ready",
    r.pending_on && !r.shipped ? "PENDING" : "",
    checkedIn(r),
    r.ot_required ? "OT" : "",
  ].filter(Boolean);
}

interface Section<T> {
  title: string;
  rows: T[];
}

// A line shows in one section only, the same one it sits in on the page.
function inboundSections(rows: InboundLine[], o: ListEmailOptions): Section<InboundLine>[] {
  const shipped = (r: InboundLine) => !!r.direct_shipped && inboundDirect(r);
  const arrived = (r: InboundLine) => r.mark === "green" && !inboundDirect(r);
  const open = rows.filter((r) => !shipped(r) && !arrived(r) && !r.for_tomorrow);
  return [
    { title: "Local (purchases)", rows: open.filter((r) => !inboundDirect(r) && !inboundMexico(r)) },
    { title: "Inbound MX", rows: open.filter((r) => !inboundDirect(r) && inboundMexico(r)) },
    { title: "Loading direct", rows: open.filter(inboundDirect) },
    { title: "For tomorrow", rows: o.tomorrow ? rows.filter((r) => r.for_tomorrow && !shipped(r) && !arrived(r)) : [] },
    { title: "Arrived / checked in", rows: rows.filter(arrived) },
    { title: "Shipped (loading direct)", rows: o.shipped ? rows.filter(shipped) : [] },
  ];
}

// Smallest order number first, with the orders of one truck together.
function orderSort(rows: OrderLine[]): OrderLine[] {
  const number = (r: OrderLine) => (r.order_no ?? "").replace(/\*/g, "");
  const sorted = [...rows].sort((a, b) => number(a).localeCompare(number(b), undefined, { numeric: true }));
  const out: OrderLine[] = [];
  const placed = new Set<number>();
  for (const r of sorted) {
    if (!r.truck_group) out.push(r);
    else if (!placed.has(r.truck_group)) {
      placed.add(r.truck_group);
      out.push(...sorted.filter((x) => x.truck_group === r.truck_group));
    }
  }
  return out;
}

function orderSections(rows: OrderLine[], o: ListEmailOptions): Section<OrderLine>[] {
  const all = orderSort(rows);
  const today = all.filter((r) => !r.shipped && !r.for_tomorrow);
  return [
    { title: "At Envision (warehouse 01)", rows: today.filter((r) => !orderDirect(r)) },
    { title: "Loading direct", rows: today.filter(orderDirect) },
    { title: "For tomorrow", rows: o.tomorrow ? all.filter((r) => !r.shipped && r.for_tomorrow) : [] },
    { title: "Shipped", rows: o.shipped ? all.filter((r) => r.shipped) : [] },
  ];
}

const cell = "padding:4px 8px;border:1px solid #bbb;text-align:left;vertical-align:top;";
const table = (heads: string[], body: string) =>
  `<table style="border-collapse:collapse;width:100%;font-size:12px;margin:0 0 10px"><tr style="background:#f3f4f6">${heads.map((h) => `<th style="${cell}">${h}</th>`).join("")}</tr>${body}</table>`;
const tr = (colour: Colour, cells: string[]) => `<tr style="${ROW_STYLE[colour]}">${cells.map((c) => `<td style="${cell}">${c}</td>`).join("")}</tr>`;
const lines = (v: string | null) => esc((v ?? "").trim()).replace(/\n/g, "<br>");
const truck = (r: ListRow) => (r.truck_group ? ` <b>T${r.truck_group}</b>` : "");
const must = (r: OrderLine) => (r.important && !r.shipped ? ` <span style="${BADGE}background:#c026d3">&#9733; MUST LOAD</span>` : "");

export function buildListEmail(input: { inbounds: InboundLine[] | null; orders: OrderLine[] | null; pendingFrom?: PendingInbound[] }, o: ListEmailOptions): { subject: string; html: string; text: string; count: number } {
  const wanted = <T extends ListRow>(rows: T[]) => rows.filter((r) => o.colours.includes(colourOf(r.mark)));
  const html: string[] = [];
  const text: string[] = [];
  let count = 0;
  const heading = (title: string) => {
    html.push(`<h2 style="font-size:16px;margin:18px 0 6px;border-bottom:2px solid #16a34a">${title}</h2>`);
    text.push("", title.toUpperCase());
  };

  function section<T extends ListRow>(s: Section<T>, heads: string[], row: (r: T) => string[], plain: (r: T) => string) {
    if (s.rows.length === 0) return;
    count += s.rows.length;
    html.push(`<h3 style="font-size:13px;margin:10px 0 4px">${s.title} (${s.rows.length})</h3>`, table(heads, s.rows.map((r) => tr(colourOf(r.mark), row(r))).join("")));
    text.push("", `${s.title} (${s.rows.length})`, ...s.rows.map(plain));
  }

  if (input.orders) {
    // A pending order shows what it waits on and that inbound's ETA instead of its own note.
    const rows = wanted(input.orders).map((r) => (r.pending_on && !r.shipped ? { ...r, note: pendingText(r.pending_on, input.pendingFrom ?? []) } : r));
    const important = orderSort(rows.filter((r) => r.important && !r.shipped && (o.tomorrow || !r.for_tomorrow)));
    heading("Orders");
    if (important.length > 0) {
      const list = important.map((r) => `${r.order_no ?? ""} ${r.name ?? ""}${r.for_tomorrow ? " (tomorrow)" : ""} - ${orderStatus(r).join(", ")}`.trim());
      html.push(`<div style="border:2px solid #c026d3;background:#fdf4ff;padding:8px 12px;margin:0 0 10px"><b style="color:#a21caf">&#9733; IMPORTANT - MUST LOAD (${important.length})</b><br>${list.map(esc).join("<br>")}</div>`);
      text.push("", `IMPORTANT - MUST LOAD (${important.length})`, ...list);
    }
    const before = count;
    for (const s of orderSections(rows, o)) {
      section(
        s,
        ["Order #", "Customer", "Ship To", "Qty", "Pallets", "Status", "Notes"],
        (r) => [`<b>${esc(r.order_no)}</b>${truck(r)}${must(r)}`, esc(r.name), esc(r.ship_to), esc(r.qty), esc(r.pallets), esc(orderStatus(r).join(", ")), lines(r.note)],
        (r) => [`${r.important && !r.shipped ? "* " : ""}${r.order_no ?? ""}`, r.name, r.qty ? `qty ${r.qty}` : "", orderStatus(r).join(", "), (r.note ?? "").replace(/\n/g, "; ")].filter(Boolean).join(" | "),
      );
    }
    if (count === before) {
      html.push("<p>No orders match.</p>");
      text.push("No orders match.");
    }
  }

  if (input.inbounds) {
    const before = count;
    heading("Inbounds");
    for (const s of inboundSections(wanted(input.inbounds), o)) {
      section(
        s,
        ["Document", "Name", "Truck / Ref", "ETA", "Qty", "Status", "Notes"],
        (r) => [`<b>${esc(r.document)}</b>${truck(r)}`, esc(r.name || r.sender), esc(r.truck_ref), esc(r.eta), esc(r.qty), esc(inboundStatus(r).join(", ")), lines(r.note)],
        (r) => [r.document, r.name || r.sender, r.eta ? `ETA ${r.eta}` : "", inboundStatus(r).join(", "), (r.note ?? "").replace(/\n/g, "; ")].filter(Boolean).join(" | "),
      );
    }
    if (count === before) {
      html.push("<p>No inbounds match.</p>");
      text.push("No inbounds match.");
    }
  }

  const what = input.orders && input.inbounds ? "Orders and Inbounds" : input.orders ? "Orders" : "Inbounds";
  const message = o.message.trim();
  return {
    subject: `${what} - ${o.dayLabel}`,
    count,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#111;line-height:1.4">${message ? `<p>${esc(message).replace(/\n/g, "<br>")}</p>` : ""}<p style="margin:0"><b>${what} for ${esc(o.dayLabel)}</b></p>${html.join("")}<p>Thank you,<br>${esc(o.sentBy)}<br>Harvest Best Inc.</p></div>`,
    text: [...(message ? [message, ""] : []), `${what} for ${o.dayLabel}`, ...text, "", "Thank you,", o.sentBy, "Harvest Best Inc."].join("\n"),
  };
}
