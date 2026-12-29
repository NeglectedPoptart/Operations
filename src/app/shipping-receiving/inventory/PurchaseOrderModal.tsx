"use client";

import { useMemo, useState } from "react";
import SearchSelect from "@/components/SearchSelect";
import { PO_FIRST_NUMBER, inAndOut, nextNumber, palletsFor, poCost, type MoneyLine, type PoCharge } from "@/lib/orderCharges";
import PoCharges, { type PoData } from "./PoCharges";
import type { MxCommodity, SrItem, SrVendor } from "@/lib/types";
import { enterPurchaseOrder } from "./actions";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block space-y-0.5 text-[11px] font-medium text-black/60";

interface Line {
  commodity: string;
  variety: string;
  pack_style: "Carton" | "Plastic";
  qty_per_pallet: string;
  label: string;
  size: string;
  grade: string;
  qty: string;
  unit_cost: string;
}

const lc = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const distinct = (vals: (string | null | undefined)[]) => [...new Set(vals.map((v) => (v ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

const emptyLine = (): Line => ({ commodity: "", variety: "", pack_style: "Carton", qty_per_pallet: "", label: "", size: "", grade: "", qty: "", unit_cost: "" });

// Enter Purchase Order: the PO's lines name the product (Commodity, Variety, Carton or Plastic, Qty per pallet, Label, Size,
// Grade). On Inventory the Commodity and Variety show together as one column ("Bell Peppers - Red").
export default function PurchaseOrderModal({ vendors, produce, items, labels, data, onClose, onCreated }: { data: PoData; vendors: SrVendor[]; produce: MxCommodity[]; items: SrItem[]; labels: string[]; onClose: () => void; onCreated: () => void }) {
  const [poNumber, setPoNumber] = useState(() => nextNumber(data.poNumbers, PO_FIRST_NUMBER));
  const [warehouse, setWarehouse] = useState(data.warehouses.find((w) => w.is_default)?.name ?? data.warehouses[0]?.name ?? "");
  const [charges, setCharges] = useState<PoCharge[]>([]);
  const [tab, setTab] = useState<"products" | "charges">("products");
  const [vendorText, setVendorText] = useState("");
  const typedVendor = vendorText.trim().toLowerCase();
  const matchedVendor = typedVendor ? vendors.find((v) => v.name.trim().toLowerCase() === typedVendor) : undefined;
  const vendorId = matchedVendor?.id ?? "";
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(() => [...new Set(produce.map((c) => (c.commodity_group ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [produce]);
  const varietiesOf = (group: string) =>
    [...new Set(produce.filter((c) => lc(c.commodity_group) === lc(group)).map((c) => (c.variety ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  // Label / Size / Grade suggest what is already in the system - for that commodity when it has any, else everything.
  const optionsFor = (key: "label" | "size" | "grade", commodity: string) => {
    const mine = items.filter((it) => lc(it.commodity ?? it.name) === lc(commodity) || lc(it.name).startsWith(lc(commodity) + " "));
    const fromItems = (list: SrItem[]) => distinct(list.map((it) => it[key]));
    const base = mine.length > 0 && fromItems(mine).length > 0 ? fromItems(mine) : fromItems(items);
    // Database > Produce holds the labels and each commodity's sizes.
    if (key === "label") return distinct([...labels, ...items.map((it) => it.label)]);
    if (key !== "size") return base;
    const fromProduce = distinct(produce.filter((p) => lc(p.commodity_group) === lc(commodity)).map((p) => p.size));
    return fromProduce.length > 0 ? distinct([...fromProduce, ...(mine.length > 0 ? fromItems(mine) : [])]) : base;
  };

  const moneyLines: MoneyLine[] = lines
    .filter((l) => l.commodity.trim())
    .map((l, i) => ({ position: i + 1, product: [l.commodity, l.variety, l.pack_style, l.label, l.size].filter(Boolean).join(" "), cases: Number(l.qty) || 0, price: l.unit_cost.trim() === "" ? null : Number(l.unit_cost), perPallet: Number(l.qty_per_pallet) || null }));
  const auto = inAndOut(warehouse, palletsFor(moneyLines), data.chargeTypes, data.warehouses, data.warehousePrices);
  const costs = poCost(moneyLines, auto ? [auto, ...charges] : charges);
  // The cost price of an on-screen row (rows without a commodity aren't part of the PO yet).
  const costOf = (i: number) => (lines[i].commodity.trim() ? costs[lines.slice(0, i).filter((l) => l.commodity.trim()).length]?.costPrice : null);

  function patch(i: number, p: Partial<Line>) {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...p } : l)));
  }

  async function save() {
    setError(null);
    if (vendorText.trim() && !matchedVendor) {
      setError("That vendor isn't in the list - pick one of the suggestions, or clear the box.");
      return;
    }
    const canon = (opts: string[], v: string) => opts.find((o) => lc(o) === lc(v)) ?? "";
    for (let n = 0; n < lines.length; n++) {
      const l = lines[n];
      if (!l.commodity.trim()) continue;
      const checks: [string, string, string[]][] = [
        ["Commodity", l.commodity, groups],
        ["Variety", l.variety, varietiesOf(l.commodity)],
        ["Label", l.label, optionsFor("label", l.commodity)],
        ["Size", l.size, optionsFor("size", l.commodity)],
        ["Grade", l.grade, optionsFor("grade", l.commodity)],
      ];
      for (const [name, val, opts] of checks) {
        if (val.trim() && !canon(opts, val)) {
          setError(`Line ${n + 1}: "${val.trim()}" isn't a ${name.toLowerCase()} in the system - pick one of the suggestions.`);
          return;
        }
      }
    }
    if (charges.length > 0 && moneyLines.some((l) => !l.perPallet)) {
      setError("Charges are split by pallet - enter Qty / Plt on every line.");
      return;
    }
    setBusy(true);
    try {
      const res = await enterPurchaseOrder({
        warehouse,
        charges,
        poNumber,
        vendorId: vendorId || null,
        notes,
        lines: lines
          .filter((l) => l.commodity.trim())
          .map((l) => ({
            commodity: canon(groups, l.commodity),
            variety: canon(varietiesOf(l.commodity), l.variety),
            pack_style: l.pack_style,
            qty_per_pallet: l.qty_per_pallet.trim() === "" ? null : Number(l.qty_per_pallet),
            label: canon(optionsFor("label", l.commodity), l.label),
            size: canon(optionsFor("size", l.commodity), l.size),
            grade: canon(optionsFor("grade", l.commodity), l.grade),
            qty: Number(l.qty),
            unit_cost: l.unit_cost.trim() === "" ? null : Number(l.unit_cost),
          })),
      });
      if ("error" in res) setError(res.error);
      else {
        onCreated();
        onClose();
      }
    } catch {
      setError("Couldn't save the PO - try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && onClose()}>
      <div className="w-full max-w-6xl space-y-4 rounded-xl bg-white p-5 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-lg font-bold">Enter purchase order</h2>
          <p className="text-xs text-black/60">The product shows on Inventory as In.T until it is received, then it goes straight to On floor.</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <label className={label}>
            PO #
            <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} className={field} />
          </label>
          <div className={label}>
            Vendor
            <SearchSelect ariaLabel="Vendor" value={vendorText} options={vendors.map((v) => v.name)} onChange={setVendorText} placeholder="Select a vendor" className={field} />
          </div>
          <label className={label}>
            Going to
            <select value={warehouse} onChange={(e) => setWarehouse(e.target.value)} className={field}>
              {data.warehouses.map((w) => (
                <option key={w.id} value={w.name}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </label>
        </div>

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
        {tab === "charges" && <PoCharges data={data} warehouse={warehouse} lines={moneyLines} auto={auto} charges={charges} onChange={setCharges} />}

        <div hidden={tab !== "products"} className="overflow-x-auto rounded-lg border border-black/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left text-xs">
              <tr>
                {["Commodity", "Variety", "Carton / Plastic", "Qty / Plt", "Label", "Size", "Grade", "Cases", "Price", "Cost price"].map((h) => (
                  <th key={h} className="px-1.5 py-2">
                    {h}
                  </th>
                ))}
                <th className="w-6" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-t border-black/10">
                  <td className="min-w-[8rem] px-1 py-1">
                    <SearchSelect ariaLabel="Commodity" value={l.commodity} options={groups} onChange={(v) => patch(i, v === l.commodity ? {} : { commodity: v, variety: "", size: "" })} placeholder="Select" emptyText="Nothing matches" className={field} />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1">
                    <SearchSelect ariaLabel="Variety" value={l.variety} options={varietiesOf(l.commodity)} onChange={(v) => patch(i, { variety: v })} placeholder="Select" emptyText="Pick a commodity first, or none saved" className={field} />
                  </td>
                  <td className="min-w-[6.5rem] px-1 py-1">
                    <div className="flex overflow-hidden rounded border border-gray-300 text-xs font-medium">
                      {(["Carton", "Plastic"] as const).map((p) => (
                        <button key={p} type="button" onClick={() => patch(i, { pack_style: p })} className={`flex-1 px-2 py-1.5 ${l.pack_style === p ? "bg-green-600 text-white" : "bg-white text-black/70 hover:bg-black/5"}`}>
                          {p}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input inputMode="numeric" value={l.qty_per_pallet} onChange={(e) => patch(i, { qty_per_pallet: e.target.value.replace(/[^0-9]/g, "") })} className={`${field} text-right`} />
                  </td>
                  <td className="min-w-[9rem] px-1 py-1">
                    <SearchSelect ariaLabel="Label" value={l.label} options={optionsFor("label", l.commodity)} onChange={(v) => patch(i, { label: v })} placeholder="GEN" emptyText="Nothing matches" className={field} />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <SearchSelect ariaLabel="Size" value={l.size} options={optionsFor("size", l.commodity)} onChange={(v) => patch(i, { size: v })} placeholder="LGE" emptyText="Nothing matches" className={field} />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <SearchSelect ariaLabel="Grade" value={l.grade} options={optionsFor("grade", l.commodity)} onChange={(v) => patch(i, { grade: v })} placeholder="NON" emptyText="Nothing matches" className={field} />
                  </td>
                  <td className="w-24 px-1 py-1">
                    <input inputMode="numeric" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} className={`${field} text-right`} />
                  </td>
                  <td className="w-24 px-1 py-1">
                    <input inputMode="decimal" value={l.unit_cost} onChange={(e) => patch(i, { unit_cost: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
                  </td>
                  <td className="w-24 px-2 py-1 text-right font-semibold tabular-nums" title="Price plus this line's share of the charges">
                    {costOf(i) == null ? "-" : costOf(i)!.toFixed(4)}
                  </td>
                  <td className="px-1">
                    {lines.length > 1 && (
                      <button onClick={() => setLines((prev) => prev.filter((_, n) => n !== i))} className="text-xs font-medium text-red-600 hover:underline" aria-label="Remove line">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button hidden={tab !== "products"} onClick={() => setLines((prev) => [...prev, emptyLine()])} className="rounded-md border border-green-600 px-3 py-1 text-sm font-medium text-green-700 hover:bg-green-50">
          + Add line
        </button>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="rounded-md border border-black/20 px-3 py-1.5 text-sm hover:bg-black/5">
            Cancel
          </button>
          <button onClick={save} disabled={busy} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
            {busy ? "Saving..." : "Save PO"}
          </button>
        </div>
      </div>
    </div>
  );
}
