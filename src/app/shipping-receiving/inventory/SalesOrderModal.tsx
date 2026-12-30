"use client";

import { useState, type ReactNode } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import SearchSelect from "@/components/SearchSelect";
import { SO_FIRST_NUMBER, autoCharges, autoNotes, flatTotal, nextNumber, fobPrice, linePallets, palletsFor, productTotal, round2, truckNote, type TruckShare, type BagPlan, type ChargeType, type MoneyLine, type OrderCharge, type OrderNote, type Warehouse, type WarehousePrice } from "@/lib/orderCharges";
import type { Customer, SrItem, SrSalesOrder, SrSoLine } from "@/lib/types";
import { deleteSalesOrder } from "../order-entry/actions";
import { leaveTruck, saveOrder } from "./actions";
import TruckWindow, { type TruckOrder, type TruckState } from "./TruckWindow";
import TruckMap, { type MapItem } from "./TruckMap";
import { validLoad, type LoadPlan } from "@/lib/loadPlan";
import ChargesWindow from "./ChargesWindow";
import DocumentTab from "../documents/DocumentTab";

// One line of a sales order. A new line with lots listed takes exactly those lots; with none it takes the oldest.
export interface OrderDraftLine {
  id?: string | null; // set when the line is already saved
  itemId: string;
  description: string;
  price: string;
  qty: string;
  lots: { lotId: string; lotNumber: string; received: string | null; free: number; qty: string }[];
  shipped?: number;
  pallets?: string; // typed over the cases / qty per pallet figure
  lotNote?: string; // the lots a saved line already has
}

export interface OrderData {
  customers: Customer[];
  chargeTypes: ChargeType[];
  warehouses: Warehouse[];
  warehousePrices: WarehousePrice[];
  vendorNames: string[];
  truckOrders: TruckOrder[];
  trucks: { id: string; total: number; plan?: LoadPlan | null }[];
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block space-y-0.5 text-[11px] font-medium text-black/60";
const big = "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-base text-black";
const bigLabel = "block space-y-1 text-xs font-medium text-black/60";
const choice = (on: boolean) => `rounded-xl border-2 px-4 py-4 text-base font-semibold ${on ? "border-green-600 bg-green-600 text-white" : "border-black/15 hover:bg-black/5"}`;

// The window shows one of these at a time, picked from the menu on its left.
const SECTIONS = [
  { id: "customer", title: "Customer" },
  { id: "delivery", title: "Delivery" },
  { id: "items", title: "Items" },
  { id: "charges", title: "Charges" },
  { id: "notes", title: "Notes" },
  { id: "documents", title: "Documents" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];
const lc = (v: string) => v.trim().toLowerCase();
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? 0 : Number(v));

export const itemDescription = (i: SrItem) =>
  [[i.commodity?.trim() || i.name, i.variety?.trim()].filter(Boolean).join(" - "), i.pack_style, [i.label, i.size, i.grade].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

const NOTE_BOXES = [
  { key: "cs", label: "CS", title: "Confirmation of sale" },
  { key: "lc", label: "LC", title: "Loading chart (the shed)" },
  { key: "bol", label: "BOL", title: "Bill of lading (the driver)" },
  { key: "fs", label: "FS", title: "Freight sheet / rate con (the carrier)" },
] as const;
const emptyNote = (): OrderNote => ({ text: "", cs: false, lc: false, bol: false, fs: false });

export default function SalesOrderModal({
  order,
  savedCharges = [],
  initialLines,
  items,
  data,
  orderNumbers,
  renderPicker,
  onClose,
  onSaved,
}: {
  order?: SrSalesOrder;
  savedCharges?: OrderCharge[];
  initialLines: OrderDraftLine[];
  items: SrItem[];
  data: OrderData;
  orderNumbers: string[];
  renderPicker: (onPick: (lines: OrderDraftLine[]) => void, onClose: () => void) => ReactNode;
  onClose: () => void;
  onSaved: () => void;
}) {
  const confirm = useConfirm();
  const { customers, chargeTypes, warehouses, warehousePrices, vendorNames, truckOrders, trucks } = data;
  const defaultHouse = warehouses.find((w) => w.is_default) ?? warehouses[0];
  const [lines, setLines] = useState(initialLines);
  const [removed, setRemoved] = useState<string[]>([]);
  const [orderNumber, setOrderNumber] = useState(() => order?.order_number ?? nextNumber(orderNumbers, SO_FIRST_NUMBER));
  const [customerName, setCustomerName] = useState(customers.find((c) => c.id === order?.db_customer_id)?.name ?? "");
  const [customerPo, setCustomerPo] = useState(order?.customer_po ?? "");
  const [shipDate, setShipDate] = useState(order?.ship_date ?? "");
  const [warehouseId, setWarehouseId] = useState(order?.warehouse_id ?? defaultHouse?.id ?? "");
  const [shipTo, setShipTo] = useState(order?.ship_to ?? "");
  const [buyer, setBuyer] = useState(order?.buyer ?? "");
  const [payTerms, setPayTerms] = useState(order?.pay_terms ?? "");
  const [delivered, setDelivered] = useState(order?.sales_terms === "delivered");
  const [deliveryType, setDeliveryType] = useState<"appt" | "fcfs">(order?.delivery_type === "fcfs" ? "fcfs" : "appt");
  const [deliveryDate, setDeliveryDate] = useState(order?.delivery_date ?? "");
  const [deliveryTime, setDeliveryTime] = useState(order?.delivery_time ?? "");
  const [freightVendor, setFreightVendor] = useState(order?.freight_vendor ?? "");
  const [freightCost, setFreightCost] = useState(order?.freight_cost != null ? String(order.freight_cost) : "");
  const [temp, setTemp] = useState<"gps" | "nongps" | null>(order?.temp_recorder === "gps" || order?.temp_recorder === "nongps" ? order.temp_recorder : null);
  const [bags, setBags] = useState<BagPlan | null>(order?.bags ?? null);
  const [manual, setManual] = useState<OrderCharge[]>(() => savedCharges.filter((c) => !c.auto_key));
  const [notes, setNotes] = useState<OrderNote[]>(() => {
    const kept = (order?.order_notes ?? []).filter((n) => !n.auto);
    if (kept.length > 0) return kept;
    // A note written before notes had check boxes stays internal.
    return order?.notes && !(order.order_notes ?? []).length ? [{ ...emptyNote(), text: order.notes }] : [emptyNote()];
  });
  const [tab, setTab] = useState<Section>("customer");
  const [truck, setTruck] = useState<TruckState | null>(() =>
    order?.truck_id
      ? {
          total: String(trucks.find((t) => t.id === order.truck_id)?.total || ""),
          members: truckOrders.filter((o) => o.truckId === order.truck_id).map((o) => ({ orderId: o.id === order.id ? null : o.id, drop: o.drop ?? 1, date: o.date, time: o.time })),
          plan: (() => {
            const saved = trucks.find((t) => t.id === order.truck_id)?.plan;
            return { spots: saved?.spots ?? 26, load: (saved?.load ?? []).map((s) => ({ ...s, orderId: s.orderId === order.id ? null : s.orderId })) };
          })(),
        }
      : null,
  );
  const [truckOpen, setTruckOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusNote, setFocusNote] = useState<number | null>(null);

  const itemOf = (id: string) => items.find((i) => i.id === id);
  const lineQty = (l: OrderDraftLine) => (l.lots.length > 0 ? l.lots.reduce((s, x) => s + num(x.qty), 0) : num(l.qty));
  const moneyLines: MoneyLine[] = lines.map((l, i) => {
    const item = itemOf(l.itemId);
    return { position: i + 1, product: l.description, cases: lineQty(l), price: l.price.trim() === "" ? null : num(l.price), perPallet: item?.qty_per_pallet ?? null, pallets: l.pallets?.trim() ? num(l.pallets) : null };
  });

  // Sharing a truck: freight goes by pallet across its orders, the recorder and dispatch split evenly.
  const linked = delivered && truck && truck.members.length > 1 ? truck : null;
  const mine = linked?.members.find((m) => m.orderId === null);
  const others = linked?.members.filter((m) => m.orderId !== null) ?? [];
  const share: TruckShare | null = linked
    ? { orders: linked.members.length, otherPallets: others.reduce((s, m) => s + (truckOrders.find((o) => o.id === m.orderId)?.pallets ?? 0), 0), last: mine?.drop === linked.members.length }
    : null;
  const freightTotal = linked ? linked.total : freightCost;
  const loadNote = linked ? truckNote(linked.members.map((m) => ({ orderNumber: m.orderId === null ? orderNumber : (truckOrders.find((o) => o.id === m.orderId)?.number ?? ""), drop: m.drop })), orderNumber) : null;

  // The bag warehouse's own price for bags, when its profile has one.
  const house = warehouses.find((w) => lc(w.name) === lc(bags?.vendor ?? ""));
  const types = chargeTypes.map((t) => {
    const own = t.code === "bags" ? warehousePrices.find((p) => p.warehouse_id === house?.id && p.charge_type_id === t.id) : undefined;
    return own ? { ...t, cost: Number(own.cost) } : t;
  });
  const auto = autoCharges({ delivered, temp, bags, freightVendor, freightCost: num(freightTotal) || null, lines: moneyLines, types, truck: share });
  const manualNow = delivered ? manual : manual.map((c) => ({ ...c, method: "flat" as const }));
  const charges = [...auto, ...manualNow];
  const derivedNotes = [...(loadNote ? [loadNote] : []), ...autoNotes(temp, bags, moneyLines, share)];
  const vendors = [...new Set([...warehouses.map((w) => w.name), ...vendorNames])];

  // Every order's products on this truck, in drop order, for the pallet map.
  const mapItems: MapItem[] = [...(linked?.members ?? [])]
    .sort((a, b) => a.drop - b.drop)
    .flatMap((m) => {
      const other = truckOrders.find((o) => o.id === m.orderId);
      const loads = m.orderId === null ? moneyLines.map((l) => ({ product: l.product, pallets: linePallets(l) })) : (other?.loads ?? []);
      // The same product on two lines is one entry.
      const byProduct = new Map<string, number>();
      for (const l of loads) byProduct.set(l.product, (byProduct.get(l.product) ?? 0) + l.pallets);
      return [...byProduct].filter(([, pallets]) => pallets > 0).map(([product, pallets]) => ({ orderId: m.orderId, product, pallets: Math.ceil(pallets), drop: m.drop, order: m.orderId === null ? orderNumber : (other?.number ?? ""), customer: m.orderId === null ? customerName : (other?.customer ?? "") }));
    });

  const patchLine = (i: number, p: Partial<OrderDraftLine>) => setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...p } : l)));
  const patchNote = (i: number, p: Partial<OrderNote>) => setNotes((prev) => prev.map((x, n) => (n === i ? { ...x, ...p } : x)));

  function pickCustomer(name: string) {
    setCustomerName(name);
    const c = customers.find((x) => x.name === name);
    if (!c) return;
    setShipTo(c.ship_address ?? c.bill_address ?? "");
    setBuyer(c.buyer ?? "");
    setPayTerms(c.terms ?? "");
  }

  function removeLine(i: number) {
    const l = lines[i];
    if (l.id) setRemoved((p) => [...p, l.id!]);
    setLines((prev) => prev.filter((_, n) => n !== i));
    // Bag lines are remembered by position.
    setBags((b) => (b ? { ...b, lines: b.lines.filter((p) => p !== i + 1).map((p) => (p > i + 1 ? p - 1 : p)) } : b));
  }

  async function save() {
    setError(null);
    const stop = (section: Section, message: string) => {
      setTab(section);
      setError(message);
    };
    if (!orderNumber.trim()) return stop("customer", "Enter the order number.");
    if (!customerName) return stop("customer", "Pick the customer.");
    if (lines.length === 0) return stop("items", "Add at least one item.");
    if (lines.some((l) => !(lineQty(l) > 0))) return stop("items", "Every line needs a quantity.");
    if (delivered) {
      if (moneyLines.some((l) => !l.price)) return stop("items", "A delivered order needs a delivered price on every line.");
      if (!freightVendor) return stop("delivery", "Pick the delivered vendor (who is hauling it).");
      if (!deliveryDate) return stop("delivery", "Enter the delivery day.");
      if (!deliveryTime.trim()) return stop("delivery", deliveryType === "appt" ? "Enter the appointment time." : "Enter the receiving hours.");
      if (num(freightTotal) > 0 && moneyLines.some((l) => linePallets(l) === 0)) return stop("items", "Freight is split by pallet - type the pallets on the lines that have none.");
    }
    setBusy(true);
    try {
      const res = await saveOrder({
        id: order?.id ?? null,
        orderNumber,
        customerName,
        customerPo,
        shipDate: shipDate || null,
        warehouseId: warehouseId || null,
        shipTo,
        buyer,
        payTerms,
        delivered,
        deliveryType: delivered ? deliveryType : null,
        deliveryDate: delivered ? deliveryDate || null : null,
        deliveryTime: delivered ? deliveryTime : "",
        freightVendor: delivered ? freightVendor : "",
        freightCost: delivered ? num(freightTotal) || null : null,
        truck: linked ? { totalFreight: num(linked.total), plan: { spots: linked.plan.spots, load: validLoad(linked.plan, mapItems) }, members: linked.members.map((m) => (m.orderId === null ? { ...m, date: deliveryDate || null, time: deliveryTime } : { ...m, date: m.date || null })) } : null,
        temp,
        bags: bags && bags.lines.length > 0 ? bags : null,
        notes: [...notes.filter((n) => n.text.trim()), ...derivedNotes],
        charges,
        removed,
        lines: lines.map((l) => ({ id: l.id ?? null, itemId: l.itemId, price: l.price.trim() === "" ? null : num(l.price), qty: lineQty(l), pallets: l.pallets?.trim() ? num(l.pallets) : null, lots: l.lots.map((x) => ({ lotId: x.lotId, qty: num(x.qty) })).filter((x) => x.qty > 0) })),
      });
      if ("error" in res) setError(res.error);
      else {
        onSaved();
        onClose();
      }
    } catch {
      setError("Couldn't save the order - try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!order || !(await confirm(`Delete order ${order.order_number} and all its lines?`))) return;
    setBusy(true);
    if (order.truck_id) await leaveTruck(order.id);
    await deleteSalesOrder(order.id);
    onSaved();
    onClose();
  }

  const toggle = (on: boolean) => `rounded-md border px-3 py-1 text-sm font-medium ${on ? "border-green-600 bg-green-600 text-white" : "border-black/20 hover:bg-black/5"}`;
  const bagPallets = bags ? (bags.pallets ?? palletsFor(moneyLines.filter((l) => bags.lines.includes(l.position)))) : 0;
  const anyShipped = lines.some((l) => (l.shipped ?? 0) > 0);
  // Green tick = filled in, amber ring = still needs something, faint = nothing required.
  const done: Partial<Record<Section, boolean>> = {
    customer: !!customerName && !!orderNumber.trim(),
    delivery: !delivered || (!!freightVendor && !!deliveryDate && !!deliveryTime.trim()),
    items: lines.length > 0 && lines.every((l) => lineQty(l) > 0 && (!delivered || num(l.price) > 0)),
  };
  const counts: Partial<Record<Section, number>> = { items: lines.length, charges: charges.length, notes: notes.filter((n) => n.text.trim()).length + derivedNotes.length };
  // Next walks the sections in order; Documents is left out of the walk.
  const at = SECTIONS.findIndex((s) => s.id === tab);
  const next = at < SECTIONS.length - 2 ? SECTIONS[at + 1] : null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-8">
      <div className="w-full max-w-6xl space-y-4 rounded-2xl bg-white p-5 text-black shadow-2xl">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-bold">{order ? `Sales order ${order.order_number}` : `New sales order ${orderNumber}`}</h2>
          <span className="truncate text-sm text-black/60">{customerName || "No customer yet"}</span>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row">
          <nav className="flex shrink-0 gap-1 overflow-x-auto sm:w-44 sm:flex-col">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setTab(s.id)}
                className={`flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2.5 text-left text-sm font-semibold ${tab === s.id ? "bg-green-600 text-white" : "border border-black/10 hover:bg-black/5"}`}
              >
                <span aria-hidden="true" className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] ${done[s.id] === true ? "bg-green-600 text-white ring-1 ring-white" : done[s.id] === false ? "border-2 border-amber-500" : "border border-current opacity-40"}`}>
                  {done[s.id] === true ? "✓" : ""}
                </span>
                {s.title}
                {counts[s.id] ? <span className="ml-auto text-xs opacity-70">{counts[s.id]}</span> : null}
              </button>
            ))}
          </nav>

          <div className="min-h-[24rem] min-w-0 flex-1 space-y-4 rounded-xl border border-black/10 p-4">
            <h3 className="text-lg font-bold">{SECTIONS.find((s) => s.id === tab)!.title}</h3>

            {tab === "customer" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className={bigLabel}>
                  Customer
                  <SearchSelect ariaLabel="Customer" value={customerName} options={customers.map((c) => c.name)} onChange={pickCustomer} placeholder="Type to find" className={big} />
                </div>
                <label className={bigLabel}>
                  Customer PO
                  <input value={customerPo} onChange={(e) => setCustomerPo(e.target.value)} className={big} />
                </label>
                <label className={bigLabel}>
                  Buyer
                  <input value={buyer} onChange={(e) => setBuyer(e.target.value)} className={big} />
                </label>
                <label className={bigLabel}>
                  Pay terms
                  <input value={payTerms} onChange={(e) => setPayTerms(e.target.value)} className={big} />
                </label>
                <label className={bigLabel}>
                  Order #
                  <input value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} className={big} />
                </label>
              </div>
            )}

            {tab === "delivery" && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button type="button" onClick={() => setDelivered(false)} className={choice(!delivered)}>
                    Customer picks up (FOB)
                  </button>
                  <button type="button" onClick={() => setDelivered(true)} className={choice(delivered)}>
                    We deliver
                  </button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className={bigLabel}>
                    Ships from
                    <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className={big}>
                      {warehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={bigLabel}>
                    Ship date
                    <input type="date" value={shipDate} onChange={(e) => setShipDate(e.target.value)} className={big} />
                  </label>
                  {delivered && (
                    <>
                      <div className={bigLabel}>
                        Carrier
                        <SearchSelect ariaLabel="Delivered vendor" value={freightVendor} options={vendorNames} onChange={setFreightVendor} placeholder="Who is hauling it" className={big} />
                      </div>
                      <label className={bigLabel}>
                        {linked ? "Total truck freight" : "Freight cost (total)"}
                        <input
                          inputMode="decimal"
                          value={freightTotal}
                          onChange={(e) => {
                            const v = e.target.value.replace(/[^0-9.]/g, "");
                            if (linked) setTruck({ ...linked, total: v });
                            else setFreightCost(v);
                          }}
                          placeholder="0.00"
                          className={big}
                        />
                      </label>
                      <label className={bigLabel}>
                        Delivery day
                        <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className={big} />
                      </label>
                      <div className={bigLabel}>
                        <div className="flex gap-1">
                          <button type="button" onClick={() => setDeliveryType("appt")} className={toggle(deliveryType === "appt")}>
                            Appt
                          </button>
                          <button type="button" onClick={() => setDeliveryType("fcfs")} className={toggle(deliveryType === "fcfs")}>
                            FCFS
                          </button>
                        </div>
                        <input aria-label={deliveryType === "appt" ? "Appointment time" : "Receiving hours"} value={deliveryTime} onChange={(e) => setDeliveryTime(e.target.value)} placeholder={deliveryType === "appt" ? "Appointment time, e.g. 6:00 AM" : "Receiving hours, e.g. 5 AM - 1 PM"} className={big} />
                      </div>
                    </>
                  )}
                </div>
                <label className={bigLabel}>
                  Ship to
                  <textarea rows={3} value={shipTo} onChange={(e) => setShipTo(e.target.value)} className={big} />
                </label>
          {delivered && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => {
                  setTruck((t) => t ?? { total: freightCost, members: [{ orderId: null, drop: 1, date: deliveryDate, time: deliveryTime }], plan: { spots: 26, load: [] } });
                  setTruckOpen(true);
                }}
                className="rounded-md border border-black/20 px-3 py-1 text-sm font-medium hover:bg-black/5"
              >
                Same truck as other orders{linked ? ` (${linked.members.length})` : ""}
              </button>
              {linked && loadNote && <span className="text-xs text-black/60">{loadNote.text}</span>}
            </div>
          )}
          {linked && (
            <div>
              <TruckMap plan={linked.plan} items={mapItems} />
              <button type="button" onClick={() => setTruckOpen(true)} className="mt-1 text-xs font-medium text-green-700 hover:underline">
                Mark where the pallets go
              </button>
            </div>
          )}
              </>
            )}

            {tab === "items" && (
              <>
        <div className="overflow-x-auto rounded-lg border border-black/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left text-xs">
              <tr>
                <th className="px-2 py-2">Item</th>
                <th className="w-28 px-2 py-2 text-right">Cases</th>
                <th className="w-20 px-2 py-2 text-right">Pallets</th>
                <th className="w-32 px-2 py-2 text-right">{delivered ? "Delivered price" : "FOB price"}</th>
                {delivered && <th className="w-24 px-2 py-2 text-right">FOB</th>}
                <th className="w-28 px-2 py-2 text-right">Amount</th>
                <th className="w-8 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const fob = delivered ? fobPrice(moneyLines[i], charges, moneyLines) : null;
                return (
                  <tr key={l.id ?? `${l.itemId}-${i}`} className="border-t border-black/10 align-top">
                    <td className="px-2 py-1.5">
                      <div className="font-medium">{l.description}</div>
                      {l.lotNote && <div className="text-xs text-black/50">{l.lotNote}</div>}
                      {l.lots.length > 0 && <div className="text-xs text-black/50">{l.lots.map((x) => `Lot ${x.lotNumber || "-"}: ${x.qty || 0}`).join(" · ")}</div>}
                      {(l.shipped ?? 0) > 0 && <div className="text-xs text-black/50">{l.shipped} already shipped</div>}
                    </td>
                    <td className="px-2 py-1.5">
                      {l.lots.length > 0 ? (
                        <p className="py-1 text-right font-semibold tabular-nums">{lineQty(l).toLocaleString("en-US")}</p>
                      ) : (
                        <input inputMode="numeric" value={l.qty} onChange={(e) => patchLine(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0" className={`${field} text-right`} />
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <input inputMode="numeric" value={l.pallets ?? ""} onChange={(e) => patchLine(i, { pallets: e.target.value.replace(/[^0-9.]/g, "") })} placeholder={String(linePallets(moneyLines[i]))} aria-label="Pallets" className={`${field} text-right`} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input inputMode="decimal" value={l.price} onChange={(e) => patchLine(i, { price: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
                    </td>
                    {delivered && <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{fob === null ? "-" : fob.toFixed(4)}</td>}
                    <td className="px-2 py-2.5 text-right tabular-nums">{money(round2(lineQty(l) * num(l.price)))}</td>
                    <td className="px-2 py-2.5">
                      {!(l.shipped ?? 0) && (
                        <button onClick={() => removeLine(i)} className="text-xs font-medium text-red-600" aria-label="Remove line">
                          ✕
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {lines.length === 0 && (
                <tr>
                  <td colSpan={delivered ? 7 : 6} className="px-3 py-4 text-center text-black/40">
                    No items yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => setPicking(true)} className="rounded-md border border-green-600 px-3 py-1 text-sm font-medium text-green-700 hover:bg-green-50">
            + Add items
          </button>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={!!temp} onChange={(e) => setTemp(e.target.checked ? "nongps" : null)} /> Temp recorder
          </label>
          {temp && (
            <span className="flex gap-1">
              <button onClick={() => setTemp("gps")} className={toggle(temp === "gps")}>
                GPS
              </button>
              <button onClick={() => setTemp("nongps")} className={toggle(temp === "nongps")}>
                Non GPS
              </button>
            </span>
          )}
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={!!bags} onChange={(e) => setBags(e.target.checked ? { lines: [], pallets: null, vendor: defaultHouse?.name ?? null } : null)} /> Bags
          </label>
        </div>

        {bags && (
          <div className="space-y-2 rounded-lg border border-black/10 p-3 text-sm">
            <div className="text-xs font-semibold">Bag which products?</div>
            {lines.map((l, i) => (
              <label key={i} className="flex items-center gap-2">
                <input type="checkbox" checked={bags.lines.includes(i + 1)} onChange={(e) => setBags({ ...bags, pallets: null, lines: e.target.checked ? [...bags.lines, i + 1] : bags.lines.filter((p) => p !== i + 1) })} />
                {lineQty(l)} cs {l.description}
              </label>
            ))}
            <div className="flex flex-wrap items-end gap-3">
              <label className={label}>
                Pallets
                <input inputMode="numeric" value={bags.pallets ?? (bagPallets || "")} onChange={(e) => setBags({ ...bags, pallets: e.target.value === "" ? null : num(e.target.value) })} className={`${field} !w-24`} />
              </label>
              <div className={`${label} w-56`}>
                Bagged by
                <SearchSelect ariaLabel="Bagged by" value={bags.vendor ?? ""} options={vendors} onChange={(v) => setBags({ ...bags, vendor: v || null })} placeholder="Type a vendor" className={field} />
              </div>
              {bags.lines.length > 0 && bagPallets === 0 && <span className="text-xs text-amber-700">These items have no Qty per pallet - type the pallets.</span>}
            </div>
          </div>
        )}

              </>
            )}

            {tab === "charges" && <ChargesWindow inline auto={auto} manual={manualNow} lines={moneyLines} types={types} warehouses={warehouses} prices={warehousePrices} vendors={vendors} delivered={delivered} warehouse={warehouses.find((w) => w.id === warehouseId)?.name ?? ""} onManual={setManual} onClose={() => setTab("items")} />}

            {tab === "notes" && (
              <>
        <div className="space-y-1">
          <div className="flex items-end justify-between">
            <span className="text-xs font-semibold">Notes (nothing ticked = internal only)</span>
            <span className="flex text-[11px] font-semibold text-black/60">
              {NOTE_BOXES.map((b) => (
                <span key={b.key} title={b.title} className="w-9 text-center">
                  {b.label}
                </span>
              ))}
              <span className="w-6" />
            </span>
          </div>
          {[...notes, ...derivedNotes].map((n, i) => (
            <div key={i} className="flex items-center">
              <input
                value={n.text}
                readOnly={n.auto}
                autoFocus={focusNote === i}
                onChange={(e) => patchNote(i, { text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || n.auto) return;
                  e.preventDefault();
                  setNotes((prev) => [...prev.slice(0, i + 1), emptyNote(), ...prev.slice(i + 1)]);
                  setFocusNote(i + 1);
                }}
                placeholder="Type a note, Enter for a new line"
                className={`${field} ${n.auto ? "!bg-black/5" : ""}`}
              />
              {NOTE_BOXES.map((b) => (
                <span key={b.key} className="w-9 shrink-0 text-center">
                  <input type="checkbox" aria-label={b.title} title={b.title} checked={n[b.key]} disabled={n.auto} onChange={(e) => patchNote(i, { [b.key]: e.target.checked })} />
                </span>
              ))}
              <span className="w-6 shrink-0 text-center">
                {!n.auto && notes.length > 1 && (
                  <button onClick={() => setNotes((prev) => prev.filter((_, x) => x !== i))} className="text-xs text-red-600" aria-label="Remove note">
                    ✕
                  </button>
                )}
              </span>
            </div>
          ))}
          <button onClick={() => { setNotes((p) => [...p, emptyNote()]); setFocusNote(notes.length); }} className="text-xs font-medium text-green-700 hover:underline">
            + Add note line
          </button>
        </div>

              </>
            )}

            {tab === "documents" && (order ? <DocumentTab type="so" id={order.id} /> : <p className="py-6 text-center text-sm text-black/50">Create the order first, then its documents show here.</p>)}
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          {order && !anyShipped && (
            <button onClick={() => void remove()} disabled={busy} className="text-sm font-medium text-red-600 hover:underline">
              Delete order
            </button>
          )}
          <span className="ml-auto text-right text-sm">
            {flatTotal(charges) > 0 && <span className="mr-3">Flat charges {money(flatTotal(charges))}</span>}
            <b className="text-lg">Order total {money(round2(productTotal(moneyLines) + flatTotal(charges)))}</b>
          </span>
          <button onClick={onClose} disabled={busy} className="rounded-md border border-black/20 px-3 py-2 text-sm hover:bg-black/5">
            Cancel
          </button>
          {next && (
            <button type="button" onClick={() => setTab(next.id)} className="rounded-md border border-green-600 px-3 py-2 text-sm font-medium text-green-700 hover:bg-green-50">
              Next: {next.title.toLowerCase()}
            </button>
          )}
          <button onClick={() => void save()} disabled={busy} className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60">
            {busy ? "Saving..." : order ? "Save changes" : "Create Order"}
          </button>
        </div>
      </div>

      {truckOpen && truck && (
        <TruckWindow
          truck={{ ...truck, members: truck.members.map((m) => (m.orderId === null ? { ...m, date: deliveryDate, time: deliveryTime } : m)) }}
          orders={truckOrders.filter((o) => o.id !== order?.id && o.delivered && o.open && (!o.truckId || o.truckId === order?.truck_id))}
          self={{ number: orderNumber, customer: customerName, pallets: palletsFor(moneyLines) }}
          mapItems={mapItems}
          onChange={(next) => {
            setTruck(next);
            // A recorder or hauler already on an order being added carries over to this one.
            const added = next.members.filter((m) => m.orderId && !truck.members.some((x) => x.orderId === m.orderId)).map((m) => truckOrders.find((o) => o.id === m.orderId));
            const t = added.find((o) => o?.temp === "gps" || o?.temp === "nongps")?.temp;
            if (!temp && (t === "gps" || t === "nongps")) setTemp(t);
            if (!freightVendor) setFreightVendor(added.find((o) => o?.vendor)?.vendor ?? "");
          }}
          onSelfTime={(date, time) => {
            setDeliveryDate(date);
            setDeliveryTime(time);
          }}
          onClose={() => setTruckOpen(false)}
        />
      )}
      {picking &&
        renderPicker(
          (picked) => {
            setLines((prev) => [...prev, ...picked]);
            setPicking(false);
          },
          () => setPicking(false),
        )}
    </div>
  );
}
