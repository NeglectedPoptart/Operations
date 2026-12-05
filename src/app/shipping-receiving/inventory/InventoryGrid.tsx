"use client";

import { Fragment, useMemo, useState } from "react";
import { addDays, todayISO } from "@/lib/dates";
import { DEFAULT_WAREHOUSE, warehouseName } from "@/lib/warehouse";
import type { MxCommodity, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine } from "@/lib/types";

// The Inventory screen, laid out like the iSolve inventory grid: one block per Comm / Var / PStyle / Label with a row per
// Size and Grade, a "Sub" total under each block, and a colour bar for the variety.
//   Phys     on hand now                         Order    open sales-order quantity not yet shipped
//   Rec      received today                      Shipped  shipped on open orders / today
//   In.T     on its way (expected inbounds, open POs)   Avl   Phys - Hold - Order
//   InT m/d  expected inbounds arriving that day  Qty / Price / Amount - a scratch calculator for quoting from the grid

const DAYS_AHEAD = 5;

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

interface Row {
  key: string;
  whse: string;
  comm: string;
  variety: string;
  pstyle: string;
  label: string;
  size: string;
  grade: string;
  itemId: string | null;
  qtyPerPlt: number | null;
  rawCommodity: string;
  rawVariety: string;
  phys: number;
  rec: number;
  inT: number;
  alert: number;
  hold: number;
  order: number;
  shipped: number;
  avl: number;
  byDay: number[];
}

type Totals = Pick<Row, "phys" | "rec" | "inT" | "alert" | "hold" | "order" | "shipped" | "avl" | "byDay">;

const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const fmt = (v: number) => v.toLocaleString("en-US");

function blank(days: number): Totals {
  return { phys: 0, rec: 0, inT: 0, alert: 0, hold: 0, order: 0, shipped: 0, avl: 0, byDay: Array(days).fill(0) };
}

export default function InventoryGrid({
  lots,
  items,
  purchaseOrders,
  poLines,
  salesOrders,
  soLines,
  inbounds,
  inboundLines,
  produce,
  onItemSave,
}: {
  lots: SrInventoryLot[];
  items: SrItem[];
  purchaseOrders: SrPurchaseOrder[];
  poLines: SrPoLine[];
  salesOrders: SrSalesOrder[];
  soLines: SrSoLine[];
  inbounds: SrInbound[];
  inboundLines: SrInboundLine[];
  produce: MxCommodity[];
  onItemSave: (id: string, patch: Partial<SrItem>) => void;
}) {
  const [warehouse, setWarehouse] = useState("");
  const [search, setSearch] = useState("");
  const [showZero, setShowZero] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [quote, setQuote] = useState<Record<string, { qty: string; price: string }>>({});

  const today = todayISO();
  const days = useMemo(() => Array.from({ length: DAYS_AHEAD }, (_, i) => addDays(today, i + 1)), [today]);

  // The Produce list: a Commodity or Variety that isn't on it is shown as a dropdown to pick the right one.
  const lc = (v: string) => v.trim().toLowerCase();
  const groupNames = useMemo(() => [...new Set(produce.map((c) => (c.commodity_group ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [produce]);
  const varietiesOf = (group: string) =>
    [...new Set(produce.filter((c) => lc(c.commodity_group ?? "") === lc(group)).map((c) => (c.variety ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const commodityOk = (r: Row) => !r.itemId || !r.rawCommodity || groupNames.some((g) => lc(g) === lc(r.rawCommodity));
  const varietyOk = (r: Row) => !r.itemId || !r.rawVariety || (commodityOk(r) && varietiesOf(r.rawCommodity).some((v) => lc(v) === lc(r.rawVariety)));

  const { rows, warehouses } = useMemo(() => {
    const itemById = new Map(items.map((i) => [i.id, i]));
    const rowMap = new Map<string, Row>();

    // Where stock with no warehouse of its own (open orders, POs) is counted: the item's biggest warehouse.
    const defaultWhse = DEFAULT_WAREHOUSE;
    const physByItemWhse = new Map<string, Map<string, number>>();
    for (const l of lots) {
      const id = l.item_id ?? "none";
      const w = warehouseName(l.warehouse);
      const m = physByItemWhse.get(id) ?? new Map<string, number>();
      m.set(w, (m.get(w) ?? 0) + n(l.qty_on_hand));
      physByItemWhse.set(id, m);
    }
    const primaryWhse = (itemId: string) => [...(physByItemWhse.get(itemId) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? defaultWhse;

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
          pstyle: item?.pack_style?.trim() ?? "",
          label: item?.label?.trim() ?? "",
          size: item?.size?.trim() ?? "",
          grade: item?.grade?.trim() ?? "",
          itemId: item?.id ?? null,
          qtyPerPlt: item?.qty_per_pallet ?? null,
          rawCommodity: item?.commodity?.trim() ?? "",
          rawVariety: item?.variety?.trim() ?? "",
          ...blank(DAYS_AHEAD),
        };
        rowMap.set(key, row);
      }
      return row;
    }

    for (const l of lots) {
      const row = ensure(warehouseName(l.warehouse), l.item_id);
      row.phys += n(l.qty_on_hand);
      if (l.received_date === today) row.rec += n(l.qty_received);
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
      const idx = inbound.expected_date ? days.indexOf(inbound.expected_date) : -1;
      if (idx >= 0) row.byDay[idx] += remaining;
    }

    // Open purchase orders still owed.
    const poById = new Map(purchaseOrders.map((p) => [p.id, p]));
    for (const line of poLines) {
      const po = poById.get(line.po_id);
      if (!po || (po.status !== "open" && po.status !== "partial")) continue;
      const remaining = Math.max(0, n(line.qty_ordered) - n(line.qty_received));
      if (remaining > 0) ensure(primaryWhse(line.item_id ?? "none"), line.item_id).inT += remaining;
    }

    // Sales orders: what is on order but not shipped, and what has shipped.
    const soById = new Map(salesOrders.map((s) => [s.id, s]));
    for (const line of soLines) {
      const so = soById.get(line.so_id);
      if (!so || so.status === "cancelled") continue;
      const row = ensure(primaryWhse(line.item_id ?? "none"), line.item_id);
      if (so.status === "open") {
        row.order += Math.max(0, n(line.qty_ordered) - n(line.qty_shipped));
        row.shipped += n(line.qty_shipped);
      } else if (so.ship_date === today) {
        row.shipped += n(line.qty_shipped);
      }
    }

    if (showZero) for (const item of items) if (item.active) ensure(primaryWhse(item.id), item.id);

    for (const r of rowMap.values()) r.avl = r.phys - r.hold - r.order;
    const warehouseNames = [...new Set([...rowMap.values()].map((r) => r.whse))].sort((a, b) => a.localeCompare(b));
    return { rows: [...rowMap.values()], warehouses: warehouseNames };
  }, [lots, items, purchaseOrders, poLines, salesOrders, soLines, inbounds, inboundLines, today, days, showZero]);

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (warehouse && r.whse !== warehouse) return false;
      if (term && ![r.comm, r.variety, r.pstyle, r.label, r.size, r.grade].some((v) => v.toLowerCase().includes(term))) return false;
      if (!showZero && r.phys === 0 && r.inT === 0 && r.order === 0 && r.shipped === 0 && r.rec === 0) return false;
      return true;
    });
    const map = new Map<string, { key: string; rows: Row[]; total: Totals }>();
    for (const r of filtered) {
      const key = [r.whse, r.comm.trim().toLowerCase()].join("|");
      let g = map.get(key);
      if (!g) {
        g = { key, rows: [], total: blank(DAYS_AHEAD) };
        map.set(key, g);
      }
      g.rows.push(r);
      g.total.phys += r.phys;
      g.total.rec += r.rec;
      g.total.inT += r.inT;
      g.total.alert += r.alert;
      g.total.hold += r.hold;
      g.total.order += r.order;
      g.total.shipped += r.shipped;
      g.total.avl += r.avl;
      r.byDay.forEach((v, i) => (g!.total.byDay[i] += v));
    }
    return [...map.values()]
      .map((g) => ({
        ...g,
        // Within a commodity: Var, then PStyle, then Label, then Size.
        rows: g.rows.sort(
          (x, y) =>
            x.variety.localeCompare(y.variety) ||
            x.pstyle.localeCompare(y.pstyle, undefined, { numeric: true }) ||
            x.label.localeCompare(y.label) ||
            x.size.localeCompare(y.size, undefined, { numeric: true }) ||
            x.grade.localeCompare(y.grade),
        ),
      }))
      .sort((a, b) => a.rows[0].whse.localeCompare(b.rows[0].whse) || a.rows[0].comm.localeCompare(b.rows[0].comm));
  }, [rows, warehouse, search, showZero]);

  const cell = "border-r border-[#cfcfcf] dark:border-white/15 px-1.5 py-[1px] text-[12px] leading-[17px]";
  const num = `${cell} text-right tabular-nums`;
  const colCount = 8 + 1 + 8 + 1 + 3 + 1 + DAYS_AHEAD;

  const dayLabel = (iso: string) => `InT ${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  const zeroOrBlue = (v: number) => <span className={v > 0 ? "font-semibold text-blue-700" : ""}>{fmt(v)}</span>;

  function setQuoteField(key: string, patch: Partial<{ qty: string; price: string }>) {
    setQuote((prev) => ({ ...prev, [key]: { ...(prev[key] ?? { qty: "", price: "" }), ...patch } }));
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
        <label className="text-xs font-medium text-black/60 dark:text-white/60">
          Filter
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Commodity, variety, pack style, label, size..."
            className="mt-0.5 block w-72 rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black"
          />
        </label>
        <label className="flex items-center gap-1.5 pb-1 text-xs">
          <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />
          Show items with nothing on hand
        </label>
      </div>

      <div className="overflow-auto rounded border border-[#9a9a9a] dark:border-white/30 bg-white text-black" style={{ maxHeight: "75vh" }}>
        <table className="w-full border-collapse whitespace-nowrap">
          <thead className="sticky top-0 z-10">
            <tr className="bg-[#ececec] dark:bg-[#323a44] text-left font-semibold">
              {["Whse", "Comm", "Var", "PStyle", "Qty/Plt", "Label", "Size", "Grade"].map((h) => (
                <th key={h} className={`${cell} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {h}
                </th>
              ))}
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              {["Phys", "Rec", "In.T", "On Alert", "Hold", "Order", "Shipped", "Avl"].map((h) => (
                <th key={h} className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {h}
                </th>
              ))}
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              {["Qty", "Price", "Amount"].map((h) => (
                <th key={h} className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {h}
                </th>
              ))}
              <th className="w-2 border-b border-r border-[#9a9a9a] dark:border-white/30 bg-[#ececec] dark:bg-[#323a44] p-0" />
              {days.map((d) => (
                <th key={d} className={`${num} border-b border-[#9a9a9a] dark:border-white/30`}>
                  {dayLabel(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              return (
                <Fragment key={g.key}>
                  {g.rows.map((r, i) => {
                    const sel = selected === r.key;
                    const bar = barColor(r.variety);
                    const prev = i > 0 ? g.rows[i - 1] : null;
                    // A column shows its value when it - or a column to its left - changed from the row above.
                    const showVar = !prev || prev.variety !== r.variety;
                    const showPstyle = showVar || prev!.pstyle !== r.pstyle;
                    const showLabel = showPstyle || prev!.label !== r.label;
                    const q = quote[r.key] ?? { qty: "", price: "" };
                    const amount = Number(q.qty) * Number(q.price);
                    return (
                      <tr key={r.key} onClick={() => setSelected(r.key)} className={`cursor-default ${sel ? "bg-[#a9a9a9] dark:bg-[#4a525c]" : "bg-white"}`}>
                        <td className={cell}>{i === 0 ? r.whse : ""}</td>
                        <td className={`${cell} ${commodityOk(r) ? "" : "bg-amber-200 p-0"}`}>
                          {!commodityOk(r) ? (
                            <select
                              value={r.rawCommodity}
                              title="Not on the Produce list - pick the right commodity"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => e.target.value && r.itemId && onItemSave(r.itemId, { commodity: e.target.value, variety: null })}
                              className="w-full bg-transparent px-1 text-[12px]"
                            >
                              <option value={r.rawCommodity}>{r.rawCommodity} (not in Produce)</option>
                              {groupNames.map((g) => (
                                <option key={g} value={g}>
                                  {g}
                                </option>
                              ))}
                            </select>
                          ) : i === 0 ? (
                            r.comm
                          ) : (
                            ""
                          )}
                        </td>
                        <td className={`${cell} ${varietyOk(r) ? "" : "bg-amber-200 p-0"}`}>
                          {!varietyOk(r) ? (
                            <select
                              value={r.rawVariety}
                              title="Not on the Produce list - pick the right variety"
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => r.itemId && onItemSave(r.itemId, { variety: e.target.value || null })}
                              className="w-full bg-transparent px-1 text-[12px]"
                            >
                              <option value={r.rawVariety}>{r.rawVariety} (not in Produce)</option>
                              {varietiesOf(r.rawCommodity).map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          ) : showVar ? (
                            r.variety
                          ) : (
                            ""
                          )}
                        </td>
                        <td className={cell}>{showPstyle ? r.pstyle : ""}</td>
                        <td className={`${cell} p-0`}>
                          {r.itemId ? (
                            <input
                              key={`${r.itemId}:${r.qtyPerPlt ?? ""}`}
                              inputMode="numeric"
                              defaultValue={r.qtyPerPlt ?? ""}
                              placeholder="-"
                              title="Cases per pallet - saved on the item"
                              onClick={(e) => e.stopPropagation()}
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
                        <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" style={{ background: bar }} />
                        <td className={num}>{fmt(r.phys)}</td>
                        <td className={num}>{fmt(r.rec)}</td>
                        <td className={num}>{fmt(r.inT)}</td>
                        <td className={num}>{zeroOrBlue(r.alert)}</td>
                        <td className={num}>{fmt(r.hold)}</td>
                        <td className={num}>{fmt(r.order)}</td>
                        <td className={num}>{fmt(r.shipped)}</td>
                        <td className={`${num} ${r.avl < 0 ? "font-semibold text-red-600" : ""}`}>{fmt(r.avl)}</td>
                        <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" style={{ background: bar }} />
                        <td className={`${cell} p-0`}>
                          <input
                            inputMode="decimal"
                            value={q.qty}
                            onChange={(e) => setQuoteField(r.key, { qty: e.target.value.replace(/[^0-9.]/g, "") })}
                            placeholder="0"
                            className="w-16 bg-transparent px-1.5 text-right text-[12px] outline-none placeholder:text-black/80"
                          />
                        </td>
                        <td className={`${cell} p-0`}>
                          <input
                            inputMode="decimal"
                            value={q.price}
                            onChange={(e) => setQuoteField(r.key, { price: e.target.value.replace(/[^0-9.]/g, "") })}
                            placeholder="0"
                            className="w-16 bg-transparent px-1.5 text-right text-[12px] outline-none placeholder:text-black/80"
                          />
                        </td>
                        <td className={num}>{Number.isFinite(amount) ? amount.toFixed(2) : "0.00"}</td>
                        <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" style={{ background: bar }} />
                        {r.byDay.map((v, d) => (
                          <td key={d} className={num}>
                            {fmt(v)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                  <tr className="bg-[#dcdcdc] dark:bg-[#3a424c] font-bold">
                    <td className={cell} colSpan={6} />
                    <td className={`${cell} font-bold`}>Sub</td>
                    <td className={cell} />
                    <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" />
                    <td className={num}>{fmt(g.total.phys)}</td>
                    <td className={num}>{fmt(g.total.rec)}</td>
                    <td className={num}>{fmt(g.total.inT)}</td>
                    <td className={num}>{zeroOrBlue(g.total.alert)}</td>
                    <td className={num}>{fmt(g.total.hold)}</td>
                    <td className={num}>{fmt(g.total.order)}</td>
                    <td className={num}>{fmt(g.total.shipped)}</td>
                    <td className={`${num} bg-[#90ee90] dark:bg-green-900/50 ${g.total.avl < 0 ? "text-red-600" : ""}`}>{fmt(g.total.avl)}</td>
                    <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" />
                    <td className={cell} colSpan={3} />
                    <td className="w-2 border-r border-[#cfcfcf] dark:border-white/15 p-0" />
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
              );
            })}
            {groups.length === 0 && (
              <tr>
                <td colSpan={colCount} className="px-3 py-6 text-center text-sm text-black/50">
                  Nothing on hand. Receive product from Inbounds, or tick &quot;Show items with nothing on hand&quot;.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
