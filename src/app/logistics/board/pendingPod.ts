import { stopClient } from "@/lib/stopClient";
import type { Load, LoadStop } from "@/lib/types";

// Delivered freight we still have no POD for - what the Pending POD report lists and prints. A POD the carrier has
// sent that is waiting for our review isn't "pending" any more.

export type PendingPod = {
  load: Load;
  carrier: string;
  orders: string;
  pos: string;
  customers: string;
  destinations: string;
  delivered: string | null; // yyyy-mm-dd: when it delivered, or the best date we have
  stage: "Completed" | "On the road";
};

export type PendingSort = "carrier" | "oldest" | "newest";

const NO_CARRIER = "No carrier";

// The day in Eastern time, so an evening delivery doesn't show as the next day.
const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const list = (values: (string | null | undefined)[]) => [...new Set(values.map((v) => (v ?? "").trim()).filter(Boolean))].join(", ");

export function pendingPods(loads: Load[]): PendingPod[] {
  const rows: PendingPod[] = [];
  for (const load of loads) {
    if (load.status !== "complete" && load.status !== "on_the_road") continue;
    if (load.pod_submitted_at) continue;
    const ids = load.missing_pod_stop_ids ?? [];
    const pending = load.status === "complete" ? Boolean(load.missing_pod) : load.pod_pending || ids.length > 0;
    if (!pending) continue;
    const all: LoadStop[] = [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position);
    // Only the drops still missing one; the whole load when we can't tell which.
    const missing = all.filter((s) => ids.includes(s.id));
    const stops = missing.length > 0 ? missing : all;
    const delivered = stops.map((s) => (s.delivered_at ? day(s.delivered_at) : s.delivery_date)).filter(Boolean).sort();
    rows.push({
      load,
      carrier: load.brokers?.name?.trim() || NO_CARRIER,
      orders: list(stops.map((s) => s.order_number)),
      pos: list(stops.map((s) => s.po_number)),
      customers: list(stops.map((s) => stopClient(s))),
      destinations: list(stops.map((s) => [s.destination_city, s.destination_state].filter(Boolean).join(", ")).map((d) => d.replace(/, /g, " "))),
      delivered: delivered[delivered.length - 1] ?? load.loading_date,
      stage: load.status === "complete" ? "Completed" : "On the road",
    });
  }
  return rows;
}

export function sortPending(rows: PendingPod[], sort: PendingSort): PendingPod[] {
  const byDate = (a: PendingPod, b: PendingPod) => (a.delivered ?? "").localeCompare(b.delivered ?? "");
  return [...rows].sort((a, b) =>
    sort === "newest" ? byDate(b, a) : sort === "oldest" ? byDate(a, b) : a.carrier.localeCompare(b.carrier) || byDate(a, b),
  );
}

// How many days ago it delivered ("" without a date).
export function daysSince(date: string | null, today: string): number | "" {
  if (!date) return "";
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slash = (d: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "");

// The printed page. Sorted by carrier it has a heading and count for each one.
export function pendingPodHtml(rows: PendingPod[], sort: PendingSort, today: string): string {
  const grouped = sort === "carrier";
  const head = ["Delivered", "Days", ...(grouped ? [] : ["Carrier"]), "Order #", "PO #", "Customer", "Destination", "Stage"];
  const line = (r: PendingPod) =>
    [slash(r.delivered), String(daysSince(r.delivered, today)), ...(grouped ? [] : [r.carrier]), r.orders, r.pos, r.customers, r.destinations, r.stage]
      .map((c) => `<td>${esc(c)}</td>`)
      .join("");
  let body = "";
  let carrier = "";
  for (const r of sortPending(rows, sort)) {
    if (grouped && r.carrier !== carrier) {
      carrier = r.carrier;
      body += `<tr class="c"><td colspan="${head.length}">${esc(carrier)} (${rows.filter((x) => x.carrier === carrier).length})</td></tr>`;
    }
    body += `<tr>${line(r)}</tr>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>Pending PODs ${slash(today)}</title><style>
@page { size: landscape; margin: 0.4in; }
body { font: 11px Arial, sans-serif; color: #000; }
h1 { font-size: 16px; margin: 0 0 2px; }
table { width: 100%; border-collapse: collapse; margin-top: 8px; }
th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
tr.c td { background: #eee; font-weight: bold; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body>
<h1>Harvest Best - Pending PODs</h1>
<div>${slash(today)} · ${rows.length} ${rows.length === 1 ? "load" : "loads"}</div>
<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>
</body></html>`;
}
