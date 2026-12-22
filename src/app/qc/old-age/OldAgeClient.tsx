"use client";

import { Fragment, useMemo, useState, type ChangeEvent } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { parsePdfOldAge, type ParsedOldAgeRow } from "@/lib/oldAgeParse";
import { formatDate, todayISO } from "@/lib/dates";
import { copyOrDownloadPng, escapeHtml, renderPriceSheetPng, type CanvasBlock, type MonoRow } from "@/lib/fobPricing";
import { summarizeByCommodity, summarizeByNextStep, type BarDatum } from "@/lib/oldAgeSummary";
import { OLD_AGE_NEXT_STEPS, type OldAgeItem, type OldAgeMove, type OldAgeNextStep } from "@/lib/types";
import {
  addOldAgeMove,
  addOldAgeRow,
  clearOldAgeItems,
  deleteOldAgeItem,
  deleteOldAgeMove,
  extractPdfText,
  importOldAgeItems,
  updateOldAgeItem,
} from "./actions";
import HorizontalBarChart from "@/components/HorizontalBarChart";
import type { EmailGroup } from "@/lib/emailGroups";
import EmailOldAge from "./EmailOldAge";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

function formatMoney(n: number | null): string {
  return n === null ? "" : `$${n.toFixed(2)}`;
}

function nextStepLabel(step: OldAgeNextStep | null): string {
  return OLD_AGE_NEXT_STEPS.find((s) => s.value === step)?.label ?? "";
}

const CASH_LIST_HEADERS = ["Document", "Received", "Description", "PStyle", "Size", "Qty", "Age", "Price", "Notes"];
// A Cash List line: one item, or several "like" items (same description,
// pack style and size) rolled into one condensed line. Combining is optional
// and saved per item (cash_combined): leave rows apart when different ages
// need different prices.
interface CashRow {
  key: string;
  items: OldAgeItem[];
  combined: boolean;
  // How many cash-list items share this key in total (>= 2 means they can be combined).
  likeCount: number;
  // True on the first line shown for a key - where its Combine/Split button goes.
  first: boolean;
}

function cashKey(item: OldAgeItem): string {
  return [item.description, item.pack_style, item.size].map((v) => (v ?? "").trim().toLowerCase()).join("|");
}

function buildCashRows(items: OldAgeItem[]): CashRow[] {
  const byKey = new Map<string, OldAgeItem[]>();
  for (const item of items) {
    const k = cashKey(item);
    byKey.set(k, [...(byKey.get(k) ?? []), item]);
  }
  const rows: CashRow[] = [];
  const done = new Set<string>();
  for (const item of items) {
    const key = cashKey(item);
    if (done.has(key)) continue;
    done.add(key);
    const members = byKey.get(key)!;
    const flagged = members.filter((m) => m.cash_combined);
    const merge = flagged.length >= 2;
    // Position: the combined line sits where its first member was; the rest
    // of that key's rows (not combined) keep their own lines in order.
    let firstShown = true;
    let combinedShown = false;
    for (const m of members) {
      if (merge && m.cash_combined) {
        if (combinedShown) continue;
        combinedShown = true;
        rows.push({ key, items: flagged, combined: true, likeCount: members.length, first: firstShown });
      } else {
        rows.push({ key, items: [m], combined: false, likeCount: members.length, first: firstShown });
      }
      firstShown = false;
    }
  }
  return rows;
}

function rangeText(values: (number | null)[]): string {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length === 0) return "";
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  return lo === hi ? String(lo) : `${lo}-${hi}`;
}

function cashRowDocument(row: CashRow): string {
  return row.items.map((i) => i.document).filter(Boolean).join(", ");
}

function cashRowReceived(row: CashRow): string {
  const dates = row.items.map((i) => i.received_date).filter((d): d is string => !!d).sort();
  if (dates.length === 0) return "";
  const first = formatDate(dates[0]);
  const last = formatDate(dates[dates.length - 1]);
  return first === last ? first : `${first} - ${last}`;
}

function cashRowQty(row: CashRow): number | null {
  const qtys = row.items.map((i) => i.qty).filter((q): q is number => q !== null);
  return qtys.length === 0 ? null : qtys.reduce((a, b) => a + b, 0);
}

function cashRowPrice(row: CashRow): number | null {
  return row.items.find((i) => i.cash_price !== null)?.cash_price ?? null;
}

// Distinct non-empty notes, in order. A single line shows its own note as-is.
function cashRowNotes(row: CashRow): string {
  const notes = row.items.map((i) => (i.notes ?? "").trim()).filter(Boolean);
  return [...new Set(notes)].join("; ");
}

function cashRowValues(row: CashRow): string[] {
  const first = row.items[0];
  const qty = cashRowQty(row);
  return [
    cashRowDocument(row),
    cashRowReceived(row),
    first.description ?? "",
    first.pack_style ?? "",
    first.size ?? "",
    qty !== null ? String(qty) : "",
    rangeText(row.items.map((i) => i.age)),
    formatMoney(cashRowPrice(row)),
    cashRowNotes(row),
  ];
}

const FULL_LIST_HEADERS = [
  "Document",
  "Received",
  "Description",
  "PStyle",
  "Size",
  "Qty",
  "Age",
  "Next Step",
  "Notes",
  "Cash List",
];
// "#123 (30), #456 (20)" - which orders took how much of this item, in the
// same order the Moves ledger shows them.
function movesSummary(item: OldAgeItem, moves: OldAgeMove[]): string {
  return moves
    .filter((m) => m.item_id === item.id)
    .map((m) => `#${m.order_reference ?? "?"} (${m.qty})`)
    .join(", ");
}

// Once something's been moved, the qty that matters for this export is what's
// LEFT - the original total is still worth keeping, just as a "(was X)"
// aside rather than the headline number.
function fullListQtyDisplay(item: OldAgeItem): string {
  if (item.qty === null) return "";
  if (item.qty_moved <= 0) return String(item.qty);
  return `${item.qty - item.qty_moved} (was ${item.qty})`;
}

function fullListRowValues(item: OldAgeItem, moves: OldAgeMove[]): string[] {
  const moved = movesSummary(item, moves);
  return [
    item.document ?? "",
    formatDate(item.received_date),
    item.description ?? "",
    item.pack_style ?? "",
    item.size ?? "",
    fullListQtyDisplay(item),
    item.age !== null ? String(item.age) : "",
    nextStepLabel(item.next_step),
    [item.notes, moved ? `Moved: ${moved}` : null].filter(Boolean).join(" — "),
    item.cash_list ? "Yes" : "",
  ];
}

const NEXT_STEP_HEADERS = ["Next Step", "Count"];
function nextStepRowValues(d: BarDatum): string[] {
  return [d.label, String(d.value)];
}

const COMMODITY_HEADERS = ["Commodity", "Qty"];
function commodityRowValues(d: BarDatum): string[] {
  return [d.label, d.value.toLocaleString()];
}

// Shared table builder for the Copy for Email clipboard HTML, used both by
// the Cash List section's own copy buttons and the page-wide Copy All.
function buildTableHtml(title: string, headerColor: string, headers: string[], rows: string[][]): string {
  const cell = "padding:3px 6px;border:1px solid #000;background:#ffffff;color:#000000;";
  const headCell = `${cell}font-weight:bold;background:#dddddd;`;
  const bodyRows =
    rows.length > 0
      ? rows.map((r) => `<tr>${r.map((c) => `<td style="${cell}">${escapeHtml(c)}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${headers.length}" style="${cell}text-align:center;color:#666666;">Nothing here.</td></tr>`;
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #000;font-family:Calibri,Arial,sans-serif;font-size:12.5px;margin-bottom:14px;">
    <tr><td colspan="${headers.length}" style="background:${headerColor};color:#000000;font-weight:bold;text-align:center;padding:6px;border:1px solid #000;">${escapeHtml(title)}</td></tr>
    <tr>${headers.map((h) => `<td style="${headCell}">${escapeHtml(h)}</td>`).join("")}</tr>
    ${bodyRows}
  </table>`;
}

// Same horizontal-bar look as the on-screen HorizontalBarChart, rebuilt with
// a nested nowrap table for the bar track/fill so it survives an email
// client's HTML paste (flexbox and % widths on plain divs don't render
// reliably in Outlook - a table with explicit cell widths does).
function buildBarChartHtml(title: string, headerColor: string, data: BarDatum[]): string {
  const max = Math.max(1, ...data.map((d) => d.value));
  const font = "font-family:Calibri,Arial,sans-serif;";
  const rows =
    data.length > 0
      ? data
          .map((d) => {
            const pct = Math.max(Math.round((d.value / max) * 100), 2);
            return `<tr>
              <td style="padding:4px 6px;width:130px;${font}font-size:12.5px;color:#000000;">${escapeHtml(d.label)}</td>
              <td style="padding:4px 6px;">
                <table cellpadding="0" cellspacing="0" style="width:220px;background-color:#e5e5e5;">
                  <tr>
                    <td style="width:${pct}%;background-color:#16a34a;height:16px;line-height:16px;font-size:1px;">&nbsp;</td>
                    ${pct < 100 ? `<td style="width:${100 - pct}%;height:16px;line-height:16px;font-size:1px;">&nbsp;</td>` : ""}
                  </tr>
                </table>
              </td>
              <td style="padding:4px 6px;width:50px;text-align:right;${font}font-size:12.5px;font-weight:bold;color:#000000;">${escapeHtml(d.value.toLocaleString())}</td>
            </tr>`;
          })
          .join("")
      : `<tr><td style="padding:4px 6px;${font}text-align:center;color:#666666;">No data yet.</td></tr>`;
  return `<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #000;${font}margin-bottom:14px;">
    <tr><td colspan="3" style="background:${headerColor};color:#000000;font-weight:bold;text-align:center;padding:6px;border:1px solid #000;">${escapeHtml(title)}</td></tr>
    ${rows}
  </table>`;
}

// Plain-text fallback for clients that reject the HTML clipboard payload -
// approximates the same bars with block characters.
function buildBarChartText(title: string, data: BarDatum[]): string[] {
  const max = Math.max(1, ...data.map((d) => d.value));
  const barWidth = 20;
  const lines = [title];
  if (data.length === 0) {
    lines.push("No data yet.");
  } else {
    for (const d of data) {
      const filled = Math.max(1, Math.round((d.value / max) * barWidth));
      const bar = "█".repeat(filled) + "░".repeat(barWidth - filled);
      lines.push(`${d.label.padEnd(16)} ${bar} ${d.value.toLocaleString()}`);
    }
  }
  lines.push("");
  return lines;
}

function buildPlainTextSection(title: string, headers: string[], rows: string[][]): string[] {
  const lines = [title, headers.join("\t")];
  if (rows.length === 0) lines.push("Nothing here.");
  for (const r of rows) lines.push(r.join("\t"));
  lines.push("");
  return lines;
}

function toCanvasRows(rows: string[][], colCount: number): MonoRow[] {
  if (rows.length === 0) return [{ cells: ["Nothing here.", ...Array(colCount - 1).fill("")] }];
  return rows.map((cells) => ({ cells }));
}

// Ledger for one "Partial Moved" item, plus a small form to log the next
// order and how much it's taking - same running-total pattern as Repack
// Inventory's per-item history panel.
function MovesHistory({
  item,
  moves,
  onAdd,
  onDelete,
}: {
  item: OldAgeItem;
  moves: OldAgeMove[];
  onAdd: (orderReference: string, qty: number, entryDate: string, notes: string) => Promise<void>;
  onDelete: (id: string) => void;
}) {
  const [orderReference, setOrderReference] = useState("");
  const [qty, setQty] = useState("");
  const [entryDate, setEntryDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const remaining = item.qty !== null ? item.qty - item.qty_moved : null;

  async function handleAdd() {
    const n = Number(qty);
    if (!orderReference.trim() || !Number.isFinite(n) || n === 0) return;
    setSaving(true);
    try {
      await onAdd(orderReference.trim(), n, entryDate, notes);
      setOrderReference("");
      setQty("");
      setNotes("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3 bg-black/5 p-4 dark:bg-white/5">
      <p className="text-sm font-medium">
        {item.qty ?? 0} total · {item.qty_moved} moved so far
        {remaining !== null && <span className="text-black/60 dark:text-white/60"> · {remaining} remaining</span>}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">
          Date
          <input
            type="date"
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value)}
            className={`${field} mt-1`}
          />
        </label>
        <label className="text-sm">
          Order #
          <input
            value={orderReference}
            onChange={(e) => setOrderReference(e.target.value)}
            placeholder="Order/PO #"
            className={`${field} mt-1 w-32`}
          />
        </label>
        <label className="text-sm">
          Qty taking
          <input type="number" value={qty} onChange={(e) => setQty(e.target.value)} className={`${field} mt-1 w-28`} />
        </label>
        <label className="flex-1 text-sm">
          Notes
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className={`${field} mt-1`} />
        </label>
        <button
          onClick={handleAdd}
          disabled={saving}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
        >
          {saving ? "Adding..." : "Add"}
        </button>
      </div>

      <div className="overflow-x-auto rounded border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/10">
            <tr>
              <th className="px-2 py-1">Date</th>
              <th className="px-2 py-1">Order #</th>
              <th className="px-2 py-1">Qty</th>
              <th className="px-2 py-1">Notes</th>
              <th className="w-16 px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {moves.map((m) => (
              <tr key={m.id} className="border-t border-black/10 bg-white dark:border-white/10 dark:bg-neutral-900">
                <td className="whitespace-nowrap px-2 py-1">{formatDate(m.entry_date)}</td>
                <td className="px-2 py-1">{m.order_reference}</td>
                <td className={`px-2 py-1 font-medium ${m.qty < 0 ? "text-red-600" : "text-green-600"}`}>
                  {m.qty > 0 ? `+${m.qty}` : m.qty}
                </td>
                <td className="px-2 py-1">{m.notes}</td>
                <td className="px-2 py-1">
                  <button onClick={() => onDelete(m.id)} className="text-xs font-medium text-red-600 hover:underline">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {moves.length === 0 && (
              <tr>
                <td colSpan={5} className="px-2 py-3 text-center text-black/40 dark:text-white/40">
                  No moves logged yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CashListSection({
  items,
  onPriceSave,
  onNotesSave,
  onRemove,
  onCombine,
}: {
  items: OldAgeItem[];
  onPriceSave: (ids: string[], price: number | null) => void;
  onNotesSave: (ids: string[], notes: string) => void;
  onRemove: (ids: string[]) => void;
  onCombine: (ids: string[], combined: boolean) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const rows = useMemo(() => buildCashRows(items), [items]);

  if (items.length === 0) return null;

  const rowValues = rows.map(cashRowValues);

  async function handleCopyEmail() {
    const html = buildTableHtml("Cash List", "#8DC63F", CASH_LIST_HEADERS, rowValues);
    const text = buildPlainTextSection("Cash List", CASH_LIST_HEADERS, rowValues).join("\n");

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

  async function handleCopyImage() {
    try {
      const blocks: CanvasBlock[] = [
        {
          title: "Cash List",
          headerColor: "#8DC63F",
          columnHeaders: CASH_LIST_HEADERS,
          rows: rowValues.map((cells) => ({ cells })),
        },
      ];
      const blob = await renderPriceSheetPng({ title: "Cash List", message: "", blocks });
      const result = await copyOrDownloadPng(blob, "cash-list.png");
      setImageStatus(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-green-300 bg-green-50/50 p-4 dark:border-green-800 dark:bg-green-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-green-700 dark:text-green-400">
          Cash List ({rows.length}
          {rows.length !== items.length ? ` lines, ${items.length} items` : ""})
        </h2>
        <div className="flex gap-2">
          <button
            onClick={handleCopyEmail}
            className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
          >
            {copied ? "Copied!" : "Copy for Email"}
          </button>
          <button
            onClick={handleCopyImage}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
          >
            {imageStatus ?? "Copy as Image"}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto rounded border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-1.5">Document</th>
              <th className="px-2 py-1.5">Received</th>
              <th className="px-2 py-1.5">Description</th>
              <th className="px-2 py-1.5">PStyle</th>
              <th className="px-2 py-1.5">Size</th>
              <th className="px-2 py-1.5">Qty</th>
              <th className="px-2 py-1.5">Age</th>
              <th className="px-2 py-1.5">Price</th>
              <th className="px-2 py-1.5">Notes</th>
              <th className="px-2 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const ids = row.items.map((i) => i.id);
              const values = cashRowValues(row);
              const keyId = `${row.key}:${ids.join(",")}`;
              // Everything that could be combined under this key and isn't yet.
              const likeIds = items.filter((i) => cashKey(i) === row.key).map((i) => i.id);
              const canCombine = row.first && row.likeCount >= 2 && !(row.combined && ids.length === row.likeCount);
              return (
                <tr
                  key={keyId}
                  className={`border-t border-black/10 dark:border-white/10 ${row.combined ? "bg-green-100/60 dark:bg-green-900/20" : ""}`}
                >
                  <td className="px-2 py-1.5">{values[0]}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{values[1]}</td>
                  <td className="px-2 py-1.5">{values[2]}</td>
                  <td className="px-2 py-1.5">{values[3]}</td>
                  <td className="px-2 py-1.5">{values[4]}</td>
                  <td className="px-2 py-1.5 font-semibold">{values[5]}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{values[6]}</td>
                  <td className="min-w-[6rem] px-1 py-1">
                    <input
                      type="number"
                      step="any"
                      defaultValue={cashRowPrice(row) ?? ""}
                      onBlur={(e) => onPriceSave(ids, e.target.value.trim() === "" ? null : Number(e.target.value))}
                      className={`${field} font-semibold`}
                    />
                  </td>
                  <td className="min-w-[10rem] px-1 py-1">
                    <input
                      defaultValue={cashRowNotes(row)}
                      onBlur={(e) => {
                        if (e.target.value !== cashRowNotes(row)) onNotesSave(ids, e.target.value);
                      }}
                      title={row.combined ? "Notes for a combined line are kept on its first item" : undefined}
                      className={field}
                    />
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <div className="flex flex-col items-start gap-0.5 text-xs font-medium">
                      {row.combined && (
                        <button onClick={() => onCombine(ids, false)} className="text-green-700 hover:underline dark:text-green-400">
                          Split ({ids.length})
                        </button>
                      )}
                      {canCombine && (
                        <button onClick={() => onCombine(likeIds, true)} className="text-green-700 hover:underline dark:text-green-400">
                          Combine {likeIds.length} like
                        </button>
                      )}
                      <button onClick={() => onRemove(ids)} className="text-red-600 hover:underline">
                        Remove{row.combined ? ` (${ids.length})` : ""}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function OldAgeClient({
  initialItems,
  initialMoves,
  emailGroups,
}: {
  initialItems: OldAgeItem[];
  initialMoves: OldAgeMove[];
  // null for anyone who isn't an Admin - they don't get the Email button.
  emailGroups: EmailGroup[] | null;
}) {
  const [emailing, setEmailing] = useState(false);
  const confirm = useConfirm();
  const [items, setItems] = useState(initialItems);
  const [moves, setMoves] = useState(initialMoves);
  const [expandedMovesId, setExpandedMovesId] = useState<string | null>(null);
  const nextStepSummary = useMemo(() => summarizeByNextStep(items), [items]);
  const commoditySummary = useMemo(() => summarizeByCommodity(items), [items]);
  const cashListItems = useMemo(() => items.filter((i) => i.cash_list), [items]);
  const [showUpload, setShowUpload] = useState(initialItems.length === 0);
  const [previewRows, setPreviewRows] = useState<ParsedOldAgeRow[] | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [imageStatusAll, setImageStatusAll] = useState<string | null>(null);

  // The PDF's extracted text comes out of unpdf with columns glued back
  // together in a scrambled order (see parsePdfOldAge's comments), so it has
  // its own parser.
  async function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploadingPdf(true);
    setParseError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const result = await extractPdfText(formData);
      if ("error" in result) {
        setParseError(`Couldn't read that PDF (${result.error}). It may be password protected or corrupted - try again.`);
        return;
      }
      const parsed = parsePdfOldAge(result.text);
      if (parsed.error) {
        setParseError(parsed.error);
        setPreviewRows(null);
        return;
      }
      setPreviewRows(parsed.rows);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setParseError(`Couldn't read that PDF (${detail}). It may be password protected or corrupted - try again.`);
    } finally {
      setUploadingPdf(false);
    }
  }

  async function handleConfirmImport() {
    if (!previewRows) return;
    setImporting(true);
    try {
      const inserted = await importOldAgeItems(previewRows);
      setItems((inserted ?? []) as OldAgeItem[]);
      setPreviewRows(null);
      setShowUpload(false);
    } finally {
      setImporting(false);
    }
  }

  function handleCancelPreview() {
    setPreviewRows(null);
    setParseError(null);
  }

  async function handleAddRow() {
    setAdding(true);
    try {
      const nextPosition = items.length > 0 ? Math.max(...items.map((i) => i.position)) + 1 : 1;
      const row = await addOldAgeRow(nextPosition);
      setItems((prev) => [...prev, row as OldAgeItem]);
    } finally {
      setAdding(false);
    }
  }

  function updateLocal(id: string, patch: Partial<OldAgeItem>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function handleFieldSave(
    id: string,
    patch: { notes?: string; document?: string | null; received_date?: string | null; description?: string | null; pack_style?: string | null; size?: string | null; age?: number | null },
  ) {
    updateLocal(id, patch);
    updateOldAgeItem(id, patch).catch(() => {});
  }

  async function handleNextStepChange(id: string, nextStep: OldAgeNextStep) {
    updateLocal(id, { next_step: nextStep });
    if (nextStep === "partial_moved") setExpandedMovesId(id);
    await updateOldAgeItem(id, { next_step: nextStep }).catch(() => {});
  }

  async function handleQtySave(id: string, qty: number | null) {
    updateLocal(id, { qty });
    await updateOldAgeItem(id, { qty }).catch(() => {});
  }

  async function handleDelete(id: string) {
    if (!(await confirm("Delete this row?"))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    setMoves((prev) => prev.filter((m) => m.item_id !== id));
    await deleteOldAgeItem(id).catch(() => {});
  }

  async function handleClearAll() {
    if (!(await confirm(`Clear all ${items.length} rows from Old Age? This removes every item, its notes, cash list entries and moves.`))) return;
    setClearing(true);
    try {
      const result = await clearOldAgeItems();
      if ("error" in result) {
        alert(result.error);
        return;
      }
      setItems([]);
      setMoves([]);
      setExpandedMovesId(null);
      setShowUpload(true);
    } finally {
      setClearing(false);
    }
  }

  async function handleAddMove(itemId: string, orderReference: string, qty: number, entryDate: string, notes: string) {
    const row = (await addOldAgeMove(itemId, entryDate, orderReference, qty, notes)) as OldAgeMove;
    setMoves((prev) => [row, ...prev]);
    updateLocal(itemId, { qty_moved: (items.find((i) => i.id === itemId)?.qty_moved ?? 0) + qty });
  }

  async function handleDeleteMove(id: string) {
    if (!(await confirm("Delete this move? The item's moved total will be adjusted back."))) return;
    const row = moves.find((m) => m.id === id);
    setMoves((prev) => prev.filter((m) => m.id !== id));
    if (row) updateLocal(row.item_id, { qty_moved: (items.find((i) => i.id === row.item_id)?.qty_moved ?? 0) - row.qty });
    await deleteOldAgeMove(id).catch(() => {});
  }

  async function handleCashListToggle(id: string, cashList: boolean) {
    updateLocal(id, { cash_list: cashList });
    await updateOldAgeItem(id, { cash_list: cashList }).catch(() => {});
  }

  async function handleQcNeededToggle(id: string, qcNeeded: boolean) {
    updateLocal(id, { qc_needed: qcNeeded });
    await updateOldAgeItem(id, { qc_needed: qcNeeded }).catch(() => {});
  }

  // Cash List lines can stand for several combined items - a price (or the
  // combine flag) is applied to every item in the line.
  function handleCashPriceSave(ids: string[], price: number | null) {
    for (const id of ids) {
      updateLocal(id, { cash_price: price });
      updateOldAgeItem(id, { cash_price: price }).catch(() => {});
    }
  }

  function handleCashCombine(ids: string[], combined: boolean) {
    for (const id of ids) {
      updateLocal(id, { cash_combined: combined });
      updateOldAgeItem(id, { cash_combined: combined }).catch(() => {});
    }
  }

  // A combined line shows its items' notes together; edits are kept on the
  // first item and cleared from the others so nothing is shown twice.
  function handleCashNotesSave(ids: string[], notes: string) {
    ids.forEach((id, i) => handleFieldSave(id, { notes: i === 0 ? notes : "" }));
  }

  async function handleCopyAllEmail() {
    const html = `<div style="font-family:Calibri,Arial,sans-serif;background:#ffffff;">
        <div style="text-align:center;font-size:18px;font-weight:bold;padding-bottom:8px;color:#000000;">Old Age Report</div>
        ${buildBarChartHtml("Next Step Summary", "#8DC63F", nextStepSummary)}
        ${buildBarChartHtml("Qty by Commodity", "#8DC63F", commoditySummary)}
        ${cashListItems.length > 0 ? buildTableHtml("Cash List", "#FFA726", CASH_LIST_HEADERS, buildCashRows(cashListItems).map(cashRowValues)) : ""}
        ${buildTableHtml("Full List", "#64B5F6", FULL_LIST_HEADERS, items.map((item) => fullListRowValues(item, moves)))}
      </div>`;
    const text = [
      "Old Age Report",
      "",
      ...buildBarChartText("Next Step Summary", nextStepSummary),
      ...buildBarChartText("Qty by Commodity", commoditySummary),
      ...(cashListItems.length > 0
        ? buildPlainTextSection("Cash List", CASH_LIST_HEADERS, buildCashRows(cashListItems).map(cashRowValues))
        : []),
      ...buildPlainTextSection("Full List", FULL_LIST_HEADERS, items.map((item) => fullListRowValues(item, moves))),
    ].join("\n");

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
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      alert("Could not copy to clipboard - your browser may not support it.");
    }
  }

  // The picture for "Copy All as Image" and for the email: the whole report, or just the Cash List.
  async function renderOldAgeImage(what: "all" | "cash"): Promise<Blob> {
    if (what === "cash") {
      const cash: CanvasBlock = {
        title: "Cash List",
        headerColor: "#8DC63F",
        columnHeaders: CASH_LIST_HEADERS,
        rows: toCanvasRows(buildCashRows(cashListItems).map(cashRowValues), CASH_LIST_HEADERS.length),
      };
      return renderPriceSheetPng({ title: "Cash List", message: "", blocks: [cash] });
    }
      const blocks: CanvasBlock[] = [
        {
          title: "Next Step Summary",
          headerColor: "#8DC63F",
          columnHeaders: NEXT_STEP_HEADERS,
          rows: toCanvasRows(nextStepSummary.map(nextStepRowValues), NEXT_STEP_HEADERS.length),
        },
        {
          title: "Qty by Commodity",
          headerColor: "#8DC63F",
          columnHeaders: COMMODITY_HEADERS,
          rows: toCanvasRows(commoditySummary.map(commodityRowValues), COMMODITY_HEADERS.length),
        },
        ...(cashListItems.length > 0
          ? [
              {
                title: "Cash List",
                headerColor: "#FFA726",
                columnHeaders: CASH_LIST_HEADERS,
                rows: toCanvasRows(buildCashRows(cashListItems).map(cashRowValues), CASH_LIST_HEADERS.length),
              },
            ]
          : []),
        {
          title: "Full List",
          headerColor: "#64B5F6",
          columnHeaders: FULL_LIST_HEADERS,
          rows: toCanvasRows(items.map((item) => fullListRowValues(item, moves)), FULL_LIST_HEADERS.length),
        },
      ];
    return renderPriceSheetPng({ title: "Old Age Report", message: "", blocks, direction: "column" });
  }

  async function handleCopyAllImage() {
    try {
      const blob = await renderOldAgeImage("all");
      const result = await copyOrDownloadPng(blob, "old-age-report.png");
      setImageStatusAll(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatusAll(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Old Age</h1>
        <div className="flex flex-wrap gap-2">
          {items.length > 0 && (
            <>
              <button
                onClick={handleCopyAllEmail}
                className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
              >
                {copiedAll ? "Copied!" : "Copy All for Email"}
              </button>
              <button
                onClick={handleCopyAllImage}
                className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
              >
                {imageStatusAll ?? "Copy All as Image"}
              </button>
              {emailGroups && (
                <button
                  onClick={() => setEmailing(true)}
                  className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
                >
                  Email
                </button>
              )}
            </>
          )}
          <button
            onClick={() => setShowUpload((s) => !s)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            {showUpload ? "Hide upload" : "Upload PDF"}
          </button>
          {items.length > 0 && (
            <button
              onClick={handleClearAll}
              disabled={clearing}
              className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 dark:border-red-800 dark:hover:bg-red-950/30"
            >
              {clearing ? "Clearing..." : "Clear All"}
            </button>
          )}
        </div>
      </div>

      {items.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
            <h2 className="mb-3 text-sm font-bold text-green-700 dark:text-green-400">Next Step</h2>
            <HorizontalBarChart data={nextStepSummary} />
          </div>
          <div className="rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
            <h2 className="mb-3 text-sm font-bold text-green-700 dark:text-green-400">Qty by Commodity</h2>
            <HorizontalBarChart data={commoditySummary} />
          </div>
        </div>
      )}

      {emailing && emailGroups && (
        <EmailOldAge groups={emailGroups} hasCashList={cashListItems.length > 0} renderImage={renderOldAgeImage} onClose={() => setEmailing(false)} />
      )}

      <CashListSection
        items={cashListItems}
        onPriceSave={handleCashPriceSave}
        onNotesSave={handleCashNotesSave}
        onRemove={(ids) => ids.forEach((id) => handleCashListToggle(id, false))}
        onCombine={handleCashCombine}
      />

      {showUpload && (
        <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
          <p className="text-sm text-black/60 dark:text-white/60">
            Upload the &quot;Tag Status by Receiving Doc&quot; PDF. This replaces the entire current list - check the
            preview carefully first, since Size may come through combined with the label.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
              {uploadingPdf ? "Reading PDF..." : "Upload PDF"}
              <input type="file" accept="application/pdf" onChange={handlePdfUpload} disabled={uploadingPdf} className="hidden" />
            </label>
          </div>
          {parseError && <p className="text-sm text-red-600">{parseError}</p>}

          {previewRows && (
            <div className="space-y-2">
              <p className="text-sm font-medium">
                Found {previewRows.length} row{previewRows.length === 1 ? "" : "s"}:
              </p>
              <div className="max-h-64 overflow-auto rounded border border-black/10 dark:border-white/10">
                <table className="w-full text-xs">
                  <thead className="bg-black/5 text-left dark:bg-white/5">
                    <tr>
                      <th className="px-2 py-1">Document</th>
                      <th className="px-2 py-1">Received</th>
                      <th className="px-2 py-1">Description</th>
                      <th className="px-2 py-1">PStyle</th>
                      <th className="px-2 py-1">Size</th>
                      <th className="px-2 py-1">Qty</th>
                      <th className="px-2 py-1">Age</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((r, i) => (
                      <tr key={i} className="border-t border-black/10 dark:border-white/10">
                        <td className="px-2 py-1">{r.document}</td>
                        <td className="px-2 py-1">{formatDate(r.received_date)}</td>
                        <td className="px-2 py-1">{r.description}</td>
                        <td className="px-2 py-1">{r.pack_style}</td>
                        <td className="px-2 py-1">{r.size}</td>
                        <td className="px-2 py-1">{r.qty}</td>
                        <td className="px-2 py-1">{r.age}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleConfirmImport}
                  disabled={importing}
                  className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
                >
                  {importing ? "Importing..." : `Confirm Import (replaces ${items.length} current rows)`}
                </button>
                <button
                  onClick={handleCancelPreview}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-2">Document</th>
              <th className="px-2 py-2">Received</th>
              <th className="px-2 py-2">Description</th>
              <th className="px-2 py-2">PStyle</th>
              <th className="px-2 py-2">Size</th>
              <th className="px-2 py-2">Qty</th>
              <th className="px-2 py-2">Age</th>
              <th className="px-2 py-2">Next Step</th>
              <th className="px-2 py-2">Notes</th>
              <th className="px-2 py-2">Cash List</th>
              <th className="px-2 py-2">QC Needed</th>
              <th className="w-16 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isPartialMoved = item.next_step === "partial_moved";
              const expanded = expandedMovesId === item.id;
              const remaining = item.qty !== null ? item.qty - item.qty_moved : null;
              return (
                <Fragment key={item.id}>
                  <tr className="border-t border-black/10 dark:border-white/10">
                    {/* Editable, so a row added by hand can be filled in (and a report line corrected). */}
                    <td className="min-w-[7rem] px-1 py-1">
                      <input key={`doc-${item.document ?? ""}`} defaultValue={item.document ?? ""} onBlur={(e) => e.target.value.trim() !== (item.document ?? "") && handleFieldSave(item.id, { document: e.target.value.trim() || null })} className={field} />
                    </td>
                    <td className="min-w-[9rem] px-1 py-1">
                      <input type="date" key={`rec-${item.received_date ?? ""}`} defaultValue={item.received_date ?? ""} onBlur={(e) => (e.target.value || null) !== item.received_date && handleFieldSave(item.id, { received_date: e.target.value || null })} className={field} />
                    </td>
                    <td className="min-w-[10rem] px-1 py-1">
                      <input key={`desc-${item.description ?? ""}`} defaultValue={item.description ?? ""} onBlur={(e) => e.target.value.trim() !== (item.description ?? "") && handleFieldSave(item.id, { description: e.target.value.trim() || null })} className={field} />
                    </td>
                    <td className="min-w-[6rem] px-1 py-1">
                      <input key={`ps-${item.pack_style ?? ""}`} defaultValue={item.pack_style ?? ""} onBlur={(e) => e.target.value.trim() !== (item.pack_style ?? "") && handleFieldSave(item.id, { pack_style: e.target.value.trim() || null })} className={field} />
                    </td>
                    <td className="min-w-[5rem] px-1 py-1">
                      <input key={`sz-${item.size ?? ""}`} defaultValue={item.size ?? ""} onBlur={(e) => e.target.value.trim() !== (item.size ?? "") && handleFieldSave(item.id, { size: e.target.value.trim() || null })} className={field} />
                    </td>
                    <td className="min-w-[5rem] px-1 py-1">
                      <input
                        key={item.qty_moved}
                        type="number"
                        step="any"
                        defaultValue={remaining ?? ""}
                        onBlur={(e) => {
                          const entered = e.target.value.trim() === "" ? null : Number(e.target.value);
                          handleQtySave(item.id, entered === null ? null : entered + item.qty_moved);
                        }}
                        className={field}
                      />
                      {item.qty_moved > 0 && (
                        <p className="mt-0.5 text-xs text-black/50 dark:text-white/50">was {item.qty}</p>
                      )}
                    </td>
                    <td className="min-w-[4rem] px-1 py-1">
                      <input
                        type="number"
                        key={`age-${item.age ?? ""}`}
                        defaultValue={item.age ?? ""}
                        onBlur={(e) => {
                          const v = e.target.value.trim() === "" ? null : Number(e.target.value);
                          if (v !== item.age) handleFieldSave(item.id, { age: v });
                        }}
                        className={field}
                      />
                    </td>
                    <td className="px-1 py-1">
                      <select
                        value={item.next_step ?? ""}
                        onChange={(e) => handleNextStepChange(item.id, e.target.value as OldAgeNextStep)}
                        className={field}
                      >
                        <option value="">--</option>
                        {OLD_AGE_NEXT_STEPS.map((s) => (
                          <option key={s.value} value={s.value}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-1">
                      <input
                        defaultValue={item.notes ?? ""}
                        onBlur={(e) => handleFieldSave(item.id, { notes: e.target.value })}
                        className={field}
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={item.cash_list}
                        onChange={(e) => handleCashListToggle(item.id, e.target.checked)}
                        className="h-4 w-4"
                      />
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={item.qc_needed}
                        onChange={(e) => handleQcNeededToggle(item.id, e.target.checked)}
                        className="h-4 w-4"
                      />
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {isPartialMoved && (
                        <button
                          onClick={() => setExpandedMovesId(expanded ? null : item.id)}
                          className="mr-2 text-xs font-medium text-green-700 hover:underline dark:text-green-400"
                        >
                          {expanded ? "Hide moves" : "Moves"}
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(item.id)}
                        className="text-xs font-medium text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                  {isPartialMoved && expanded && (
                    <tr>
                      <td colSpan={12} className="p-0">
                        <MovesHistory
                          item={item}
                          moves={moves.filter((m) => m.item_id === item.id)}
                          onAdd={(orderReference, qty, entryDate, notes) =>
                            handleAddMove(item.id, orderReference, qty, entryDate, notes)
                          }
                          onDelete={handleDeleteMove}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={12} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                  No items yet - upload the Old Age report PDF above.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <button
        onClick={handleAddRow}
        disabled={adding}
        className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
      >
        {adding ? "Adding..." : "+ Add Row"}
      </button>
    </div>
  );
}
