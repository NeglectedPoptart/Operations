"use client";

import { useMemo, useState } from "react";
import type { SrCustomer, SrItem } from "@/lib/types";
import { createSalesOrderFromInventory } from "./actions";

// One line of a new sales order. A line with lots listed takes exactly those lots (and the cases entered from each);
// a line with none takes the cases entered from the oldest lots.
export interface OrderDraftLine {
  itemId: string;
  description: string;
  price: string;
  qty: string;
  lots: { lotId: string; lotNumber: string; received: string | null; free: number; qty: string }[];
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block space-y-0.5 text-[11px] font-medium text-black/60";

const itemDescription = (i: SrItem) =>
  [[i.commodity?.trim() || i.name, i.variety?.trim()].filter(Boolean).join(" - "), i.pack_style, [i.label, i.size, i.grade].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

// The next order number: one more than the highest number in use, keeping the prefix (SO-1001 -> SO-1002).
function nextOrderNumber(existing: string[]): string {
  let best = 1000;
  let prefix = "SO-";
  for (const num of existing) {
    const m = num.match(/^(.*?)(\d+)$/);
    if (m && Number(m[2]) >= best) {
      best = Number(m[2]);
      prefix = m[1];
    }
  }
  return `${prefix}${best + 1}`;
}

export default function SalesOrderModal({
  initialLines,
  items,
  customers,
  orderNumbers,
  onClose,
  onCreated,
}: {
  initialLines: OrderDraftLine[];
  items: SrItem[];
  customers: SrCustomer[];
  orderNumbers: string[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [lines, setLines] = useState(initialLines);
  const [orderNumber, setOrderNumber] = useState(() => nextOrderNumber(orderNumbers));
  const [customerId, setCustomerId] = useState("");
  const [customerPo, setCustomerPo] = useState("");
  const [shipDate, setShipDate] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openLine, setOpenLine] = useState<Set<number>>(new Set(initialLines.map((_, i) => i).filter((i) => initialLines[i].lots.length > 0)));

  const sortedItems = useMemo(() => items.filter((i) => i.active).sort((a, b) => itemDescription(a).localeCompare(itemDescription(b))), [items]);
  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));
  const lineQty = (l: OrderDraftLine) => (l.lots.length > 0 ? l.lots.reduce((s, x) => s + num(x.qty), 0) : num(l.qty));

  function patchLine(i: number, patch: Partial<OrderDraftLine>) {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  }

  function patchLot(i: number, lotId: string, qty: string) {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, lots: l.lots.map((x) => (x.lotId === lotId ? { ...x, qty } : x)) } : l)));
  }

  function addLine(itemId: string) {
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    setLines((prev) => [...prev, { itemId, description: itemDescription(item), price: "", qty: "", lots: [] }]);
  }

  async function create() {
    setError(null);
    if (lines.length === 0) return setError("Add at least one line.");
    if (lines.some((l) => !(lineQty(l) > 0))) return setError("Every line needs a quantity.");
    setBusy(true);
    try {
      const res = await createSalesOrderFromInventory({
        orderNumber,
        customerId: customerId || null,
        customerPo,
        shipDate: shipDate || null,
        notes,
        lines: lines.map((l) => ({
          itemId: l.itemId,
          price: l.price.trim() === "" ? null : num(l.price),
          qty: num(l.qty),
          lots: l.lots.map((x) => ({ lotId: x.lotId, qty: num(x.qty) })).filter((x) => x.qty > 0),
        })),
      });
      if ("error" in res) setError(res.error);
      else {
        onCreated();
        onClose();
      }
    } catch {
      setError("Couldn't create the order - try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-4xl space-y-4 rounded-xl bg-white p-5 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-lg font-bold">New sales order</h2>
          <p className="text-xs text-black/60">Add the customer, price and details. Lots you ticked on Inventory go on the order exactly as picked.</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={label}>
            Order #
            <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Customer
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={field}>
              <option value="">--</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Customer PO
            <input value={customerPo} onChange={(e) => setCustomerPo(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Ship date
            <input type="date" value={shipDate} onChange={(e) => setShipDate(e.target.value)} className={field} />
          </label>
        </div>
        <label className={label}>
          Notes
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
        </label>

        <div className="rounded-lg border border-black/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left text-xs">
              <tr>
                <th className="px-2 py-2">Item</th>
                <th className="w-28 px-2 py-2 text-right">Cases</th>
                <th className="w-28 px-2 py-2 text-right">Price</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const expanded = openLine.has(i);
                return (
                  <tr key={`${l.itemId}-${i}`} className="border-t border-black/10 align-top">
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1">
                        {l.lots.length > 0 && (
                          <button
                            onClick={() =>
                              setOpenLine((prev) => {
                                const next = new Set(prev);
                                if (next.has(i)) next.delete(i);
                                else next.add(i);
                                return next;
                              })
                            }
                            aria-expanded={expanded}
                            aria-label={expanded ? "Hide lots" : "Show lots"}
                            className="text-black/60"
                          >
                            <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 6l6 6-6 6" />
                            </svg>
                          </button>
                        )}
                        <span className="font-medium">{l.description}</span>
                        {l.lots.length > 0 && <span className="text-xs text-black/50">- {l.lots.length} lot{l.lots.length === 1 ? "" : "s"}</span>}
                      </div>
                      {l.lots.length > 0 && expanded && (
                        <table className="mt-1 w-full text-xs">
                          <tbody>
                            {l.lots.map((x) => (
                              <tr key={x.lotId} className="border-t border-black/5">
                                <td className="py-1 pl-5">Lot {x.lotNumber || "-"}</td>
                                <td className="py-1 text-black/60">{x.received ? `Received ${Number(x.received.slice(5, 7))}/${Number(x.received.slice(8, 10))}` : ""}</td>
                                <td className="py-1 text-right text-black/50">{x.free.toLocaleString("en-US")} left</td>
                                <td className="w-24 py-1 pl-2">
                                  <input inputMode="numeric" value={x.qty} onChange={(e) => patchLot(i, x.lotId, e.target.value.replace(/[^0-9.]/g, ""))} className={`${field} text-right`} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {l.lots.length > 0 ? (
                        <p className="py-1 text-right font-semibold tabular-nums">{lineQty(l).toLocaleString("en-US")}</p>
                      ) : (
                        <input inputMode="numeric" value={l.qty} onChange={(e) => patchLine(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0" className={`${field} text-right`} />
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <input inputMode="decimal" value={l.price} onChange={(e) => patchLine(i, { price: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <button onClick={() => setLines((prev) => prev.filter((_, n) => n !== i))} className="text-xs font-medium text-red-600 hover:underline" aria-label="Remove line">
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
              {lines.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-black/40">
                    No lines yet - add an item below, or tick lines on Inventory.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <select
          value=""
          onChange={(e) => e.target.value && addLine(e.target.value)}
          className={`${field} max-w-md`}
          aria-label="Add an item"
        >
          <option value="">+ Add an item...</option>
          {sortedItems.map((i) => (
            <option key={i.id} value={i.id}>
              {itemDescription(i)}
            </option>
          ))}
        </select>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm hover:bg-black/5">
            Cancel
          </button>
          <button onClick={create} disabled={busy} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
            {busy ? "Creating..." : "Create Order"}
          </button>
        </div>
      </div>
    </div>
  );
}
