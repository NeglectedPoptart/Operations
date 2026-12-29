"use client";

import Link from "next/link";

// One purchase order / inbound behind a number on the Inventory grid.
export interface Source {
  poId: string | null;
  inboundId: string | null;
  type: "PO" | "Inbound" | "Other" | "Order";
  soId?: string | null;
  customerPo?: string;
  document: string;
  name: string;
  date: string | null; // ordered / expected
  received: string | null;
  product: string;
  whse: string;
  qty: number;
}

const short = (iso: string | null) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}/${iso.slice(0, 4)}` : "");

// The same window lists the purchase orders / inbounds behind On floor and In.T, and the sales orders behind Order.
export default function BreakdownModal({ title, sources, orders = false, onOpenPo, onOpenOrder, onClose }: { title: string; sources: Source[]; orders?: boolean; onOpenPo: (poId: string, whse: string) => void; onOpenOrder: (soId: string) => void; onClose: () => void }) {
  const cell = "border-r border-b border-[#cfcfcf] px-2 py-1 dark:border-white/20";
  const total = sources.reduce((s, x) => s + x.qty, 0);
  const sorted = [...sources].sort((a, b) => a.document.localeCompare(b.document, undefined, { numeric: true }) || a.product.localeCompare(b.product));

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16" onClick={onClose}>
      <div className="w-full max-w-5xl space-y-2 rounded-xl bg-white p-4 text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-baseline gap-3">
          <h2 className="text-base font-bold">{title}</h2>
          <span className="text-xs text-black/50">Double-click {orders ? "an order" : "a PO"} to open and edit it</span>
          <button onClick={onClose} className="ml-auto text-sm text-black/60 hover:underline">
            Close
          </button>
        </div>
        <div className="max-h-[65vh] overflow-auto rounded border border-[#9a9a9a] dark:border-white/30">
          <table className="w-full border-collapse whitespace-nowrap text-[13px]">
            <thead className="sticky top-0 bg-[#ececec] text-left dark:bg-[#3a424c] dark:text-white">
              <tr>
                {(orders ? ["Type", "Order #", "Customer", "Product", "Whse", "Ship date", "Customer PO", "Qty"] : ["Type", "Document", "Name", "Product", "Whse", "Date", "Received", "Qty"]).map((h) => (
                  <th key={h} className={`${cell} ${h === "Qty" ? "text-right" : ""}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((s, i) => (
                <tr
                  key={i}
                  onDoubleClick={() => (s.soId ? onOpenOrder(s.soId) : s.poId && onOpenPo(s.poId, s.whse))}
                  title={s.soId ? "Double-click to open this order" : s.poId ? "Double-click to open this PO" : undefined}
                  className={`dark:text-white ${s.poId || s.soId ? "cursor-pointer select-none hover:bg-blue-50 dark:hover:bg-blue-900" : ""}`}
                >
                  <td className={cell}>{s.type}</td>
                  <td className={`${cell} font-semibold`}>
                    {s.inboundId && !s.poId ? (
                      <Link href="/shipping-receiving/inbounds" className="text-blue-700 hover:underline" title="Open ERP > Inbounds">
                        {s.document}
                      </Link>
                    ) : (
                      s.document
                    )}
                  </td>
                  <td className={cell}>{s.name}</td>
                  <td className={cell}>{s.product}</td>
                  <td className={cell}>{s.whse}</td>
                  <td className={cell}>{short(s.date)}</td>
                  <td className={cell}>{orders ? s.customerPo : short(s.received)}</td>
                  <td className={`${cell} text-right tabular-nums`}>{s.qty.toLocaleString("en-US")}</td>
                </tr>
              ))}
              <tr className="bg-[#dcdcdc] font-bold dark:bg-[#3a424c] dark:text-white">
                <td className={cell} colSpan={7}>
                  Total
                </td>
                <td className={`${cell} text-right tabular-nums`}>{total.toLocaleString("en-US")}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
