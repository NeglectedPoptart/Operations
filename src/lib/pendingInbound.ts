// An order marked Pending can be linked to the inbound line(s) it is waiting on. Only the link is saved on the order; the
// ETA and notes are read from the inbound list every time, so they are always the latest.

export interface PendingLink {
  doc: string; // the inbound's document number
  ref: string; // its truck / ref, to tell two lines of one document apart
  label: string; // what it said when it was linked
  done?: boolean; // it had arrived - kept in case the line later drops off the inbound list (received POs do)
}

export interface PendingInbound {
  whse: string | null;
  type: string | null;
  document: string | null;
  truck_ref: string | null;
  sender: string | null;
  name: string | null;
  eta: string | null;
  note: string | null;
  mark: string;
  direct_override?: boolean | null;
  direct_shipped?: boolean | null;
}

const clean = (v: string | null | undefined) => (v ?? "").trim();
const same = (a: string | null | undefined, b: string) => clean(a).toLowerCase() === b.trim().toLowerCase();

export function inboundLabel(i: PendingInbound): string {
  const doc = /^po$/i.test(clean(i.type)) ? `PO${clean(i.document)}` : [clean(i.type), clean(i.document)].filter(Boolean).join(" ");
  return [doc, clean(i.name) || clean(i.sender)].filter(Boolean).join(" ") || clean(i.truck_ref) || "Inbound line";
}

// Marked green (arrived, or ready when loading direct) or shipped.
export function inboundState(i: PendingInbound): "arrived" | "ready" | "shipped" | null {
  const w = clean(i.whse);
  const direct = i.direct_override ?? (w !== "" && !/^0*1$/.test(w));
  return direct && i.direct_shipped ? "shipped" : i.mark === "green" ? (direct ? "ready" : "arrived") : null;
}

export const linkOf = (i: PendingInbound): PendingLink => ({ doc: clean(i.document), ref: clean(i.truck_ref), label: inboundLabel(i), done: inboundState(i) !== null });

export const sameLink = (a: PendingLink, b: PendingLink) => a.doc.toLowerCase() === b.doc.toLowerCase() && a.ref.toLowerCase() === b.ref.toLowerCase() && (a.doc !== "" || a.ref !== "" || a.label === b.label);

export function findInbound<T extends PendingInbound>(link: PendingLink, inbounds: T[]): T | undefined {
  if (!link.doc && !link.ref) return inbounds.find((i) => inboundLabel(i) === link.label);
  // The truck / ref can be filled in or changed after linking, so the document number alone is enough then.
  return inbounds.find((i) => same(i.document, link.doc) && same(i.truck_ref, link.ref)) ?? (link.doc ? inbounds.find((i) => same(i.document, link.doc)) : undefined);
}

export interface PendingItem {
  label: string;
  eta: string; // the inbound's ETA column
  state: "arrived" | "ready" | "shipped" | null;
  found: boolean;
}

export function pendingItems(links: PendingLink[], inbounds: PendingInbound[]): PendingItem[] {
  return links.map((link) => {
    const i = findInbound(link, inbounds);
    if (!i) return link.done ? { label: link.label, eta: "", state: "arrived", found: false } : { label: link.label, eta: "not on the inbound list", state: null, found: false };
    return {
      label: inboundLabel(i),
      eta: clean(i.eta) ? `ETA ${clean(i.eta)}` : "no ETA yet",
      state: inboundState(i),
      found: true,
    };
  });
}

export const pendingItemText = (p: PendingItem) => `${p.label}${p.state ? ` (${p.state})` : ""}${p.eta ? `: ${p.eta}` : ""}`;

// Everything the order was waiting on is in, so the order itself is ready.
export const allArrived = (links: PendingLink[] | null | undefined, inbounds: PendingInbound[]) => !!links?.length && pendingItems(links, inbounds).every((p) => p.state !== null);

// One line for an email or a printout, used in place of the order's own note.
export function pendingText(links: PendingLink[], inbounds: PendingInbound[]): string {
  const items = pendingItems(links, inbounds);
  return items.length ? `PENDING - waiting on ${items.map(pendingItemText).join(" / ")}` : "PENDING";
}
