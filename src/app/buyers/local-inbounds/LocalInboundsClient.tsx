"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import UpdateStatusButton from "@/components/UpdateStatusButton";
import { formatDate } from "@/lib/dates";
import {
  copyOrDownloadPng,
  renderPriceSheetPng,
  type CanvasBlock,
  type MonoRow,
} from "@/lib/fobPricing";
import type { LocalInbound } from "@/lib/types";
import {
  addLocalInboundRow,
  deleteLocalInboundRow,
  updateLocalInboundRow,
} from "./actions";

const LOCAL_INBOUND_HEADERS = [
  "PO",
  "PU",
  "Vendor",
  "Loading Warehouse",
  "ETA",
  "Notes",
];

function localInboundRowValues(r: LocalInbound): string[] {
  return [
    r.po ?? "",
    r.pu_info ?? "",
    r.vendor ?? "",
    r.loading_warehouse ?? "",
    r.eta ?? "",
    r.notes ?? "",
  ];
}

function toCanvasRows(items: LocalInbound[]): MonoRow[] {
  if (items.length === 0)
    return [{ cells: ["Nothing here yet.", "", "", "", "", ""] }];
  return items.map((item) => ({ cells: localInboundRowValues(item) }));
}

type Status = LocalInbound["status"];

const STATUS_STYLE: Record<
  Status,
  { label: string; bar: string; chip: string; tile: string }
> = {
  pending: {
    label: "Pending",
    bar: "border-l-amber-500",
    chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    tile: "text-amber-600 dark:text-amber-300",
  },
  loading_direct: {
    label: "Loading Direct",
    bar: "border-l-sky-500",
    chip: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    tile: "text-sky-600 dark:text-sky-300",
  },
  arrived: {
    label: "Arrived",
    bar: "border-l-green-600",
    chip: "bg-green-500/15 text-green-700 dark:text-green-300",
    tile: "text-green-600 dark:text-green-300",
  },
};

// Looks like text until you point at it; click to edit, saves when you leave the box.
const cellInput =
  "w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-sm placeholder:text-black/25 hover:border-black/15 focus:border-green-500 focus:bg-white focus:text-black focus:outline-none dark:placeholder:text-white/25 dark:hover:border-white/20";
const tinyLabel =
  "px-2 text-[10px] font-semibold uppercase tracking-wide text-black/45 dark:text-white/45";

function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border border-black/10 px-4 py-3 dark:border-white/10">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-black/50 dark:text-white/50">
        {label}
      </p>
      <p className={`text-3xl font-bold leading-tight ${tone ?? ""}`}>
        {value}
      </p>
    </div>
  );
}

function Summary({
  total,
  pending,
  loadingDirect,
  arrived,
}: {
  total: number;
  pending: number;
  loadingDirect: number;
  arrived: number;
}) {
  const pct = (n: number) => (total > 0 ? (n / total) * 100 : 0);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Total inbounds" value={total} />
        <StatTile
          label="Pending"
          value={pending}
          tone={STATUS_STYLE.pending.tile}
        />
        <StatTile
          label="Loading direct"
          value={loadingDirect}
          tone={STATUS_STYLE.loading_direct.tile}
        />
        <StatTile
          label="Arrived"
          value={arrived}
          tone={STATUS_STYLE.arrived.tile}
        />
      </div>
      <div
        className="flex h-2.5 overflow-hidden rounded-full bg-black/10 dark:bg-white/10"
        title={`${arrived} of ${total} arrived`}
      >
        <div
          className="bg-green-500 transition-all"
          style={{ width: `${pct(arrived)}%` }}
        />
        <div
          className="bg-sky-500 transition-all"
          style={{ width: `${pct(loadingDirect)}%` }}
        />
        <div
          className="bg-amber-500 transition-all"
          style={{ width: `${pct(pending)}%` }}
        />
      </div>
    </div>
  );
}

function InboundCard({
  item,
  moveActions,
  onFieldSave,
  onChangeStatus,
  onDelete,
}: {
  item: LocalInbound;
  moveActions: { label: string; status: Status }[];
  onFieldSave: (id: string, patch: Partial<LocalInbound>) => void;
  onChangeStatus: (id: string, status: Status) => void;
  onDelete: (id: string) => void;
}) {
  const st = STATUS_STYLE[item.status];
  const text = (
    key: "po" | "pu_info" | "vendor" | "loading_warehouse" | "eta" | "notes",
    placeholder: string,
    extra = "",
  ) => (
    <input
      defaultValue={item[key] ?? ""}
      onBlur={(e) => {
        if (e.target.value !== (item[key] ?? ""))
          onFieldSave(item.id, { [key]: e.target.value });
      }}
      placeholder={placeholder}
      className={`${cellInput} ${extra}`}
    />
  );
  return (
    <div
      className={`rounded-lg border border-l-4 border-black/10 p-3 shadow-sm dark:border-white/10 ${st.bar} ${
        item.quality_checked ? "bg-green-500/10" : ""
      }`}
    >
      <div className="grid items-end gap-x-4 gap-y-2 sm:grid-cols-[7rem_1fr_8rem] lg:grid-cols-[7rem_1fr_8rem_24rem]">
        <label className="block">
          <span className={tinyLabel}>PO</span>
          {text("po", "PO #", "text-base font-bold")}
        </label>
        <label className="block">
          <span className={tinyLabel}>Vendor</span>
          {text("vendor", "Vendor", "text-base font-semibold")}
        </label>
        <label className="block">
          <span className={tinyLabel}>ETA</span>
          {text("eta", "ETA")}
        </label>
        <div className="flex items-center gap-2 sm:col-span-3 lg:col-span-1 lg:justify-end">
          <button
            onClick={() =>
              onFieldSave(item.id, { quality_checked: !item.quality_checked })
            }
            title="Quality inspected"
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${
              item.quality_checked
                ? "border-green-600 bg-green-600 text-white"
                : "border-black/20 text-black/60 hover:bg-black/5 dark:border-white/20 dark:text-white/60 dark:hover:bg-white/10"
            }`}
          >
            {item.quality_checked ? "✓ QC done" : "QC"}
          </button>
          <div className="flex items-center gap-1.5">
            {moveActions.map((a) => (
              <button
                key={a.status}
                onClick={() => onChangeStatus(item.id, a.status)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                  a.status === "arrived"
                    ? "bg-green-600 text-white hover:bg-green-700"
                    : "border border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                }`}
              >
                {a.label}
              </button>
            ))}
            <button
              onClick={() => onDelete(item.id)}
              aria-label="Delete"
              title="Delete"
              className="rounded-md px-2 py-1 text-sm text-black/35 hover:bg-red-500/10 hover:text-red-600 dark:text-white/35"
            >
              ✕
            </button>
          </div>
        </div>
      </div>
      <div className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.5fr]">
        <label className="block">
          <span className={tinyLabel}>Pickup info</span>
          {text("pu_info", "PU info")}
        </label>
        <label className="block">
          <span className={tinyLabel}>Loading warehouse</span>
          {text("loading_warehouse", "Warehouse")}
        </label>
        <label className="block sm:col-span-2 lg:col-span-1">
          <span className={tinyLabel}>Notes</span>
          {text("notes", "Notes")}
        </label>
      </div>
    </div>
  );
}

function InboundSection({
  status,
  items,
  total,
  moveActions,
  onAddRow,
  adding,
  onFieldSave,
  onChangeStatus,
  onDelete,
  collapsible,
}: {
  status: Status;
  items: LocalInbound[];
  total: number;
  moveActions: { label: string; status: Status }[];
  onAddRow?: () => void;
  adding?: boolean;
  onFieldSave: (id: string, patch: Partial<LocalInbound>) => void;
  onChangeStatus: (id: string, status: Status) => void;
  onDelete: (id: string) => void;
  collapsible?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const st = STATUS_STYLE[status];
  const filtered = items.length !== total;
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-bold">{st.label}</h2>
        <span
          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${st.chip}`}
        >
          {filtered ? `${items.length} of ${total}` : items.length}
        </span>
        {collapsible && (
          <button
            onClick={() => setOpen(!open)}
            className="text-xs font-medium text-black/50 hover:underline dark:text-white/50"
          >
            {open ? "Hide" : "Show"}
          </button>
        )}
        {onAddRow && (
          <button
            onClick={onAddRow}
            disabled={adding}
            className="ml-auto rounded-md bg-green-600 px-3 py-1 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
          >
            {adding ? "Adding..." : "+ Add inbound"}
          </button>
        )}
      </div>
      {open && (
        <div className="space-y-2">
          {items.map((item) => (
            <InboundCard
              key={item.id}
              item={item}
              moveActions={moveActions}
              onFieldSave={onFieldSave}
              onChangeStatus={onChangeStatus}
              onDelete={onDelete}
            />
          ))}
          {items.length === 0 && (
            <p className="rounded-lg border border-dashed border-black/15 px-3 py-5 text-center text-sm text-black/40 dark:border-white/15 dark:text-white/40">
              {filtered ? "No matches." : "Nothing here yet."}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

export default function LocalInboundsClient({
  initialItems,
  entryDate,
}: {
  initialItems: LocalInbound[];
  entryDate: string;
}) {
  const confirm = useConfirm();
  const [items, setItems] = useState(initialItems);
  const [addingPending, setAddingPending] = useState(false);
  const [addingLoadingDirect, setAddingLoadingDirect] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const pending = items.filter((i) => i.status === "pending");
  const loadingDirect = items.filter((i) => i.status === "loading_direct");
  const arrived = items.filter((i) => i.status === "arrived");

  const q = search.trim().toLowerCase();
  const match = (list: LocalInbound[]) =>
    q
      ? list.filter((i) =>
          localInboundRowValues(i).some((v) => v.toLowerCase().includes(q)),
        )
      : list;

  async function handleCopyImage() {
    try {
      const blocks: CanvasBlock[] = [
        {
          title: "Pending",
          headerColor: "#8DC63F",
          columnHeaders: LOCAL_INBOUND_HEADERS,
          rows: toCanvasRows(pending),
        },
        {
          title: "Loading Direct",
          headerColor: "#64B5F6",
          columnHeaders: LOCAL_INBOUND_HEADERS,
          rows: toCanvasRows(loadingDirect),
        },
        {
          title: "Arrived",
          headerColor: "#BDBDBD",
          columnHeaders: LOCAL_INBOUND_HEADERS,
          rows: toCanvasRows(arrived),
        },
      ];
      const blob = await renderPriceSheetPng({
        title: `Local Inbounds - ${formatDate(entryDate)}`,
        message: `Total: ${items.length}   Pending: ${pending.length}   Loading Direct: ${loadingDirect.length}   Arrived: ${arrived.length}`,
        blocks,
        direction: "column",
      });
      const result = await copyOrDownloadPng(
        blob,
        `local-inbounds-${entryDate}.png`,
      );
      setImageStatus(
        result === "copied" ? "Image copied!" : "Image downloaded!",
      );
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  function updateLocal(id: string, patch: Partial<LocalInbound>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function handleFieldSave(id: string, patch: Partial<LocalInbound>) {
    updateLocal(id, patch);
    updateLocalInboundRow(id, patch).catch(() => {});
  }

  function handleChangeStatus(id: string, status: Status) {
    handleFieldSave(id, { status });
  }

  async function handleAddRow(status: Status, setBusy: (b: boolean) => void) {
    setBusy(true);
    try {
      const nextPosition =
        items.length > 0 ? Math.max(...items.map((i) => i.position)) + 1 : 1;
      const row = await addLocalInboundRow(entryDate, nextPosition, status);
      setItems((prev) => [...prev, row as LocalInbound]);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string) {
    if (!(await confirm("Delete this row?"))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    await deleteLocalInboundRow(id).catch(() => {});
  }

  return (
    <div className="relative left-1/2 right-1/2 -mx-[50vw] w-screen lg:mx-[calc(7.5rem-50vw)] lg:w-[calc(100vw-15rem)] px-4 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <UpdateStatusButton pageKey="local-inbounds" />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Local Inbounds</h1>
            <p className="text-sm text-black/50 dark:text-white/50">
              {formatDate(entryDate)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO, vendor, warehouse..."
              className="w-64 rounded-md border border-black/15 bg-transparent px-3 py-1.5 text-sm dark:border-white/20"
            />
            <button
              onClick={handleCopyImage}
              className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
            >
              {imageStatus ?? "Copy as Image"}
            </button>
          </div>
        </div>

        <Summary
          total={items.length}
          pending={pending.length}
          loadingDirect={loadingDirect.length}
          arrived={arrived.length}
        />

        <InboundSection
          status="pending"
          items={match(pending)}
          total={pending.length}
          moveActions={[
            { label: "→ Loading Direct", status: "loading_direct" },
            { label: "Mark Arrived", status: "arrived" },
          ]}
          adding={addingPending}
          onAddRow={() => handleAddRow("pending", setAddingPending)}
          onFieldSave={handleFieldSave}
          onChangeStatus={handleChangeStatus}
          onDelete={handleDelete}
        />

        <InboundSection
          status="loading_direct"
          items={match(loadingDirect)}
          total={loadingDirect.length}
          moveActions={[
            { label: "→ Pending", status: "pending" },
            { label: "Mark Arrived", status: "arrived" },
          ]}
          adding={addingLoadingDirect}
          onAddRow={() =>
            handleAddRow("loading_direct", setAddingLoadingDirect)
          }
          onFieldSave={handleFieldSave}
          onChangeStatus={handleChangeStatus}
          onDelete={handleDelete}
        />

        <InboundSection
          status="arrived"
          items={match(arrived)}
          total={arrived.length}
          moveActions={[{ label: "← Back to Pending", status: "pending" }]}
          onFieldSave={handleFieldSave}
          onChangeStatus={handleChangeStatus}
          onDelete={handleDelete}
          collapsible
        />
      </div>
    </div>
  );
}
