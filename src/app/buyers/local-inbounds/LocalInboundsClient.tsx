"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import UpdateStatusButton from "@/components/UpdateStatusButton";
import { formatDate } from "@/lib/dates";
import { copyOrDownloadPng, renderPriceSheetPng, type CanvasBlock, type MonoRow } from "@/lib/fobPricing";
import type { LocalInbound } from "@/lib/types";
import { addLocalInboundRow, deleteLocalInboundRow, updateLocalInboundRow } from "./actions";

const LOCAL_INBOUND_HEADERS = ["PO", "PU", "Vendor", "Loading Warehouse", "ETA", "Notes"];

function localInboundRowValues(r: LocalInbound): string[] {
  return [r.po ?? "", r.pu_info ?? "", r.vendor ?? "", r.loading_warehouse ?? "", r.eta ?? "", r.notes ?? ""];
}

function toCanvasRows(items: LocalInbound[]): MonoRow[] {
  if (items.length === 0) return [{ cells: ["Nothing here yet.", "", "", "", "", ""] }];
  return items.map((item) => ({ cells: localInboundRowValues(item) }));
}

type Status = LocalInbound["status"];

const TABS: { value: Status; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "loading_direct", label: "Loading Direct" },
  { value: "arrived", label: "Arrived" },
];

const MOVES: Record<Status, { label: string; status: Status }[]> = {
  pending: [
    { label: "→ Loading Direct", status: "loading_direct" },
    { label: "Mark Arrived", status: "arrived" },
  ],
  loading_direct: [
    { label: "→ Pending", status: "pending" },
    { label: "Mark Arrived", status: "arrived" },
  ],
  arrived: [{ label: "← Back to Pending", status: "pending" }],
};

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const fieldLabel = "block space-y-0.5 text-[11px] font-medium text-black/55 dark:text-white/55";

const PILL = {
  ok: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  quiet: "bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60",
};

const quiet = "text-black/45 dark:text-white/45";

// One inbound as a single line (like the Logistics list). Clicking it opens every field and button underneath.
function InboundRow({
  item,
  open,
  onToggle,
  onFieldSave,
  onChangeStatus,
  onDelete,
}: {
  item: LocalInbound;
  open: boolean;
  onToggle: () => void;
  onFieldSave: (id: string, patch: Partial<LocalInbound>) => void;
  onChangeStatus: (id: string, status: Status) => void;
  onDelete: (id: string) => void;
}) {
  const arrived = item.status === "arrived";
  const bar = item.quality_checked ? "bg-green-500" : arrived ? "bg-black/15 dark:bg-white/20" : "bg-amber-400";

  const edit = (key: "po" | "pu_info" | "vendor" | "loading_warehouse" | "eta" | "notes", label: string, extra = "") => (
    <label className={`${fieldLabel} ${extra}`}>
      {label}
      <input defaultValue={item[key] ?? ""} onBlur={(e) => e.target.value !== (item[key] ?? "") && onFieldSave(item.id, { [key]: e.target.value })} className={field} />
    </label>
  );

  const chevron = (
    <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 shrink-0 text-black/40 transition-transform dark:text-white/40 ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
  const qc = (
    <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight ${item.quality_checked ? PILL.ok : arrived ? PILL.quiet : PILL.warn}`}>
      {item.quality_checked ? "QC done" : arrived ? "No QC" : "QC pending"}
    </span>
  );

  return (
    <div className={`border-b border-black/10 dark:border-white/10 ${arrived && !open ? "opacity-70" : ""}`}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={`cursor-pointer py-2 pr-2 hover:bg-black/[0.03] dark:hover:bg-white/5 ${open ? "bg-black/[0.03] dark:bg-white/5" : ""}`}
      >
        {/* Wide: every column on one line */}
        <div className="hidden items-center gap-x-3 @3xl:grid @3xl:grid-cols-[3px_.9fr_1.2fr_1.3fr_.8fr_1.6fr_5.5rem_14px]">
          <span className={`self-stretch rounded-sm ${bar}`} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{item.po?.trim() || <span className={quiet}>(no PO)</span>}</p>
            <p className="truncate text-[11px] text-black/55 dark:text-white/55">{item.pu_info?.trim() ? `PU ${item.pu_info}` : "no PU info"}</p>
          </div>
          <p className="truncate text-xs">{item.vendor?.trim() || <span className={quiet}>No vendor</span>}</p>
          <p className="truncate text-xs">{item.loading_warehouse?.trim() || <span className={quiet}>No warehouse</span>}</p>
          <p className="truncate text-xs">{item.eta?.trim() ? `ETA ${item.eta}` : <span className={quiet}>No ETA</span>}</p>
          <p className="truncate text-xs text-black/70 dark:text-white/70">{item.notes}</p>
          <span className="justify-self-end">{qc}</span>
          {chevron}
        </div>

        {/* Narrow: the same facts over three short lines */}
        <div className="flex items-stretch gap-2 @3xl:hidden">
          <span className={`w-[3px] shrink-0 rounded-sm ${bar}`} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="truncate text-sm font-medium">
                {item.po?.trim() || <span className={quiet}>(no PO)</span>} <span className="text-[11px] font-normal text-black/55 dark:text-white/55">{item.pu_info ? `PU ${item.pu_info}` : ""}</span>
              </p>
              {qc}
            </div>
            <p className="truncate text-xs text-black/70 dark:text-white/70">
              {[item.vendor?.trim(), item.loading_warehouse?.trim()].filter(Boolean).join(" · ") || "No vendor or warehouse"}
            </p>
            <p className="truncate text-xs">
              {item.eta?.trim() ? `ETA ${item.eta}` : <span className={quiet}>No ETA</span>}
              {item.notes ? <span className="text-black/60 dark:text-white/60"> · {item.notes}</span> : null}
            </p>
          </div>
          {chevron}
        </div>
      </div>

      {open && (
        <div className="space-y-3 pb-3 pl-3 pt-2">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {edit("po", "PO")}
            {edit("pu_info", "PU")}
            {edit("vendor", "Vendor")}
            {edit("loading_warehouse", "Loading warehouse")}
            {edit("eta", "ETA")}
            {edit("notes", "Notes")}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-sm font-medium">
              <input type="checkbox" checked={item.quality_checked} onChange={(e) => onFieldSave(item.id, { quality_checked: e.target.checked })} className="h-4 w-4 accent-green-600" />
              Quality inspected
            </label>
            <span className="flex-1" />
            {MOVES[item.status].map((a) => (
              <button
                key={a.status}
                onClick={() => onChangeStatus(item.id, a.status)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  a.status === "arrived" ? "bg-green-600 text-white hover:bg-green-700" : "border border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                }`}
              >
                {a.label}
              </button>
            ))}
            <button onClick={() => onDelete(item.id)} className="text-xs font-medium text-red-600 hover:underline">
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function LocalInboundsClient({ initialItems, entryDate }: { initialItems: LocalInbound[]; entryDate: string }) {
  const confirm = useConfirm();
  const [items, setItems] = useState(initialItems);
  const [tab, setTab] = useState<Status>("pending");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const pending = items.filter((i) => i.status === "pending");
  const loadingDirect = items.filter((i) => i.status === "loading_direct");
  const arrived = items.filter((i) => i.status === "arrived");

  const q = search.trim().toLowerCase();
  const hits = (i: LocalInbound) => !q || localInboundRowValues(i).some((v) => v.toLowerCase().includes(q));
  const countOf = (s: Status) => items.filter((i) => i.status === s && hits(i)).length;
  const tabItems = items.filter((i) => i.status === tab && hits(i));
  const otherHits = TABS.filter((t) => t.value !== tab && countOf(t.value) > 0);

  async function handleCopyImage() {
    try {
      const blocks: CanvasBlock[] = [
        { title: "Pending", headerColor: "#8DC63F", columnHeaders: LOCAL_INBOUND_HEADERS, rows: toCanvasRows(pending) },
        {
          title: "Loading Direct",
          headerColor: "#64B5F6",
          columnHeaders: LOCAL_INBOUND_HEADERS,
          rows: toCanvasRows(loadingDirect),
        },
        { title: "Arrived", headerColor: "#BDBDBD", columnHeaders: LOCAL_INBOUND_HEADERS, rows: toCanvasRows(arrived) },
      ];
      const blob = await renderPriceSheetPng({
        title: `Local Inbounds - ${formatDate(entryDate)}`,
        message: `Total: ${items.length}   Pending: ${pending.length}   Loading Direct: ${loadingDirect.length}   Arrived: ${arrived.length}`,
        blocks,
        direction: "column",
      });
      const result = await copyOrDownloadPng(blob, `local-inbounds-${entryDate}.png`);
      setImageStatus(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  function handleFieldSave(id: string, patch: Partial<LocalInbound>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    updateLocalInboundRow(id, patch).catch(() => {});
  }

  function handleChangeStatus(id: string, status: Status) {
    handleFieldSave(id, { status });
    setOpenId(null);
  }

  async function handleAddRow() {
    // New inbounds start Pending (or Loading Direct when that tab is open).
    const status: Status = tab === "loading_direct" ? "loading_direct" : "pending";
    setAdding(true);
    try {
      const nextPosition = items.length > 0 ? Math.max(...items.map((i) => i.position)) + 1 : 1;
      const row = (await addLocalInboundRow(entryDate, nextPosition, status)) as LocalInbound;
      setItems((prev) => [...prev, row]);
      setSearch("");
      setTab(status);
      setOpenId(row.id);
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(id: string) {
    if (!(await confirm("Delete this row?"))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    await deleteLocalInboundRow(id).catch(() => {});
  }

  return (
    <div className="relative left-1/2 right-1/2 -mx-[50vw] w-screen lg:mx-[calc(7.5rem-50vw)] lg:w-[calc(100vw-15rem)] px-4 sm:px-8">
      <div className="space-y-5">
        <UpdateStatusButton pageKey="local-inbounds" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Local Inbounds</h1>
          <button onClick={handleCopyImage} className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800">
            {imageStatus ?? "Copy as Image"}
          </button>
        </div>

        <div className="@container space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO, vendor, warehouse, notes..."
              aria-label="Search inbounds"
              className="w-64 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/40"
            />
            {q && (
              <button onClick={() => setSearch("")} className="text-xs font-medium text-black/50 hover:underline dark:text-white/50">
                Clear filters
              </button>
            )}
            <span className="flex-1" />
            <button
              onClick={handleAddRow}
              disabled={adding}
              className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
            >
              {adding ? "Adding..." : "+ Add Inbound"}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 border-b-2 border-green-600 pb-2">
            {TABS.map((t) => (
              <button
                key={t.value}
                onClick={() => {
                  setTab(t.value);
                  setOpenId(null);
                }}
                aria-pressed={tab === t.value}
                className={`rounded-md border px-3 py-1.5 text-sm font-medium ${
                  tab === t.value ? "border-green-600 bg-green-600 text-white" : "border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                }`}
              >
                {t.label} <span className={tab === t.value ? "opacity-80" : "text-black/45 dark:text-white/45"}>{countOf(t.value)}</span>
              </button>
            ))}
          </div>

          {tabItems.length === 0 ? (
            <div className="py-6 text-sm text-black/50 dark:text-white/50">
              <p>{q ? "No inbounds here match the search." : "No inbounds here."}</p>
              {otherHits.length > 0 && (
                <p className="mt-1">
                  Matches in:{" "}
                  {otherHits.map((t, i) => (
                    <span key={t.value}>
                      {i > 0 && ", "}
                      <button onClick={() => setTab(t.value)} className="font-medium text-green-700 hover:underline dark:text-green-400">
                        {t.label} ({countOf(t.value)})
                      </button>
                    </span>
                  ))}
                </p>
              )}
            </div>
          ) : (
            <div className="border-t border-black/10 dark:border-white/10">
              {tabItems.map((item) => (
                <InboundRow
                  key={item.id}
                  item={item}
                  open={openId === item.id}
                  onToggle={() => setOpenId(openId === item.id ? null : item.id)}
                  onFieldSave={handleFieldSave}
                  onChangeStatus={handleChangeStatus}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          )}

          <p className="text-[11px] text-black/50 dark:text-white/50">
            Click a line to edit it, check it off for quality, or move it to Loading Direct / Arrived. A green bar on the left means quality is done; amber means it is still waiting on QC.
          </p>
        </div>
      </div>
    </div>
  );
}
