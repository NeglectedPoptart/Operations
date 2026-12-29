"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import type { SrCustomer, SrItem, SrSalesOrder, SrSoLine } from "@/lib/types";
import { deleteSalesOrder } from "../order-entry/actions";
import { saveSalesOrder } from "./actions";
import { itemLabel } from "./EditPoModal";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block space-y-0.5 text-[11px] font-medium text-black/60";
const lc = (v: string) => v.trim().toLowerCase();

interface Line {
  id: string | null; // null = added here
  itemId: string | null;
  product: string;
  qty: string;
  price: string;
  shipped: number;
}

// Opens a sales order from the Inventory grid: change it, or delete it while nothing has shipped.
export default function EditSoModal({ order, lines, items, customers, onClose, onChanged }: { order: SrSalesOrder; lines: SrSoLine[]; items: SrItem[]; customers: SrCustomer[]; onClose: () => void; onChanged: () => void }) {
  const confirm = useConfirm();
  const byId = new Map(items.map((i) => [i.id, i]));
  const [orderNumber, setOrderNumber] = useState(order.order_number);
  const [customerText, setCustomerText] = useState(customers.find((c) => c.id === order.customer_id)?.name ?? "");
  const [customerPo, setCustomerPo] = useState(order.customer_po ?? "");
  const [shipDate, setShipDate] = useState(order.ship_date ?? "");
  const [notes, setNotes] = useState(order.notes ?? "");
  const [rows, setRows] = useState<Line[]>(() =>
    [...lines]
      .sort((a, b) => a.position - b.position)
      .map((l) => {
        const item = l.item_id ? byId.get(l.item_id) : undefined;
        return { id: l.id, itemId: l.item_id, product: item ? itemLabel(item) : "", qty: l.qty_ordered != null ? String(l.qty_ordered) : "", price: l.unit_price != null ? String(l.unit_price) : "", shipped: l.qty_shipped ?? 0 };
      }),
  );
  const [removed, setRemoved] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const anyShipped = lines.some((l) => (l.qty_shipped ?? 0) > 0);

  const patch = (i: number, p: Partial<Line>) => setRows((prev) => prev.map((l, n) => (n === i ? { ...l, ...p } : l)));
  // The product box keeps the line's item unless a different one is picked.
  const itemFor = (l: Line) => {
    const current = l.itemId ? byId.get(l.itemId) : undefined;
    if (current && lc(itemLabel(current)) === lc(l.product)) return current.id;
    return items.find((i) => lc(itemLabel(i)) === lc(l.product))?.id ?? null;
  };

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
      if (!orderNumber.trim()) return "The order needs a number.";
      const customer = customers.find((c) => lc(c.name) === lc(customerText));
      if (customerText.trim() && !customer) return "That customer isn't in the list - pick one of the suggestions, or clear the box.";
      for (const [n, l] of rows.entries()) {
        if (!itemFor(l)) return `Line ${n + 1}: pick a product from the suggestions.`;
        if (!(Number(l.qty) > 0)) return `Line ${n + 1}: enter the cases.`;
        if (Number(l.qty) < l.shipped) return `Line ${n + 1}: ${l.shipped} cases already shipped - it can't go below that.`;
      }
      const res = await saveSalesOrder({
        id: order.id,
        orderNumber,
        customerId: customer?.id ?? null,
        customerPo,
        shipDate: shipDate || null,
        notes,
        lines: rows.map((l) => ({ id: l.id, itemId: itemFor(l)!, qty: Number(l.qty), price: l.price.trim() === "" ? null : Number(l.price) })),
        removed,
      });
      return "error" in res ? res.error : null;
    });

  async function remove() {
    if (!(await confirm(`Delete order ${order.order_number} and all its lines?`))) return;
    await run(async () => {
      await deleteSalesOrder(order.id);
      return null;
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-4xl space-y-3 rounded-xl bg-white p-5 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold">Sales order {order.order_number}</h2>
        <style>{"input[data-pick]::-webkit-calendar-picker-indicator { display: none !important; }"}</style>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className={label}>
            Order #
            <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Customer
            <input list="edit-so-customers" data-pick value={customerText} onChange={(e) => setCustomerText(e.target.value)} autoComplete="off" className={field} />
            <datalist id="edit-so-customers">
              {customers.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
          </label>
          <label className={label}>
            Customer PO
            <input value={customerPo} onChange={(e) => setCustomerPo(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Ship date
            <input type="date" value={shipDate} onChange={(e) => setShipDate(e.target.value)} className={field} />
          </label>
          <label className={`${label} sm:col-span-4`}>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </label>
        </div>

        <datalist id="edit-so-items">
          {items.map((i) => (
            <option key={i.id} value={itemLabel(i)} />
          ))}
        </datalist>
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left text-xs">
            <tr>
              {["Product", "Cases", "Price", "Shipped", ""].map((h, i) => (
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
                  {/* A line with product already shipped keeps its product. */}
                  <input list="edit-so-items" data-pick value={l.product} disabled={l.shipped > 0} onChange={(e) => patch(i, { product: e.target.value })} autoComplete="off" placeholder="Type to search products" className={`${field} disabled:bg-black/5`} />
                </td>
                <td className="w-24 px-1 py-1">
                  <input inputMode="numeric" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} className={`${field} text-right`} />
                </td>
                <td className="w-24 px-1 py-1">
                  <input inputMode="decimal" value={l.price} onChange={(e) => patch(i, { price: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
                </td>
                <td className="w-20 px-1.5 py-1 text-right tabular-nums">{l.shipped || ""}</td>
                <td className="w-20 px-1 py-1 text-right text-xs">
                  {l.shipped === 0 && rows.length > 1 && (
                    <button
                      onClick={() => {
                        if (l.id) setRemoved((p) => [...p, l.id!]);
                        setRows((p) => p.filter((_, n) => n !== i));
                      }}
                      className="text-red-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button onClick={() => setRows((p) => [...p, { id: null, itemId: null, product: "", qty: "", price: "", shipped: 0 }])} className="rounded-md border border-green-600 px-3 py-1 text-sm font-medium text-green-700 hover:bg-green-50">
          + Add line
        </button>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex items-center gap-2">
          {!anyShipped && (
            <button disabled={busy} onClick={() => void remove()} className="mr-auto text-sm font-medium text-red-600 hover:underline">
              Delete order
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
