"use client";

import { Fragment, useMemo, useState } from "react";
import { addDays, daysSince, todayISO } from "@/lib/dates";
import { DEFAULT_WAREHOUSE, warehouseName } from "@/lib/warehouse";
import type { SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrSoLineLot, SrVendor, SrCustomer } from "@/lib/types";
import BreakdownModal, { type Source } from "./BreakdownModal";
import EditPoModal from "./EditPoModal";
import type { PoData } from "./PoCharges";
import type { OrderDraftLine } from "./SalesOrderModal";

// The Inventory screen, laid out like the iSolve inventory grid: one block per commodity with a row per Comm - Variety /
// Carton or Plastic / Label / Size / Grade, a "Sub" total under each block, and a colour bar for the variety.
//   On floor   cases in the warehouse now (everything received goes straight here from In.T)
//   In.T       on its way (expected inbounds, open POs)
//   Old Age    on floor, received more than OLD_AGE_DAYS ago
//   Order      open sales-order cases not yet shipped
//   Avl        On floor + In.T - Order
// A row with more than one lot folds out to its lots (lot #, date received, cases left). Tick a line - or a lot - to add it
// to the running list, then Create Order.

const DAYS_AHEAD = 5;
const OLD_AGE_DAYS = 7;

const VARIETY_BAR: [RegExp, string] = [/./, "#9ca3af"];
const BARS: [RegExp, string][] = [
  [/green/i, "#0b8a0b"],
  [/orange/i, "#f28c00"],
  [/red/i, "#e11414"],
  [/yellow/i, "#ffe100"],
  [/brown|russet/i, "#8b5a2b"],
  [/white/i, "#e5e7eb"],
  [/purple|blue/i, "#6d4bc3"],
];
const barColor = (variety: string) => (BARS.find(([re]) => re.test(variety)) ?? VARIETY_BAR)[1];

export interface GridLot {
  id: string;
  lotNumber: string;
  received: string | null;
  qty: number;
  // Cases on open orders.
  promised: number;
}

export interface Row {
  key: string;
  whse: string;
  comm: string;
  variety: string;
  pack: string;
  label: string;
  size: string;
  grade: string;
  itemId: string | null;
  qtyPerPlt: number | null;
  onFloor: number;
  inT: number;
  oldAge: number;
  order: number;
  avl: number;
  byDay: number[];
  lots: GridLot[];
  // The POs / inbounds behind On floor and In.T, and the sales orders behind Order.
  floorFrom: Source[];
  inFrom: Source[];
  orderFrom: Source[];
}

type Totals = Pick<Row, "onFloor" | "inT" | "oldAge" | "order" | "avl" | "byDay">;

// What is ticked on the grid: a whole line (any lots - the oldest fill it) or specific lots.
export interface Picked {
  cases: string;
  lots: Record<string, string>;
}

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const fmt = (v: number) => v.toLocaleString("en-US");

function blank(days: number): Totals {
  return { onFloor: 0, inT: 0, oldAge: 0, order: 0, avl: 0, byDay: Array(days).fill(0) };
}

export const rowItemName = (r: Pick<Row, "comm" | "variety">) => [r.comm, r.variety].filter(Boolean).join(" - ");
export const rowDescription = (r: Row) => [rowItemName(r), r.pack, [r.label, r.size, r.grade].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

export default function InventoryGrid({
  lots,
  items,
  purchaseOrders,
  poLines,
  salesOrders,
  soLines,
  lineLots,
  inbounds,
  inboundLines,
  onItemSave,
  onCreateOrder,
  onOpenOrder,
  poData,
  addLabel = "Create Order",
  vendors,
  customers,
  onChanged,
}: {
  vendors: SrVendor[];
  customers: SrCustomer[];
  onChanged: () => void;
  lots: SrInventoryLot[];
  items: SrItem[];
  purchaseOrders: SrPurchaseOrder[];
  poLines: SrPoLine[];
  salesOrders: SrSalesOrder[];
  soLines: SrSoLine[];
  lineLots: SrSoLineLot[];
  inbounds: SrInbound[];
  inboundLines: SrInboundLine[];
  onItemSave: (id: string, patch: Partial<SrItem>) => void;
  onCreateOrder: (lines: OrderDraftLine[]) => void;
  onOpenOrder?: (soId: string) => void;
  poData: PoData;
  addLabel?: string;
}) {
  const [warehouse, setWarehouse] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  // Cases typed against a line, or against one of its lots, build the running list.
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const [price, setPrice] = useState<Record<string, string>>({});

  // The breakdown behind a clicked number, and the PO opened from it.
  const [breakdown, setBreakdown] = useState<{ keys: string[]; column: "floorFrom" | "inFrom" | "orderFrom"; title: string } | null>(null);
  const [editPo, setEditPo] = useState<{ id: string; whse: string } | null>(null);

  const today = todayISO();
  const days = useMemo(() => Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i + 1)), [today]);

  const { rows, warehouses } = useMemo(() => {
    const itemById = new Map(items.map((i) => [i.id, i]));
    const rowMap = new Map<string, Row>();

    // Where stock with no warehouse of its own (open orders, POs) is counted: the item's biggest warehouse.
    const physByItemWhse = new Map<string, Map<string, number>>();
    for (const l of lots) {
      const id = l.item_id ?? "none";
      const w = warehouseName(l.warehouse);
      const m = physByItemWhse.get(id) ?? new Map<string, number>();
      m.set(w, (m.get(w) ?? 0) + n(l.qty_on_hand));
      physByItemWhse.set(id, m);
    }
    const primaryWhse = (itemId: string) => [...(physByItemWhse.get(itemId) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? DEFAULT_WAREHOUSE;

    function ensure(whse: string, itemId: string | null): Row {
      const id = itemId ?? "none";
      const key = `${whse}|${id}`;
      let row = rowMap.get(key);
      if (!row) {
        const item = itemId ? itemById.get(itemId) : undefined;
        row = {
          key,
          whse,
          comm: item?.commodity?.trim() || item?.name || "(no item)",
          variety: item?.variety?.trim() ?? "",
          pack: item?.pack_style?.trim() ?? "",
          label: item?.label?.trim() ?? "",
          size: item?.size?.trim() ?? "",
          grade: item?.grade?.trim() ?? "",
          itemId: item?.id ?? null,
          qtyPerPlt: item?.qty_per_pallet ?? null,
          lots: [],
          floorFrom: [],
          inFrom: [],
          orderFrom: [],
          ...blank(DAYS_AHEAD),
        };
        rowMap.set(key, row);
      }
      return row;
    }

    // Cases promised to open orders, lot by lot.
    const soById = new Map(salesOrders.map((s) => [s.id, s]));
    const lineById = new Map(soLines.map((l) => [l.id, l]));
    const promised = new Map<string, number>();
    const onPo = new Map<string, number>(); // picked from product still on its way
    for (const a of lineLots) {
      const line = lineById.get(a.so_line_id);
      const so = line ? soById.get(line.so_id) : undefined;
      if (so?.status !== "open") continue;
      if (a.lot_id) promised.set(a.lot_id, (promised.get(a.lot_id) ?? 0) + n(a.qty));
      else if (a.po_line_id) onPo.set(a.po_line_id, (onPo.get(a.po_line_id) ?? 0) + n(a.qty));
    }

    const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
    const poIndex = new Map(purchaseOrders.map((p) => [p.id, p]));
    const inboundIndex = new Map(inbounds.map((i) => [i.id, i]));
    const addSource = (list: Source[], row: Row, src: Omit<Source, "product" | "whse">) => {
      const same = list.find((s) => s.pickKey === src.pickKey && s.poId === src.poId && s.inboundId === src.inboundId && s.document === src.document && s.received === src.received);
      if (same) same.qty += src.qty;
      else list.push({ ...src, product: rowDescription(row), whse: row.whse, rowKey: row.key });
    };

    for (const l of lots) {
      if (n(l.qty_on_hand) <= 0) continue;
      const row = ensure(warehouseName(l.warehouse), l.item_id);
      row.onFloor += n(l.qty_on_hand);
      {
        const po = l.po_id ? poIndex.get(l.po_id) : undefined;
        const inbound = l.inbound_id ? inboundIndex.get(l.inbound_id) : undefined;
        const vendorId = po?.vendor_id ?? inbound?.vendor_id ?? l.vendor_id;
        addSource(row.floorFrom, row, {
          poId: po?.id ?? null,
          inboundId: inbound?.id ?? null,
          type: po ? "PO" : inbound ? "Inbound" : "Other",
          document: po?.po_number ?? inbound?.reference ?? (l.lot_number ? `Lot ${l.lot_number}` : "-"),
          name: (vendorId && vendorName.get(vendorId)) || "",
          date: po?.order_date ?? inbound?.expected_date ?? null,
          received: l.received_date,
          qty: n(l.qty_on_hand),
          pickKey: l.id,
          free: Math.max(0, n(l.qty_on_hand) - (promised.get(l.id) ?? 0)),
          unitCost: l.unit_cost,
        });
      }
      const age = daysSince(l.received_date);
      if (age !== null && age > OLD_AGE_DAYS) row.oldAge += n(l.qty_on_hand);
      row.lots.push({ id: l.id, lotNumber: l.lot_number?.trim() || (l.po_id ? (poIndex.get(l.po_id)?.po_number ?? "") : ""), received: l.received_date, qty: n(l.qty_on_hand), promised: promised.get(l.id) ?? 0 });
    }

    // Expected inbounds that haven't been received yet - In.T, and the day column they are due on.
    const inboundById = new Map(inbounds.map((i) => [i.id, i]));
    for (const line of inboundLines) {
      const inbound = inboundById.get(line.inbound_id);
      if (!inbound || inbound.status === "received" || inbound.status === "cancelled") continue;
      const remaining = Math.max(0, n(line.qty_expected) - n(line.qty_received));
      if (remaining === 0) continue;
      const row = ensure(inbound.warehouse ? warehouseName(inbound.warehouse) : primaryWhse(line.item_id ?? "none"), line.item_id);
      row.inT += remaining;
      addSource(row.inFrom, row, { poId: null, inboundId: inbound.id, type: "Inbound", document: inbound.reference || "Inbound", name: (inbound.vendor_id && vendorName.get(inbound.vendor_id)) || "", date: inbound.expected_date, received: null, qty: remaining });
      const idx = inbound.expected_date ? days.indexOf(inbound.expected_date) : -1;
      if (idx >= 0) row.byDay[idx] += remaining;
    }

    // Open purchase orders still owed.
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
    for (const line of poLines) {
      const po = poById.get(line.po_id);
      if (!po || (po.status !== "open" && po.status !== "partial")) continue;
      const remaining = Math.max(0, n(line.qty_ordered) - n(line.qty_received));
      if (remaining <= 0) continue;
      const row = ensure(po.warehouse ? warehouseName(po.warehouse) : primaryWhse(line.item_id ?? "none"), line.item_id);
      row.inT += remaining;
      addSource(row.inFrom, row, { poId: po.id, inboundId: null, type: "PO", document: po.po_number, name: (po.vendor_id && vendorName.get(po.vendor_id)) || "", date: po.order_date, received: null, qty: remaining, pickKey: `po:${line.id}`, free: Math.max(0, remaining - (onPo.get(line.id) ?? 0)), unitCost: line.cost_price ?? line.unit_cost });
    }

    // Open sales orders: everything on order and not shipped yet.
    for (const line of soLines) {
      const so = soById.get(line.so_id);
      if (!so || so.status !== "open") continue;
      const due = Math.max(0, n(line.qty_ordered) - n(line.qty_shipped));
      const row = ensure(primaryWhse(line.item_id ?? "none"), line.item_id);
      row.order += due;
      if (due > 0) row.orderFrom.push({ poId: null, inboundId: null, soId: so.id, type: "Order", document: so.order_number, name: customers.find((c) => c.id === so.customer_id)?.name ?? "", customerPo: so.customer_po ?? "", date: so.ship_date, received: null, product: rowDescription(row), whse: row.whse, qty: due });
    }

    for (const r of rowMap.values()) {
      r.avl = r.onFloor + r.inT - r.order;
      r.lots.sort((a, b) => (a.received ?? "").localeCompare(b.received ?? ""));
    }
    const warehouseNames = [...new Set([...rowMap.values()].map((r) => r.whse))].sort((a, b) => a.localeCompare(b));
    return { rows: [...rowMap.values()], warehouses: warehouseNames };
  }, [lots, items, purchaseOrders, poLines, salesOrders, soLines, lineLots, inbounds, inboundLines, vendors, customers, today, days]);

  const groups = useMemo(() => {
    const filtered = rows.filter((r) => (!warehouse || r.whse === warehouse) && (r.onFloor !== 0 || r.inT !== 0 || r.order !== 0));
    const map = new Map<string, { key: string; rows: Row[]; total: Totals }>();
    for (const r of filtered) {
      const key = [r.whse, r.comm.trim().toLowerCase()].join("|");
      let g = map.get(key);
      if (!g) {
        g = { key, rows: [], total: blank(DAYS_AHEAD) };
        map.set(key, g);
      }
      g.rows.push(r);
      g.total.onFloor += r.onFloor;
      g.total.inT += r.inT;
      g.total.oldAge += r.oldAge;
      g.total.order += r.order;
      g.total.avl += r.avl;
      r.byDay.forEach((v, i) => (g!.total.byDay[i] += v));
    }
    return [...map.values()]
      .map((g) => ({
        ...g,
        // Within a commodity: Variety, then Carton/Plastic, then Label, then Size.
        rows: g.rows.sort(
          (x, y) =>
            x.variety.localeCompare(y.variety) ||
            x.pack.localeCompare(y.pack) ||
            x.label.localeCompare(y.label) ||
            x.size.localeCompare(y.size, undefined, { numeric: true }) ||
            x.grade.localeCompare(y.grade),
        ),
      }))
      .sort((a, b) => a.rows[0].whse.localeCompare(b.rows[0].whse) || a.rows[0].comm.localeCompare(b.rows[0].comm));
  }, [rows, warehouse]);

  const cell = "border-r border-[#cfcfcf] dark:border-white/15 px-1.5 py-[1px] text-[12px] leading-[17px]";
  const num = `${cell} text-right tabular-nums`;
  const gap = "w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0";
  const colCount = 7 + 1 + 5 + 1 + 2 + 1 + DAYS_AHEAD;

  const dayLabel = (iso: string) => `InT ${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const blueIfAny = (v: number) => <span className={v > 0 ? "font-semibold text-amber-700" : ""}>{fmt(v)}</span>;

  const lotTotal = (p: Picked | undefined) => Object.values(p?.lots ?? {}).reduce((s, v) => s + (Number(v) || 0), 0);
  const onList = (key: string) => Number(picked[key]?.cases) > 0 || lotTotal(picked[key]) > 0 || Number(price[key]) > 0;
  const pickedCount = rows.filter((r) => r.itemId && onList(r.key)).length;

  // On floor / In.T numbers open what is behind them.
  const clickable = (value: number, list: Row[], column: "floorFrom" | "inFrom" | "orderFrom", name: string) =>
    value > 0 ? (
      <button
        onClick={() => setBreakdown({ keys: list.map((r) => r.key), column, title: `${column === "inFrom" ? "In transit" : column === "orderFrom" ? "Orders" : "On floor"} - ${name}` })}
        title={column === "orderFrom" ? "Click to see the orders" : "Click to see the POs"}
        className="w-full text-right text-blue-700 underline decoration-dotted underline-offset-2 hover:bg-blue-50 dark:text-sky-400 dark:hover:bg-blue-900 dark:hover:text-white"
      >
        {fmt(value)}
      </button>
    ) : (
      fmt(value)
    );

  function toggleOpen(key: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const digits = (v: string) => v.replace(/[^0-9]/g, "");
  const setCases = (r: Row, value: string) => setPicked((prev) => ({ ...prev, [r.key]: { lots: {}, cases: digits(value) } }));
  const setLotCases = (r: Row, lotId: string, value: string) => setPicked((prev) => ({ ...prev, [r.key]: { cases: "", lots: { ...(prev[r.key]?.lots ?? {}), [lotId]: digits(value) } } }));

  function createOrder() {
    const lines: OrderDraftLine[] = [];
    for (const r of rows) {
      const p = picked[r.key];
      if (!r.itemId || !onList(r.key)) continue;
      const chosen = [
        ...r.lots.filter((l) => Number(p?.lots[l.id]) > 0).map((l) => ({ lotId: l.id, lotNumber: l.lotNumber, received: l.received, free: Math.max(0, l.qty - l.promised), qty: p!.lots[l.id] })),
        // Product still on its way goes by its PO number.
        ...r.inFrom.filter((s) => s.pickKey && Number(p?.lots[s.pickKey]) > 0).map((s) => ({ lotId: s.pickKey!, lotNumber: s.document, received: null, free: s.free ?? 0, qty: p!.lots[s.pickKey!] })),
      ];
      lines.push({ itemId: r.itemId, description: rowDescription(r), price: price[r.key] ?? "", qty: p?.cases ?? "", lots: chosen });
    }
    if (lines.length === 0) return;
    onCreateOrder(lines);
    setPicked({});
    setPrice({});
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-black/60 dark:text-white/60">
          Whse
          <select value={warehouse} onChange={(e) => setWarehouse(e.target.value)} className="mt-0.5 block rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black">
            <option value="">All</option>
            {warehouses.map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </label>
        <span className="flex-1" />
        {pickedCount > 0 && (
          <div className="flex items-center gap-2 rounded-md border border-green-600 bg-green-50 px-3 py-1.5 text-sm text-black dark:bg-green-900/30 dark:text-white">
            <span>
              <b>{pickedCount}</b> line{pickedCount === 1 ? "" : "s"} on the list
            </span>
            <button onClick={createOrder} className="rounded-md bg-green-600 px-3 py-1 text-sm font-medium text-white hover:bg-green-700">
              {addLabel}
            </button>
            <button onClick={() => { setPicked({}); setPrice({}); }} className="text-xs font-medium text-black/60 hover:underline dark:text-white/60">
              Clear
            </button>
          </div>
        )}
      </div>

      <div className="overflow-auto rounded border border-[#9a9a9a] dark:border-white/30 bg-white text-black" style={{ maxHeight: "75vh" }}>
        <table className="w-full border-collapse whitespace-nowrap">
          <thead className="sticky top-0 z-10">
            <tr className="bg-[#ececec] dark:bg-[#323a44] text-left font-semibold">
              {["Whse", "Comm - Variety", "Pack", "Qty/Plt", "Label", "Size", "Grade"].map((h) => (
                <th key={h} className={`${cell} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {h}
                </th>
              ))}
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              {["On floor", "In.T", "Old Age", "Order"].map((h) => (
                <th key={h} className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {h}
                </th>
              ))}
              <th className={`${num} border-b border-[#9a9a9a] dark:border-white/30 text-[15px]`}>Available</th>
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              <th className={`${num} border-b border-[#9a9a9a] dark:border-white/30`} title="Type cases to add the line to the list">Cases</th>
              <th className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>Price</th>
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              {days.map((d) => (
                <th key={d} className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {dayLabel(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <Fragment key={g.key}>
                {g.rows.map((r, i) => {
                  const bar = barColor(r.variety);
                  const prev = i > 0 ? g.rows[i - 1] : null;
                  // A column shows its value when it - or a column to its left - changed from the row above.
                  const showItem = !prev || prev.variety !== r.variety;
                  const showPack = showItem || prev!.pack !== r.pack;
                  const showLabel = showPack || prev!.label !== r.label;
                  const p = picked[r.key];
                  const foldable = r.lots.length > 1;
                  const isOpen = open.has(r.key);
                  return (
                    <Fragment key={r.key}>
                      <tr className={onList(r.key) ? "bg-green-100" : "bg-white"}>
                        <td className={cell}>{i === 0 ? r.whse : ""}</td>
                        <td className={cell}>
                          {foldable ? (
                            <button onClick={() => toggleOpen(r.key)} className="mr-1 inline-flex w-3 justify-center align-middle text-black/60" aria-label={isOpen ? "Hide lots" : "Show lots"} aria-expanded={isOpen}>
                              <svg viewBox="0 0 24 24" className={`h-3 w-3 transition-transform ${isOpen ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                                <path d="M9 6l6 6-6 6" />
                              </svg>
                            </button>
                          ) : (
                            <span className="mr-1 inline-block w-3" />
                          )}
                          {showItem ? rowItemName(r) : ""}
                        </td>
                        <td className={cell}>{showPack ? r.pack : ""}</td>
                        <td className={`${cell} p-0`}>
                          {r.itemId ? (
                            <input
                              key={`${r.itemId}:${r.qtyPerPlt ?? ""}`}
                              inputMode="numeric"
                              defaultValue={r.qtyPerPlt ?? ""}
                              placeholder="-"
                              title="Cases per pallet - saved on the item"
                              onBlur={(e) => {
                                const v = e.target.value.trim() === "" ? null : Number(e.target.value);
                                if (v !== r.qtyPerPlt && (v === null || Number.isFinite(v))) onItemSave(r.itemId!, { qty_per_pallet: v });
                              }}
                              className="w-14 bg-transparent px-1.5 text-right text-[12px] outline-none"
                            />
                          ) : null}
                        </td>
                        <td className={cell}>{showLabel ? r.label : ""}</td>
                        <td className={cell}>{r.size}</td>
                        <td className={cell}>{r.grade || "NON"}</td>
                        <td className={gap} style={{ background: bar }} />
                        <td className={num}>{clickable(r.onFloor, [r], "floorFrom", rowDescription(r))}</td>
                        <td className={num}>{clickable(r.inT, [r], "inFrom", rowDescription(r))}</td>
                        <td className={num}>{blueIfAny(r.oldAge)}</td>
                        <td className={num}>{clickable(r.order, [r], "orderFrom", rowDescription(r))}</td>
                        <td className={`${num} text-[16px] font-bold leading-[20px] ${r.avl < 0 ? "text-red-600" : ""}`}>{fmt(r.avl)}</td>
                        <td className={gap} style={{ background: bar }} />
                        <td className={`${cell} p-0`}>
                          {r.itemId && (
                            <input inputMode="numeric" value={lotTotal(p) || (p?.cases ?? "")} readOnly={lotTotal(p) > 0} onChange={(e) => setCases(r, e.target.value)} placeholder="0" aria-label="Cases to order" className="w-16 bg-transparent px-1.5 text-right text-[12px] font-bold outline-none placeholder:text-black/40" />
                          )}
                        </td>
                        <td className={`${cell} p-0`}>
                          <input
                            inputMode="decimal"
                            value={price[r.key] ?? ""}
                            onChange={(e) => setPrice((prevP) => ({ ...prevP, [r.key]: e.target.value.replace(/[^0-9.]/g, "") }))}
                            placeholder="0.00"
                            className="w-16 bg-transparent px-1.5 text-right text-[12px] outline-none placeholder:text-black/40"
                          />
                        </td>
                        <td className={gap} style={{ background: bar }} />
                        {r.byDay.map((v, d) => (
                          <td key={d} className={num}>
                            {fmt(v)}
                          </td>
                        ))}
                      </tr>
                      {foldable &&
                        isOpen &&
                        r.lots.map((l) => {
                          const age = daysSince(l.received);
                          const old = age !== null && age > OLD_AGE_DAYS;
                          return (
                            <tr key={l.id} className={`text-[11px] ${Number(p?.lots[l.id]) > 0 ? "bg-green-100" : "bg-[#f7f7f7]"}`}>
                              <td className={cell} />
                              <td className={`${cell} pl-6 font-medium`}>Lot {l.lotNumber || "-"}</td>
                              <td className={cell} colSpan={5}>
                                Received {l.received ? `${Number(l.received.slice(5, 7))}/${Number(l.received.slice(8, 10))}` : "-"}
                                {age !== null && <span className={old ? "ml-1 font-semibold text-amber-700" : "ml-1 text-black/50"}>({age}d old)</span>}
                              </td>
                              <td className={gap} style={{ background: bar }} />
                              <td className={num}>{fmt(l.qty)}</td>
                              <td className={cell} />
                              <td className={num}>{old ? blueIfAny(l.qty) : ""}</td>
                              <td className={num}>{l.promised > 0 ? fmt(l.promised) : ""}</td>
                              <td className={`${num} font-semibold`}>{fmt(l.qty - l.promised)}</td>
                              <td className={gap} style={{ background: bar }} />
                              <td className={`${cell} p-0`}>
                                {r.itemId && <input inputMode="numeric" value={p?.lots[l.id] ?? ""} onChange={(e) => setLotCases(r, l.id, e.target.value)} placeholder="0" aria-label={`Cases from lot ${l.lotNumber}`} className="w-16 bg-transparent px-1.5 text-right text-[12px] outline-none placeholder:text-black/40" />}
                              </td>
                              <td className={cell} />
                              <td className={gap} style={{ background: bar }} />
                              <td className={cell} colSpan={DAYS_AHEAD} />
                            </tr>
                          );
                        })}
                    </Fragment>
                  );
                })}
                <tr className="bg-[#dcdcdc] dark:bg-[#3a424c] font-bold">
                  <td className={cell} colSpan={6} />
                  <td className={`${cell} font-bold`}>Sub</td>
                  <td className={gap} />
                  <td className={num}>{clickable(g.total.onFloor, g.rows, "floorFrom", g.rows[0].comm)}</td>
                  <td className={num}>{clickable(g.total.inT, g.rows, "inFrom", g.rows[0].comm)}</td>
                  <td className={num}>{blueIfAny(g.total.oldAge)}</td>
                  <td className={num}>{clickable(g.total.order, g.rows, "orderFrom", g.rows[0].comm)}</td>
                  <td className={`${num} bg-[#90ee90] text-[16px] leading-[20px] dark:bg-green-900/50 ${g.total.avl < 0 ? "text-red-600" : ""}`}>{fmt(g.total.avl)}</td>
                  <td className={gap} />
                  <td className={cell} colSpan={2} />
                  <td className={gap} />
                  {g.total.byDay.map((v, d) => (
                    <td key={d} className={num}>
                      {fmt(v)}
                    </td>
                  ))}
                </tr>
                <tr className="bg-[#f6f4d8] dark:bg-amber-900/30">
                  <td colSpan={colCount} className="h-[14px] p-0" />
                </tr>
              </Fragment>
            ))}
            {groups.length === 0 && (
              <tr>
                <td colSpan={colCount} className="px-3 py-6 text-center text-sm text-black/50">
                  Nothing on the floor yet. Enter a Purchase Order and receive it, or receive product from Inbounds.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {breakdown && (
        <BreakdownModal
          title={breakdown.title}
          sources={rows.filter((r) => breakdown.keys.includes(r.key)).flatMap((r) => r[breakdown.column])}
          orders={breakdown.column === "orderFrom"}
          picked={(rowKey, pickKey) => picked[rowKey]?.lots[pickKey] ?? ""}
          addLabel={addLabel}
          onPick={(rowKey, pickKey, cases) => {
            const r = rows.find((x) => x.key === rowKey);
            if (r) setLotCases(r, pickKey, cases);
          }}
          onAdd={() => {
            setBreakdown(null);
            createOrder();
          }}
          onOpenPo={(id, whse) => setEditPo({ id, whse })}
          onOpenOrder={(id) => onOpenOrder?.(id)}
          onClose={() => setBreakdown(null)}
        />
      )}
      {editPo &&
        purchaseOrders
          .filter((p) => p.id === editPo.id)
          .map((p) => <EditPoModal key={p.id} po={p} lines={poLines.filter((l) => l.po_id === p.id)} items={items} vendors={vendors} warehouse={editPo.whse} data={poData} onClose={() => setEditPo(null)} onChanged={onChanged} />)}
    </div>
  );
}
