"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { clearUpload, startUpload, useUpload } from "./uploads";
import { todayISO } from "@/lib/dates";
import SendTimePicker from "@/components/SendTimePicker";
import { REPACK_WAREHOUSES } from "@/lib/repackRequests";
import TransferApproval from "./TransferApproval";
import type { IhtState } from "@/lib/ihtTransfer";
import { clearInboundDay, deleteInboundRow, otEmailPreview, sendEtaEmail, sendOtEmail, setInboundMark, setInboundDirect, setInboundEta, setInboundMexico, setInboundNeed, setInboundNote, setInboundShipped, setInboundOt, setInboundTomorrow, setInboundTruck, type InboundMark, otSentLog } from "./actions";
import { formatMilitaryInput } from "@/lib/dates";
import type { OtBatchPreview, OtSentEntry } from "./actions";

export interface InboundListRow {
  id: string;
  list_date: string;
  position: number;
  whse: string | null;
  type: string | null;
  document: string | null;
  source_key?: string | null; // ERP lists only: the document the line came from
  truck_ref: string | null;
  sender: string | null;
  name: string | null;
  from_place: string | null;
  shipped: string | null;
  rec_date: string | null;
  status: string | null;
  eta: string | null;
  qty: string | null;
  pallets: string | null;
  checkin_status: string | null;
  tg: string | null;
  mark: InboundMark;
  note: string | null;
  // Overtime needed to handle this line - shown circled in red.
  ot_required?: boolean;
  // Moved to the "For tomorrow" table at the bottom.
  for_tomorrow?: boolean;
  // Hand-picked table: true = Loading direct, false = Warehouse 01, null = by the warehouse it prints.
  direct_override?: boolean | null;
  // Hand-picked table: true = Mexico, false = Purchases, null = by the document number (G + 3 digits is Mexico).
  mexico_override?: boolean | null;
  // Needed that day (true), not needed that day (false), or not marked (null).
  need_today?: boolean | null;
  // A Loading direct line that has shipped.
  direct_shipped?: boolean;
  // Lines that came on the same truck share this number (billing is per truck).
  truck_group?: number | null;
}

// The columns, in the order the iSolve grid prints them.
const COLUMNS: { key: keyof InboundListRow; label: string; right?: boolean }[] = [
  { key: "whse", label: "Whse" },
  { key: "type", label: "Type" },
  { key: "document", label: "Document" },
  { key: "truck_ref", label: "Truck / Ref" },
  { key: "sender", label: "Sender" },
  { key: "name", label: "Name" },
  { key: "from_place", label: "From" },
  { key: "shipped", label: "Shipped" },
  { key: "rec_date", label: "Rec Date" },
  { key: "status", label: "Status" },
  { key: "eta", label: "ETA" },
  { key: "qty", label: "Qty", right: true },
];

const MARKS: { mark: InboundMark; label: string; dot: string; row: string }[] = [
  { mark: "yellow", label: "Inbound", dot: "bg-yellow-400", row: "bg-yellow-200 text-black dark:text-white" },
  { mark: "green", label: "Arrived", dot: "bg-green-500", row: "bg-green-200 text-black dark:text-white" },
  { mark: "black", label: "Not coming", dot: "bg-black", row: "bg-gray-900 text-white" },
];
// The red bold outline around an OT-required line (drawn on every cell so it reads as one box around the row).
const OT_EDGE = "shadow-[inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]";

const dayLabel = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

// Up / Down arrows go to the same box on the line above or below, through all the tables on the page.
function moveInColumn(e: React.KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  const boxes = [...document.querySelectorAll<HTMLInputElement>(`input[data-col="${e.currentTarget.dataset.col}"]`)];
  const next = boxes[boxes.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
  next?.focus();
  next?.select();
}

export default function InboundListClient({ transfers, book, canSend, listDate, initialRows, savedDates, otEmails }: { transfers?: Record<string, IhtState>; book?: "erp"; canSend: boolean; listDate: string; initialRows: InboundListRow[]; savedDates: string[]; otEmails: string }) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const upload = useUpload("inbounds", listDate);
  const busy = !!upload && !upload.result;
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Lines ticked to be put on one truck
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // The OT email window
  const [otOpen, setOtOpen] = useState(false);
  const [otTo, setOtTo] = useState(otEmails);
  const [otMessage, setOtMessage] = useState("");
  const [otSendAt, setOtSendAt] = useState("");
  const [otBatches, setOtBatches] = useState<OtBatchPreview[]>([]);
  const [otHistory, setOtHistory] = useState<OtSentEntry[]>([]);
  useEffect(() => {
    let live = true;
    void otSentLog("inbounds", listDate, book).then((h) => live && setOtHistory(h));
    return () => {
      live = false;
    };
  }, [listDate]);
  const [otBusy, setOtBusy] = useState(false);
  const [otError, setOtError] = useState<string | null>(null);

  // The ETA email window: pick which lines to send (just the document and the note) and which warehouse.
  const [iht, setIht] = useState(transfers ?? {});
  const [ihtRow, setIhtRow] = useState<InboundListRow | null>(null);
  const ihtOf = (r: InboundListRow) => iht[(r.document ?? "").trim().toUpperCase()];
  const [etaOpen, setEtaOpen] = useState(false);
  const [etaPicked, setEtaPicked] = useState<Set<string>>(new Set());
  const [etaWh, setEtaWh] = useState(0);
  const [etaTo, setEtaTo] = useState(otEmails);
  const [etaMessage, setEtaMessage] = useState("");
  const [etaSendAt, setEtaSendAt] = useState("");
  const [etaBusy, setEtaBusy] = useState(false);
  const [etaError, setEtaError] = useState<string | null>(null);

  function openEta() {
    setEtaError(null);
    // Everything still expected is ticked to start with; lines already arrived or not coming are not.
    setEtaPicked(new Set(rows.filter((r) => r.mark !== "green" && r.mark !== "black" && (r.document ?? "").trim()).map((r) => r.id)));
    setEtaOpen(true);
  }

  function pickWarehouse(i: number) {
    setEtaWh(i);
    setEtaTo(REPACK_WAREHOUSES[i].emails.join(", "));
  }

  async function sendEta() {
    setEtaBusy(true);
    setEtaError(null);
    const res = await sendEtaEmail(listDate, { ids: [...etaPicked], to: etaTo, message: etaMessage, sendAt: etaSendAt }, book);
    setEtaBusy(false);
    if ("error" in res) {
      setEtaError(res.error);
      return;
    }
    setEtaOpen(false);
    setEtaMessage("");
    setMsg(res.scheduledFor ? `ETA email (${res.count} line${res.count === 1 ? "" : "s"}) scheduled for ${res.scheduledFor}.` : `ETA email (${res.count} line${res.count === 1 ? "" : "s"}) sent to ${res.sentTo.join(", ")}.`);
  }

  // Everything marked OT has already gone out and nothing changed since.
  const nothingNew = otBatches.length === 0 || otBatches.every((b) => b.revised && !b.lines.some((l) => l.isNew) && b.removed.length === 0);

  async function openOt() {
    setOtError(null);
    setOtBusy(true);
    const p = await otEmailPreview(listDate, book);
    setOtBatches(p.batches);
    setOtHistory(p.history);
    setOtBusy(false);
    setOtOpen(true);
  }

  async function sendOt() {
    setOtBusy(true);
    setOtError(null);
    const res = await sendOtEmail(listDate, { to: otTo, message: otMessage, sendAt: otSendAt }, book);
    setOtBusy(false);
    if ("error" in res) {
      setOtError(res.error);
      return;
    }
    setOtOpen(false);
    setOtMessage("");
    void otSentLog("inbounds", listDate, book).then(setOtHistory);
    const what = res.emails > 1 ? `${res.emails} OT emails (regular + Sunday)` : res.revised ? "Revised OT email" : "OT email";
    setMsg(res.scheduledFor ? `${what} scheduled for ${res.scheduledFor}.` : `${what} sent to ${res.sentTo.join(", ")}.`);
  }

  useEffect(() => {
    setRows(initialRows);
    setPicked(new Set());
  }, [initialRows]);

  async function truck(group: boolean) {
    const ids = [...picked];
    const res = await setInboundTruck(listDate, ids, group, book);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setRows((p) => p.map((r) => (picked.has(r.id) ? { ...r, truck_group: res.truck } : r)));
    setPicked(new Set());
    setMsg(group ? `Lines put on truck ${res.truck}.` : "Lines taken off their truck.");
  }

  const go = (d: string) => router.push(book === "erp" ? `/shipping-receiving/in-out-list?tab=inbounds&date=${d}` : `/warehouse/in-out-list?date=${d}`);
  const older = savedDates.filter((d) => d < listDate).sort().at(-1);
  const newer = savedDates.filter((d) => d > listDate).sort()[0];

  function load(file: File | undefined) {
    if (!file || !file.type.startsWith("image/")) return;
    setError(null);
    setMsg(null);
    void startUpload("inbounds", listDate, file);
  }

  // The screenshot finished (maybe while the other tab was open): say what happened and show the new list.
  useEffect(() => {
    const res = upload?.result;
    if (!res) return;
    if ("error" in res) setError(res.error);
    else {
      setMsg(`Copied ${res.rows} line${res.rows === 1 ? "" : "s"}${res.kept ? ` - ${res.kept} kept their colour/note` : ""}${res.skipped ? ` (left out ${res.skipped} that say Received)` : ""}.`);
      router.refresh();
    }
    clearUpload("inbounds", listDate);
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
    const res = await setInboundMark(id, m, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleOt(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, ot_required: on } : r)));
    const res = await setInboundOt(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleTomorrow(id: string, on: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, for_tomorrow: on } : r)));
    const res = await setInboundTomorrow(id, on, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleDirect(id: string, direct: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, direct_override: direct } : r)));
    const res = await setInboundDirect(id, direct, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleMexico(id: string, mexico: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, mexico_override: mexico } : r)));
    const res = await setInboundMexico(id, mexico, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function setNeed(id: string, need: boolean | null) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, need_today: need } : r)));
    const res = await setInboundNeed(id, need, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function toggleShipped(id: string, shipped: boolean) {
    const before = rows;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, direct_shipped: shipped } : r)));
    const res = await setInboundShipped(id, shipped, book);
    if ("error" in res) {
      setRows(before);
      setError(res.error);
    }
  }

  async function remove(id: string) {
    const r = rows.find((x) => x.id === id);
    const name = [r?.document, r?.truck_ref].filter(Boolean).join(" / ");
    const ask = book === "erp" ? `Delete PO ${name} from the system? It comes off Inventory too and can't be undone.` : `Delete this line${name ? ` (${name})` : ""}?`;
    if (!window.confirm(ask)) return;
    const res = await deleteInboundRow(id, book);
    if ("error" in res) setError(res.error);
    else setRows((p) => p.filter((x) => x.id !== id));
  }

  async function eta(id: string, text: string) {
    const current = rows.find((r) => r.id === id);
    if ((current?.eta ?? "") === text.trim()) return;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, eta: text.trim() || null } : r)));
    const res = await setInboundEta(id, text, book);
    if ("error" in res) setError(res.error);
  }

  async function note(id: string, text: string) {
    const current = rows.find((r) => r.id === id);
    if ((current?.note ?? "") === text.trim()) return;
    setRows((p) => p.map((r) => (r.id === id ? { ...r, note: text.trim() || null } : r)));
    const res = await setInboundNote(id, text, book);
    if ("error" in res) setError(res.error);
  }

  // Warehouse 01 is the main list; anything on another warehouse is loading direct.
  const isDirect = (r: InboundListRow) => {
    if (r.direct_override != null) return r.direct_override;
    const w = (r.whse ?? "").trim();
    return w !== "" && !/^0*1$/.test(w);
  };
  // Mexico lots print a document like G103.CNAV-01 (G + 3 digits); everything else on Warehouse 01 is a purchase.
  const isMexico = (r: InboundListRow) => {
    if (r.mexico_override != null) return r.mexico_override;
    return /^G\d{3}/i.test((r.document ?? "").trim());
  };
  // A line marked Arrived (green) leaves whatever table it was in and goes to one Arrived list at the bottom -
  // except on Loading direct, where green means Ready and the line stays in that table.
  const isArrived = (r: InboundListRow) => r.mark === "green" && !isDirect(r);
  // A Loading direct line marked Shipped goes to its own Shipped list at the very bottom.
  const isShipped = (r: InboundListRow) => !!r.direct_shipped && isDirect(r);
  const shippedRows = rows.filter(isShipped);
  const arrivedRows = rows.filter(isArrived);
  const mainRows = rows.filter((r) => !isArrived(r) && !r.for_tomorrow && !isDirect(r));
  const purchaseRows = mainRows.filter((r) => !isMexico(r));
  const mexicoRows = mainRows.filter((r) => isMexico(r));
  const directRows = rows.filter((r) => !isShipped(r) && !r.for_tomorrow && isDirect(r));
  const tomorrowRows = rows.filter((r) => !isArrived(r) && !isShipped(r) && r.for_tomorrow);

  // One table of lines (the main list, or the ones loading direct).
  const renderTable = (list: InboundListRow[]) => (
            <div className="overflow-x-auto rounded-lg border border-black/15 dark:border-white/15">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr className="bg-black/5 text-left text-xs dark:bg-white/10">
                    <th className="px-1.5 py-1.5" title="Tick lines that came on the same truck">
                      Truck
                    </th>
                    <th className="px-2 py-1.5">Mark</th>
                    {COLUMNS.map((c) => (
                      <th key={c.key} className={`whitespace-nowrap px-1.5 py-1.5 ${c.right ? "text-right" : ""}`}>
                        {c.label}
                      </th>
                    ))}
                    <th className="px-2 py-1.5">Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => {
                    const m = MARKS.find((x) => x.mark === r.mark);
                    return (
                      <tr
                        key={r.id}
                        className={`border-t border-black/10 ${r.need_today === false ? "opacity-50" : ""} ${m ? m.row : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"}`}
                      >
                        <td className="px-2 py-1" onClick={(e) => e.stopPropagation()}>
                          <span className="flex items-center gap-1">
                            <input
                              type="checkbox"
                              checked={picked.has(r.id)}
                              onChange={(e) =>
                                setPicked((p) => {
                                  const n = new Set(p);
                                  if (e.target.checked) n.add(r.id);
                                  else n.delete(r.id);
                                  return n;
                                })
                              }
                            />
                            {r.truck_group ? <span className="rounded bg-blue-600 px-1.5 text-[10px] font-bold text-white" title="Same truck as the other lines with this number">T{r.truck_group}</span> : null}
                          </span>
                        </td>
                        <td className={`px-2 py-1 ${r.ot_required ? "shadow-[inset_3px_0_0_#dc2626,inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]" : ""}`} onClick={(e) => e.stopPropagation()}>
                          <span className="flex items-center gap-1">
                            {MARKS.map((x) => (
                              <button
                                key={x.mark}
                                title={`${x.mark === "green" && isDirect(r) ? "Ready" : x.label}${r.mark === x.mark ? " (click to clear)" : ""}`}
                                onClick={() => mark(r.id, r.mark === x.mark ? "none" : x.mark)}
                                className={`h-4 w-4 rounded-full border ${x.dot} ${r.mark === x.mark ? "border-2 border-white ring-2 ring-blue-500" : "border-black/30 opacity-70 hover:opacity-100"}`}
                              />
                            ))}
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
                              title={isDirect(r) ? "Move to the Warehouse 01 table" : "Move to the Loading direct table"}
                              onClick={() => void toggleDirect(r.id, !isDirect(r))}
                              className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${isDirect(r) ? "border-purple-600 bg-white text-purple-600" : "border-black/30 text-black/40 hover:border-purple-500 hover:text-purple-600"}`}
                            >
                              Dir
                            </button>
                            <button
                              title={isMexico(r) ? "Move to the Purchases table" : "Move to the Mexico table"}
                              onClick={() => void toggleMexico(r.id, !isMexico(r))}
                              className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${isMexico(r) ? "border-emerald-600 bg-white text-emerald-600" : "border-black/30 text-black/40 hover:border-emerald-500 hover:text-emerald-600"}`}
                            >
                              MX
                            </button>
                            <button
                              title={r.need_today === true ? "Needed that day (click to clear)" : "Mark as needed that day"}
                              onClick={() => void setNeed(r.id, r.need_today === true ? null : true)}
                              className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.need_today === true ? "border-orange-600 bg-orange-500 text-white" : "border-black/30 text-black/40 hover:border-orange-500 hover:text-orange-600"}`}
                            >
                              Need
                            </button>
                            <button
                              title={r.need_today === false ? "Not needed that day (click to clear)" : "Mark as not needed that day"}
                              onClick={() => void setNeed(r.id, r.need_today === false ? null : false)}
                              className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.need_today === false ? "border-slate-600 bg-slate-500 text-white" : "border-black/30 text-black/40 hover:border-slate-500 hover:text-slate-600"}`}
                            >
                              No need
                            </button>
                            {canSend && book !== "erp" && (r.document ?? "").trim() && (
                              <button
                                title={ihtOf(r)?.at ? "In-house transfer approved" : ihtOf(r) ? `Approval email scheduled for ${ihtOf(r).scheduledFor}` : "In-house transfer: email the approval"}
                                onClick={() => setIhtRow(r)}
                                className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${ihtOf(r)?.at ? "border-green-700 bg-green-600 text-white" : ihtOf(r) ? "border-blue-600 bg-blue-600 text-white" : /\biht\b/i.test(`${r.truck_ref} ${r.type} ${r.sender} ${r.name} ${r.from_place}`) ? "border-blue-600 bg-white text-blue-700" : "border-black/30 text-black/40 hover:border-blue-500 hover:text-blue-600"}`}
                              >
                                {ihtOf(r)?.at ? "IHT ✓" : "IHT"}
                              </button>
                            )}
                            {isDirect(r) && (
                              <button
                                title={r.direct_shipped ? "Shipped (click to put it back in Loading direct)" : "Mark as shipped"}
                                onClick={() => void toggleShipped(r.id, !r.direct_shipped)}
                                className={`ml-1 rounded border-2 px-1.5 text-[10px] font-extrabold leading-4 ${r.direct_shipped ? "border-sky-600 bg-sky-500 text-white" : "border-black/30 text-black/40 hover:border-sky-500 hover:text-sky-600"}`}
                              >
                                Shipped
                              </button>
                            )}
                          </span>
                        </td>
                        {COLUMNS.map((c, ci) => (
                          <td key={c.key} className={`${c.key === "name" || c.key === "from_place" ? "" : "whitespace-nowrap"} px-1.5 py-1 ${c.right ? "text-right" : ""} ${r.mark === "black" ? "line-through decoration-2" : ""} ${r.ot_required ? `font-bold ${OT_EDGE}` : ""}`}>
                            {book === "erp" && c.key === "document" && r.source_key?.startsWith("po:") ? (
                              <Link href={`/shipping-receiving/inventory?po=${r.source_key.slice(3)}`} onClick={(e) => e.stopPropagation()} className="font-semibold underline" title="Open and edit this PO">
                                {r.document}
                              </Link>
                            ) : c.key === "eta" ? (
                              <input
                                key={r.eta ?? ""}
                                defaultValue={r.eta ?? ""}
                                onClick={(e) => e.stopPropagation()}
                                onBlur={(e) => {
                                  // Military time typed in (1630, or 1/3 1630) turns into 4:30 PM.
                                  e.target.value = e.target.value.trim().replace(/(^|\s)(\d{3,4}|\d{2}:\d{2})$/, (_, gap: string, time: string) => gap + formatMilitaryInput(time));
                                  void eta(r.id, e.target.value);
                                }}
                                data-col="eta"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                  else moveInColumn(e);
                                }}
                                placeholder="ETA"
                                aria-label={`ETA for ${r.document ?? "this line"}`}
                                className="w-28 rounded border border-black/20 bg-white px-1.5 py-0.5 text-xs font-normal text-black"
                              />
                            ) : (
                              ((r[c.key] as string | null) ?? "")
                            )}
                          </td>
                        ))}
                        <td className={`px-2 py-1 ${r.ot_required ? "shadow-[inset_-3px_0_0_#dc2626,inset_0_3px_0_#dc2626,inset_0_-3px_0_#dc2626]" : ""}`} onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1">
<input
                            defaultValue={r.note ?? ""}
                            onBlur={(e) => void note(r.id, e.target.value)}
                            placeholder="note"
                            data-col="note"
                            onKeyDown={moveInColumn}
                            className="w-full min-w-[7rem] rounded border border-black/20 bg-white px-1.5 py-0.5 text-xs text-black"
                          />
<button onClick={() => void remove(r.id)} title="Delete this line" aria-label="Delete this line" className="shrink-0 px-1 text-base leading-none text-black/40 hover:text-red-600 dark:text-white/50">×</button>
</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
  );

  const count = (m: InboundMark) => rows.filter((r) => r.mark === m).length;
  const needCount = rows.filter((r) => r.need_today === true).length;
  const noNeedCount = rows.filter((r) => r.need_today === false).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">In/Out List</h1>
          <p className="text-sm text-black/60 dark:text-white/60">{book === "erp" ? "The day's purchase orders and inbounds from ERP. Click the circles to colour a line, flag OT, and add notes." : "The day's inbound grid (Mexico and local), copied from a screenshot. Click a line to colour it, and add notes."}</p>
        </div>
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
            {busy ? "Reading the screenshot..." : rows.length ? "Paste (Ctrl+V) a new screenshot to replace this day's list - colours and notes on lines that are still there are kept" : "Paste (Ctrl+V) the screenshot here, or click to choose one"}
            <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => load(e.target.files?.[0])} />
          </label>
        )}
        {msg && <div className="mt-1 text-green-700">{msg}</div>}
        {error && <div className="mt-1 text-red-600">{error}</div>}
      </div>

      {ihtRow && (
        <TransferApproval
          row={ihtRow}
          state={ihtOf(ihtRow)}
          onDone={(po, state) => setIht((all) => ({ ...all, [po.toUpperCase()]: state }))}
          onClose={() => setIhtRow(null)}
        />
      )}

      {etaOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={() => !etaBusy && setEtaOpen(false)}>
          <div className="w-full max-w-2xl space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold">Email ETAs to the warehouse - {dayLabel(listDate)}</h3>
            <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
              <label className="block text-xs text-black/60">
                Warehouse
                <select value={etaWh} onChange={(e) => pickWarehouse(Number(e.target.value))} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black">
                  {REPACK_WAREHOUSES.map((w, i) => (
                    <option key={w.name} value={i}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-black/60">
                To (the same people repack requests go to)
                <input value={etaTo} onChange={(e) => setEtaTo(e.target.value)} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" />
              </label>
            </div>
            <div className="rounded border border-black/10">
              <div className="flex items-center gap-3 border-b border-black/10 bg-black/[0.03] px-2 py-1 text-xs">
                <span className="font-semibold text-black/60">Pick the lines to send ({etaPicked.size} of {rows.filter((r) => (r.document ?? "").trim()).length})</span>
                <button onClick={() => setEtaPicked(new Set(rows.filter((r) => (r.document ?? "").trim()).map((r) => r.id)))} className="text-blue-700 hover:underline">All</button>
                <button onClick={() => setEtaPicked(new Set())} className="text-blue-700 hover:underline">None</button>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {rows
                  .filter((r) => (r.document ?? "").trim())
                  .map((r) => (
                    <label key={r.id} className="flex cursor-pointer items-start gap-2 border-b border-black/5 px-2 py-1 text-xs last:border-0 hover:bg-black/[0.03]">
                      <input
                        type="checkbox"
                        checked={etaPicked.has(r.id)}
                        onChange={() => setEtaPicked((p) => {
                          const n = new Set(p);
                          if (n.has(r.id)) n.delete(r.id);
                          else n.add(r.id);
                          return n;
                        })}
                        className="mt-0.5"
                      />
                      <span className={`font-semibold ${r.mark === "black" ? "line-through" : ""}`}>{r.document}</span>
                      <span className="text-black/50">{r.name ?? ""}</span>
                      {r.mark === "green" && <span className="rounded bg-green-200 px-1 text-[10px] font-semibold">{isDirect(r) ? "Ready" : "Arrived"}</span>}
                      {r.mark === "black" && <span className="rounded bg-black/80 px-1 text-[10px] font-semibold text-white">Not coming</span>}
                      <span className="ml-auto max-w-[45%] text-right text-black/70">{[r.eta && `ETA ${r.eta}`, r.note].filter(Boolean).join(" - ") || <span className="text-black/30">no ETA or note</span>}</span>
                    </label>
                  ))}
              </div>
            </div>
            <label className="block text-xs text-black/60">
              Message (optional)
              <textarea value={etaMessage} onChange={(e) => setEtaMessage(e.target.value)} rows={2} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" placeholder="e.g. Please call me if anything changes." />
            </label>
            <SendTimePicker value={etaSendAt} onChange={setEtaSendAt} disabled={etaBusy} />
            {etaError && <p className="text-sm text-red-600">{etaError}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setEtaOpen(false)} disabled={etaBusy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm">
                Cancel
              </button>
              <button disabled={etaBusy || !etaTo.trim() || etaPicked.size === 0} onClick={() => void sendEta()} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
                {etaBusy ? (etaSendAt ? "Scheduling..." : "Sending...") : etaSendAt ? "Schedule the email" : "Send now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {otOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={() => !otBusy && setOtOpen(false)}>
          <div className="w-full max-w-xl space-y-3 rounded-lg bg-white p-4 text-black shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className={`text-base font-bold ${otBatches.length === 1 && otBatches[0].sunday ? "text-red-700" : ""}`}>{otBatches.length === 1 && otBatches[0].sunday ? otBatches[0].label : `OT email - ${dayLabel(listDate)}`}</h3>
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
              <div className="mb-1 font-semibold text-black/60">{otBatches.length > 1 ? "Send goes out as " + otBatches.length + " separate emails - Sunday OT is its own:" : "The email lists these lines as OT:"}</div>
              {otBatches.length === 0 ? <div>No lines are marked OT required.</div> : otBatches.map((b) => (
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
              <textarea value={otMessage} onChange={(e) => setOtMessage(e.target.value)} rows={2} className="mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-sm text-black" placeholder="e.g. Need 6 people until the last truck is unloaded." />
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
            {canSend && <button onClick={openEta} className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700">
              Email ETAs
            </button>}
            {canSend && rows.some((r) => r.ot_required) && (
              <button disabled={otBusy} onClick={() => void openOt()} className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                Send OT email
              </button>
            )}
            <span className="flex items-center gap-1.5 font-semibold text-orange-600">
              <span className="rounded border-2 border-orange-600 bg-orange-500 px-1 text-[10px] font-extrabold text-white">Need</span>
              Needed ({needCount})
            </span>
            <span className="flex items-center gap-1.5 font-semibold text-slate-500">
              <span className="rounded border-2 border-slate-600 bg-slate-500 px-1 text-[10px] font-extrabold text-white">No need</span>
              Not needed ({noNeedCount})
            </span>
            {MARKS.map((m) => (
              <span key={m.mark} className="flex items-center gap-1.5">
                <span className={`inline-block h-3 w-3 rounded-full border border-black/30 ${m.dot}`} />
                {m.mark === "green" ? "Arrived / Ready (on Loading direct)" : m.label} ({count(m.mark)})
              </span>
            ))}
            {picked.size > 0 && (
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
            <span className="text-black/50 dark:text-white/50">{rows.length} lines - click the circles to highlight a line</span>
            {canSend && book !== "erp" && <button
              onClick={async () => {
                if (!confirm(`Remove the whole list for ${dayLabel(listDate)}?`)) return;
                const r = await clearInboundDay(listDate);
                if ("error" in r) setError(r.error);
                else router.refresh();
              }}
              className="ml-auto text-red-600 hover:underline"
            >
              Clear this day
            </button>}
          </div>
          <h2 className="text-lg font-bold">Purchases <span className="text-sm font-normal text-black/50 dark:text-white/50">({purchaseRows.length} - Warehouse 01)</span></h2>
          {renderTable(purchaseRows)}
          {mexicoRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                Mexico <span className="text-sm font-normal text-black/50 dark:text-white/50">({mexicoRows.length} - Warehouse 01)</span>
              </h2>
              {renderTable(mexicoRows)}
            </div>
          )}
          {directRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                Loading direct <span className="text-sm font-normal text-black/50 dark:text-white/50">({directRows.length} - any warehouse other than 01)</span>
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
                Shipped <span className="text-sm font-normal text-black/50 dark:text-white/50">({shippedRows.length} - Loading direct)</span>
              </h2>
              {renderTable(shippedRows)}
            </div>
          )}
          {arrivedRows.length > 0 && (
            <div className="space-y-1.5 pt-2">
              <h2 className="flex items-baseline gap-2 text-lg font-bold">
                Arrived <span className="text-sm font-normal text-black/50 dark:text-white/50">({arrivedRows.length})</span>
              </h2>
              {renderTable(arrivedRows)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
