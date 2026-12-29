"use client";

import { Fragment, useState } from "react";
import SearchSelect from "@/components/SearchSelect";
import HoursAsk from "./HoursAsk";
import type { MxCommodity } from "@/lib/types";
import { palletsFor, poCost, round2, type ChargeType, type MoneyLine, type PoCharge, type Warehouse, type WarehousePrice } from "@/lib/orderCharges";

// What the purchase order windows need for warehouses, charges and numbering.
export interface PoData {
  chargeTypes: ChargeType[];
  warehouses: Warehouse[];
  warehousePrices: WarehousePrice[];
  vendorNames: string[];
  poNumbers: string[];
  poCharges: (PoCharge & { po_id: string })[];
  produce: MxCommodity[];
  labels: string[];
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const num = (v: string) => Number(v.replace(/[^0-9.]/g, "")) || 0;
// Charges that only belong on a sales order (or are added there by HOPS).
const SALES_ONLY = ["temp_gps", "temp_nongps", "bags", "dispatch", "freight", "inout"];

export default function PoCharges({ data, warehouse, lines, auto, charges, onChange }: { data: PoData; warehouse: string; lines: MoneyLine[]; auto: PoCharge | null; charges: PoCharge[]; onChange: (next: PoCharge[]) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  const all = auto ? [auto, ...charges] : charges;
  const costs = poCost(lines, all);
  const vendors = [...new Set([...data.warehouses.map((w) => w.name), ...data.vendorNames])];
  const patch = (i: number, p: Partial<PoCharge>) => onChange(charges.map((c, n) => (n === i ? { ...c, ...p } : c)));
  const rateAt = (vendor: string, typeId: string | null) => {
    const house = data.warehouses.find((w) => w.name.toLowerCase() === vendor.toLowerCase());
    const price = data.warehousePrices.find((p) => p.warehouse_id === house?.id && p.charge_type_id === typeId);
    return price ? Number(price.cost) : null;
  };

  // A by-the-hour charge waits here for the hours.
  const [hourly, setHourly] = useState<ChargeType | null>(null);

  function add(typeId: string, hours?: number) {
    const t = data.chargeTypes.find((x) => x.id === typeId);
    if (!t) return;
    if (t.basis === "hour" && !hours) return setHourly(t);
    setHourly(null);
    // Restacks and pallets are done at the warehouse the product is going to; freight is whoever hauls it.
    const vendor = t.code === "localfreight" ? null : warehouse || null;
    const rate = (vendor && rateAt(vendor, t.id)) || Number(t.cost) || 0;
    onChange([...charges, { charge_type_id: t.id, name: t.name, vendor, qty: hours ?? (t.basis === "pallet" ? palletsFor(lines) || 1 : 1), rate, auto_key: null }]);
  }

  return (
    <div className="space-y-2">
      <table className="w-full text-sm">
        <thead className="bg-black/5 text-left text-xs">
          <tr>
            <th className="px-2 py-2">Charge</th>
            <th className="px-1">Who is doing it</th>
            <th className="px-1 text-right">Qty</th>
            <th className="px-1 text-right">We pay (each)</th>
            <th className="px-2 text-right">Total</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {all.map((c, row) => {
            const i = auto ? row - 1 : row; // -1 = the automatic one
            return (
              <Fragment key={row}>
                <tr className="border-t border-black/10">
                  <td className="px-2 py-1">
                    <button type="button" onClick={() => setOpen(open === row ? null : row)} className="font-medium underline decoration-dotted" title="Show it product by product">
                      {open === row ? "▾" : "▸"} {c.name}
                    </button>
                    {i < 0 && <span className="ml-1 text-[10px] text-black/50">added automatically</span>}
                  </td>
                  <td className="min-w-[12rem] px-1">
                    {i < 0 ? c.vendor : <SearchSelect ariaLabel="Vendor" value={c.vendor ?? ""} options={vendors} onChange={(v) => patch(i, { vendor: v || null, rate: rateAt(v, c.charge_type_id) ?? c.rate })} placeholder="Type a vendor" className={field} />}
                  </td>
                  <td className="w-20 px-1 text-right">{i < 0 ? c.qty : <input inputMode="decimal" value={c.qty || ""} onChange={(e) => patch(i, { qty: num(e.target.value) })} className={`${field} text-right`} />}</td>
                  <td className="w-28 px-1 text-right">{i < 0 ? money(c.rate) : <input key={`${charges.length}-${c.name}-${c.vendor ?? ""}`} inputMode="decimal" defaultValue={c.rate || ""} onChange={(e) => patch(i, { rate: num(e.target.value) })} placeholder="0.00" className={`${field} text-right`} />}</td>
                  <td className="px-2 text-right tabular-nums">{money(round2(c.qty * c.rate))}</td>
                  <td className="px-1 text-right">
                    {i >= 0 && (
                      <button type="button" onClick={() => onChange(charges.filter((_, n) => n !== i))} className="text-red-600" aria-label="Remove charge">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
                {open === row &&
                  costs.map((x) =>
                    x.parts
                      .filter((p) => p.charge === c)
                      .map((p) => (
                        <tr key={x.line.position} className="bg-black/[0.03] text-xs">
                          <td className="py-1 pl-6" colSpan={2}>
                            {x.line.product}
                          </td>
                          <td className="px-1 text-right">{x.line.cases} cs</td>
                          <td className="px-1 text-right">
                            {p.pallets} plt{x.line.perPallet ? ` (${x.line.perPallet}/plt)` : ""}
                          </td>
                          <td className="px-2 text-right">{money(p.amount)}</td>
                          <td className="whitespace-nowrap font-semibold">{p.perCase.toFixed(4)}/cs</td>
                        </tr>
                      )),
                  )}
              </Fragment>
            );
          })}
          {all.length === 0 && (
            <tr>
              <td colSpan={6} className="px-2 py-4 text-center text-black/50">
                No charges.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {hourly && <HoursAsk name={hourly.name} onPick={(h) => add(hourly.id, h)} onCancel={() => setHourly(null)} />}
      <select value="" onChange={(e) => e.target.value && add(e.target.value)} className={`${field} !w-64`} aria-label="Add a charge">
        <option value="">+ Add a charge...</option>
        {data.chargeTypes
          .filter((t) => t.active && !SALES_ONLY.includes(t.code ?? ""))
          .map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
      </select>
    </div>
  );
}
