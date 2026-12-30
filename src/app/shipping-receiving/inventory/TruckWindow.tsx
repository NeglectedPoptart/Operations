"use client";

import { round2 } from "@/lib/orderCharges";
import type { LoadPlan } from "@/lib/loadPlan";
import TruckMap, { type MapItem } from "./TruckMap";

// Another order that could ride on the same truck.
export interface TruckOrder {
  id: string;
  number: string;
  customer: string;
  truckId: string | null;
  drop: number | null;
  date: string;
  time: string;
  pallets: number;
  delivered: boolean;
  open: boolean;
  temp: string | null;
  vendor: string;
  loads: { product: string; pallets: number }[]; // what is on it, for the pallet map
}

export interface TruckState {
  total: string; // freight for the whole truck
  members: { orderId: string | null; drop: number; date: string; time: string }[]; // orderId null = the order being edited
  plan: LoadPlan; // which pallet goes where
}

const field = "rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const nth = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];

export default function TruckWindow({
  truck,
  orders,
  self,
  mapItems,
  onChange,
  onSelfTime,
  onClose,
}: {
  truck: TruckState;
  orders: TruckOrder[]; // the ones that can be picked
  self: { number: string; customer: string; pallets: number };
  mapItems: MapItem[];
  onChange: (next: TruckState) => void;
  onSelfTime: (date: string, time: string) => void;
  onClose: () => void;
}) {
  const palletsOf = (id: string | null) => (id === null ? self.pallets : (orders.find((o) => o.id === id)?.pallets ?? 0));
  const allPallets = truck.members.reduce((s, m) => s + palletsOf(m.orderId), 0);
  const total = Number(truck.total) || 0;

  // Drops stay numbered 1, 2, 3 ... as orders come and go.
  const renumber = (members: TruckState["members"]) => [...members].sort((a, b) => a.drop - b.drop).map((m, i) => ({ ...m, drop: i + 1 }));
  const toggle = (o: TruckOrder, on: boolean) =>
    onChange({ ...truck, members: renumber(on ? [...truck.members, { orderId: o.id, drop: truck.members.length + 1, date: o.date, time: o.time }] : truck.members.filter((m) => m.orderId !== o.id)) });
  const patch = (id: string | null, p: Partial<TruckState["members"][number]>) => onChange({ ...truck, members: truck.members.map((m) => (m.orderId === id ? { ...m, ...p } : m)) });
  // Picking a drop number swaps with whoever had it.
  const setDrop = (id: string | null, drop: number) => {
    const mine = truck.members.find((m) => m.orderId === id)!.drop;
    onChange({ ...truck, members: truck.members.map((m) => (m.orderId === id ? { ...m, drop } : m.drop === drop ? { ...m, drop: mine } : m)) });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={onClose}>
      <div className="w-full max-w-4xl space-y-3 rounded-xl bg-white p-4 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold">Orders on this truck</h3>
        <label className="block text-xs font-medium">
          Total freight for the truck
          <input inputMode="decimal" value={truck.total} onChange={(e) => onChange({ ...truck, total: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} ml-2 w-32`} />
          {total > 0 && allPallets > 0 && (
            <span className="ml-3 text-black/60">
              {allPallets} pallets · {money(round2(total / allPallets))} a pallet
            </span>
          )}
        </label>

        <table className="w-full text-sm">
          <thead className="text-left text-xs">
            <tr>
              <th className="px-1 py-1">Drops</th>
              <th className="px-1">Order</th>
              <th className="px-1 text-right">Pallets</th>
              <th className="px-1 text-right">Freight share</th>
              <th className="px-1">Day</th>
              <th className="px-1">Time / hours</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {[...truck.members]
              .sort((a, b) => a.drop - b.drop)
              .map((m) => {
                const o = orders.find((x) => x.id === m.orderId);
                return (
                  <tr key={m.orderId ?? "self"} className="border-t border-black/10">
                    <td className="px-1 py-1">
                      <select value={m.drop} onChange={(e) => setDrop(m.orderId, Number(e.target.value))} className={field}>
                        {truck.members.map((_, i) => (
                          <option key={i} value={i + 1}>
                            {nth[i + 1] ?? `${i + 1}th`}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1">
                      <b>{m.orderId === null ? self.number : o?.number}</b> {m.orderId === null ? self.customer : o?.customer}
                      {m.orderId === null && <span className="ml-1 text-[10px] text-black/50">this order</span>}
                      {truck.members.length > 1 && m.drop === truck.members.length && <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-semibold">In the nose · gets the recorder</span>}
                    </td>
                    <td className="px-1 text-right">{palletsOf(m.orderId)}</td>
                    <td className="px-1 text-right tabular-nums">{allPallets > 0 ? money(round2((total * palletsOf(m.orderId)) / allPallets)) : "-"}</td>
                    <td className="px-1">
                      <input type="date" value={m.date} onChange={(e) => (patch(m.orderId, { date: e.target.value }), m.orderId === null && onSelfTime(e.target.value, m.time))} className={field} />
                    </td>
                    <td className="px-1">
                      <input value={m.time} onChange={(e) => (patch(m.orderId, { time: e.target.value }), m.orderId === null && onSelfTime(m.date, e.target.value))} placeholder="11:00 AM" className={`${field} w-28`} />
                    </td>
                    <td className="px-1 text-right">
                      {o && (
                        <button onClick={() => toggle(o, false)} className="text-red-600" aria-label="Take off the truck">
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>

        {truck.members.length > 1 && (
          <div>
            <div className="mb-1 text-xs font-semibold">Where the pallets go - pick a product, then click the spots</div>
            <TruckMap plan={truck.plan} items={mapItems} onChange={(plan) => onChange({ ...truck, plan })} />
          </div>
        )}

        <div>
          <div className="text-xs font-semibold">Add an order (open delivered orders)</div>
          <div className="max-h-44 overflow-y-auto rounded border border-black/10">
            {orders
              .filter((o) => !truck.members.some((m) => m.orderId === o.id))
              .map((o) => (
                <button key={o.id} onClick={() => toggle(o, true)} className="flex w-full gap-3 border-b border-black/5 px-2 py-1.5 text-left text-sm hover:bg-green-50">
                  <b>{o.number}</b>
                  <span className="flex-1">{o.customer}</span>
                  <span className="text-black/50">
                    {o.date ? `${o.date.slice(5, 7)}/${o.date.slice(8, 10)}` : ""} · {o.pallets} plt
                  </span>
                </button>
              ))}
            {orders.every((o) => truck.members.some((m) => m.orderId === o.id)) && <p className="px-2 py-2 text-xs text-black/50">No other open delivered orders. Save the other order as Delivered first.</p>}
          </div>
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
