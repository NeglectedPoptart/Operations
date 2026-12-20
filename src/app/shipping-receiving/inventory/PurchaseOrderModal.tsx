"use client";

import { useMemo, useState } from "react";
import type { MxCommodity, SrVendor } from "@/lib/types";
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

const emptyLine = (): Line => ({ commodity: "", variety: "", pack_style: "Carton", qty_per_pallet: "", label: "", size: "", grade: "", qty: "", unit_cost: "" });

// Enter Purchase Order: the PO's lines name the product (Commodity, Variety, Carton or Plastic, Qty per pallet, Label, Size,
// Grade). On Inventory the Commodity and Variety show together as one column ("Bell Peppers - Red").
export default function PurchaseOrderModal({ vendors, produce, onClose, onCreated }: { vendors: SrVendor[]; produce: MxCommodity[]; onClose: () => void; onCreated: () => void }) {
  const [poNumber, setPoNumber] = useState("");
  const [vendorText, setVendorText] = useState("");
  const typedVendor = vendorText.trim().toLowerCase();
  const matchedVendor = typedVendor ? vendors.find((v) => v.name.trim().toLowerCase() === typedVendor) : undefined;
  const vendorId = matchedVendor?.id ?? "";
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lc = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
  const groups = useMemo(() => [...new Set(produce.map((c) => (c.commodity_group ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [produce]);
  const varietiesOf = (group: string) =>
    [...new Set(produce.filter((c) => lc(c.commodity_group) === lc(group)).map((c) => (c.variety ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));

  function patch(i: number, p: Partial<Line>) {
    setLines((prev) => prev.map((l, n) => (n === i ? { ...l, ...p } : l)));
  }

  async function save() {
    setError(null);
    if (vendorText.trim() && !matchedVendor) {
      setError("That vendor isn't in the list - pick one of the suggestions, or clear the box.");
      return;
    }
    setBusy(true);
    try {
      const res = await enterPurchaseOrder({
        poNumber,
        vendorId: vendorId || null,
        notes,
        lines: lines
          .filter((l) => l.commodity.trim())
          .map((l) => ({
            commodity: l.commodity.trim(),
            variety: l.variety.trim(),
            pack_style: l.pack_style,
            qty_per_pallet: l.qty_per_pallet.trim() === "" ? null : Number(l.qty_per_pallet),
            label: l.label.trim(),
            size: l.size.trim(),
            grade: l.grade.trim(),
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

        <div className="grid gap-3 sm:grid-cols-3">
          <label className={label}>
            PO #
            <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} className={field} />
          </label>
          <label className={label}>
            Vendor
            <input
              list="po-vendors"
              value={vendorText}
              onChange={(e) => setVendorText(e.target.value)}
              placeholder="Type to search vendors"
              autoComplete="off"
              className={field}
            />
            <datalist id="po-vendors">
              {vendors.map((v) => (
                <option key={v.id} value={v.name} />
              ))}
            </datalist>
            {vendorText.trim() && !matchedVendor && <span className="mt-0.5 block text-[11px] text-amber-600">Not in the vendor list - pick one of the suggestions.</span>}
          </label>
          <label className={label}>
            Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </label>
        </div>

        <datalist id="po-commodities">
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>

        <div className="overflow-x-auto rounded-lg border border-black/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left text-xs">
              <tr>
                {["Commodity", "Variety", "Carton / Plastic", "Qty / Plt", "Label", "Size", "Grade", "Cases", "Cost"].map((h) => (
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
                    <input list="po-commodities" value={l.commodity} onChange={(e) => patch(i, { commodity: e.target.value })} className={field} />
                  </td>
                  <td className="min-w-[7rem] px-1 py-1">
                    <input list={`po-varieties-${i}`} value={l.variety} onChange={(e) => patch(i, { variety: e.target.value })} className={field} />
                    <datalist id={`po-varieties-${i}`}>
                      {varietiesOf(l.commodity).map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                  </td>
                  <td className="min-w-[6.5rem] px-1 py-1">
                    <select value={l.pack_style} onChange={(e) => patch(i, { pack_style: e.target.value as Line["pack_style"] })} className={field}>
                      <option value="Carton">Carton</option>
                      <option value="Plastic">Plastic</option>
                    </select>
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input inputMode="numeric" value={l.qty_per_pallet} onChange={(e) => patch(i, { qty_per_pallet: e.target.value.replace(/[^0-9]/g, "") })} className={`${field} text-right`} />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input value={l.label} onChange={(e) => patch(i, { label: e.target.value })} placeholder="GEN" className={field} />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input value={l.size} onChange={(e) => patch(i, { size: e.target.value })} placeholder="LGE" className={field} />
                  </td>
                  <td className="w-20 px-1 py-1">
                    <input value={l.grade} onChange={(e) => patch(i, { grade: e.target.value })} placeholder="NON" className={field} />
                  </td>
                  <td className="w-24 px-1 py-1">
                    <input inputMode="numeric" value={l.qty} onChange={(e) => patch(i, { qty: e.target.value.replace(/[^0-9.]/g, "") })} className={`${field} text-right`} />
                  </td>
                  <td className="w-24 px-1 py-1">
                    <input inputMode="decimal" value={l.unit_cost} onChange={(e) => patch(i, { unit_cost: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" className={`${field} text-right`} />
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
        <button onClick={() => setLines((prev) => [...prev, emptyLine()])} className="rounded-md border border-green-600 px-3 py-1 text-sm font-medium text-green-700 hover:bg-green-50">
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
