"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { todayISO } from "@/lib/dates";
import type { ChargeType } from "@/lib/orderCharges";
import { saveChargeType, type ChargeForm } from "./actions";

export interface ReportRow {
  name: string;
  method: "flat" | "net";
  qty: number;
  price: number;
  cost: number;
  vendor: string | null;
  order: string;
  date: string;
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const blank: ChargeForm = { id: null, name: "", method: "flat", basis: "each", price: 0, cost: 0, needs_vendor: true, active: true };

export default function ChargesClient({ initial, report }: { initial: ChargeType[]; report: ReportRow[] }) {
  const router = useRouter();
  const [edit, setEdit] = useState<ChargeForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, setFrom] = useState(`${todayISO().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(`${todayISO().slice(0, 4)}-12-31`);

  async function save() {
    if (!edit) return;
    setBusy(true);
    setError(null);
    const res = await saveChargeType(edit);
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setEdit(null);
    router.refresh();
  }

  const totals = new Map<string, { count: number; billed: number; paid: number }>();
  for (const r of report) {
    if (r.date < from || r.date > to) continue;
    const t = totals.get(r.name) ?? { count: 0, billed: 0, paid: 0 };
    t.count += 1;
    t.billed += r.qty * r.price;
    t.paid += r.qty * r.cost;
    totals.set(r.name, t);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Charges</h1>
        <button onClick={() => setEdit(blank)} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
          + Add charge
        </button>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-black/60 dark:text-white/60">
          <tr>
            {["Name", "How it works", "Counted", "We charge", "We pay", "Vendor", ""].map((h) => (
              <th key={h} className="px-2 py-1">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {initial.map((c) => (
            <tr key={c.id} className={`border-t border-black/10 dark:border-white/10 ${c.active ? "" : "opacity-50"}`}>
              <td className="px-2 py-1.5 font-medium">{c.name}</td>
              <td className="px-2">{c.method === "net" ? "Net to price" : "Flat rate"}</td>
              <td className="px-2">per {c.basis}</td>
              <td className="px-2">{money(Number(c.price))}</td>
              <td className="px-2">{money(Number(c.cost))}</td>
              <td className="px-2">{c.needs_vendor ? "Yes" : "No"}</td>
              <td className="px-2 text-right">
                <button onClick={() => setEdit({ id: c.id, name: c.name, method: c.method, basis: c.basis, price: Number(c.price), cost: Number(c.cost), needs_vendor: c.needs_vendor, active: c.active })} className="text-blue-600 hover:underline dark:text-sky-400">
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto text-lg font-bold">Charges on orders</h2>
          <label className="text-xs">
            From
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} />
          </label>
          <label className="text-xs">
            To
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} />
          </label>
        </div>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-black/60 dark:text-white/60">
            <tr>
              <th className="px-2 py-1">Charge</th>
              <th className="px-2 text-right">Times</th>
              <th className="px-2 text-right">Charged / taken from price</th>
              <th className="px-2 text-right">Expected to pay</th>
            </tr>
          </thead>
          <tbody>
            {[...totals.entries()].map(([name, t]) => (
              <tr key={name} className="border-t border-black/10 dark:border-white/10">
                <td className="px-2 py-1.5">{name}</td>
                <td className="px-2 text-right">{t.count}</td>
                <td className="px-2 text-right">{money(t.billed)}</td>
                <td className="px-2 text-right">{money(t.paid)}</td>
              </tr>
            ))}
            {totals.size === 0 && (
              <tr>
                <td colSpan={4} className="px-2 py-3 text-center opacity-60">
                  No charges in these dates.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {edit && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={() => !busy && setEdit(null)}>
          <div className="w-full max-w-md space-y-3 rounded-lg bg-white p-4 text-black" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold">{edit.id ? "Edit charge" : "New charge"}</h3>
            <label className="block text-xs">
              Name
              <input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} className={field} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs">
                How it works
                <select value={edit.method} onChange={(e) => setEdit({ ...edit, method: e.target.value as ChargeForm["method"] })} className={field}>
                  <option value="flat">Flat rate (its own line)</option>
                  <option value="net">Net to price (per case)</option>
                </select>
              </label>
              <label className="block text-xs">
                Counted
                <select value={edit.basis} onChange={(e) => setEdit({ ...edit, basis: e.target.value as ChargeForm["basis"] })} className={field}>
                  <option value="each">per order / each</option>
                  <option value="pallet">per pallet</option>
                  <option value="case">per case</option>
                  <option value="hour">per hour (asks how many)</option>
                </select>
              </label>
              <label className="block text-xs">
                We charge
                <input inputMode="decimal" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value as unknown as number })} className={field} />
              </label>
              <label className="block text-xs">
                We pay
                <input inputMode="decimal" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value as unknown as number })} className={field} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.needs_vendor} onChange={(e) => setEdit({ ...edit, needs_vendor: e.target.checked })} /> Paid to a vendor on each order
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> Active
            </label>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={() => setEdit(null)} className="rounded border border-black/20 px-3 py-1 text-sm">
                Cancel
              </button>
              <button disabled={busy} onClick={() => void save()} className="rounded bg-green-600 px-3 py-1 text-sm font-medium text-white disabled:opacity-60">
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
