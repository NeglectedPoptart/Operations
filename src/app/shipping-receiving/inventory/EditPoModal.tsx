"use client";

import PurchaseOrderModal from "./PurchaseOrderModal";
import type { PoData } from "./PoCharges";
import type { SrItem, SrPoLine, SrPurchaseOrder, SrVendor } from "@/lib/types";

// Opens a purchase order from the Inventory grid: the same form as a new one, plus receiving and deleting.
export default function EditPoModal({ po, lines, items, vendors, warehouse, data, onClose, onChanged }: { data: PoData; po: SrPurchaseOrder; lines: SrPoLine[]; items: SrItem[]; vendors: SrVendor[]; warehouse: string; onClose: () => void; onChanged: () => void }) {
  return <PurchaseOrderModal edit={{ po, lines, warehouse }} items={items} vendors={vendors} data={data} produce={data.produce} labels={data.labels} onClose={onClose} onCreated={onChanged} />;
}
