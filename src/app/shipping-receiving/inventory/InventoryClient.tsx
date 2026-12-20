"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import type { MxCommodity, SrCustomer, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrSoLineLot, SrVendor } from "@/lib/types";
import { createVendor, deleteVendor, updateItem, updateVendor } from "./actions";
import InventoryGrid from "./InventoryGrid";
import PurchaseOrderModal from "./PurchaseOrderModal";
import SalesOrderModal, { type OrderDraftLine } from "./SalesOrderModal";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

export default function InventoryClient({
  initialItems,
  initialVendors,
  initialLots,
  purchaseOrders,
  poLines,
  salesOrders,
  soLines,
  lineLots,
  inbounds,
  inboundLines,
  produce,
  customers,
}: {
  initialItems: SrItem[];
  initialVendors: SrVendor[];
  initialLots: SrInventoryLot[];
  purchaseOrders: SrPurchaseOrder[];
  poLines: SrPoLine[];
  salesOrders: SrSalesOrder[];
  soLines: SrSoLine[];
  lineLots: SrSoLineLot[];
  inbounds: SrInbound[];
  inboundLines: SrInboundLine[];
  produce: MxCommodity[];
  customers: SrCustomer[];
}) {
  const confirm = useConfirm();
  const router = useRouter();
  // Edits made on this screen (Qty per pallet) show at once; the items themselves come from the server so new ones appear after a PO is entered.
  const [edits, setEdits] = useState<Record<string, Partial<SrItem>>>({});
  const items = initialItems.map((i) => (edits[i.id] ? { ...i, ...edits[i.id] } : i));
  const [vendors, setVendors] = useState(initialVendors);
  const [addingVendor, setAddingVendor] = useState(false);
  const [newVendorName, setNewVendorName] = useState("");
  const [poOpen, setPoOpen] = useState(false);
  // null = closed; otherwise the lines the new order starts with (empty for "Enter Sales Order").
  const [orderLines, setOrderLines] = useState<OrderDraftLine[] | null>(null);

  function handleItemSave(id: string, patch: Partial<SrItem>) {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    updateItem(id, patch).catch(() => {});
  }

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Inventory</h1>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setPoOpen(true)} className="rounded-md border border-green-600 px-3 py-1.5 text-sm font-medium text-green-700 hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-900/20">
            Enter Purchase Order
          </button>
          <button onClick={() => setOrderLines([])} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
            Enter Sales Order
          </button>
        </div>
      </div>

      <InventoryGrid
        lots={initialLots}
        items={items}
        purchaseOrders={purchaseOrders}
        poLines={poLines}
        salesOrders={salesOrders}
        soLines={soLines}
        lineLots={lineLots}
        inbounds={inbounds}
        inboundLines={inboundLines}
        onItemSave={handleItemSave}
        onCreateOrder={setOrderLines}
      />

      <details className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <summary className="cursor-pointer text-sm font-semibold text-green-700 dark:text-green-400">Vendors</summary>
        <div className="mt-4 space-y-2">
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
      </details>

      {poOpen && <PurchaseOrderModal vendors={vendors} produce={produce} items={items} onClose={() => setPoOpen(false)} onCreated={() => router.refresh()} />}
      {orderLines && (
        <SalesOrderModal
          initialLines={orderLines}
          items={items}
          customers={customers}
          orderNumbers={salesOrders.map((s) => s.order_number)}
          onClose={() => setOrderLines(null)}
          onCreated={() => router.refresh()}
        />
      )}
    </div>
  );
}
