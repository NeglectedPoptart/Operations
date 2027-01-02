// OT for Vita Cold Storage goes as WhatsApp messages instead of an email: one message per truck, inbound or outbound,
// with that truck's paperwork attached. Pure functions of the saved lines.

export interface VitaLine {
  id: string;
  ot_required?: boolean | null;
  ot_warehouse?: string | null;
  for_tomorrow?: boolean | null;
  truck_group?: number | null;
  qty: string | null;
  pallets: string | null;
  note: string | null;
  // inbound lines
  type?: string | null;
  document?: string | null;
  truck_ref?: string | null;
  sender?: string | null;
  eta?: string | null;
  // order lines
  order_no?: string | null;
  po?: string | null;
  customer?: string | null;
  ship_to?: string | null;
  name: string | null;
}

export interface VitaJob {
  key: string;
  title: string;
  text: string;
  sunday: boolean;
  papers: string[]; // what has to be attached before it can go
}

export const VITA = "vita";
export const VITA_NAME = "Vita Cold Storage";
export const VITA_PAPERS = { inbounds: ["Receiving chart"], orders: ["BOL", "Loading chart"] };

export const isVitaOt = (r: { ot_required?: boolean | null; ot_warehouse?: string | null }) => !!r.ot_required && r.ot_warehouse === VITA;

const clean = (v: string | null | undefined) => (v ?? "").trim();
const addDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

const docName = (r: VitaLine) => (/^po$/i.test(clean(r.type)) ? `PO${clean(r.document)}` : [clean(r.type), clean(r.document)].filter(Boolean).join(" ")) || clean(r.truck_ref) || "Inbound";

function lineText(kind: "inbounds" | "orders", r: VitaLine): string[] {
  const amount = [clean(r.qty) && `${clean(r.qty)} cases`, clean(r.pallets) && `${clean(r.pallets)} pallets`].filter(Boolean).join(", ");
  const note = clean(r.note) && `Notes: ${clean(r.note).replace(/\s*\n\s*/g, "; ")}`;
  const parts =
    kind === "inbounds"
      ? [[docName(r), clean(r.name) || clean(r.sender)].filter(Boolean).join(" - "), clean(r.truck_ref) && `Truck / Ref: ${clean(r.truck_ref)}`, clean(r.eta) && `ETA: ${clean(r.eta)}`, amount, note]
      : [[`Order ${clean(r.order_no)}`, clean(r.name) || clean(r.customer)].filter(Boolean).join(" - "), clean(r.po) && `PO: ${clean(r.po)}`, clean(r.ship_to) && `Ship to: ${clean(r.ship_to).replace(/[\s,]+$/, "")}`, amount, note];
  return parts.filter((p): p is string => !!p);
}

export function buildVitaJobs(kind: "inbounds" | "orders", rows: VitaLine[], listDate: string): VitaJob[] {
  const trucks = new Map<string, VitaLine[]>();
  for (const r of rows.filter(isVitaOt)) {
    const key = `${r.truck_group ? `T${r.truck_group}` : r.id}|${r.for_tomorrow ? 1 : 0}`;
    trucks.set(key, [...(trucks.get(key) ?? []), r]);
  }
  return [...trucks.entries()].map(([key, lines]) => {
    const date = lines[0].for_tomorrow ? addDay(listDate) : listDate;
    const sunday = new Date(`${date}T12:00:00Z`).getUTCDay() === 0;
    const what = kind === "inbounds" ? "Inbound" : "Outbound";
    const title = lines.map((r) => (kind === "inbounds" ? docName(r) : `Order ${clean(r.order_no)}`)).join(" / ");
    const text = [`${sunday ? "SUNDAY " : ""}OT REQUIRED - ${what}`, dayName(date), ...lines.flatMap((r) => ["", ...lineText(kind, r)])].join("\n");
    return { key, title, text, sunday, papers: VITA_PAPERS[kind] };
  });
}
