"use client";

import { Fragment, useState } from "react";
import SearchSelect from "@/components/SearchSelect";
import HoursAsk from "./HoursAsk";
import { netShares, palletsFor, round2, type ChargeType, type MoneyLine, type OrderCharge, type Warehouse, type WarehousePrice } from "@/lib/orderCharges";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const num = (v: string) => Number(v.replace(/[^0-9.]/g, "")) || 0;
const lc = (v: string) => v.trim().toLowerCase();

// The order's charges. Yellow is what we charge (flat, or out of the delivered price); green is who we pay and how much.
export default function ChargesWindow({
  auto,
  manual,
  lines,
  types,
  warehouses,
  prices,
  vendors,
  delivered,
  warehouse,
  onManual,
  onClose,
  inline = false,
}: {
  auto: OrderCharge[];
  manual: OrderCharge[];
  lines: MoneyLine[];
  types: ChargeType[];
  warehouses: Warehouse[];
  prices: WarehousePrice[];
  vendors: string[];
  delivered: boolean;
  warehouse: string; // where the order ships from
  onManual: (next: OrderCharge[]) => void;
  onClose: () => void;
  inline?: boolean; // shown as a tab of the order window instead of on top of it
}) {
  // The charge whose product-by-product breakdown is showing.
  const [open, setOpen] = useState<string | null>(null);
  const patch = (i: number, p: Partial<OrderCharge>) => onManual(manual.map((c, n) => (n === i ? { ...c, ...p } : c)));

  // What a warehouse charges us comes from its profile.
  const costAt = (vendor: string, typeId: string | null) => {
    const house = warehouses.find((w) => lc(w.name) === lc(vendor));
    const price = prices.find((p) => p.warehouse_id === house?.id && p.charge_type_id === typeId);
    return price ? Number(price.cost) : null;
  };

  // A by-the-hour charge waits here for the hours.
  const [hourly, setHourly] = useState<ChargeType | null>(null);

  function add(typeId: string, hours?: number) {
    const t = types.find((x) => x.id === typeId);
    if (!t) return;
    if (t.basis === "hour" && !hours) return setHourly(t);
    setHourly(null);
    const qty = hours ?? (t.basis === "case" ? lines.reduce((s, l) => s + l.cases, 0) : t.basis === "pallet" ? palletsFor(lines) : 1);
    // Hours are worked at the warehouse the order ships from, at the rate on its profile.
    const vendor = hours ? warehouse || null : null;
    const cost = (vendor && costAt(vendor, t.id)) || Number(t.cost);
    onManual([...manual, { charge_type_id: t.id, name: t.name, method: delivered ? t.method : "flat", qty, price: Number(t.price), vendor, cost, auto_key: null, applies_to: null, split: t.code === "freight" ? "pallets" : "cases" }]);
  }

  const needsVendor = (c: OrderCharge) => types.find((t) => t.id === c.charge_type_id)?.needs_vendor !== false;

  const row = (c: OrderCharge, i: number | null) => {
    const id = i === null ? `auto-${c.auto_key}` : `own-${i}`;
    const shares = netShares(c, lines);
    return (
    <Fragment key={id}>
    <tr className="border-t border-black/10 align-middle">
      <td className="px-2 py-1 text-sm font-medium">
        {shares.length > 0 ? (
          <button onClick={() => setOpen(open === id ? null : id)} className="font-medium underline decoration-dotted" title="Show it product by product">
            {open === id ? "▾" : "▸"} {c.name}
          </button>
        ) : (
          c.name
        )}
        {i === null && <span className="ml-1 text-[10px] font-normal text-black/50">added automatically</span>}
      </td>
      <td className="px-1 py-1">
        {i === null || !delivered ? (
          <span className="text-xs">{c.method === "net" ? "Net to price" : "Flat rate"}</span>
        ) : (
          <select value={c.method} onChange={(e) => patch(i, { method: e.target.value as "flat" | "net" })} className={field}>
            <option value="flat">Flat rate</option>
            <option value="net">Net to price</option>
          </select>
        )}
      </td>
      <td className="w-20 px-1 py-1 text-right text-sm">{i === null ? c.qty : <input inputMode="decimal" value={c.qty || ""} onChange={(e) => patch(i, { qty: num(e.target.value) })} className={`${field} text-right`} />}</td>
      <td className="w-24 bg-yellow-100 px-1 py-1 text-right text-sm">
        {i === null ? c.price : <input inputMode="decimal" defaultValue={c.price || ""} onChange={(e) => patch(i, { price: num(e.target.value) })} className={`${field} text-right`} />}
      </td>
      <td className="bg-yellow-100 px-2 py-1 text-right text-sm tabular-nums">
        {money(round2(c.qty * c.price))}
        {shares.length === 1 && <div className="text-[11px]">{shares[0].perCase.toFixed(4)}/cs</div>}
        {shares.length > 1 && <div className="text-[11px]">click for each</div>}
      </td>
      <td className="min-w-[11rem] bg-green-100 px-1 py-1 text-sm">
        {i === null ? (
          (c.vendor ?? (needsVendor(c) ? "-" : "No vendor"))
        ) : needsVendor(c) ? (
          <SearchSelect ariaLabel="Vendor" value={c.vendor ?? ""} options={vendors} onChange={(v) => patch(i, { vendor: v || null, cost: costAt(v, c.charge_type_id) ?? c.cost })} placeholder="Type a vendor" className={field} />
        ) : (
          "No vendor"
        )}
      </td>
      <td className="w-24 bg-green-100 px-1 py-1 text-right text-sm">
        {i === null ? c.cost : <input key={`${c.vendor}`} inputMode="decimal" defaultValue={c.cost || ""} onChange={(e) => patch(i, { cost: num(e.target.value) })} className={`${field} text-right`} />}
      </td>
      <td className="w-8 px-1 text-right">
        {i !== null && (
          <button onClick={() => onManual(manual.filter((_, n) => n !== i))} className="text-red-600" aria-label="Remove charge">
            ✕
          </button>
        )}
      </td>
    </tr>
    {open === id &&
      shares.map((s) => (
        <tr key={s.line.position} className="bg-black/[0.03] text-xs">
          <td colSpan={2} className="py-1 pl-6">
            {s.line.product}
          </td>
          <td className="px-1 text-right">{s.line.cases} cs</td>
          <td className="px-1 text-right">
            {s.pallets} plt{s.line.perPallet ? ` (${s.line.perPallet}/plt)` : ""}
          </td>
          <td className="px-2 text-right tabular-nums">{money(s.amount)}</td>
          <td colSpan={3} className="px-2 font-semibold tabular-nums">
            {s.perCase.toFixed(4)} per case
          </td>
        </tr>
      ))}
    </Fragment>
    );
  };

  const body = (
    <>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="text-left text-xs">
              <tr>
                <th className="px-2 py-1">Charge</th>
                <th className="px-1">How</th>
                <th className="px-1 text-right">Qty</th>
                <th className="bg-yellow-200 px-1 text-right">We charge</th>
                <th className="bg-yellow-200 px-2 text-right">Amount</th>
                <th className="bg-green-200 px-1">Paid to</th>
                <th className="bg-green-200 px-1 text-right">We pay (each)</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {auto.map((c) => row(c, null))}
              {manual.map((c, i) => row(c, i))}
              {auto.length + manual.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-2 py-4 text-center text-sm text-black/50">
                    No charges yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {hourly && <HoursAsk name={hourly.name} onPick={(h) => add(hourly.id, h)} onCancel={() => setHourly(null)} />}
        <div className="flex items-center gap-2">
          <select value="" onChange={(e) => e.target.value && add(e.target.value)} className={`${field} !w-64`} aria-label="Add a charge">
            <option value="">+ Add a charge...</option>
            {types
              .filter((t) => t.active && !["inout", "localfreight"].includes(t.code ?? ""))
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
          {!inline && (
            <button onClick={onClose} className="ml-auto rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white">
              Done
            </button>
          )}
        </div>
    </>
  );

  if (inline) return <div className="space-y-3">{body}</div>;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-12" onClick={onClose}>
      <div className="w-full max-w-5xl space-y-3 rounded-xl bg-white p-4 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-base font-bold">Charges</h3>
        {body}
      </div>
    </div>
  );
}
