"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ChargeType, Warehouse, WarehousePrice } from "@/lib/orderCharges";
import { saveWarehouse, type WarehouseForm } from "../charges/actions";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

export default function WarehousesClient({ houses, types, prices }: { houses: Warehouse[]; types: ChargeType[]; prices: WarehousePrice[] }) {
  const router = useRouter();
  const [edit, setEdit] = useState<WarehouseForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = (w: Warehouse | null) => {
    setError(null);
    setEdit({
      id: w?.id ?? null,
      name: w?.name ?? "",
      address: w?.address ?? "",
      phone: w?.phone ?? "",
      fax: w?.fax ?? "",
      directions: w?.directions ?? "",
      hours: w?.hours ?? "",
      prices: Object.fromEntries(types.map((t) => [t.id, String(prices.find((p) => p.warehouse_id === w?.id && p.charge_type_id === t.id)?.cost ?? "")])),
    });
  };

  async function save() {
    if (!edit) return;
    setBusy(true);
    const res = await saveWarehouse(edit);
    setBusy(false);
    if ("error" in res) return setError(res.error);
    setEdit(null);
    router.refresh();
  }

  const text = (key: "name" | "phone" | "fax", title: string) => (
    <label className="block text-xs">
      {title}
      <input value={edit![key]} onChange={(e) => setEdit({ ...edit!, [key]: e.target.value })} className={field} />
    </label>
  );
  const area = (key: "address" | "hours" | "directions", title: string) => (
    <label className="block text-xs">
      {title}
      <textarea rows={3} value={edit![key]} onChange={(e) => setEdit({ ...edit!, [key]: e.target.value })} className={field} />
    </label>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Warehouses</h1>
        <button onClick={() => open(null)} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
          + Add warehouse
        </button>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {houses.map((w) => (
          <button key={w.id} onClick={() => open(w)} className="rounded-lg border border-black/10 p-3 text-left hover:border-green-600 dark:border-white/15">
            <div className="font-bold">{w.name}</div>
            <div className="whitespace-pre-line text-sm opacity-70">{[w.address, w.phone].filter(Boolean).join("\n")}</div>
            {types.some((t) => prices.some((p) => p.warehouse_id === w.id && p.charge_type_id === t.id)) && (
              <div className="mt-1 text-xs opacity-70">
                Charges us: {types.flatMap((t) => prices.filter((p) => p.warehouse_id === w.id && p.charge_type_id === t.id).map((p) => `${t.name} $${p.cost}/${t.basis}`)).join(", ")}
              </div>
            )}
          </button>
        ))}
      </div>

      {edit && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-10" onClick={() => !busy && setEdit(null)}>
          <div className="w-full max-w-lg space-y-3 rounded-lg bg-white p-4 text-black" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-bold">{edit.id ? "Warehouse profile" : "New warehouse"}</h3>
            {text("name", "Name")}
            {area("address", "Address")}
            <div className="grid grid-cols-2 gap-3">
              {text("phone", "Phone")}
              {text("fax", "Fax")}
            </div>
            {area("hours", "Hours of operation")}
            {area("directions", "Directions")}
            <div className="rounded border border-black/10 p-2">
              <div className="text-xs font-semibold">What this warehouse charges us</div>
              {types.map((t) => (
                <label key={t.id} className="mt-1 flex items-center gap-2 text-sm">
                  <span className="flex-1">
                    {t.name} <span className="text-black/50">per {t.basis}</span>
                  </span>
                  <input inputMode="decimal" value={edit.prices[t.id] ?? ""} placeholder={String(t.cost)} onChange={(e) => setEdit({ ...edit, prices: { ...edit.prices, [t.id]: e.target.value.replace(/[^0-9.]/g, "") } })} className={`${field} !w-24 text-right`} />
                </label>
              ))}
            </div>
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
