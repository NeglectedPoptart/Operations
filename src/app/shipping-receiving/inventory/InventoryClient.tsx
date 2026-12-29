"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MxCommodity, SrCustomer, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrSoLineLot, SrVendor } from "@/lib/types";
import { updateItem } from "./actions";
import InventoryGrid from "./InventoryGrid";
import PurchaseOrderModal from "./PurchaseOrderModal";
import SalesOrderModal, { type OrderDraftLine } from "./SalesOrderModal";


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
  labels,
}: {
  labels: string[];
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
  const router = useRouter();
  // Edits made on this screen (Qty per pallet) show at once; the items themselves come from the server so new ones appear after a PO is entered.
  const [edits, setEdits] = useState<Record<string, Partial<SrItem>>>({});
  const items = initialItems.map((i) => (edits[i.id] ? { ...i, ...edits[i.id] } : i));
  const [poOpen, setPoOpen] = useState(false);
  // null = closed; otherwise the lines the new order starts with (empty for "Enter Sales Order").
  const [orderLines, setOrderLines] = useState<OrderDraftLine[] | null>(null);

  function handleItemSave(id: string, patch: Partial<SrItem>) {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    updateItem(id, patch).catch(() => {});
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
        vendors={initialVendors}
        customers={customers}
        onChanged={() => router.refresh()}
      />

      {poOpen && <PurchaseOrderModal labels={labels} vendors={initialVendors} produce={produce} items={items} onClose={() => setPoOpen(false)} onCreated={() => router.refresh()} />}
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
