// A repack request tracked from its emails (migration 184).
export type RepackRequestStatus = "requested" | "priced" | "confirmed" | "completed" | "cancelled";

export const REPACK_REQUEST_STATUSES: { value: RepackRequestStatus; label: string }[] = [
  { value: "requested", label: "Requested" },
  { value: "priced", label: "Priced - waiting on you" },
  { value: "confirmed", label: "Confirmed" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export interface RepackTag {
  tag: string;
  document: string;
  description: string;
  size: string;
  // Cases that went IN (the "Qty" column on the To Repack screen) and what came OUT, entered when it is finished.
  qty: number | null;
  qty_out?: number | null;
}

export interface RepackMaterial {
  itemId: string;
  qty: number;
}

export const sumQty = (tags: RepackTag[], which: "qty" | "qty_out"): number | null => {
  const nums = tags.map((t) => t[which]).filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  return nums.length === 0 ? null : nums.reduce((a, b) => a + b, 0);
};

export interface RepackTimelineEvent {
  at: string;
  kind: "requested" | "priced" | "confirmed" | "cancelled" | "pushed" | "note";
  by: string;
  text: string;
  // For "pushed": the new day and time, "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm".
  pushed_to?: string;
}

// "Tue, Dec 29 at 2:00 PM" for a pushed_to value.
export function pushedToLabel(value: string): string {
  const [date, time] = value.split("T");
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  if (!time) return day;
  const [h, m] = time.split(":").map(Number);
  return `${day} at ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export interface RepackRequest {
  id: string;
  repack_no: string | null;
  order_no: string | null;
  product: string;
  total_cases: number | null;
  tags: RepackTag[];
  instructions: string | null;
  warehouse: string | null;
  requested_by: string | null;
  requested_on: string;
  status: RepackRequestStatus;
  price_per_case: number | null;
  timeline: RepackTimelineEvent[];
  repack_id: string | null;
  // migration 185
  name?: string | null;
  out_notes?: string | null;
  materials?: RepackMaterial[] | null;
  // migration 208: cases needed OUT. null = run all of the IN.
  out_qty_target?: number | null;
}

// The job total: the warehouse's price per case times the cases being repacked.
export function repackRequestTotal(r: Pick<RepackRequest, "price_per_case" | "total_cases">): number | null {
  return r.price_per_case !== null && r.total_cases !== null ? Math.round(r.price_per_case * r.total_cases * 100) / 100 : null;
}

// "Repack Request 25lb Bell quality // REF 1840 // Order 0036283" - the REF and order the subject carries.
export function repackRefsFromSubject(subject: string): { repackNo: string | null; orderNo: string | null; product: string | null; isRequest: boolean } {
  const repackNo = subject.match(/\bREF\s*#?\s*(\d{2,})/i)?.[1] ?? null;
  const orderNo = subject.match(/\bOrder\s*#?\s*0*(\d{3,})/i)?.[1] ?? null;
  const product = subject.match(/repack\s+request\s*[-:]?\s*(.*?)\s*(?:\/\/|$)/i)?.[1]?.trim() || null;
  return { repackNo, orderNo, product, isRequest: !/^\s*(re|fw|fwd)\s*:/i.test(subject) && /repack\s+request/i.test(subject) };
}

// A "Repack Request" thread: the subject says repack and carries a REF number.
export function looksLikeRepackThread(subject: string): boolean {
  return /repack/i.test(subject) && repackRefsFromSubject(subject).repackNo !== null;
}

// Who the warehouse emails go to by default (the last list used), kept in agent_state so it needs no migration.
export const REPACK_EMAILS_KEY = "repack_warehouse_emails";

// The warehouses a repack request can be sent to (the "Send to" list). Add another warehouse here with its addresses.
export const REPACK_WAREHOUSES: { name: string; emails: string[] }[] = [
  {
    name: "Envision Cold Storage (McAllen)",
    emails: [
      "tcamph@harvestbestinc.com",
      "ops@harvestbestinc.com",
      "bookkeeping@harvestbestinc.com",
      "hop@harvestbestinc.com",
      "mcallen.shipping@envisioncold.com",
      "angelberto.deleon@envisioncold.com",
      "sylvia.roque@envisioncold.com",
      "juan.valdez@envisioncold.com",
      "miguel.ojeda@envisioncold.com",
    ],
  },
];

// The kinds of repack movement already named on requests (what "What we pay per service" is built from), with the latest
// price the warehouse charged for each - the choices on the new request form.
export function repackMovements(requests: Pick<RepackRequest, "name" | "price_per_case" | "requested_on" | "status">[]): { name: string; latest: number | null }[] {
  const by = new Map<string, { name: string; latest: number | null; on: string }>();
  for (const r of requests) {
    const name = r.name?.trim();
    if (!name || r.status === "cancelled") continue;
    const key = name.toLowerCase();
    const cur = by.get(key);
    if (!cur) by.set(key, { name, latest: r.price_per_case, on: r.requested_on });
    else if (r.price_per_case !== null && (cur.latest === null || r.requested_on >= cur.on)) {
      cur.latest = r.price_per_case;
      cur.on = r.requested_on;
    }
  }
  return [...by.values()].map(({ name, latest }) => ({ name, latest })).sort((a, b) => a.name.localeCompare(b.name));
}
