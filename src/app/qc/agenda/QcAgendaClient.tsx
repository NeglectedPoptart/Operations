"use client";

import { useMemo, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import UpdateStatusButton from "@/components/UpdateStatusButton";
import { createClient } from "@/lib/supabase/client";
import { addDays, formatDate, todayISO } from "@/lib/dates";
import {
  buildMonospaceTable,
  copyOrDownloadPng,
  escapeHtml,
  renderPriceSheetPng,
  type CanvasBlock,
  type MonoRow,
} from "@/lib/fobPricing";
import { REPACK_REQUEST_STATUSES, repackRequestTotal, type RepackRequest } from "@/lib/repackRequests";
import {
  QC_INBOUND_STATUSES,
  type QcAgendaFloorAging,
  type QcAgendaHoldover,
  type QcAgendaInbound,
  type QcAgendaMeta,
  type QcAgendaRepack,
  type QcInboundStatus,
} from "@/lib/types";
import {
  addFloorAgingRow,
  addHoldoverRow,
  addInboundRow,
  addRepackRow,
  deleteFloorAgingRow,
  deleteHoldoverRow,
  deleteInboundRow,
  deleteRepackRow,
  pullArrivalsForDate,
  pullHoldoversFromInspections,
  pullOldAgeIntoFloorAging,
  saveQcAgendaMeta,
  updateFloorAgingRow,
  updateHoldoverRow,
  updateInboundRow,
  updateRepackRow,
} from "./actions";

const field =
  "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black print:rounded-none print:border-none print:p-0 print:text-[9px]";

function statusLabel(status: QcInboundStatus | null): string {
  return QC_INBOUND_STATUSES.find((s) => s.value === status)?.label ?? "";
}

const INBOUND_HEADERS = ["Vendor/Origin", "Commodity/SKU", "PO/Load #", "Carrier", "ETA", "Photo/Report", "Status", "Notes"];
function inboundRowValues(r: QcAgendaInbound): string[] {
  return [
    r.vendor_origin ?? "",
    r.commodity_sku ?? "",
    r.po_load_number ?? "",
    r.carrier ?? "",
    r.eta ?? "",
    r.photo_report ?? "",
    statusLabel(r.status),
    r.notes ?? "",
  ];
}

const FLOOR_AGING_HEADERS = ["Commodity/SKU", "Pack Style", "Size", "Lot #", "Date Received", "Days on Floor", "Action Needed"];
function floorAgingRowValues(r: QcAgendaFloorAging): string[] {
  return [
    r.commodity_sku ?? "",
    r.pack_style ?? "",
    r.size ?? "",
    r.lot_number ?? "",
    r.received_date ? formatDate(r.received_date) : "",
    r.days_on_floor != null ? String(r.days_on_floor) : "",
    r.action_needed ?? "",
  ];
}

const HOLDOVER_HEADERS = ["Inspection Date", "PO", "Lot", "Product", "QC", "Notes"];
function holdoverRowValues(r: QcAgendaHoldover): string[] {
  return [
    r.inspection_date ? formatDate(r.inspection_date) : "",
    r.po ?? "",
    r.lot ?? "",
    r.product ?? "",
    r.qc ?? "",
    r.notes ?? "",
  ];
}

const REPACK_HEADERS = ["Reference", "Pack Format", "Priority", "Notes"];
function repackRowValues(r: QcAgendaRepack): string[] {
  return [r.reference ?? "", r.pack_format ?? "", r.priority ?? "", r.notes ?? ""];
}

// An open request from Warehouse > Repacks, as a row of the agenda's repack table.
function repackRequestRow(r: RepackRequest, i: number): QcAgendaRepack {
  const money = (v: number) => `${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const total = repackRequestTotal(r);
  const status = REPACK_REQUEST_STATUSES.find((x) => x.value === r.status)?.label ?? r.status;
  const notes = [
    r.total_cases !== null ? `${r.total_cases.toLocaleString("en-US")} cases in` : null,
    r.out_qty_target != null && r.out_qty_target > 0 ? `STOP AT ${r.out_qty_target.toLocaleString("en-US")} OUT` : null,
    r.price_per_case !== null ? `${money(r.price_per_case)}/case${total !== null ? ` = ${money(total)}` : ""}` : null,
    r.warehouse,
    r.instructions,
  ]
    .filter(Boolean)
    .join(" - ");
  return {
    id: `req-${r.id}`,
    entry_date: "",
    position: -1000 + i,
    reference: [r.repack_no ? `REF ${r.repack_no}` : null, r.order_no ? `order ${r.order_no}` : null].filter(Boolean).join(" ") || "-",
    pack_format: r.name || r.product,
    priority: status,
    notes: notes || null,
    created_at: r.requested_on,
    updated_at: r.requested_on,
  };
}

function buildMetaHtml(date: string, meta: QcAgendaMeta | null): string {
  const cell = "padding:4px 8px;border:1px solid #000;background:#ffffff;color:#000000;";
  const headCell = `${cell}font-weight:bold;background:#dddddd;`;
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #000;font-family:Calibri,Arial,sans-serif;font-size:12.5px;margin-bottom:12px;">
    <tr>
      <td style="${headCell}">Date</td>
      <td style="${headCell}">Prepared By</td>
      <td style="${headCell}">QC 1</td>
      <td style="${headCell}">QC 2</td>
    </tr>
    <tr>
      <td style="${cell}">${escapeHtml(formatDate(date))}</td>
      <td style="${cell}">${escapeHtml(meta?.prepared_by ?? "")}</td>
      <td style="${cell}">${escapeHtml(meta?.qc1 ?? "")}</td>
      <td style="${cell}">${escapeHtml(meta?.qc2 ?? "")}</td>
    </tr>
  </table>`;
}

function buildSectionHtml(title: string, headerColor: string, headers: string[], rows: string[][]): string {
  const cell = "padding:3px 6px;border:1px solid #000;background:#ffffff;color:#000000;";
  const bodyRows =
    rows.length > 0
      ? rows.map((r) => `<tr>${r.map((c) => `<td style="${cell}">${escapeHtml(c)}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${headers.length}" style="${cell}text-align:center;color:#666666;">Nothing logged.</td></tr>`;
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #000;font-family:Calibri,Arial,sans-serif;font-size:12.5px;margin-bottom:14px;">
    <tr><td colspan="${headers.length}" style="background:${headerColor};color:#000000;font-weight:bold;text-align:center;padding:6px;border:1px solid #000;">${escapeHtml(title)}</td></tr>
    <tr style="background:#dddddd;">${headers.map((h) => `<td style="padding:3px 6px;border:1px solid #000;font-weight:bold;background:#dddddd;">${escapeHtml(h)}</td>`).join("")}</tr>
    ${bodyRows}
  </table>`;
}

function buildFullEmailHtml(
  date: string,
  meta: QcAgendaMeta | null,
  inbounds: QcAgendaInbound[],
  floorAging: QcAgendaFloorAging[],
  holdovers: QcAgendaHoldover[],
  repack: QcAgendaRepack[],
): string {
  return `<div style="font-family:Calibri,Arial,sans-serif;background:#ffffff;">
    <div style="text-align:center;font-size:18px;font-weight:bold;padding-bottom:8px;color:#000000;">QC Agenda - ${escapeHtml(formatDate(date))}</div>
    ${buildMetaHtml(date, meta)}
    ${buildSectionHtml("Inbounds", "#8DC63F", INBOUND_HEADERS, inbounds.map(inboundRowValues))}
    ${buildSectionHtml("Floor Aging Check (Product at Day Threshold)", "#FFA726", FLOOR_AGING_HEADERS, floorAging.map(floorAgingRowValues))}
    ${buildSectionHtml("Holdover Inspections (Not Checked)", "#EF5350", HOLDOVER_HEADERS, holdovers.map(holdoverRowValues))}
    ${buildSectionHtml("Repack Management & Supply Needs", "#64B5F6", REPACK_HEADERS, repack.map(repackRowValues))}
  </div>`;
}

function buildPlainText(
  date: string,
  meta: QcAgendaMeta | null,
  inbounds: QcAgendaInbound[],
  floorAging: QcAgendaFloorAging[],
  holdovers: QcAgendaHoldover[],
  repack: QcAgendaRepack[],
): string {
  const lines = [
    `QC Agenda - ${formatDate(date)}`,
    `Prepared By: ${meta?.prepared_by ?? ""}   QC1: ${meta?.qc1 ?? ""}   QC2: ${meta?.qc2 ?? ""}`,
    "",
  ];
  function section(title: string, headers: string[], rows: string[][]) {
    lines.push(title, headers.join("\t"));
    if (rows.length === 0) lines.push("Nothing logged.");
    for (const r of rows) lines.push(r.join("\t"));
    lines.push("");
  }
  section("Inbounds", INBOUND_HEADERS, inbounds.map(inboundRowValues));
  section("Floor Aging Check (Product at Day Threshold)", FLOOR_AGING_HEADERS, floorAging.map(floorAgingRowValues));
  section("Holdover Inspections (Not Checked)", HOLDOVER_HEADERS, holdovers.map(holdoverRowValues));
  section("Repack Management & Supply Needs", REPACK_HEADERS, repack.map(repackRowValues));
  return lines.join("\n");
}

function toCanvasRows(rows: string[][], colCount: number): MonoRow[] {
  if (rows.length === 0) return [{ cells: ["Nothing logged.", ...Array(colCount - 1).fill("")] }];
  return rows.map((cells) => ({ cells }));
}

function buildWhatsAppMessage(
  date: string,
  meta: QcAgendaMeta | null,
  inbounds: QcAgendaInbound[],
  floorAging: QcAgendaFloorAging[],
  holdovers: QcAgendaHoldover[],
  repack: QcAgendaRepack[],
): string {
  const section = (title: string, headers: string[], rows: string[][]) =>
    `*${title}*\n\`\`\`\n${buildMonospaceTable(headers, toCanvasRows(rows, headers.length))}\n\`\`\``;
  return [
    `*QC Agenda - ${formatDate(date)}*`,
    `Prepared By: ${meta?.prepared_by ?? "-"}   QC1: ${meta?.qc1 ?? "-"}   QC2: ${meta?.qc2 ?? "-"}`,
    "",
    section("Inbounds", INBOUND_HEADERS, inbounds.map(inboundRowValues)),
    section("Floor Aging Check", FLOOR_AGING_HEADERS, floorAging.map(floorAgingRowValues)),
    section("Holdover Inspections (Not Checked)", HOLDOVER_HEADERS, holdovers.map(holdoverRowValues)),
    section("Repack Management & Supply Needs", REPACK_HEADERS, repack.map(repackRowValues)),
  ].join("\n\n");
}

interface DayData {
  meta: QcAgendaMeta | null;
  inbounds: QcAgendaInbound[];
  floorAging: QcAgendaFloorAging[];
  holdovers: QcAgendaHoldover[];
  repack: QcAgendaRepack[];
}

export default function QcAgendaClient({
  initialDate,
  initialMeta,
  initialInbounds,
  initialFloorAging,
  initialHoldovers,
  initialRepack,
  repackRequests,
}: {
  initialDate: string;
  initialMeta: QcAgendaMeta | null;
  initialInbounds: QcAgendaInbound[];
  initialFloorAging: QcAgendaFloorAging[];
  initialHoldovers: QcAgendaHoldover[];
  initialRepack: QcAgendaRepack[];
  repackRequests: RepackRequest[];
}) {
  const confirm = useConfirm();
  const [date, setDate] = useState(initialDate);
  const [cache, setCache] = useState<Record<string, DayData>>(() => ({
    [initialDate]: {
      meta: initialMeta,
      inbounds: initialInbounds,
      floorAging: initialFloorAging,
      holdovers: initialHoldovers,
      repack: initialRepack,
    },
  }));
  const [pulling, setPulling] = useState(false);
  const [pullingHoldovers, setPullingHoldovers] = useState(false);
  const [pullingArrivals, setPullingArrivals] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedWhatsApp, setCopiedWhatsApp] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);

  const day = cache[date] ?? { meta: null, inbounds: [], floorAging: [], holdovers: [], repack: [] };
  const pulledRepack = useMemo(() => repackRequests.map(repackRequestRow), [repackRequests]);
  // What the agenda prints / copies: the open repack requests, then the rows typed in by hand.
  const repackAll = useMemo(() => [...pulledRepack, ...day.repack], [pulledRepack, day.repack]);
  const loading = !(date in cache);
  const isToday = date === todayISO();

  function loadDate(target: string) {
    setDate(target);
    if (target in cache) return;

    const supabase = createClient();
    Promise.all([
      supabase.from("qc_agenda_meta").select("*").eq("entry_date", target).maybeSingle(),
      supabase.from("qc_agenda_inbounds").select("*").eq("entry_date", target).order("position", { ascending: true }),
      supabase.from("qc_agenda_floor_aging").select("*").eq("entry_date", target).order("position", { ascending: true }),
      supabase.from("qc_agenda_holdovers").select("*").eq("entry_date", target).order("position", { ascending: true }),
      supabase.from("qc_agenda_repack").select("*").eq("entry_date", target).order("position", { ascending: true }),
    ]).then(([metaRes, inboundsRes, floorAgingRes, holdoversRes, repackRes]) => {
      setCache((prev) => ({
        ...prev,
        [target]: {
          meta: (metaRes.data ?? null) as QcAgendaMeta | null,
          inbounds: (inboundsRes.data ?? []) as QcAgendaInbound[],
          floorAging: (floorAgingRes.data ?? []) as QcAgendaFloorAging[],
          holdovers: (holdoversRes.data ?? []) as QcAgendaHoldover[],
          repack: (repackRes.data ?? []) as QcAgendaRepack[],
        },
      }));
    });
  }

  function patchDay(patch: Partial<DayData>) {
    setCache((prev) => ({ ...prev, [date]: { ...(prev[date] ?? day), ...patch } }));
  }

  function handleMetaSave(patch: { prepared_by?: string; qc1?: string; qc2?: string }) {
    patchDay({ meta: { ...(day.meta ?? { id: "", entry_date: date, prepared_by: null, qc1: null, qc2: null, created_at: "", updated_at: "" }), ...patch } });
    saveQcAgendaMeta(date, patch).catch(() => {});
  }

  async function handleAddInbound() {
    const nextPosition = day.inbounds.length > 0 ? Math.max(...day.inbounds.map((r) => r.position)) + 1 : 1;
    const row = await addInboundRow(date, nextPosition);
    patchDay({ inbounds: [...day.inbounds, row as QcAgendaInbound] });
  }

  function handleInboundSave(id: string, patch: Partial<QcAgendaInbound>) {
    patchDay({ inbounds: day.inbounds.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    updateInboundRow(id, patch).catch(() => {});
  }

  async function handleInboundDelete(id: string) {
    if (!(await confirm("Delete this row?"))) return;
    patchDay({ inbounds: day.inbounds.filter((r) => r.id !== id) });
    await deleteInboundRow(id).catch(() => {});
  }

  async function handlePullArrivals() {
    setPullingArrivals(true);
    try {
      const newRows = await pullArrivalsForDate(date);
      if (newRows.length > 0) {
        patchDay({ inbounds: [...day.inbounds, ...(newRows as QcAgendaInbound[])] });
      }
    } finally {
      setPullingArrivals(false);
    }
  }

  async function handlePullOldAge() {
    setPulling(true);
    try {
      const newRows = await pullOldAgeIntoFloorAging(date);
      if (newRows.length > 0) {
        patchDay({ floorAging: [...day.floorAging, ...(newRows as QcAgendaFloorAging[])] });
      }
    } finally {
      setPulling(false);
    }
  }

  async function handleAddFloorAging() {
    const nextPosition = day.floorAging.length > 0 ? Math.max(...day.floorAging.map((r) => r.position)) + 1 : 1;
    const row = await addFloorAgingRow(date, nextPosition);
    patchDay({ floorAging: [...day.floorAging, row as QcAgendaFloorAging] });
  }

  function handleFloorAgingSave(id: string, patch: Partial<QcAgendaFloorAging>) {
    patchDay({ floorAging: day.floorAging.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    updateFloorAgingRow(id, patch).catch(() => {});
  }

  async function handleFloorAgingDelete(id: string) {
    patchDay({ floorAging: day.floorAging.filter((r) => r.id !== id) });
    await deleteFloorAgingRow(id).catch(() => {});
  }

  async function handlePullHoldovers() {
    setPullingHoldovers(true);
    try {
      const newRows = await pullHoldoversFromInspections(date);
      if (newRows.length > 0) {
        patchDay({ holdovers: [...day.holdovers, ...(newRows as QcAgendaHoldover[])] });
      }
    } finally {
      setPullingHoldovers(false);
    }
  }

  async function handleAddHoldover() {
    const nextPosition = day.holdovers.length > 0 ? Math.max(...day.holdovers.map((r) => r.position)) + 1 : 1;
    const row = await addHoldoverRow(date, nextPosition);
    patchDay({ holdovers: [...day.holdovers, row as QcAgendaHoldover] });
  }

  function handleHoldoverSave(id: string, patch: Partial<QcAgendaHoldover>) {
    patchDay({ holdovers: day.holdovers.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    updateHoldoverRow(id, patch).catch(() => {});
  }

  async function handleHoldoverDelete(id: string) {
    patchDay({ holdovers: day.holdovers.filter((r) => r.id !== id) });
    await deleteHoldoverRow(id).catch(() => {});
  }

  async function handleAddRepack() {
    const nextPosition = day.repack.length > 0 ? Math.max(...day.repack.map((r) => r.position)) + 1 : 1;
    const row = await addRepackRow(date, nextPosition);
    patchDay({ repack: [...day.repack, row as QcAgendaRepack] });
  }

  function handleRepackSave(id: string, patch: Partial<QcAgendaRepack>) {
    patchDay({ repack: day.repack.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
    updateRepackRow(id, patch).catch(() => {});
  }

  async function handleRepackDelete(id: string) {
    if (!(await confirm("Delete this row?"))) return;
    patchDay({ repack: day.repack.filter((r) => r.id !== id) });
    await deleteRepackRow(id).catch(() => {});
  }

  async function handleCopyEmail() {
    const html = buildFullEmailHtml(date, day.meta, day.inbounds, day.floorAging, day.holdovers, repackAll);
    const text = buildPlainText(date, day.meta, day.inbounds, day.floorAging, day.holdovers, repackAll);
    try {
      if (typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([html], { type: "text/html" }),
            "text/plain": new Blob([text], { type: "text/plain" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert("Could not copy to clipboard - your browser may not support it.");
    }
  }

  async function handleCopyWhatsApp() {
    const text = buildWhatsAppMessage(date, day.meta, day.inbounds, day.floorAging, day.holdovers, repackAll);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedWhatsApp(true);
      setTimeout(() => setCopiedWhatsApp(false), 2000);
    } catch {
      alert("Could not copy to clipboard - your browser may not support it.");
    }
  }

  async function handleCopyImage() {
    try {
      const blocks: CanvasBlock[] = [
        {
          title: "Inbounds",
          headerColor: "#8DC63F",
          columnHeaders: INBOUND_HEADERS,
          rows: toCanvasRows(day.inbounds.map(inboundRowValues), INBOUND_HEADERS.length),
        },
        {
          title: "Floor Aging Check (Product at Day Threshold)",
          headerColor: "#FFA726",
          columnHeaders: FLOOR_AGING_HEADERS,
          rows: toCanvasRows(day.floorAging.map(floorAgingRowValues), FLOOR_AGING_HEADERS.length),
        },
        {
          title: "Holdover Inspections (Not Checked)",
          headerColor: "#EF5350",
          columnHeaders: HOLDOVER_HEADERS,
          rows: toCanvasRows(day.holdovers.map(holdoverRowValues), HOLDOVER_HEADERS.length),
        },
        {
          title: "Repack Management & Supply Needs",
          headerColor: "#64B5F6",
          columnHeaders: REPACK_HEADERS,
          rows: toCanvasRows(repackAll.map(repackRowValues), REPACK_HEADERS.length),
        },
      ];
      const blob = await renderPriceSheetPng({
        title: `QC Agenda - ${formatDate(date)}`,
        message: `Prepared By: ${day.meta?.prepared_by ?? "-"}   QC1: ${day.meta?.qc1 ?? "-"}   QC2: ${day.meta?.qc2 ?? "-"}`,
        blocks,
        direction: "column",
      });
      const result = await copyOrDownloadPng(blob, `qc-agenda-${date}.png`);
      setImageStatus(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <UpdateStatusButton pageKey="qc-agenda" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <h1 className="text-2xl font-bold">QC Agenda</h1>
        <div className="flex gap-2">
          <button
            onClick={handleCopyEmail}
            className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
          >
            {copied ? "Copied!" : "Copy for Email"}
          </button>
          <button
            onClick={handleCopyWhatsApp}
            className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
          >
            {copiedWhatsApp ? "Copied!" : "Copy for WhatsApp"}
          </button>
          <button
            onClick={handleCopyImage}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
          >
            {imageStatus ?? "Copy as Image"}
          </button>
          <button
            onClick={() => window.print()}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            Print
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <button
          onClick={() => loadDate(addDays(date, -1))}
          className="rounded-md border border-black/20 px-3 py-1.5 text-sm dark:border-white/20"
        >
          ← Prev Day
        </button>
        <span className="text-sm font-medium">
          {formatDate(date)} {isToday && <span className="text-green-600">(today)</span>}
        </span>
        <button
          onClick={() => loadDate(addDays(date, 1))}
          className="rounded-md border border-black/20 px-3 py-1.5 text-sm dark:border-white/20"
        >
          Next Day →
        </button>
        {!isToday && (
          <button onClick={() => loadDate(todayISO())} className="text-sm font-medium text-green-600 hover:underline">
            Back to today
          </button>
        )}
        {loading && <span className="text-xs text-black/40">loading…</span>}
      </div>

      <div className="grid grid-cols-2 gap-3 rounded-lg border border-black/10 p-4 sm:grid-cols-3 dark:border-white/10 print:border-black">
        <div>
          <p className="text-xs font-medium text-black/60 dark:text-white/60">Date</p>
          <p className="text-sm font-semibold">{formatDate(date)}</p>
        </div>
        <div>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">Prepared By</label>
          <input
            key={`prepared-${date}`}
            defaultValue={day.meta?.prepared_by ?? ""}
            onBlur={(e) => handleMetaSave({ prepared_by: e.target.value })}
            className={field}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">QC 1</label>
          <input
            key={`qc1-${date}`}
            defaultValue={day.meta?.qc1 ?? ""}
            onBlur={(e) => handleMetaSave({ qc1: e.target.value })}
            className={field}
          />
        </div>
        <div>
          <label className="text-xs font-medium text-black/60 dark:text-white/60">QC 2</label>
          <input
            key={`qc2-${date}`}
            defaultValue={day.meta?.qc2 ?? ""}
            onBlur={(e) => handleMetaSave({ qc2: e.target.value })}
            className={field}
          />
        </div>
      </div>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-green-600 pb-1">
          <h2 className="text-lg font-bold text-green-700 dark:text-green-400">Inbounds</h2>
          <button
            onClick={handlePullArrivals}
            disabled={pullingArrivals}
            className="rounded-md border border-green-600 px-2 py-1 text-xs font-medium text-green-700 hover:bg-green-50 disabled:opacity-60 print:hidden dark:text-green-400 dark:hover:bg-green-900/20"
          >
            {pullingArrivals ? "Pulling..." : "Pull Arrivals"}
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10 print:border-black">
          <table className="w-full text-sm print:text-[9px]">
            <thead className="bg-black/5 text-left dark:bg-white/5 print:bg-transparent">
              <tr>
                <th className="px-2 py-2 print:p-0.5">Vendor / Origin</th>
                <th className="px-2 py-2 print:p-0.5">Commodity / SKU</th>
                <th className="px-2 py-2 print:p-0.5">PO / Load #</th>
                <th className="px-2 py-2 print:p-0.5">Carrier</th>
                <th className="px-2 py-2 print:p-0.5">ETA</th>
                <th className="px-2 py-2 print:p-0.5">Photo/Report</th>
                <th className="px-2 py-2 print:p-0.5">Status</th>
                <th className="px-2 py-2 print:p-0.5">Notes</th>
                <th className="w-16 px-2 py-2 print:hidden" />
              </tr>
            </thead>
            <tbody>
              {day.inbounds.map((row) => (
                <tr key={row.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="min-w-[7rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.vendor_origin ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { vendor_origin: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.commodity_sku ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { commodity_sku: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.po_load_number ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { po_load_number: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.carrier ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { carrier: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.eta ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { eta: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.photo_report ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { photo_report: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <select
                      value={row.status ?? ""}
                      onChange={(e) => handleInboundSave(row.id, { status: (e.target.value || null) as QcInboundStatus | null })}
                      className={field}
                    >
                      <option value="">--</option>
                      {QC_INBOUND_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="min-w-[10rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.notes ?? ""}
                      onBlur={(e) => handleInboundSave(row.id, { notes: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 print:hidden">
                    <button onClick={() => handleInboundDelete(row.id)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {day.inbounds.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    No inbounds logged yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <button
          onClick={handleAddInbound}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 print:hidden"
        >
          + Add Row
        </button>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-green-600 pb-1">
          <h2 className="text-lg font-bold text-green-700 dark:text-green-400">Floor Aging Check (Product at Day Threshold)</h2>
          <button
            onClick={handlePullOldAge}
            disabled={pulling}
            className="rounded-md border border-green-600 px-2 py-1 text-xs font-medium text-green-700 hover:bg-green-50 disabled:opacity-60 print:hidden dark:text-green-400 dark:hover:bg-green-900/20"
          >
            {pulling ? "Pulling..." : "Pull QC-Needed from Old Age"}
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10 print:border-black">
          <table className="w-full text-sm print:text-[9px]">
            <thead className="bg-black/5 text-left dark:bg-white/5 print:bg-transparent">
              <tr>
                <th className="px-2 py-2 print:p-0.5">Commodity / SKU</th>
                <th className="px-2 py-2 print:p-0.5">Pack Style</th>
                <th className="px-2 py-2 print:p-0.5">Size</th>
                <th className="px-2 py-2 print:p-0.5">Lot #</th>
                <th className="px-2 py-2 print:p-0.5">Date Received</th>
                <th className="px-2 py-2 print:p-0.5">Days on Floor</th>
                <th className="px-2 py-2 print:p-0.5">Action Needed</th>
                <th className="w-16 px-2 py-2 print:hidden" />
              </tr>
            </thead>
            <tbody>
              {day.floorAging.map((row) => (
                <tr key={row.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="min-w-[8rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.commodity_sku ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { commodity_sku: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.pack_style ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { pack_style: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.size ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { size: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.lot_number ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { lot_number: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      type="date"
                      defaultValue={row.received_date ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { received_date: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      type="number"
                      defaultValue={row.days_on_floor ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { days_on_floor: e.target.value ? Number(e.target.value) : null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[10rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.action_needed ?? ""}
                      onBlur={(e) => handleFloorAgingSave(row.id, { action_needed: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 print:hidden">
                    <button onClick={() => handleFloorAgingDelete(row.id)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {day.floorAging.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    Nothing pulled in yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <button
          onClick={handleAddFloorAging}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 print:hidden"
        >
          + Add Row
        </button>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-red-500 pb-1">
          <h2 className="text-lg font-bold text-red-600 dark:text-red-400">Holdover Inspections (Not Checked)</h2>
          <button
            onClick={handlePullHoldovers}
            disabled={pullingHoldovers}
            className="rounded-md border border-red-500 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 print:hidden dark:text-red-400 dark:hover:bg-red-900/20"
          >
            {pullingHoldovers ? "Pulling..." : "Pull Holdovers"}
          </button>
        </div>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10 print:border-black">
          <table className="w-full text-sm print:text-[9px]">
            <thead className="bg-black/5 text-left dark:bg-white/5 print:bg-transparent">
              <tr>
                <th className="px-2 py-2 print:p-0.5">Inspection Date</th>
                <th className="px-2 py-2 print:p-0.5">PO</th>
                <th className="px-2 py-2 print:p-0.5">Lot</th>
                <th className="px-2 py-2 print:p-0.5">Product</th>
                <th className="px-2 py-2 print:p-0.5">QC</th>
                <th className="px-2 py-2 print:p-0.5">Notes</th>
                <th className="w-16 px-2 py-2 print:hidden" />
              </tr>
            </thead>
            <tbody>
              {day.holdovers.map((row) => (
                <tr key={row.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      type="date"
                      defaultValue={row.inspection_date ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { inspection_date: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.po ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { po: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.lot ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { lot: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.product ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { product: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.qc ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { qc: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[10rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.notes ?? ""}
                      onBlur={(e) => handleHoldoverSave(row.id, { notes: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 print:hidden">
                    <button onClick={() => handleHoldoverDelete(row.id)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {day.holdovers.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    Nothing pulled in yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <button
          onClick={handleAddHoldover}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 print:hidden"
        >
          + Add Row
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="border-b-2 border-green-600 pb-1 text-lg font-bold text-green-700 dark:text-green-400">
          Repack Management & Supply Needs
        </h2>
        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10 print:border-black">
          <table className="w-full text-sm print:text-[9px]">
            <thead className="bg-black/5 text-left dark:bg-white/5 print:bg-transparent">
              <tr>
                <th className="px-2 py-2 print:p-0.5">Reference</th>
                <th className="px-2 py-2 print:p-0.5">Pack Format</th>
                <th className="px-2 py-2 print:p-0.5">Priority</th>
                <th className="px-2 py-2 print:p-0.5">Notes</th>
                <th className="w-16 px-2 py-2 print:hidden" />
              </tr>
            </thead>
            <tbody>
              {pulledRepack.map((row) => (
                <tr key={row.id} className="border-t border-black/10 bg-blue-500/5 dark:border-white/10">
                  <td className="px-2 py-1.5 font-medium print:p-0.5">{row.reference}</td>
                  <td className="px-2 py-1.5 print:p-0.5">{row.pack_format}</td>
                  <td className="px-2 py-1.5 print:p-0.5">{row.priority}</td>
                  <td className="px-2 py-1.5 print:p-0.5">{row.notes}</td>
                  <td className="px-2 py-1.5 text-xs text-black/40 dark:text-white/40 print:hidden">Repacks</td>
                </tr>
              ))}
              {day.repack.map((row) => (
                <tr key={row.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="min-w-[6rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.reference ?? ""}
                      onBlur={(e) => handleRepackSave(row.id, { reference: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[8rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.pack_format ?? ""}
                      onBlur={(e) => handleRepackSave(row.id, { pack_format: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[5rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.priority ?? ""}
                      onBlur={(e) => handleRepackSave(row.id, { priority: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="min-w-[10rem] px-1 py-1 print:min-w-0 print:p-0.5">
                    <input
                      defaultValue={row.notes ?? ""}
                      onBlur={(e) => handleRepackSave(row.id, { notes: e.target.value })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5 print:hidden">
                    <button onClick={() => handleRepackDelete(row.id)} className="text-xs font-medium text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
              {repackAll.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    Nothing logged yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-black/50 dark:text-white/50 print:hidden">The shaded rows are the open requests on Warehouse &gt; Repacks (they leave this list when completed or cancelled). Add a row for anything else.</p>
        <button
          onClick={handleAddRepack}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 print:hidden"
        >
          + Add Row
        </button>
      </section>
    </div>
  );
}
