"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { QC_RESULTS, QC_RESULT_SCORE, type QcInspection } from "@/lib/types";
import GroupPanel from "./GroupPanel";
import InspectionPanel from "./InspectionPanel";

// The QC Inspection History as a split view: a short list on the left (day by day, one line per lot, the result as a
// colored dot) and the selected inspection on the right, with every field editable and the report underneath.

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const lab = "block space-y-0.5 text-[11px] font-medium text-black/50 dark:text-white/50";

const PILL: Record<string, string> = {
  Pass: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  "Slight caution": "border border-amber-400 text-amber-700 dark:text-amber-300",
  Caution: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  Urgent: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  Fail: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
};
const DOT: Record<string, string> = { Pass: "bg-green-500", "Slight caution": "bg-amber-300", Caution: "bg-amber-500", Urgent: "bg-red-400", Fail: "bg-red-600" };
const NONE_PILL = "bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60";

interface Entry {
  key: string;
  items: QcInspection[];
  date: string | null;
}

const norm = (s: string | null) => (s ?? "").replace(/\s+/g, "").toUpperCase();
const keyOf = (i: QcInspection) => (norm(i.po) || norm(i.lot) ? `${i.entry_date ?? ""}|${norm(i.po)}|${norm(i.lot)}` : null);

function worstResult(items: QcInspection[]): string | null {
  const rs = items.map((i) => (i.result ?? "").trim()).filter(Boolean);
  if (rs.length === 0) return null;
  return rs.reduce((a, b) => ((QC_RESULT_SCORE[b] ?? 100) < (QC_RESULT_SCORE[a] ?? 100) ? b : a));
}
const resultText = (items: QcInspection[]) => [...new Set(items.map((i) => (i.result ?? "").trim()).filter(Boolean))].join(" / ");
const isAttention = (e: Entry) => {
  const w = worstResult(e.items);
  return !!w && w !== "Pass";
};
const isWaiting = (e: Entry) => e.items.every((i) => !(i.result ?? "").trim());

function dayLabel(date: string | null): string {
  if (!date) return "No date";
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" });
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function monthLabel(key: string): string {
  const month = Number(key.slice(5, 7));
  return key.length === 7 && month >= 1 && month <= 12 ? `${MONTH_NAMES[month - 1]} ${key.slice(0, 4)}` : "No date";
}

export default function QcSplitView({
  items,
  selected,
  onSelect,
  openMonths,
  onToggleMonth,
  filtering,
  onSave,
  onDelete,
  onMailed,
}: {
  items: QcInspection[];
  selected: string | null;
  onSelect: (key: string) => void;
  openMonths: Set<string>;
  onToggleMonth: (key: string) => void;
  filtering: boolean;
  onSave: (id: string, patch: Partial<QcInspection>) => void;
  onDelete: (id: string) => void;
  onMailed: (itemIds: string[]) => void;
}) {
  const [chip, setChip] = useState<"all" | "attn" | "wait">("all");
  const listRef = useRef<HTMLDivElement>(null);

  // Same PO / lot on the same day = one line (several commodities received together).
  const entries = useMemo(() => {
    const members = new Map<string, QcInspection[]>();
    for (const i of items) {
      const k = keyOf(i);
      if (k) members.set(k, [...(members.get(k) ?? []), i]);
    }
    const out: Entry[] = [];
    const done = new Set<string>();
    for (const i of items) {
      const k = keyOf(i);
      const group = k ? members.get(k) : undefined;
      if (k && group && group.length > 1) {
        if (done.has(k)) continue;
        done.add(k);
        out.push({ key: k, items: group, date: i.entry_date });
      } else out.push({ key: i.id, items: [i], date: i.entry_date });
    }
    return out;
  }, [items]);

  const shown = useMemo(() => entries.filter((e) => (chip === "all" ? true : chip === "attn" ? isAttention(e) : isWaiting(e))), [entries, chip]);
  const counts = useMemo(() => ({ attn: entries.filter(isAttention).length, wait: entries.filter(isWaiting).length }), [entries]);

  // What the list actually shows (a folded month hides its lines) - the arrow keys move through these.
  const visible = useMemo(() => shown.filter((e) => filtering || chip !== "all" || openMonths.has((e.date ?? "").slice(0, 7))), [shown, filtering, chip, openMonths]);
  const current = shown.find((e) => e.key === selected) ?? visible[0] ?? shown[0] ?? null;

  function onKey(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
    const idx = visible.findIndex((x) => x.key === current?.key);
    const next = visible[idx + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) {
      e.preventDefault();
      onSelect(next.key);
    }
  }
  useEffect(() => {
    listRef.current?.querySelector('[data-sel="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current?.key]);

  // The list: month band -> day heading -> lines.
  const rows: React.ReactNode[] = [];
  let lastMonth: string | null = null;
  let lastDay: string | null | undefined;
  const monthCount = new Map<string, number>();
  for (const e of shown) monthCount.set((e.date ?? "").slice(0, 7), (monthCount.get((e.date ?? "").slice(0, 7)) ?? 0) + 1);
  for (const e of shown) {
    const month = (e.date ?? "").slice(0, 7);
    const open = filtering || chip !== "all" || openMonths.has(month);
    if (month !== lastMonth) {
      lastMonth = month;
      lastDay = undefined;
      rows.push(
        <button key={`m-${month}`} onClick={() => onToggleMonth(month)} className="sticky top-0 z-10 flex w-full items-center gap-2 bg-green-700 px-3 py-1.5 text-left text-xs font-bold text-white hover:bg-green-800">
          <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
          {monthLabel(month)}
          <span className="font-normal opacity-80">{monthCount.get(month)} lots</span>
        </button>,
      );
    }
    if (!open) continue;
    if (e.date !== lastDay) {
      lastDay = e.date;
      rows.push(
        <div key={`d-${month}-${e.date}`} className="bg-black/[0.04] px-3 py-1 text-[11px] font-semibold text-black/55 dark:bg-white/[0.06] dark:text-white/55">
          {dayLabel(e.date)}
        </div>,
      );
    }
    const worst = worstResult(e.items);
    const first = e.items[0];
    const multi = e.items.length > 1;
    const title = multi ? e.items.map((i) => (i.product ?? "").trim()).filter(Boolean).join(", ") || "(no product)" : (first.product ?? "").trim() || "(no product)";
    const sub = [first.lot?.trim(), first.po?.trim() ? `PO ${first.po.trim()}` : "", resultText(e.items) || "Waiting"].filter(Boolean).join(" · ");
    const sel = e.key === current?.key;
    rows.push(
      <div
        key={e.key}
        data-sel={sel}
        role="button"
        tabIndex={0}
        onClick={() => onSelect(e.key)}
        onKeyDown={(ev) => {
          if (ev.target === ev.currentTarget && (ev.key === "Enter" || ev.key === " ")) {
            ev.preventDefault();
            onSelect(e.key);
          }
        }}
        className={`grid w-full cursor-pointer grid-cols-[10px_1fr_auto] items-center gap-2.5 border-b border-black/10 px-3 py-2 text-left dark:border-white/10 ${sel ? "bg-blue-50 dark:bg-blue-950/30" : "hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"}`}
      >
        <span className={`h-2 w-2 rounded-full ${worst ? DOT[worst] ?? "bg-black/20" : "bg-black/20 dark:bg-white/25"}`} />
        <span className="min-w-0">
          <span className="block break-words text-[13px] font-medium leading-snug">
            {title}
            {multi && <span className="ml-1.5 rounded-full bg-black/10 px-1.5 align-middle text-[10px] font-medium dark:bg-white/15">{e.items.length}</span>}
          </span>
          <span className="block break-words text-[11px] text-black/50 dark:text-white/50">{sub}</span>
        </span>
        <span className="flex gap-3" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
          <RowCheck label="Chat" items={e.items} field="chat" onSave={onSave} />
          <RowCheck label="Report" items={e.items} field="report" onSave={onSave} />
        </span>
      </div>,
    );
  }

  return (
    <div className="grid overflow-hidden rounded-xl border border-black/10 bg-white text-black lg:grid-cols-[480px_minmax(0,1fr)] dark:border-white/10 dark:bg-transparent dark:text-white" onKeyDown={onKey}>
      <div className="border-b border-black/10 lg:border-b-0 lg:border-r dark:border-white/10">
        <div className="flex gap-1 border-b border-black/10 px-3 py-2 text-xs dark:border-white/10">
          {(
            [
              ["all", "All"],
              ["attn", `Needs attention${counts.attn ? ` (${counts.attn})` : ""}`],
              ["wait", `Waiting${counts.wait ? ` (${counts.wait})` : ""}`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} onClick={() => setChip(k)} className={`rounded-full border px-2.5 py-0.5 font-medium ${chip === k ? "border-black bg-black text-white dark:border-white dark:bg-white dark:text-black" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}>
              {label}
            </button>
          ))}
        </div>
        <div ref={listRef} className="max-h-[calc(100vh-15rem)] min-h-[20rem] overflow-y-auto">
          {rows.length === 0 ? <p className="px-3 py-6 text-center text-sm text-black/40 dark:text-white/40">{filtering || chip !== "all" ? "Nothing matches the current search/filter." : 'No inspections yet - click "+ Add Row" above to log one.'}</p> : rows}
        </div>
      </div>

      <div className="min-w-0 p-4 lg:max-h-[calc(100vh-13rem)] lg:overflow-y-auto">
        {current ? (
          <Detail key={current.key} entry={current} onSave={onSave} onDelete={onDelete} onMailed={onMailed} />
        ) : (
          <p className="py-10 text-center text-sm text-black/40 dark:text-white/40">Pick an inspection on the left.</p>
        )}
      </div>
    </div>
  );
}

// Chat / Report tick on a list line: for a lot with several commodities it ticks (or unticks) them all, with a dash when only some are.
function RowCheck({ label, items, field: f, onSave }: { label: string; items: QcInspection[]; field: "chat" | "report"; onSave: (id: string, patch: Partial<QcInspection>) => void }) {
  const ticked = items.filter((i) => i[f]).length;
  const all = ticked === items.length;
  return (
    <label className="flex cursor-pointer flex-col items-center gap-0.5 text-[10px] text-black/50 dark:text-white/50" title={items.length > 1 ? `${label} - every commodity on this lot` : label}>
      {label}
      <input
        type="checkbox"
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = ticked > 0 && !all;
        }}
        onChange={(e) => {
          for (const i of items) if (i[f] !== e.target.checked) onSave(i.id, { [f]: e.target.checked });
        }}
      />
    </label>
  );
}

function ResultPill({ result }: { result: string | null }) {
  const r = (result ?? "").trim();
  return <span className={`whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-medium ${r ? PILL[r] ?? NONE_PILL : NONE_PILL}`}>{r || "Waiting"}</span>;
}

function Detail({ entry, onSave, onDelete, onMailed }: { entry: Entry; onSave: (id: string, patch: Partial<QcInspection>) => void; onDelete: (id: string) => void; onMailed: (itemIds: string[]) => void }) {
  const first = entry.items[0];
  const multi = entry.items.length > 1;
  const mailedCount = entry.items.filter((i) => i.mail).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-tight">{multi ? `${entry.items.length} commodities` : (first.product ?? "").trim() || "(no product)"}</h2>
          <p className="mt-0.5 text-xs text-black/60 dark:text-white/60">
            {[first.entry_date, first.lot ? `Lot ${first.lot}` : "", first.po ? `PO ${first.po}` : "", first.qc ? `Inspected by ${first.qc}` : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {mailedCount > 0 && <span className="text-xs font-medium text-green-700 dark:text-green-400">{multi ? `${mailedCount}/${entry.items.length} emailed` : "Emailed"}</span>}
          {multi ? <ResultPill result={worstResult(entry.items)} /> : <ResultPill result={first.result} />}
        </div>
      </div>

      {multi && (
        <div className="flex flex-wrap items-center gap-4 rounded-lg bg-black/[0.04] px-3 py-2 text-xs dark:bg-white/[0.06]">
          <span className="font-medium">Whole lot:</span>
          <AllCheck label="Chat" items={entry.items} field="chat" onSave={onSave} />
          <AllCheck label="Report" items={entry.items} field="report" onSave={onSave} />
        </div>
      )}

      {entry.items.map((item) => (
        <ItemEditor key={item.id} item={item} compact={multi} onSave={onSave} onDelete={onDelete} onMailed={onMailed} />
      ))}

      {multi && entry.items.some((i) => i.lot_inspection_id) && (
        <div className="rounded-lg border border-black/10 dark:border-white/10">
          <GroupPanel
            items={entry.items}
            onEmailed={(ids) => onMailed(entry.items.filter((i) => i.lot_inspection_id && ids.includes(i.lot_inspection_id)).map((i) => i.id))}
          />
        </div>
      )}
    </div>
  );
}

function AllCheck({ label, items, field: f, onSave }: { label: string; items: QcInspection[]; field: "chat" | "report"; onSave: (id: string, patch: Partial<QcInspection>) => void }) {
  const ticked = items.filter((i) => i[f]).length;
  const all = ticked === items.length;
  return (
    <label className="flex items-center gap-1.5">
      <input
        type="checkbox"
        checked={all}
        ref={(el) => {
          if (el) el.indeterminate = ticked > 0 && !all;
        }}
        onChange={(e) => {
          for (const i of items) if (i[f] !== e.target.checked) onSave(i.id, { [f]: e.target.checked });
        }}
      />
      {label}
    </label>
  );
}

function ItemEditor({ item, compact, onSave, onDelete, onMailed }: { item: QcInspection; compact: boolean; onSave: (id: string, patch: Partial<QcInspection>) => void; onDelete: (id: string) => void; onMailed: (itemIds: string[]) => void }) {
  const [showReport, setShowReport] = useState(!compact && !!item.lot_inspection_id);
  const text = (key: "entry_date" | "po" | "lot" | "product" | "qc" | "status" | "notes") => ({
    defaultValue: item[key] ?? "",
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const v = e.target.value;
      if (key === "entry_date") onSave(item.id, { entry_date: v || null });
      else if (v !== (item[key] ?? "")) onSave(item.id, { [key]: v });
    },
  });
  return (
    <div className={`space-y-3 ${compact ? "rounded-lg border border-black/10 p-3 dark:border-white/10" : ""}`}>
      <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
        <label className={lab}>
          Product
          <input className={field} {...text("product")} />
        </label>
        <label className={lab}>
          Result
          <select value={item.result ?? ""} onChange={(e) => onSave(item.id, { result: e.target.value || null })} className={field}>
            <option value="">-</option>
            {QC_RESULTS.map((r) => (
              <option key={r.label} value={r.label}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!compact && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <label className={lab}>
            Date
            <input type="date" className={field} {...text("entry_date")} />
          </label>
          <label className={lab}>
            PO
            <input className={field} {...text("po")} />
          </label>
          <label className={lab}>
            Lot
            <input className={field} {...text("lot")} />
          </label>
          <label className={lab}>
            QC
            <input className={field} {...text("qc")} />
          </label>
          <label className={lab}>
            Status
            <input className={field} {...text("status")} />
          </label>
        </div>
      )}
      {compact && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className={lab}>
            QC
            <input className={field} {...text("qc")} />
          </label>
          <label className={`${lab} sm:col-span-2`}>
            Status
            <input className={field} {...text("status")} />
          </label>
        </div>
      )}
      <label className={lab}>
        Notes
        <textarea rows={3} className={`${field} leading-snug`} {...text("notes")} />
      </label>
      <div className="flex flex-wrap items-center gap-4 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={item.chat} onChange={(e) => onSave(item.id, { chat: e.target.checked })} />
          Chat
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={item.report} onChange={(e) => onSave(item.id, { report: e.target.checked })} />
          Report
        </label>
        {item.lot_inspection_id && (
          <button onClick={() => setShowReport((v) => !v)} className="font-medium text-green-700 hover:underline dark:text-green-400">
            {showReport ? "Hide report and photos" : "Report and photos"}
          </button>
        )}
        <button onClick={() => onDelete(item.id)} className="ml-auto font-medium text-red-600 hover:underline">
          Delete
        </button>
      </div>
      {item.lot_inspection_id && showReport && (
        <div className="rounded-lg border border-black/10 bg-green-50/40 dark:border-white/10 dark:bg-green-950/10">
          <InspectionPanel inspectionId={item.lot_inspection_id} onEmailed={() => onMailed([item.id])} />
        </div>
      )}
    </div>
  );
}
