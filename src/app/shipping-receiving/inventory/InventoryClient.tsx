"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MxCommodity, SrCustomer, SrInbound, SrInboundLine, SrInventoryLot, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrSoLineLot, SrVendor } from "@/lib/types";
import { updateItem } from "./actions";
import InventoryGrid from "./InventoryGrid";
import PurchaseOrderModal from "./PurchaseOrderModal";
import { DEFAULT_WAREHOUSE } from "@/lib/warehouse";
import EditPoModal from "./EditPoModal";
import type { PoData } from "./PoCharges";
import SalesOrderModal, { type OrderData, type OrderDraftLine, itemDescription } from "./SalesOrderModal";
import type { OrderCharge } from "@/lib/orderCharges";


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
  orderData,
  soCharges,
  openSo,
  openPo,
  poData,
}: {
  poData: PoData;
  openSo: string | null;
  openPo: string | null;
  orderData: OrderData;
  soCharges: (OrderCharge & { so_id: string })[];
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

  // A saved order opened from the Order column.
  // Every order as it could sit on a shared truck.
  const truckOrders = salesOrders.map((o) => ({
    id: o.id,
    number: o.order_number,
    customer: orderData.customers.find((c) => c.id === o.db_customer_id)?.name ?? customers.find((c) => c.id === o.customer_id)?.name ?? "",
    truckId: o.truck_id ?? null,
    drop: o.drop_no ?? null,
    date: o.delivery_date ?? o.ship_date ?? "",
    time: o.delivery_time ?? "",
    pallets: soLines
      .filter((l) => l.so_id === o.id)
      .reduce((s, l) => {
        const per = Number(items.find((i) => i.id === l.item_id)?.qty_per_pallet ?? 0);
        return s + (l.pallets != null ? Number(l.pallets) : per > 0 ? Math.ceil(Number(l.qty_ordered ?? 0) / per) : 0);
      }, 0),
    delivered: o.sales_terms === "delivered",
    open: o.status === "open",
    temp: o.temp_recorder ?? null,
    vendor: o.freight_vendor ?? "",
    loads: soLines
      .filter((l) => l.so_id === o.id)
      .map((l) => {
        const item = items.find((i) => i.id === l.item_id);
        const per = Number(item?.qty_per_pallet ?? 0);
        return { product: item ? itemDescription(item) : "Item", pallets: l.pallets != null ? Number(l.pallets) : per > 0 ? Math.ceil(Number(l.qty_ordered ?? 0) / per) : 0 };
      }),
  }));
  const [editOrderId, setEditOrderId] = useState<string | null>(openSo);
  const [editPoId, setEditPoId] = useState<string | null>(openPo);
  const linkedPo = purchaseOrders.find((p) => p.id === editPoId);
  // Closing a document opened from another page goes back to that page.
  const closeOrder = () => (openSo ? router.back() : setEditOrderId(null));
  const found = salesOrders.find((s) => s.id === editOrderId);
  // An order entered before documents existed is matched to Database > Customers by name.
  const oldName = customers.find((c) => c.id === found?.customer_id)?.name.trim().toLowerCase();
  const editOrder = found && { ...found, db_customer_id: found.db_customer_id ?? orderData.customers.find((c) => c.name.trim().toLowerCase() === oldName)?.id ?? null };

  function handleItemSave(id: string, patch: Partial<SrItem>) {
    setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
    updateItem(id, patch).catch(() => {});
  }

  const picker = (onPick: (lines: OrderDraftLine[]) => void, close: () => void) => (
    <div className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-8">
      <div className="w-full max-w-[1400px] space-y-2 rounded-xl bg-white p-4 text-black shadow-2xl dark:bg-[#1f252d] dark:text-white">
        <div className="flex items-baseline gap-3">
          <h3 className="text-base font-bold">Add items</h3>
          <span className="text-xs opacity-60">Type cases and price, then Add to order.</span>
          <button onClick={close} className="ml-auto text-sm">
            Close
          </button>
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
              onCreateOrder={onPick}
              poData={poData}
              addLabel="Add to order"
              vendors={initialVendors}
              customers={customers}
              onChanged={() => router.refresh()}
            />
      </div>
    </div>
  );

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
        poData={poData}
        onOpenOrder={setEditOrderId}
        vendors={initialVendors}
        customers={customers}
        onChanged={() => router.refresh()}
      />

      {poOpen && <PurchaseOrderModal data={poData} labels={labels} vendors={initialVendors} produce={produce} items={items} onClose={() => setPoOpen(false)} onCreated={() => router.refresh()} />}
      {orderLines && (
        <SalesOrderModal initialLines={orderLines} items={items} data={{ ...orderData, truckOrders }} orderNumbers={salesOrders.map((s) => s.order_number)} renderPicker={picker} onClose={() => setOrderLines(null)} onSaved={() => router.refresh()} />
      )}
      {linkedPo && (
        <EditPoModal
          key={linkedPo.id}
          po={linkedPo}
          lines={poLines.filter((l) => l.po_id === linkedPo.id)}
          items={initialItems}
          vendors={initialVendors}
          warehouse={DEFAULT_WAREHOUSE}
          data={poData}
          onClose={() => router.back()}
          onChanged={() => router.refresh()}
        />
      )}
      {editOrder && (
        <SalesOrderModal
          key={editOrder.id}
          order={editOrder}
          savedCharges={soCharges.filter((c) => c.so_id === editOrder.id)}
          initialLines={soLines
            .filter((l) => l.so_id === editOrder.id)
            .sort((a, b) => a.position - b.position)
            .map((l) => {
              const item = items.find((i) => i.id === l.item_id);
              return { id: l.id, itemId: l.item_id ?? "", description: item ? itemDescription(item) : "Item", price: l.unit_price != null ? String(l.unit_price) : "", pallets: l.pallets != null ? String(l.pallets) : "", qty: l.qty_ordered != null ? String(l.qty_ordered) : "", lots: [], shipped: Number(l.qty_shipped ?? 0), lotNote: lineLots.filter((a) => a.so_line_id === l.id).map((a) => {
                const lot = initialLots.find((x) => x.id === a.lot_id);
                const poId = lot?.po_id ?? poLines.find((p) => p.id === a.po_line_id)?.po_id;
                return `Lot ${lot?.lot_number || purchaseOrders.find((p) => p.id === poId)?.po_number || "-"}: ${a.qty}`;
              }).join(" · ") };
            })}
          items={items}
          data={{ ...orderData, truckOrders }}
          orderNumbers={salesOrders.map((s) => s.order_number)}
          renderPicker={picker}
          onClose={closeOrder}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  );
}
