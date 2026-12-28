"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import UpdateStatusButton from "@/components/UpdateStatusButton";
import { APP_TIMEZONE, formatDate, todayISO } from "@/lib/dates";
import {
  isBellPepper,
  isBroccoli,
  isCarrotOrCelery,
  isLettuce,
  parseColdInventoryPaste,
  type ParsedColdInventoryItem,
} from "@/lib/coldInventoryParse";
import type { ColdInventoryImport, ColdInventoryItem, ColdInventoryStatus } from "@/lib/types";
import { applyColdInventoryEmail, fillColdInventoryAges, importColdInventory, loadColdSnapshot, readColdInventoryXlsx, updateColdInventoryNotes, updateColdInventoryStatus, deleteColdItems, renameColdCommodity, setColdQty } from "./actions";

const STATUS_CYCLE: (ColdInventoryStatus | null)[] = [null, "good", "issue", "dump"];

function nextStatus(current: ColdInventoryStatus | null): ColdInventoryStatus | null {
  const idx = STATUS_CYCLE.indexOf(current);
  return STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length];
}

function cellClasses(status: ColdInventoryStatus | null): string {
  switch (status) {
    case "good":
      return "bg-green-100 text-green-900 hover:bg-green-200 dark:bg-green-900/50 dark:text-green-200";
    case "issue":
      return "bg-red-100 text-red-900 hover:bg-red-200 dark:bg-red-900/50 dark:text-red-200";
    case "dump":
      return "bg-purple-100 text-purple-900 hover:bg-purple-200 dark:bg-purple-900/50 dark:text-purple-200";
    default:
      return "bg-white text-black hover:bg-black/5 dark:bg-white/5 dark:text-white/80 dark:hover:bg-white/10";
  }
}

function statusLabel(status: ColdInventoryStatus | null): string {
  if (status === "good") return "Good";
  if (status === "issue") return "Issue";
  if (status === "dump") return "Dump";
  return "Unmarked";
}

// Every item shown under the Bell Peppers section already has "BELL PEPPER"
// in its commodity name - repeating it in every column header just wastes
// width, so it's stripped from the header label only (the underlying
// commodity string, used for grouping/matching, is untouched).
function displayCommodity(commodity: string): string {
  return commodity.replace(/^bell pepper\s*/i, "") || commodity;
}

interface ColumnGroup {
  commodity: string;
  sizes: { size: string; key: string }[];
}

function buildColumnGroups(items: ColdInventoryItem[]): ColumnGroup[] {
  const groups = new Map<string, ColumnGroup>();
  const order: string[] = [];
  const sorted = [...items].sort((a, b) => a.column_order - b.column_order);
  for (const item of sorted) {
    if (!groups.has(item.commodity)) {
      groups.set(item.commodity, { commodity: item.commodity, sizes: [] });
      order.push(item.commodity);
    }
    const group = groups.get(item.commodity)!;
    if (!group.sizes.some((s) => s.size === item.size)) {
      group.sizes.push({ size: item.size, key: `${item.commodity}::${item.size}` });
    }
  }
  return order.map((c) => groups.get(c)!);
}

function buildManifestList(items: ColdInventoryItem[]): string[] {
  const orderByManifest = new Map<string, number>();
  for (const item of items) {
    if (!orderByManifest.has(item.manifest)) orderByManifest.set(item.manifest, item.manifest_order);
  }
  return Array.from(orderByManifest.entries())
    .sort((a, b) => a[1] - b[1])
    .map(([manifest]) => manifest);
}

// Days in storage on the day being viewed, going by the oldest line on the manifest.
function ageLabel(lines: ColdInventoryItem[], asOf: string): string {
  const dates = lines.map((i) => i.received_date).filter((d): d is string => !!d);
  if (dates.length === 0) return "-";
  const days = Math.round((Date.parse(asOf) - Date.parse(dates.sort()[0])) / 86_400_000);
  return days === 1 ? "1 day" : `${Math.max(0, days)} days`;
}

interface EditHandlers {
  setQty: (item: ColdInventoryItem, value: string) => void;
  remove: (items: ColdInventoryItem[], what: string) => void;
  rename: (from: string, to: string) => void;
}

const editInput = "rounded border border-black/20 bg-white px-1 py-0.5 text-center text-sm text-black";
const removeButton = "px-1 text-base leading-none text-red-600 hover:font-bold";
const blurOnEnter = (e: { key: string; currentTarget: HTMLInputElement }) => {
  if (e.key === "Enter") e.currentTarget.blur();
};

function InventorySection({
  title,
  asOf,
  items,
  onCycleStatus,
  readOnly,
  edit,
}: {
  title: string;
  asOf: string;
  items: ColdInventoryItem[];
  onCycleStatus: (item: ColdInventoryItem) => void;
  readOnly?: boolean;
  edit?: EditHandlers;
}) {
  const columnGroups = useMemo(() => buildColumnGroups(items), [items]);
  const manifests = useMemo(() => buildManifestList(items), [items]);
  const cellByKey = useMemo(() => {
    const map = new Map<string, ColdInventoryItem>();
    for (const item of items) map.set(`${item.manifest}::${item.commodity}::${item.size}`, item);
    return map;
  }, [items]);

  if (items.length === 0) {
    return (
      <div className="space-y-2">
        <h2 className="text-lg font-bold text-green-700 dark:text-green-400">{title}</h2>
        <p className="text-sm text-black/40 dark:text-white/40">Nothing in this section.</p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <h2 className="text-lg font-bold text-green-700 dark:text-green-400">{title}</h2>
      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th rowSpan={2} className="sticky left-0 z-10 bg-black/5 px-2 py-2 align-bottom dark:bg-neutral-900">
                Manifest
              </th>
              <th rowSpan={2} className="whitespace-nowrap border-l border-black/10 px-2 py-2 align-bottom dark:border-white/10">
                Age
              </th>
              {columnGroups.map((g) => (
                <th
                  key={g.commodity}
                  colSpan={g.sizes.length}
                  title={g.commodity}
                  className="whitespace-nowrap border-l border-black/10 px-2 py-1.5 text-center dark:border-white/10"
                >
                  {edit ? (
                    <input
                      key={g.commodity}
                      defaultValue={displayCommodity(g.commodity)}
                      aria-label={`Name of the ${g.commodity} column`}
                      onKeyDown={blurOnEnter}
                      onBlur={(e) => {
                        const typed = e.target.value.trim();
                        if (!typed || typed.toUpperCase() === displayCommodity(g.commodity).toUpperCase()) return;
                        const prefix = g.commodity.slice(0, g.commodity.length - displayCommodity(g.commodity).length);
                        edit.rename(g.commodity, `${prefix}${typed}`);
                      }}
                      className={`${editInput} w-36 font-semibold`}
                    />
                  ) : (
                    displayCommodity(g.commodity)
                  )}
                </th>
              ))}
            </tr>
            <tr>
              {columnGroups.map((g) =>
                g.sizes.map((s) => (
                  <th
                    key={s.key}
                    className="whitespace-nowrap border-l border-black/10 px-2 py-1 text-center font-normal text-black/60 dark:border-white/10 dark:text-white/60"
                  >
                    {s.size}
                    {edit && (
                      <button type="button" onClick={() => edit.remove(items.filter((i) => i.commodity === g.commodity && i.size === s.size), `the ${g.commodity} column`)} title="Delete this column" aria-label="Delete this column" className={`ml-2 ${removeButton}`}>
                        ×
                      </button>
                    )}
                  </th>
                )),
              )}
            </tr>
          </thead>
          <tbody>
            {manifests.map((manifest) => (
              <tr key={manifest} className="border-t border-black/10 dark:border-white/10">
                <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-2 py-1 font-medium dark:bg-neutral-950">
                  {manifest}
                  {edit && (
                    <button type="button" onClick={() => edit.remove(items.filter((i) => i.manifest === manifest), `line ${manifest} from ${title}`)} title="Delete this line" aria-label="Delete this line" className={`ml-2 ${removeButton}`}>
                      ×
                    </button>
                  )}
                </td>
                <td className="whitespace-nowrap border-l border-black/10 px-2 py-1 tabular-nums dark:border-white/10">
                  {ageLabel(items.filter((i) => i.manifest === manifest), asOf)}
                </td>
                {columnGroups.map((g) =>
                  g.sizes.map((s) => {
                    const item = cellByKey.get(`${manifest}::${s.key}`);
                    if (!item) {
                      return (
                        <td
                          key={s.key}
                          className="border-l border-black/10 px-2 py-1 text-center text-black/20 dark:border-white/10 dark:text-white/20"
                        >
                          -
                        </td>
                      );
                    }
                    if (edit) {
                      return (
                        <td key={s.key} className="border-l border-black/10 px-1 py-0.5 text-center dark:border-white/10">
                          <input
                            key={`${item.id}:${item.qty}`}
                            type="number"
                            defaultValue={item.qty}
                            aria-label={`Quantity of ${g.commodity} on ${manifest}`}
                            onKeyDown={blurOnEnter}
                            onBlur={(e) => edit.setQty(item, e.target.value)}
                            className={`${editInput} w-20`}
                          />
                        </td>
                      );
                    }
                    return (
                      <td key={s.key} className="border-l border-black/10 p-0 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => !readOnly && onCycleStatus(item)}
                          title={
                            item.carried_over
                              ? `${statusLabel(item.status)} - carried over from a previous day`
                              : statusLabel(item.status)
                          }
                          className={`h-full w-full px-2 py-1 text-center font-medium transition ${cellClasses(item.status)}`}
                        >
                          {item.qty.toLocaleString()}
                          {item.carried_over && <span className="ml-0.5 align-super text-[9px]">↺</span>}
                        </button>
                      </td>
                    );
                  }),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FlaggedItemsTable({
  asOf,
  items,
  onCycleStatus,
  onNotesSave,
  readOnly,
}: {
  asOf: string;
  items: ColdInventoryItem[];
  onCycleStatus: (item: ColdInventoryItem) => void;
  onNotesSave: (id: string, notes: string) => void;
  readOnly?: boolean;
}) {
  if (items.length === 0) return null;

  return (
    <div className="space-y-2 rounded-lg border border-red-300 bg-red-50/50 p-4 dark:border-red-800 dark:bg-red-950/20">
      <h2 className="text-sm font-bold text-red-700 dark:text-red-400">
        Flagged Items ({items.length})
      </h2>
      <div className="overflow-x-auto rounded border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-1.5">Manifest</th>
              <th className="px-2 py-1.5">Age</th>
              <th className="px-2 py-1.5">Commodity</th>
              <th className="px-2 py-1.5">Size</th>
              <th className="px-2 py-1.5">Qty</th>
              <th className="px-2 py-1.5">Status</th>
              <th className="px-2 py-1.5">Notes</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-black/10 dark:border-white/10">
                <td className="px-2 py-1 font-medium">{item.manifest}</td>
                <td className="whitespace-nowrap px-2 py-1 tabular-nums">{ageLabel([item], asOf)}</td>
                <td className="px-2 py-1">{item.commodity}</td>
                <td className="px-2 py-1">{item.size}</td>
                <td className="px-2 py-1">{item.qty.toLocaleString()}</td>
                <td className="px-1 py-1">
                  <button
                    type="button"
                    onClick={() => !readOnly && onCycleStatus(item)}
                    className={`rounded px-2 py-0.5 text-xs font-semibold ${cellClasses(item.status)}`}
                  >
                    {statusLabel(item.status)}
                  </button>
                  {item.carried_over && (
                    <span
                      className="ml-1 text-xs text-black/40 dark:text-white/40"
                      title="Carried over from a previous day"
                    >
                      ↺ carried over
                    </span>
                  )}
                </td>
                <td className="min-w-[14rem] px-1 py-1">
                  <input
                    defaultValue={item.notes ?? ""}
                    readOnly={readOnly}
                    onBlur={(e) => onNotesSave(item.id, e.target.value)}
                    placeholder="Notes..."
                    className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// What happened with the latest Inventory Report emailed to HOPS by the warehouse.
function EmailedReportBanner({ report }: { report: ColdInventoryImport | null }) {
  const [busy, setBusy] = useState(false);
  if (!report) return null;

  const received = new Date(report.received_at);
  const time = received.toLocaleString("en-US", { timeZone: APP_TIMEZONE, month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  const stale = report.report_date !== null && report.report_date !== todayISO();
  const tone =
    report.status === "applied" && !stale
      ? "border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200"
      : report.status === "error"
        ? "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200"
        : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200";

  async function apply() {
    setBusy(true);
    const result = await applyColdInventoryEmail(report!.id).catch(() => ({ error: "Could not apply that report." }));
    if ("error" in result) {
      alert(result.error);
      setBusy(false);
    } else {
      window.location.reload();
    }
  }

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm ${tone}`}>
      <span>
        <b>Emailed report</b> ({report.file_name ?? "Inventory Report"}), received {time}
        {report.report_date && (
          <>
            {" "}
            - report date <b>{formatDate(report.report_date)}</b>
          </>
        )}
        :{" "}
        {report.status === "applied" && (
          <>
            loaded automatically, {report.items_count} lines.
            {stale && <b> This report is not dated today - check with the warehouse.</b>}
          </>
        )}
        {report.status !== "applied" && (report.note ?? "Not loaded.")}
      </span>
      {report.status === "skipped" && (
        <button onClick={() => void apply()} disabled={busy} className="rounded-md bg-green-600 px-3 py-1 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50">
          {busy ? "Applying..." : "Apply anyway"}
        </button>
      )}
    </div>
  );
}

// Shown while some lines have no age: reads it from the emailed report without touching marks or notes.
function FillAgesButton() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function fill() {
    setBusy(true);
    setMessage("");
    const result = await fillColdInventoryAges().catch(() => ({ error: "Could not fill in the ages." }));
    if ("error" in result) setMessage(result.error);
    else if (result.filled === 0) setMessage("No ages found for these lines in the last emailed report.");
    else return window.location.reload();
    setBusy(false);
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => void fill()} disabled={busy} className="rounded-md border border-green-700 px-3 py-1.5 text-sm font-medium hover:bg-green-700/10 disabled:opacity-60">
        {busy ? "Reading report..." : "Fill in ages"}
      </button>
      <span className="text-xs text-black/60 dark:text-white/60">{message || "Highlights and notes stay as they are."}</span>
    </div>
  );
}

export default function ColdInventoryClient({ initialItems, lastEmail, snapshotDates }: { initialItems: ColdInventoryItem[]; lastEmail: ColdInventoryImport | null; snapshotDates: string[] }) {
  const [liveItems, setItems] = useState(initialItems);
  // Version history: null = today's live list; a date = that day's saved copy (read-only).
  const [viewDate, setViewDate] = useState<string | null>(null);
  const [pastItems, setPastItems] = useState<ColdInventoryItem[]>([]);
  const [loadingDay, setLoadingDay] = useState(false);
  const [savedDays, setSavedDays] = useState(snapshotDates);
  const readOnly = viewDate !== null;
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");
  const items = readOnly ? pastItems : liveItems;
  const [showPaste, setShowPaste] = useState(initialItems.length === 0);
  const [pasteText, setPasteText] = useState("");
  const [previewItems, setPreviewItems] = useState<ParsedColdInventoryItem[] | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  // Set when the report came from an Excel file: what the report says about itself.
  const [reportMeta, setReportMeta] = useState<{ fileName: string; reportDate: string | null } | null>(null);
  const [readingFile, setReadingFile] = useState(false);

  const sections = useMemo(() => {
    const bellPeppers: ColdInventoryItem[] = [];
    const broccoli: ColdInventoryItem[] = [];
    const carrotsCelery: ColdInventoryItem[] = [];
    const lettuce: ColdInventoryItem[] = [];
    const everythingElse: ColdInventoryItem[] = [];
    for (const item of items) {
      if (isBellPepper(item.commodity)) bellPeppers.push(item);
      else if (isBroccoli(item.commodity)) broccoli.push(item);
      else if (isCarrotOrCelery(item.commodity)) carrotsCelery.push(item);
      else if (isLettuce(item.commodity)) lettuce.push(item);
      else everythingElse.push(item);
    }
    return { bellPeppers, broccoli, carrotsCelery, lettuce, everythingElse };
  }, [items]);
  const flaggedItems = useMemo(
    () =>
      items
        .filter((i) => i.status === "issue" || i.status === "dump")
        .sort((a, b) => a.manifest_order - b.manifest_order || a.column_order - b.column_order),
    [items],
  );

  function handlePreview() {
    const result = parseColdInventoryPaste(pasteText);
    if (result.error) {
      setParseError(result.error);
      setPreviewItems(null);
      return;
    }
    setParseError(null);
    setPreviewItems(result.items);
  }

  async function handleConfirmImport() {
    if (!previewItems) return;
    setImporting(true);
    try {
      const day = reportMeta?.reportDate ?? todayISO();
      const result = await importColdInventory(previewItems, day);
      setItems(result);
      setViewDate(null);
      setSavedDays((d) => (d.includes(day) ? d : [day, ...d].sort().reverse()));
      setPreviewItems(null);
      setReportMeta(null);
      setPasteText("");
      setShowPaste(false);
    } finally {
      setImporting(false);
    }
  }

  // The Excel file straight from the cold storage - same report, no copy and paste.
  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setReadingFile(true);
    setParseError(null);
    setPreviewItems(null);
    setReportMeta(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await readColdInventoryXlsx(form);
      if ("error" in result) {
        setParseError(result.error);
        return;
      }
      setPreviewItems(result.items);
      setReportMeta({ fileName: result.fileName, reportDate: result.reportDate });
    } catch {
      setParseError("Couldn't read that file - try again.");
    } finally {
      setReadingFile(false);
    }
  }

  function handleCancelPreview() {
    setPreviewItems(null);
    setReportMeta(null);
    setParseError(null);
  }

  // Newest saved day is the live list; earlier ones are history. Today's live list counts as the newest day.
  const liveDay = savedDays[0] ?? todayISO();
  const daysAsc = useMemo(() => [...new Set([...savedDays, liveDay])].sort(), [savedDays, liveDay]);
  const currentDay = viewDate ?? liveDay;
  const dayIdx = daysAsc.indexOf(currentDay);

  async function goToDay(day: string) {
    if (day === liveDay) {
      setViewDate(null);
      return;
    }
    setLoadingDay(true);
    const rows = await loadColdSnapshot(day).catch(() => null);
    setLoadingDay(false);
    if (!rows) return;
    setPastItems(rows);
    setViewDate(day);
  }

  function handleCycleStatus(item: ColdInventoryItem) {
    const status = nextStatus(item.status);
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, status, carried_over: false } : i)));
    updateColdInventoryStatus(item.id, status).catch(() => {});
  }

  function handleNotesSave(id: string, notes: string) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, notes } : i)));
    updateColdInventoryNotes(id, notes).catch(() => {});
  }

  async function saveEdit(work: () => ReturnType<typeof setColdQty>) {
    setEditError("");
    const result = await work().catch(() => ({ error: "Could not save that change." }));
    if ("error" in result) setEditError(result.error);
    else setItems(result.items);
  }

  const edit: EditHandlers | undefined =
    editing && !readOnly
      ? {
          // A cleared (or zero) quantity takes that line off.
          setQty: (item, value) => {
            const qty = value.trim() === "" ? 0 : Number(value);
            if (qty === item.qty) return;
            void saveEdit(() => (qty === 0 ? deleteColdItems([item.id]) : setColdQty(item.id, qty)));
          },
          remove: (rows, what) => {
            if (window.confirm(`Delete ${what}?`)) void saveEdit(() => deleteColdItems(rows.map((r) => r.id)));
          },
          rename: (from, to) => void saveEdit(() => renameColdCommodity(from, to)),
        }
      : undefined;

  return (
    <div className="relative left-1/2 right-1/2 -mx-[50vw] w-screen lg:mx-[calc(7.5rem-50vw)] lg:w-[calc(100vw-15rem)] px-2 sm:px-4">
      <div className="mx-auto max-w-[110rem] space-y-6">
        <UpdateStatusButton pageKey="cold-inventory" />
        <EmailedReportBanner report={lastEmail} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Cold Inventory</h1>
          <button
            onClick={() => setShowPaste((s) => !s)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            {showPaste ? "Hide upload box" : "Upload inventory"}
          </button>
        </div>

        {showPaste && (
          <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-block cursor-pointer rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
                {readingFile ? "Reading file..." : "Upload Excel report (.xlsx)"}
                <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={handleFile} disabled={readingFile} className="hidden" />
              </label>
              <span className="text-xs text-black/50 dark:text-white/50">Choose the cold storage Inventory Report as it comes - or paste it below instead.</span>
            </div>
            <p className="text-sm text-black/60 dark:text-white/60">
              Upload the Excel report, or copy the full pivot report from Excel (both header rows, every manifest) and paste below.
              This replaces the entire current inventory - anything not in the new paste is removed.
              Good/unmarked items always reset for a fresh review. Issue/Dump items that reappear
              unchanged keep their status and notes, marked with a ↺ so you know they carried over
              from a prior day.
            </p>
            <textarea
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                setPreviewItems(null);
                setParseError(null);
              }}
              rows={6}
              placeholder="Paste tab-separated rows from Excel here..."
              className="w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 font-mono text-xs text-black"
            />
            {parseError && <p className="text-sm text-red-600">{parseError}</p>}

            {!previewItems && (
              <button
                onClick={handlePreview}
                disabled={pasteText.trim() === ""}
                className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
              >
                Preview
              </button>
            )}

            {previewItems && (
              <div className="space-y-2">
                {reportMeta && (
                  <div className={`rounded-lg border-2 px-3 py-2 ${reportMeta.reportDate && reportMeta.reportDate !== todayISO() ? "border-red-500 bg-red-50 text-black" : "border-yellow-400 bg-yellow-100 text-black"}`}>
                    <p className="text-xs font-bold uppercase tracking-wide text-black/60">Report date - when this report was generated</p>
                    <p className="text-lg font-extrabold">{reportMeta.reportDate ? formatDate(reportMeta.reportDate) : "Not found in this file"}</p>
                    <p className="text-xs text-black/60">{reportMeta.fileName}</p>
                    {reportMeta.reportDate && reportMeta.reportDate !== todayISO() && (
                      <p className="mt-1 text-sm font-semibold text-red-700">⚠ This report is not dated today - make sure it is the latest one before importing.</p>
                    )}
                  </div>
                )}
                <p className="text-sm font-medium">
                  Found {previewItems.length} line item{previewItems.length === 1 ? "" : "s"}:
                </p>
                <div className="max-h-64 overflow-auto rounded border border-black/10 dark:border-white/10">
                  <table className="w-full text-xs">
                    <thead className="bg-black/5 text-left dark:bg-white/5">
                      <tr>
                        <th className="px-2 py-1">Manifest</th>
                        <th className="px-2 py-1">Commodity</th>
                        <th className="px-2 py-1">Size</th>
                        <th className="px-2 py-1">Qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previewItems.map((r, i) => (
                        <tr key={i} className="border-t border-black/10 dark:border-white/10">
                          <td className="px-2 py-1">{r.manifest}</td>
                          <td className="px-2 py-1">{r.commodity}</td>
                          <td className="px-2 py-1">{r.size}</td>
                          <td className="px-2 py-1">{r.qty.toLocaleString()}</td>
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
                    {importing ? "Importing..." : `Confirm Import (replaces current inventory)`}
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

        {!readOnly && items.some((i) => !i.received_date) && <FillAgesButton />}

        {daysAsc.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={dayIdx <= 0 || loadingDay}
              onClick={() => void goToDay(daysAsc[dayIdx - 1])}
              className="rounded-md border border-black/20 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-white/20"
            >
              ← Prev Day
            </button>
            <select
              value={currentDay}
              onChange={(e) => void goToDay(e.target.value)}
              className="rounded-md border border-black/20 bg-transparent px-2 py-1.5 text-sm font-medium dark:border-white/20"
            >
              {[...daysAsc].reverse().map((d) => (
                <option key={d} value={d} className="text-black">
                  {formatDate(d)}
                  {d === liveDay ? " (current)" : ""}
                </option>
              ))}
            </select>
            <button
              disabled={dayIdx >= daysAsc.length - 1 || loadingDay}
              onClick={() => void goToDay(daysAsc[dayIdx + 1])}
              className="rounded-md border border-black/20 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-white/20"
            >
              Next Day →
            </button>
            {readOnly && (
              <>
                <button onClick={() => setViewDate(null)} className="text-sm font-medium text-green-600 hover:underline">
                  Back to current
                </button>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Viewing a saved day - read only</span>
              </>
            )}
            {loadingDay && <span className="text-xs text-black/40">loading…</span>}
          </div>
        )}

        {!readOnly && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setEditing((e) => !e)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${editing ? "bg-green-600 text-white hover:bg-green-700" : "border border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}>
              {editing ? "Done editing" : "Edit lines"}
            </button>
            {editing && <span className="text-xs text-black/60 dark:text-white/60">Change a column name or quantity and press Enter. × deletes. Giving a column the same name as another adds them together.</span>}
            {editError && <span className="text-sm text-red-600">{editError}</span>}
          </div>
        )}

        <FlaggedItemsTable asOf={viewDate ?? todayISO()} items={flaggedItems} onCycleStatus={handleCycleStatus} onNotesSave={handleNotesSave} readOnly={readOnly} />

        {items.length === 0 ? (
          <p className="text-sm text-black/40 dark:text-white/40">
            No inventory yet - paste in the cold storage report from Excel above.
          </p>
        ) : (
          <div className="space-y-8">
            <InventorySection asOf={viewDate ?? todayISO()} title="Bell Peppers" items={sections.bellPeppers} onCycleStatus={handleCycleStatus} readOnly={readOnly} edit={edit} />
            <InventorySection asOf={viewDate ?? todayISO()} title="Broccoli" items={sections.broccoli} onCycleStatus={handleCycleStatus} readOnly={readOnly} edit={edit} />
            <InventorySection
              asOf={viewDate ?? todayISO()}
              title="Carrots and Celery"
              items={sections.carrotsCelery}
              onCycleStatus={handleCycleStatus}
              readOnly={readOnly}
              edit={edit}
            />
            <InventorySection asOf={viewDate ?? todayISO()} title="Lettuce" items={sections.lettuce} onCycleStatus={handleCycleStatus} readOnly={readOnly} edit={edit} />
            <InventorySection
              asOf={viewDate ?? todayISO()}
              title="Everything Else"
              items={sections.everythingElse}
              onCycleStatus={handleCycleStatus}
              readOnly={readOnly}
              edit={edit}
            />
          </div>
        )}
      </div>
    </div>
  );
}
