"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearUpload, startUpload, useUpload } from "./uploads";
import { todayISO } from "@/lib/dates";
import { isReadyOrder, type ReadyKeys } from "@/lib/readyOrders";
import SendTimePicker from "@/components/SendTimePicker";
import { clearOrdersDay, deleteOrderRow, ordersOtEmailPreview, sendOrdersOtEmail, setOrderImportant, setOrderPending, setOrderMark, setOrderNote, setOrderTruck, setOrderOnSite, setOrderOt, setOrderShipped, setOrderDirect, setOrderTomorrow, type InboundMark, otSentLog } from "./actions";
import { inboundLabel, linkOf, pendingItems, pendingItemText, pendingText, sameLink, type PendingInbound, type PendingLink } from "@/lib/pendingInbound";
import type { OtBatchPreview, OtSentEntry } from "./actions";

export interface OrderListRow {
  truck_group?: number | null;
  id: string;
  list_date: string;
  position: number;
  wh: string | null;
  order_no: string | null;
  source_key?: string | null; // ERP lists only: the document the line came from
  inst: string | null;
  po: string | null;
  customer: string | null;
  name: string | null;
  rank: string | null;
  slsp: string | null;
  terms: string | null;
  orig_ship: string | null;
  ship_to: string | null;
  status: string | null;
  truck_load: string | null;
  truck_id: string | null;
  eta: string | null;
  door: string | null;
  order_type: string | null;
  qty: string | null;
  pallets: string | null;
  mark: InboundMark;
  ot_required?: boolean;
  // Moved to the "For tomorrow" table at the bottom.
  for_tomorrow?: boolean;
  // Hand-picked table: true = Loading direct, false = main list, null = by its warehouse.
  direct_override?: boolean | null;
  // The truck is on site (and since when).
  on_site?: boolean;
  on_site_at?: string | null;
  shipped?: boolean;
  // Must load / top priority.
  important?: boolean;
  // Pending: null = no, [] = yes with nothing linked, otherwise the inbound line(s) it waits on.
  pending_on?: PendingLink[] | null;
  note: string | null;
}

// The columns, in the order the iSolve orders grid prints them.
const COLUMNS: { key: keyof OrderListRow; label: string; right?: boolean; wrap?: boolean }[] = [
  { key: "wh", label: "Wh" },
  { key: "order_no", label: "Order No" },
  { key: "name", label: "Name", wrap: true },
  { key: "po", label: "PO" },
  { key: "slsp", label: "Slsp" },
  { key: "terms", label: "Terms" },
  { key: "orig_ship", label: "Orig. Ship" },
  { key: "ship_to", label: "Ship To", wrap: true },
  { key: "qty", label: "Qty", right: true },
  { key: "pallets", label: "Pallets*", right: true },
];

const MARKS: { mark: InboundMark; label: string; dot: string; row: string }[] = [
  { mark: "yellow", label: "In progress", dot: "bg-yellow-400", row: "bg-yellow-200 text-black dark:text-white" },
  { mark: "green", label: "Ready", dot: "bg-green-500", row: "bg-green-200 text-black dark:text-white" },
  { mark: "black", label: "Not happening", dot: "bg-black", row: "bg-gray-900 text-white" },
];
const OT_EDGE = "shadow-[inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]";

const dayLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// ---- Print report ----------------------------------------------------------------------------------------

const PRINT_DAYS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
] as const;
const PRINT_MARKS: { mark: InboundMark; label: string; bg: string; color: string }[] = [
  { mark: "yellow", label: "Yellow - In progress", bg: "#fef08a", color: "#000" },
  { mark: "green", label: "Green - Ready", bg: "#bbf7d0", color: "#000" },
  { mark: "black", label: "Black - Not happening", bg: "#4b5563", color: "#fff" },
  { mark: "none", label: "No highlight", bg: "#fff", color: "#000" },
];
const PRINT_COLUMNS: (keyof OrderListRow)[] = ["wh", "order_no", "name", "po", "terms", "orig_ship", "ship_to", "qty", "pallets"];
const PRINT_HEADS = ["Wh", "Order No", "Name", "PO", "Terms", "Orig. Ship", "Ship To", "Qty", "Pallets", "Notes"];

const escHtml = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Prints through a hidden frame, so no pop-up has to be allowed.
function printHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const win = frame.contentWindow!;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 60_000);
  }, 100);
}

export default function OrdersListClient({ inbounds, book, ready, canSend, listDate, initialRows, savedDates, otEmails }: { inbounds: PendingInbound[]; book?: "erp"; ready: ReadyKeys; canSend: boolean; listDate: string; initialRows: OrderListRow[]; savedDates: string[]; otEmails: string }) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const upload = useUpload("orders", listDate);
  const busy = !!upload && !upload.result;
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On-screen filter: show only these colours (none picked = everything).
  const [filter, setFilter] = useState<InboundMark[]>([]);
  const [printOpen, setPrintOpen] = useState(false);
  // Orders ticked to be put on one truck
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [printDays, setPrintDays] = useState<string[]>(["today", "tomorrow"]);
  const [printMarks, setPrintMarks] = useState<InboundMark[]>(["yellow", "green", "black", "none"]);
  // Orders whose notes area is open underneath.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const toggleOpen = (id: string) =>
    setOpenIds((p) => {
      const n = new Set(p);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  useEffect(() => { setRows(initialRows); setPicked(new Set()); }, [initialRows]);

  // The OT email window
  const [otOpen, setOtOpen] = useState(false);
  const [otTo, setOtTo] = useState(otEmails);
  const [otMessage, setOtMessage] = useState("");
  const [otSendAt, setOtSendAt] = useState("");
  const [otBatches, setOtBatches] = useState<OtBatchPreview[]>([]);
  const [otHistory, setOtHistory] = useState<OtSentEntry[]>([]);
  useEffect(() => {
    let live = true;
    void otSentLog("orders", listDate, book).then((h) => live && setOtHistory(h));
    return () => {
      live = false;
    };
  }, [listDate]);
  const [otBusy, setOtBusy] = useState(false);
  const [otError, setOtError] = useState<string | null>(null);

  // Everything marked OT has already gone out and nothing changed since.
  const nothingNew = otBatches.length === 0 || otBatches.every((b) => b.revised && !b.lines.some((l) => l.isNew) && b.removed.length === 0);

  async function openOt() {
    setOtError(null);
    setOtBusy(true);
    const p = await ordersOtEmailPreview(listDate, book);
    setOtBatches(p.batches);
    setOtHistory(p.history);
    setOtBusy(false);
    setOtOpen(true);
  }

  async function sendOt() {
    setOtBusy(true);
    setOtError(null);
    const res = await sendOrdersOtEmail(listDate, { to: otTo, message: otMessage, sendAt: otSendAt }, book);
    setOtBusy(false);
    if ("error" in res) {
      setOtError(res.error);
      return;
    }
    setOtOpen(false);
    setOtMessage("");
    void otSentLog("orders", listDate, book).then(setOtHistory);
    const what = res.emails > 1 ? `${res.emails} OT emails (regular + Sunday)` : res.revised ? "Revised OT email" : "OT email";
    setMsg(res.scheduledFor ? `${what} scheduled for ${res.scheduledFor}.` : `${what} sent to ${res.sentTo.join(", ")}.`);
  }

  const go = (d: string) => router.push(book === "erp" ? `/shipping-receiving/in-out-list?date=${d}` : `/warehouse/in-out-list?tab=orders&date=${d}`);
  const older = savedDates.filter((d) => d < listDate).sort().at(-1);
  const newer = savedDates.filter((d) => d > listDate).sort()[0];

  function load(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    setError(null);
    setMsg(null);
    void startUpload("orders", listDate, file);
  }

  // The screenshot finished (maybe while the other tab was open): say what happened and show the new list.
  useEffect(() => {
    const res = upload?.result;
    if (!res) return;
    if ("error" in res) setError(res.error);
    else {
      setMsg(`Copied ${res.rows} order${res.rows === 1 ? "" : "s"}${res.kept ? ` - ${res.kept} kept their colour/note` : ""}${res.skipped ? ` (left out ${res.skipped} that say Shipped)` : ""}.`);
      router.refresh();
    }
    clearUpload("orders", listDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upload]);

  // Ctrl+V anywhere on the page.
  useEffect(() => {
    // The ERP lists are filled from what is entered on ERP, not from a screenshot.
    if (book === "erp") return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
      if (f) {
        e.preventDefault();
        load(f);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listDate]);

  async function mark(id: string, m: InboundMark) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, mark: m } : r)));
    const res = await setOrderMark(id, m, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleImportant(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, important: on } : r)));
    const res = await setOrderImportant(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function pend(id: string, links: PendingLink[] | null) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, pending_on: links } : r)));
    const res = await setOrderPending(id, links, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  function togglePending(r: OrderListRow) {
    if (r.pending_on) {
      if (r.pending_on.length > 0 && !window.confirm(`Take order ${r.order_no ?? ""} off Pending? Its linked inbound is removed.`)) return;
      void pend(r.id, null);
      return;
    }
    void pend(r.id, []);
    setOpenIds((p) => new Set(p).add(r.id));
  }

  async function toggleOt(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, ot_required: on } : r)));
    const res = await setOrderOt(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleDirect(id: string, direct: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, direct_override: direct } : r)));
    const res = await setOrderDirect(id, direct, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleTomorrow(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, for_tomorrow: on } : r)));
    const res = await setOrderTomorrow(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleOnSite(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, on_site: on, on_site_at: on ? new Date().toISOString() : null } : r)));
    const res = await setOrderOnSite(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleShipped(id: string, shipped: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, shipped } : r)));
    const res = await setOrderShipped(id, shipped, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function remove(id: string) {
    const r = rows.find((x) => x.id === id);
    const name = [r?.order_no, r?.customer].filter(Boolean).join(" / ");
    const ask = book === "erp" ? `Delete order ${name} from the system? It comes off Inventory too and can't be undone.` : `Delete this line${name ? ` (${name})` : ""}?`;
    if (!window.confirm(ask)) return;
    const res = await deleteOrderRow(id, book);
    if ("error" in res) setError(res.error);
    else setRows((p) => p.filter((x) => x.id !== id));
  }

  async function note(id: string, text: string) {
    const current = rows.find((r) => r.id === id);
    if ((current?.note ?? "") === text.trim()) return;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, note: text.trim() || null } : r)));
    const res = await setOrderNote(id, text, book);
    if ("error" in res) setError(res.error);
  }

  // Ready on the Logistics List shows as Ready here too, unless the order is marked Not happening.
  const onReadyLoad = (r: OrderListRow) => r.mark !== "black" && isReadyOrder(ready, r);
  const shownMark = (r: OrderListRow): InboundMark => (onReadyLoad(r) ? "green" : r.mark);
  const count = (m: InboundMark) => rows.filter((r) => shownMark(r) === m).length;
  // An order marked Shipped (the Shipped button) leaves whatever table it was in and goes to one Shipped list at the bottom.
  // Green means Ready and the order stays where it is.
  // Every table reads smallest order number to largest.
  const sorted = [...rows].sort((x, y) => (x.order_no ?? "").replace(/\*/g, "").localeCompare((y.order_no ?? "").replace(/\*/g, ""), undefined, { numeric: true }));
  // Orders linked to one truck sit together, where the truck's first order falls.
  const grouped: OrderListRow[] = [];
  const placed = new Set<number>();
  for (const r of sorted) {
    if (!r.truck_group) grouped.push(r);
    else if (!placed.has(r.truck_group)) {
      placed.add(r.truck_group);
      grouped.push(...sorted.filter((x) => x.truck_group === r.truck_group));
    }
  }
  const shippedRows = grouped.filter((r) => r.shipped);
  const todayRows = grouped.filter((r) => !r.shipped && !r.for_tomorrow);
  const tomorrowRows = grouped.filter((r) => !r.shipped && r.for_tomorrow);

  const filtered = (list: OrderListRow[]) => (filter.length === 0 ? list : list.filter((r) => filter.includes(shownMark(r))));
  const flip = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  // The lines each day choice stands for, narrowed to the ticked colours.
  const printRows = (day: string) => (day === "tomorrow" ? tomorrowRows : todayRows).filter((r) => printMarks.includes(shownMark(r)));
  const printCount = PRINT_DAYS.filter((d) => printDays.includes(d.id)).reduce((n, d) => n + printRows(d.id).length, 0);

  function printReport() {
    const sections = PRINT_DAYS.filter((d) => printDays.includes(d.id))
      .map((d) => {
        const list = printRows(d.id);
        const body = list
          .map((r) => {
            const m = PRINT_MARKS.find((x) => x.mark === shownMark(r))!;
            const note = [r.ot_required ? "OT REQUIRED" : "", r.pending_on ? pendingText(r.pending_on, inbounds) : (r.note ?? "")].filter(Boolean).join("\n");
            return `<tr style="background:${m.bg};color:${m.color}">${PRINT_COLUMNS.map((k) => `<td>${escHtml(r[k])}${k === "order_no" && r.truck_group ? ` <b>T${r.truck_group}</b>` : ""}${k === "order_no" && r.important ? " <b>★ MUST LOAD</b>" : ""}</td>`).join("")}<td class="note">${escHtml(note)}</td></tr>`;
          })
          .join("");
        return `<h2>${d.label} (${list.length})</h2>` + (list.length === 0 ? "<p>No orders.</p>" : `<table><thead><tr>${PRINT_HEADS.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`);
      })
      .join("");
    const colours = PRINT_MARKS.filter((m) => printMarks.includes(m.mark)).map((m) => m.label).join(", ");
    printHtml(`<!doctype html><html><head><meta charset="utf-8"><title>Orders ${listDate}</title><style>
      @page { size: landscape; margin: 10mm; }
      * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font: 11px Segoe UI, Arial, sans-serif; color: #000; margin: 0; }
      h1 { font-size: 16px; margin: 0; } h2 { font-size: 13px; margin: 12px 0 4px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #999; padding: 3px 5px; text-align: left; vertical-align: top; }
      th { background: #eee; } tr { break-inside: avoid; } .note { white-space: pre-wrap; min-width: 180px; }
    </style></head><body><h1>Orders - ${dayLabel(listDate)}</h1><div>Showing: ${colours}</div>${sections}</body></html>`);
    setPrintOpen(false);
  }

  // Warehouse 02 orders load direct and get their own table under the rest of the day's orders.
  const isDirect = (r: OrderListRow) => r.direct_override ?? (r.wh ?? "").replace(/\*/g, "").trim().padStart(2, "0") === "02";
  const warehouseRows = todayRows.filter((r) => !isDirect(r));
  const directRows = todayRows.filter(isDirect);

  async function truck(group: boolean) {
    const ids = [...picked];
    const res = await setOrderTruck(listDate, ids, group, book);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setRows((p) => p.map((r) => (picked.has(r.id) ? { ...r, truck_group: res.truck } : r)));
    setPicked(new Set());
  }

  const renderTable = (list: OrderListRow[]) => (
  <div className="overflow-x-auto rounded-lg border border-black/15 dark:border-white/15">
    <table className="w-full border-collapse text-[13px]">
      <thead>
        <tr className="bg-black/5 text-left text-xs dark:bg-white/10">
          <th className="px-1.5 py-1.5">Mark</th>
          {COLUMNS.map((c) => (
            <th key={c.key} className={`whitespace-nowrap px-1.5 py-1.5 ${c.right ? "text-right" : ""}`}>
              {c.label}
            </th>
          ))}
          <th className="px-1.5 py-1.5">Notes</th>
        </tr>
      </thead>
      <tbody>
        {filtered(list).map((r) => {
          const m = MARKS.find((x) => x.mark === shownMark(r));
          return (
            <Fragment key={r.id}>
            <tr
              onClick={(e) => {
                if (!(e.target as HTMLElement).closest("button,input,textarea,select")) toggleOpen(r.id);
              }}
              title={`${onReadyLoad(r) ? "Ready on the Logistics List. " : ""}${openIds.has(r.id) ? "Click to close the notes" : "Click for more room for notes"}`}
              className={`cursor-pointer border-t border-black/10 ${m ? m.row : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"}`}
            >
              <td className={`px-1.5 py-1 ${r.ot_required ? "shadow-[inset_3px_0_0_#dc2626,inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]" : ""}`} onClick={(e) => e.stopPropagation()}>
                <span className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    title="Tick orders that ship on the same truck"
                    aria-label={`Tick order ${r.order_no ?? ""} to link it to a truck`}
                    checked={picked.has(r.id)}
                    onChange={() => setPicked((p) => { const n = new Set(p); if (!n.delete(r.id)) n.add(r.id); return n; })}
                    className="h-3.5 w-3.5"
                  />
                  <span className="w-6 text-center">
                    {r.truck_group ? <span className="rounded bg-blue-600 px-1 text-[10px] font-bold text-white" title="Same truck as the other orders with this number">T{r.truck_group}</span> : null}
                  </span>
                  {MARKS.map((x) => (
                    <button
                      key={x.mark}
                      title={r.mark === x.mark ? `${x.label} (click to clear)` : x.label}
                      onClick={() => mark(r.id, r.mark === x.mark ? "none" : x.mark)}
                      className={`h-4 w-4 rounded-full border ${x.dot} ${r.mark === x.mark ? "border-2 border-white ring-2 ring-blue-500" : "border-black/30 opacity-70 hover:opacity-100"}`}
                    />
                  ))}
                  <button
                    title={r.important ? "Important - must load (click to clear)" : "Mark as important / must load"}
                    aria-pressed={!!r.important}
                    onClick={() => void toggleImportant(r.id, !r.important)}
                    className={`ml-1 rounded border-2 px-1 text-[12px] font-extrabold leading-4 ${r.important ? "border-fuchsia-600 bg-fuchsia-600 text-white" : "border-black/30 text-black/40 hover:border-fuchsia-500 hover:text-fuchsia-600"}`}
                  >
                    ★
                  </button>
                  <button
                    title={r.pending_on ? "Pending (click to clear)" : "Mark as pending and link the inbound it is waiting on"}
                    aria-pressed={!!r.pending_on}
                    onClick={() => togglePending(r)}
                    className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.pending_on ? "border-orange-600 bg-orange-500 text-white" : "border-black/30 text-black/40 hover:border-orange-500 hover:text-orange-600"}`}
                  >
                    Pend
                  </button>
                  <button
                    title={r.ot_required ? "OT required (click to clear)" : "Mark OT required"}
                    onClick={() => void toggleOt(r.id, !r.ot_required)}
                    className={`ml-1 rounded-full border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.ot_required ? "border-red-600 bg-white text-red-600" : "border-black/30 text-black/40 hover:border-red-500 hover:text-red-600"}`}
                  >
                    OT
                  </button>
                  <button
                    title={r.for_tomorrow ? "For tomorrow (click to put it back on today's list)" : "Move to the For tomorrow table"}
                    onClick={() => void toggleTomorrow(r.id, !r.for_tomorrow)}
                    className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.for_tomorrow ? "border-blue-600 bg-white text-blue-600" : "border-black/30 text-black/40 hover:border-blue-500 hover:text-blue-600"}`}
                  >
                    Tmrw
                  </button>
                  <button
                    title={isDirect(r) ? "Move back to the main list" : "Move to the Loading direct table"}
                    onClick={() => void toggleDirect(r.id, !isDirect(r))}
                    className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${isDirect(r) ? "border-purple-600 bg-white text-purple-600" : "border-black/30 text-black/40 hover:border-purple-500 hover:text-purple-600"}`}
                  >
                    Dir
                  </button>
                  <button
                    title={r.on_site ? "Truck is on site (click to clear)" : "Mark the truck as on site"}
                    onClick={() => void toggleOnSite(r.id, !r.on_site)}
                    className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.on_site ? "border-emerald-700 bg-emerald-600 text-white" : "border-black/30 text-black/40 hover:border-emerald-600 hover:text-emerald-700"}`}
                  >
                    {r.on_site ? `ON SITE${r.on_site_at ? " " + new Date(r.on_site_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" }) : ""}` : "On site"}
                  </button>
                  <button
                    title={r.shipped ? "Shipped (click to put it back)" : "Mark as shipped"}
                    onClick={() => void toggleShipped(r.id, !r.shipped)}
                    className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.shipped ? "border-sky-600 bg-sky-500 text-white" : "border-black/30 text-black/40 hover:border-sky-500 hover:text-sky-600"}`}
                  >
                    Shipped
                  </button>
                </span>
              </td>
              {COLUMNS.map((c) => (
                <td key={c.key} className={`${c.wrap ? "" : "whitespace-nowrap"} ${c.key === "name" ? "min-w-[18rem] text-sm font-semibold" : ""} px-1.5 py-1 ${c.right ? "text-right" : ""} ${r.mark === "black" ? "line-through decoration-2" : ""} ${r.ot_required ? `font-bold ${OT_EDGE}` : ""}`}>
                  {book === "erp" && c.key === "order_no" && r.source_key?.startsWith("so:") ? (
                    <Link href={`/shipping-receiving/inventory?so=${r.source_key.slice(3)}`} onClick={(e) => e.stopPropagation()} className="font-semibold underline" title="Open and edit this order">
                      {r.order_no}
                    </Link>
                  ) : (
                    ((r[c.key] as string | null) ?? "")
                  )}
                  {c.key === "order_no" && r.important && !r.shipped ? (
                    <span className="ml-1.5 inline-block whitespace-nowrap rounded bg-fuchsia-600 px-1.5 text-[10px] font-extrabold uppercase leading-4 text-white">★ Must load</span>
                  ) : null}
                  {c.key === "order_no" && r.pending_on && !r.shipped ? (
                    <span className="ml-1.5 inline-block whitespace-nowrap rounded bg-orange-500 px-1.5 text-[10px] font-extrabold uppercase leading-4 text-white">Pending</span>
                  ) : null}
                </td>
              ))}
              <td className={`px-1.5 py-1 ${r.ot_required ? "shadow-[inset_-3px_0_0_#dc2626,inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]" : ""}`} onClick={(e) => e.stopPropagation()}>
                {r.pending_on && r.pending_on.length > 0 ? (
                  <div className="mb-0.5 max-w-[32rem] rounded border border-orange-500 bg-orange-50 px-1.5 py-0.5 text-xs font-semibold text-orange-900">
                    {pendingItems(r.pending_on, inbounds).map((p, i) => (
                      <div key={i}>Waiting on {pendingItemText(p)}</div>
                    ))}
                  </div>
                ) : null}
                <div className="flex items-center gap-1">
{(r.note ?? "").includes("\n") ? (
  // A one-line box would flatten several lines, so show the first and open the area underneath to edit.
  <button onClick={() => toggleOpen(r.id)} className="w-full min-w-[20rem] truncate rounded border border-black/20 bg-white px-1.5 py-0.5 text-left text-xs text-black">
    {(r.note ?? "").split("\n")[0]} <span className="font-semibold text-blue-700">+{(r.note ?? "").split("\n").length - 1} more</span>
  </button>
) : (
  <input key={r.note ?? ""} defaultValue={r.note ?? ""} onBlur={(e) => void note(r.id, e.target.value)} placeholder="note" className="w-full min-w-[20rem] rounded border border-black/20 bg-white px-1.5 py-0.5 text-xs text-black" />
)}
<button onClick={() => void remove(r.id)} title="Delete this line" aria-label="Delete this line" className="shrink-0 px-1 text-base leading-none text-black/40 hover:text-red-600 dark:text-white/50">×</button>
</div>
              </td>
            </tr>
            {openIds.has(r.id) && (
              <tr className={m ? m.row : ""}>
                <td colSpan={COLUMNS.length + 2} className="px-3 pb-3 pt-1">
                  {/* Linking an inbound here marks the order Pending, so it can be done without the Pend button. */}
                    <div className="mb-2 max-w-3xl rounded border border-orange-500 bg-orange-50 p-2 text-sm text-black">
                      <div className="text-xs font-semibold text-orange-800">{r.pending_on ? `Order ${r.order_no ?? ""} is pending on` : "Pending? Link the inbound this order is waiting on"}</div>
                      {pendingItems(r.pending_on ?? [], inbounds).map((p, i) => (
                        <div key={i} className="mt-1 flex items-start gap-2">
                          <span className="flex-1">
                            <b>{p.label}</b>
                            {p.state ? <span className="ml-1 font-semibold text-green-700">({p.state})</span> : null} - {p.eta}
                          </span>
                          <button onClick={() => void pend(r.id, (r.pending_on ?? []).filter((_, j) => j !== i))} title="Unlink this inbound" aria-label={`Unlink ${p.label}`} className="px-1 text-base leading-none text-black/40 hover:text-red-600">×</button>
                        </div>
                      ))}
                      <select
                        value=""
                        onChange={(e) => {
                          const picked = inbounds[Number(e.target.value)];
                          if (picked) void pend(r.id, [...(r.pending_on ?? []), linkOf(picked)]);
                        }}
                        className="mt-1.5 block w-full rounded border border-black/20 bg-white px-2 py-1 text-sm text-black"
                      >
                        <option value="">{inbounds.length ? "Link an inbound..." : "No inbound lines to link yet"}</option>
                        {inbounds.map((ib, i) =>
                          (r.pending_on ?? []).some((l) => sameLink(l, linkOf(ib))) ? null : (
                            <option key={i} value={i}>
                              {[inboundLabel(ib), ib.truck_ref, ib.eta ? `ETA ${ib.eta}` : ""].filter(Boolean).join(" | ")}
                            </option>
                          ),
                        )}
                      </select>
                    </div>
                  <label className="block max-w-3xl text-xs font-semibold text-black/60 dark:text-white/60">
                    Notes for order {r.order_no}
                    <textarea
                      key={r.note ?? ""}
                      defaultValue={r.note ?? ""}
                      onBlur={(e) => void note(r.id, e.target.value)}
                      rows={Math.max(4, (r.note ?? "").split("\n").length + 1)}
                      placeholder="One note per line"
                      className="mt-1 block w-full rounded border border-black/20 bg-white px-2 py-1 text-sm font-normal text-black"
                    />
                  </label>
                </td>
              </tr>
            )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-black/60 dark:text-white/60">{book === "erp" ? "The day's sales orders from ERP. Click the circles to colour a line, flag OT, and add notes." : "The day's orders grid, copied from a screenshot. Click a line to colour it, flag OT, and add notes."}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button disabled={!older} onClick={() => older && go(older)} className="rounded border border-black/20 px-2 py-1 disabled:opacity-30">
            ← Prev day
          </button>
          <input type="date" value={listDate} onChange={(e) => e.target.value && go(e.target.value)} className="rounded border border-black/20 bg-white px-2 py-1 text-black" />
          <button disabled={!newer} onClick={() => newer && go(newer)} className="rounded border border-black/20 px-2 py-1 disabled:opacity-30">
            Next day →
          </button>
          <button onClick={() => go(todayISO())} className="rounded border border-black/20 px-2 py-1">
            Today
          </button>
        </div>
      </div>

      <div className="rounded-lg border-2 border-dashed border-black/20 p-4 text-center text-sm dark:border-white/20">
        <div className="font-medium">{dayLabel(listDate)}</div>
        {book === "erp" ? (
          <div className="mt-1 text-black/60 dark:text-white/60">Filled from what is entered on ERP &gt; Inventory - colours, OT and notes are kept here.</div>
        ) : (
          <label className="mt-1 block cursor-pointer text-black/60 hover:underline dark:text-white/60">
            {busy ? "Reading the screenshot..." : rows.length ? "Paste (Ctrl+V) a new screenshot to replace this day's orders - colours, OT and notes on orders that are still there are kept" : "Paste (Ctrl+V) the orders screenshot here, or click to choose one"}
            <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => load(e.target.files?.[0])} />
          </label>
        )}
        {msg && <div className="mt-1 text-green-700">{msg}</div>}
        {error && <div className="mt-1 text-red-600">{error}</div>}
      </div>

      {otOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={() => !otBusy && setOtOpen(false)}>
          <div className="w-full max-w-xl space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className={`text-base font-bold ${otBatches.length === 1 && otBatches[0].sunday ? "text-red-700" : ""}`}>{otBatches.length === 1 && otBatches[0].sunday ? otBatches[0].label : `OT email (orders) - ${dayLabel(listDate)}`}</h3>
            {otHistory.length > 0 && (
              <div className="rounded border border-amber-400 bg-amber-50 p-2 text-xs leading-relaxed text-amber-950">
                <div className="mb-1 font-semibold">Already sent for this day</div>
                {otHistory.map((h, i) => (
                  <div key={i} className="mb-1 last:mb-0">
                    <span className="font-semibold">
                      {h.sunday ? "Sunday OT" : "OT"}
                      {h.revised ? " (revised)" : ""}
                    </span>{" "}
                    {h.scheduledFor ? `- scheduled for ${h.scheduledFor}` : `- sent ${new Date(h.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })}`} by {h.by}: {h.labels.join(", ")}
                  </div>
                ))}
              </div>
            )}
            <label className="block text-xs text-black/60">
              To (the same people repack requests go to)
              <input value={otTo} onChange={(e) => setOtTo(e.target.value)} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" />
            </label>
            <div className="rounded border border-black/10 bg-black/[0.03] p-2 text-xs leading-relaxed">
              <div className="mb-1 font-semibold text-black/60">{otBatches.length > 1 ? "Send goes out as " + otBatches.length + " separate emails - Sunday OT is its own:" : "The email lists these orders as OT:"}</div>
              {otBatches.length === 0 ? <div>No orders are marked OT required.</div> : otBatches.map((b) => (
                <div key={b.label} className="mb-1.5 last:mb-0">
                  {(otBatches.length > 1 || b.sunday) && <div className={`font-semibold ${b.sunday ? "text-red-700" : ""}`}>{b.label}</div>}
                  {b.lines.map((l, i) => (
                    <div key={i} className={l.isNew ? "font-semibold text-amber-800" : ""}>
                      {i + 1}) {l.text}
                      {l.isNew && <span className="ml-1 rounded bg-amber-300 px-1 text-[10px] font-extrabold text-amber-950">NEW</span>}
                    </div>
                  ))}
                  {b.removed.length > 0 && <div className="text-red-700">Taken off OT: {b.removed.join(", ")}</div>}
                </div>
              ))}
            </div>
            <label className="block text-xs text-black/60">
              Message (optional)
              <textarea value={otMessage} onChange={(e) => setOtMessage(e.target.value)} rows={2} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" placeholder="e.g. Need 6 people until the last truck is loaded." />
            </label>
            <SendTimePicker value={otSendAt} onChange={setOtSendAt} disabled={otBusy} />
            {nothingNew && otBatches.length > 0 && <p className="text-xs text-amber-800">Everything marked OT was already sent. Mark more OT and Send goes out as a revised OT with the new ones and the full list.</p>}
            {otError && <p className="text-sm text-red-600">{otError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setOtOpen(false)} disabled={otBusy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Cancel
              </button>
              <button disabled={otBusy || !otTo.trim() || nothingNew} onClick={() => void sendOt()} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {otBusy ? (otSendAt ? "Scheduling..." : "Sending...") : otSendAt ? "Schedule the email" : "Send now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <>
          {otHistory.length > 0 && (
            <div className="rounded border border-amber-400 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-950">
              <div className="mb-0.5 font-semibold">OT emails sent for this day</div>
              {otHistory.map((h, i) => (
                <div key={i}>
                  <span className="font-semibold">
                    {h.sunday ? "Sunday OT" : "OT"}
                    {h.revised ? " (revised)" : ""}
                  </span>{" "}
                  {h.scheduledFor ? `- scheduled for ${h.scheduledFor}` : `- sent ${new Date(h.at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })}`} by {h.by}: {h.labels.join(", ")}
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="flex items-center gap-1.5 font-bold text-red-600">
              <span className="rounded-full border-2 border-red-600 px-1 text-[10px] font-extrabold">OT</span>
              OT required ({rows.filter((r) => r.ot_required).length})
            </span>
            {canSend && rows.some((r) => r.ot_required) && (
              <button disabled={otBusy} onClick={() => void openOt()} className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                Send OT email
              </button>
            )}
            <span className="flex items-center gap-1.5 font-bold text-emerald-700">
              <span className="rounded border-2 border-emerald-700 bg-emerald-600 px-1 text-[10px] font-extrabold text-white">ON SITE</span>
              Trucks on site ({rows.filter((r) => r.on_site).length})
            </span>
            <span className="flex items-center gap-1.5 font-bold text-fuchsia-700 dark:text-fuchsia-400">
              <span className="rounded border-2 border-fuchsia-600 bg-fuchsia-600 px-1 text-[10px] font-extrabold text-white">★</span>
              Important ({rows.filter((r) => r.important && !r.shipped).length})
            </span>
            {MARKS.map((m) => (
              <button
                key={m.mark}
                onClick={() => setFilter((f) => flip(f, m.mark))}
                title={filter.includes(m.mark) ? "Click to stop filtering on this colour" : "Click to show only this colour"}
                className={`flex items-center gap-1.5 rounded-full border px-2 py-0.5 ${filter.includes(m.mark) ? "border-blue-500 bg-blue-500/20 font-bold" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}
              >
                <span className={`inline-block h-3 w-3 rounded-full border border-black/30 ${m.dot}`} />
                {m.label} ({count(m.mark)})
              </button>
            ))}
            {/* On ERP orders are linked to a truck inside the order, where the freight gets split. */}
            {book !== "erp" && picked.size > 0 && (
              <span className="flex items-center gap-1.5 rounded-md border border-blue-500 bg-blue-50 px-2 py-0.5 text-blue-900">
                {picked.size} ticked
                <button onClick={() => void truck(true)} disabled={picked.size < 2} className="rounded bg-blue-600 px-2 py-0.5 font-semibold text-white disabled:opacity-40">
                  Same truck
                </button>
                <button onClick={() => void truck(false)} className="rounded border border-blue-600 px-2 py-0.5 font-semibold">
                  Separate trucks
                </button>
                <button onClick={() => setPicked(new Set())} className="underline">
                  clear
                </button>
              </span>
            )}
            {filter.length > 0 && (
              <button onClick={() => setFilter([])} className="font-semibold text-blue-600 hover:underline">
                Show all
              </button>
            )}
            <button onClick={() => setPrintOpen(true)} className="rounded-md border border-black/20 px-2.5 py-1 font-semibold hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
              Print report
            </button>
            <span className="text-black/50 dark:text-white/50">{rows.length} orders - click the circles to highlight a line</span>
            {canSend && book !== "erp" && <button
              onClick={async () => {
                if (!confirm(`Remove the whole orders list for ${dayLabel(listDate)}?`)) return;
                const r = await clearOrdersDay(listDate);
                if ("error" in r) setError(r.error);
                else router.refresh();
              }}
              className="ml-auto text-red-600 hover:underline"
            >
              Clear this day
            </button>}
          </div>
          {printOpen && (
            <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={() => setPrintOpen(false)}>
              <div className="w-full max-w-sm space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
                <h3 className="text-base font-bold">Print orders report</h3>
                <fieldset className="space-y-1 text-sm">
                  <legend className="text-xs font-semibold text-black/60">Day</legend>
                  {PRINT_DAYS.map((d) => (
                    <label key={d.id} className="flex items-center gap-2">
                      <input type="checkbox" checked={printDays.includes(d.id)} onChange={() => setPrintDays((p) => flip(p, d.id))} />
                      {d.label} <span className="text-black/50">({(d.id === "tomorrow" ? tomorrowRows : todayRows).length})</span>
                    </label>
                  ))}
                </fieldset>
                <fieldset className="space-y-1 text-sm">
                  <legend className="text-xs font-semibold text-black/60">Colour</legend>
                  {PRINT_MARKS.map((m) => (
                    <label key={m.mark} className="flex items-center gap-2">
                      <input type="checkbox" checked={printMarks.includes(m.mark)} onChange={() => setPrintMarks((p) => flip(p, m.mark))} />
                      {m.label}
                    </label>
                  ))}
                </fieldset>
                <div className="flex items-center justify-end gap-2">
                  <span className="mr-auto text-xs text-black/60">{printCount} order{printCount === 1 ? "" : "s"}</span>
                  <button onClick={() => setPrintOpen(false)} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                    Close
                  </button>
                  <button disabled={printCount === 0} onClick={printReport} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                    Print
                  </button>
                </div>
              </div>
            </div>
          )}
          {renderTable(warehouseRows)}
          {directRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                Loading direct <span className="text-sm font-normal text-black/50 dark:text-white/50">({directRows.length})</span>
              </h2>
              {renderTable(directRows)}
            </div>
          )}
          {tomorrowRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                For tomorrow <span className="text-sm font-normal text-black/50 dark:text-white/50">({tomorrowRows.length})</span>
              </h2>
              {renderTable(tomorrowRows)}
            </div>
          )}
          {shippedRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                Shipped <span className="text-sm font-normal text-black/50 dark:text-white/50">({shippedRows.length})</span>
              </h2>
              {renderTable(shippedRows)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
