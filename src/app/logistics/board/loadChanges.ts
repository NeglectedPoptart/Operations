import type { Load } from "@/lib/types";
import { LOAD_STATUSES } from "@/lib/types";
import type { StopFormState } from "./StopsEditor";
import type { PickupFormState } from "./PickupsEditor";

// One edit made to a load that already exists, shown line by line in the "review changes" popup before saving.
export interface LoadChange {
  id: string;
  label: string;
  from: string;
  to: string;
  // Whether the carrier is told by default: the things they act on are on, internal notes are off.
  defaultOn: boolean;
}

const BLANK = "(blank)";

function show(v: string | null | undefined): string {
  const t = (v ?? "").trim();
  return t || BLANK;
}

function date(v: string | null | undefined): string {
  const t = (v ?? "").trim();
  if (!t) return BLANK;
  const [y, m, d] = t.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return t;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

function money(v: string | number | null | undefined): string {
  const t = String(v ?? "").trim();
  if (!t) return BLANK;
  const n = Number(t);
  return Number.isFinite(n) ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : t;
}

function stopSummary(s: StopFormState): string {
  const who = s.deliver_to.trim() ? `${s.client_name.trim()} (for ${s.deliver_to.trim()})` : s.client_name.trim();
  return [who, s.destination.trim(), s.order_number.trim() ? `Order #${s.order_number.trim()}` : "", s.po_number.trim() ? `PO ${s.po_number.trim()}` : ""].filter(Boolean).join(" - ") || "(empty drop)";
}

function pickupSummary(p: PickupFormState): string {
  return [p.pu_number.trim() ? `PU# ${p.pu_number.trim()}` : "", p.vendor.trim(), p.location.trim()].filter(Boolean).join(" - ") || "(empty pickup)";
}

const STOP_FIELDS: { key: keyof StopFormState; label: string; fmt?: (v: string) => string }[] = [
  { key: "order_number", label: "Order #" },
  { key: "po_number", label: "PO #" },
  { key: "client_name", label: "Customer" },
  { key: "deliver_to", label: "Delivering to" },
  { key: "destination", label: "Destination" },
  { key: "delivery_date", label: "Delivery date", fmt: date },
  { key: "delivery_time", label: "Delivery time" },
  { key: "appointment", label: "Appointment" },
];

const PICKUP_FIELDS: { key: keyof PickupFormState; label: string }[] = [
  { key: "pu_number", label: "PU #" },
  { key: "vendor", label: "Vendor" },
  { key: "location", label: "Location" },
];

// Compares what's on the load now with what the form is about to save. Stops and pickups are matched by position.
export function computeLoadChanges(
  load: Load,
  formData: FormData,
  oldStops: StopFormState[],
  newStops: StopFormState[],
  oldPickups: PickupFormState[],
  newPickups: PickupFormState[],
): LoadChange[] {
  const out: LoadChange[] = [];
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const add = (id: string, label: string, from: string, to: string, defaultOn: boolean) => {
    if (from !== to) out.push({ id, label, from, to, defaultOn });
  };

  add("loading_date", "Loading date", date(load.loading_date), date(get("loading_date")), true);
  add("source", "Source city", show(load.source), show(get("source")), true);
  // Contract trucks don't submit a rate (the field is locked), so only compare when the form carries one.
  if (formData.has("rate")) {
    const was = load.rate === null || load.rate === undefined ? "" : String(load.rate);
    const now = get("rate");
    if (Number(was || "0") !== Number(now || "0") || (was === "") !== (now === "")) add("rate", "Rate", money(was), money(now), true);
  }
  const statusName = (v: string) => LOAD_STATUSES.find((s) => s.value === v)?.label ?? v;
  add("status", "Status", statusName(load.status), statusName(get("status") || load.status), false);

  const pickupCount = Math.max(oldPickups.length, newPickups.length);
  const pickupsEmpty = (p: PickupFormState[]) => p.every((x) => !x.pu_number.trim() && !x.vendor.trim() && !x.location.trim());
  if (!(pickupsEmpty(oldPickups) && pickupsEmpty(newPickups))) {
    for (let i = 0; i < pickupCount; i++) {
      const a = oldPickups[i];
      const b = newPickups[i];
      if (a && !b) add(`pickup-${i}-removed`, `Pickup ${i + 1} removed`, pickupSummary(a), "(removed)", true);
      else if (!a && b) add(`pickup-${i}-added`, `Pickup ${i + 1} added`, "(new)", pickupSummary(b), true);
      else if (a && b) for (const f of PICKUP_FIELDS) add(`pickup-${i}-${f.key}`, `Pickup ${i + 1} - ${f.label}`, show(a[f.key]), show(b[f.key]), true);
    }
  }

  const stopCount = Math.max(oldStops.length, newStops.length);
  const multi = stopCount > 1;
  for (let i = 0; i < stopCount; i++) {
    const a = oldStops[i];
    const b = newStops[i];
    const name = multi ? `Drop ${i + 1}` : "Delivery";
    if (a && !b) add(`stop-${i}-removed`, `${name} removed`, stopSummary(a), "(removed)", true);
    else if (!a && b) add(`stop-${i}-added`, `${name} added`, "(new)", stopSummary(b), true);
    else if (a && b)
      for (const f of STOP_FIELDS) {
        const fmt = f.fmt ?? show;
        add(`stop-${i}-${f.key}`, `${name} - ${f.label}`, fmt(a[f.key]), fmt(b[f.key]), true);
      }
  }

  // Loading ETA: when the load will be ready to pick up. (Ticking Ready to load clears the ETA on save, and the carrier already gets
  // its own "ready to load" notice, so that line starts unticked.)
  const readyNow = formData.get("ready_to_load") === "1";
  add("ready_to_load", "Ready to load", load.ready_to_load ? "Yes" : "No", readyNow ? "Yes" : "No", false);
  add("ready_eta", "Loading ETA (ready ETA)", show(load.ready_eta), readyNow ? BLANK : show(get("ready_eta")), true);
  add("pickup_eta", "Carrier's ETA to pickup", show(load.pickup_eta), show(get("pickup_eta")), false);
  add("notes", "Notes", show(load.notes), show(get("notes")), false);
  add("eta_note", "ETA / update note", show(load.eta_note), show(get("eta_note")), false);
  return out;
}
