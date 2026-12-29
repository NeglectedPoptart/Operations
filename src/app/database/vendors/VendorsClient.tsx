"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { createVendor, deleteVendor, updateVendor } from "@/app/shipping-receiving/inventory/actions";
import type { SrVendor } from "@/lib/types";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

export default function VendorsClient({ initialVendors }: { initialVendors: SrVendor[] }) {
  const confirm = useConfirm();
  const [vendors, setVendors] = useState(initialVendors);
  const [addingVendor, setAddingVendor] = useState(false);
  const [newVendorName, setNewVendorName] = useState("");

  async function handleAddVendor() {
    const name = newVendorName.trim();
    if (!name) return;
    setAddingVendor(true);
    try {
      const row = (await createVendor(name)) as SrVendor;
      setVendors((prev) => [...prev, row].sort((a, b) => a.name.localeCompare(b.name)));
      setNewVendorName("");
    } catch {
      alert(`Couldn't add "${name}" - a vendor with that name may already exist.`);
    } finally {
      setAddingVendor(false);
    }
  }

  function handleVendorSave(id: string, patch: Partial<SrVendor>) {
    setVendors((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v)));
    updateVendor(id, patch).catch(() => {});
  }

  async function handleVendorDelete(id: string, name: string) {
    if (!(await confirm(`Delete vendor "${name}"?`))) return;
    setVendors((prev) => prev.filter((v) => v.id !== id));
    await deleteVendor(id).catch(() => {});
  }

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-bold">Vendors</h1>
        <p className="text-sm text-black/50 dark:text-white/50">Who we buy from - the list Purchase Orders and Inbounds pick from.</p>
      </div>
        <div className="space-y-2">
          <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-black/5 text-left dark:bg-white/5">
                <tr>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">Contact</th>
                  <th className="px-2 py-2">Phone</th>
                  <th className="px-2 py-2">Email</th>
                  <th className="px-2 py-2">Notes</th>
                  <th className="w-16 px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {vendors.map((v) => (
                  <tr key={v.id} className="border-t border-black/10 dark:border-white/10">
                    <td className="min-w-[8rem] px-1 py-1">
                      <input defaultValue={v.name} onBlur={(e) => handleVendorSave(v.id, { name: e.target.value })} className={field} />
                    </td>
                    <td className="min-w-[7rem] px-1 py-1">
                      <input defaultValue={v.contact_name ?? ""} onBlur={(e) => handleVendorSave(v.id, { contact_name: e.target.value })} className={field} />
                    </td>
                    <td className="min-w-[7rem] px-1 py-1">
                      <input defaultValue={v.phone ?? ""} onBlur={(e) => handleVendorSave(v.id, { phone: e.target.value })} className={field} />
                    </td>
                    <td className="min-w-[8rem] px-1 py-1">
                      <input defaultValue={v.email ?? ""} onBlur={(e) => handleVendorSave(v.id, { email: e.target.value })} className={field} />
                    </td>
                    <td className="min-w-[8rem] px-1 py-1">
                      <input defaultValue={v.notes ?? ""} onBlur={(e) => handleVendorSave(v.id, { notes: e.target.value })} className={field} />
                    </td>
                    <td className="px-2 py-1.5">
                      <button onClick={() => handleVendorDelete(v.id, v.name)} className="text-xs font-medium text-red-600 hover:underline">
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
                {vendors.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                      No vendors yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center gap-2">
            <input value={newVendorName} onChange={(e) => setNewVendorName(e.target.value)} placeholder="Add a vendor..." className={`${field} max-w-xs`} />
            <button
              onClick={handleAddVendor}
              disabled={addingVendor || newVendorName.trim() === ""}
              className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
            >
              {addingVendor ? "Adding..." : "+ Add Vendor"}
            </button>
          </div>
        </div>
    </div>
  );
}
