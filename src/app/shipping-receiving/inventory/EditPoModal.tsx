"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { inAndOut, palletsFor, poCost, type MoneyLine, type PoCharge } from "@/lib/orderCharges";
import PoCharges, { type PoData } from "./PoCharges";
import type { SrItem, SrPoLine, SrPurchaseOrder, SrVendor } from "@/lib/types";
import { deletePurchaseOrder, receivePoLine } from "../po-entry/actions";
import { savePurchaseOrder } from "./actions";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block space-y-0.5 text-[11px] font-medium text-black/60";
const lc = (v: string) => v.trim().toLowerCase();

export const itemLabel = (i: SrItem) =>
  [[i.commodity || i.name, i.variety].filter(Boolean).join(" - "), i.pack_style, [i.label, i.size, i.grade].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

interface Line {
  id: string | null; // null = added here
  product: string;
  qty: string;
  cost: string;
  received: number;
  itemId: string | null;
}

// Opens a purchase order from the Inventory grid: change it, receive product on it, or delete it.
export default function EditPoModal({ po, lines, items, vendors, warehouse, data, onClose, onChanged }: { data: PoData; po: SrPurchaseOrder; lines: SrPoLine[]; items: SrItem[]; vendors: SrVendor[]; warehouse: string; onClose: () => void; onChanged: () => void }) {
  const confirm = useConfirm();
  const byId = new Map(items.map((i) => [i.id, i]));
  const [poNumber, setPoNumber] = useState(po.po_number);
  const [vendorText, setVendorText] = useState(vendors.find((v) => v.id === po.vendor_id)?.name ?? "");
  const [orderDate, setOrderDate] = useState(po.order_date ?? "");
  const [notes, setNotes] = useState(po.notes ?? "");
  const [rows, setRows] = useState<Line[]>(() =>
    [...lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => {
        const item = l.item_id ? byId.get(l.item_id) : undefined;
        return { id: l.id, itemId: l.item_id, product: item ? itemLabel(item) : "", qty: l.qty_ordered != null ? String(l.qty_ordered) : "", cost: l.unit_cost != null ? String(l.unit_cost) : "", received: l.qty_received ?? 0 };
      }),
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [goingTo, setGoingTo] = useState(po.warehouse ?? warehouse);
  const [charges, setCharges] = useState<PoCharge[]>(() => data.poCharges.filter((c) => c.po_id === po.id && !c.auto_key));
  const [tab, setTab] = useState<"products" | "charges">("products");
  const [receiving, setReceiving] = useState<{ index: number; qty: string; lot: string; whse: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const anyReceived = lines.some((l) => (l.qty_received ?? 0) > 0);

  const patch = (i: number, p: Partial<Line>) => setRows((prev) => prev.map((l, n) => (n === i ? { ...l, ...p } : l)));
  // The product box keeps the line's item unless a different one is picked.
  const itemFor = (l: Line) => {
    const current = l.itemId ? byId.get(l.itemId) : undefined;
    if (current && lc(itemLabel(current)) === lc(l.product)) return current.id;
    return items.find((i) => lc(itemLabel(i)) === lc(l.product))?.id ?? null;
  };

  const moneyLines: MoneyLine[] = rows.map((l, i) => {
    const item = byId.get(itemFor(l) ?? "");
    return { position: i + 1, product: l.product, cases: Number(l.qty) || 0, price: l.cost.trim() === "" ? null : Number(l.cost), perPallet: item?.qty_per_pallet ?? null };
  });
  const auto = inAndOut(goingTo, palletsFor(moneyLines), data.chargeTypes, data.warehouses, data.warehousePrices);
  const costs = poCost(moneyLines, auto ? [auto, ...charges] : charges);

  async function run(work: () => Promise<string | null>) {
    setError(null);
    setBusy(true);
    try {
      const problem = await work();
      if (problem) setError(problem);
      else {
        onChanged();
        onClose();
      }
    } catch {
      setError("That didn't save - try again.");
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      if (!poNumber.trim()) return "The PO needs a number.";
      const vendor = vendors.find((v) => lc(v.name) === lc(vendorText));
      if (vendorText.trim() && !vendor) return "That vendor isn't in the list - pick one of the suggestions, or clear the box.";
      for (const [n, l] of rows.entries()) {
        if (!itemFor(l)) return `Line ${n + 1}: pick a product from the suggestions.`;
        if (!(Number(l.qty) > 0)) return `Line ${n + 1}: enter the cases.`;
        if (Number(l.qty) < l.received) return `Line ${n + 1}: ${l.received} cases are already received - it can't go below that.`;
      }
      if (charges.length > 0 && moneyLines.some((l) => !l.perPallet)) return "Charges are split by pallet - every product needs a Qty per pallet.";
      const res = await savePurchaseOrder({
        warehouse: goingTo,
        charges,
        id: po.id,
        poNumber,
        vendorId: vendor?.id ?? null,
        orderDate: orderDate || null,
        notes,
        lines: rows.map((l) => ({ id: l.id, itemId: itemFor(l)!, qty: Number(l.qty), unitCost: l.cost.trim() === "" ? null : Number(l.cost) })),
        removed,
      });
      return "error" in res ? res.error : null;
    });

  const receive = () =>
    run(async () => {
      const r = receiving!;
      const line = lines.find((l) => l.id === rows[r.index].id)!;
      const qty = Number(r.qty);
      if (!(qty > 0)) return "Enter the cases received.";
      await receivePoLine(line.id, po.id, line.item_id, po.vendor_id, qty, line.unit_cost, r.lot.trim(), r.whse.trim());
      return null;
    });

  async function remove() {
    if (!(await confirm(`Delete PO ${po.po_number} and all its lines?`))) return;
    await run(async () => {
      await deletePurchaseOrder(po.id);
      return null;
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-4xl space-y-3 rounded-xl bg-white p-5 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">Purchase order {po.po_number}</h2>
        <style>{"input[data-pick]::-webkit-calendar-picker-indicator { display: none !important; }"}</style>
        <div className="grid gap-3 sm:grid-cols-5">
          <label className={label}>
            PO #
            <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Vendor
            <input list="edit-po-vendors" data-pick value={vendorText} onChange={(e) => setVendorText(e.target.value)} autoComplete="off" className={field} />
            <datalist id="edit-po-vendors">
              {vendors.map((v) => (
                <option key={v.id} value={v.name} />
              ))}
            </datalist>
          </label>
          <label className={label}>
            Order date
            <input type="date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Going to
            <select value={goingTo} onChange={(e) => setGoingTo(e.target.value)} className={field}>
              {[...new Set([goingTo, ...data.warehouses.map((w) => w.name)])].filter(Boolean).map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </label>
        </div>

        <datalist id="edit-po-items">
          {items.map((i) => (
            <option key={i.id} value={itemLabel(i)} />
          ))}
        </datalist>
        <div className="flex gap-1 border-b border-black/10">
          {(
            [
              ["products", "Products"],
              ["charges", `Charges (${charges.length + (auto ? 1 : 0)})`],
            ] as const
          ).map(([id, title]) => (
            <button key={id} type="button" onClick={() => setTab(id)} className={`-mb-px border-b-2 px-4 py-1.5 text-sm font-semibold ${tab === id ? "border-green-600 text-green-700" : "border-transparent text-black/50"}`}>
              {title}
            </button>
          ))}
        </div>
        {tab === "charges" && <PoCharges data={data} warehouse={goingTo} lines={moneyLines} auto={auto} charges={charges} onChange={setCharges} />}
        <table hidden={tab !== "products"} className="w-full text-sm">
          <thead className="bg-black/5 text-left text-xs">
            <tr>
              {["Product", "Cases", "Price", "Cost price", "Received", ""].map((h, i) => (
                <th key={i} className="px-1.5 py-2">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={l.id ?? `new-${i}`} className="border-t border-black/10">
                <td className="px-1 py-1">
                  {/* A line with product already received keeps its product. */}
                  <input list="edit-po-items" data-pick value={l.product} disabled={l.received > 0} onChange={(e) => patch(i, { product: e.target.value })} autoComplete="off" placeholder="Type to search products" className={`${field} disabled:bg-black/5`} />
                </td>
                <td className="w-24 px-1 py-1">
                  <input inputMode="numeric" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} className={`${field} text-right`} />
                </td>
                <td className="w-24 px-1 py-1">
                  <input inputMode="decimal" value={l.cost} onChange={(e) => patch(i, { cost: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
                </td>
                <td className="w-24 px-1.5 py-1 text-right font-semibold tabular-nums">{costs[i]?.costPrice == null ? "-" : costs[i].costPrice!.toFixed(4)}</td>
                <td className="w-20 px-1.5 py-1 text-right tabular-nums">{l.received || ""}</td>
                <td className="w-36 whitespace-nowrap px-1 py-1 text-right text-xs">
                  {l.id && Number(l.qty) > l.received && (
                    <button onClick={() => setReceiving({ index: i, qty: String(Number(l.qty) - l.received), lot: "", whse: goingTo })} className="rounded border border-green-600 px-2 py-0.5 font-semibold text-green-700 hover:bg-green-50">
                      Receive
                    </button>
                  )}
                  {l.received === 0 && rows.length > 1 && (
                    <button
                      onClick={() => {
                        if (l.id) setRemoved((p) => [...p, l.id!]);
                        setRows((p) => p.filter((_, n) => n !== i));
                        setReceiving(null);
                      }}
                      className="ml-2 text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button hidden={tab !== "products"} onClick={() => setRows((p) => [...p, { id: null, itemId: null, product: "", qty: "", cost: "", received: 0 }])} className="rounded-md border border-green-600 px-3 py-1 text-sm font-medium text-green-700 hover:bg-green-50">
          + Add line
        </button>

        {receiving && (
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-green-600 bg-green-50 p-3">
            <p className="w-full text-xs font-semibold">Receive {rows[receiving.index]?.product} - uses the line as last saved.</p>
            <label className={label}>
              Cases
              <input inputMode="numeric" value={receiving.qty} onChange={(e) => setReceiving({ ...receiving, qty: e.target.value.replace(/[^0-9.]/g, "") })} className={`${field} w-24`} />
            </label>
            <label className={label}>
              Lot #
              <input value={receiving.lot} onChange={(e) => setReceiving({ ...receiving, lot: e.target.value })} className={`${field} w-32`} />
            </label>
            <label className={label}>
              Warehouse
              <input value={receiving.whse} onChange={(e) => setReceiving({ ...receiving, whse: e.target.value })} className={`${field} w-40`} />
            </label>
            <button disabled={busy} onClick={() => void receive()} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
              Receive now
            </button>
            <button onClick={() => setReceiving(null)} className="text-sm text-black/60 hover:underline">
              Cancel
            </button>
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center gap-2">
          {!anyReceived && (
            <button disabled={busy} onClick={() => void remove()} className="mr-auto text-sm font-medium text-red-600 hover:underline">
              Delete PO
            </button>
          )}
          <button onClick={onClose} disabled={busy} className="ml-auto rounded-md border border-black/20 px-3 py-1.5 text-sm hover:bg-black/5">
            Close
          </button>
          <button onClick={() => void save()} disabled={busy} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
            {busy ? "Saving..." : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
