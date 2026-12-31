"use client";

import { useState } from "react";
import { formatDateSlash } from "@/lib/dates";
import type { Load } from "@/lib/types";
import { daysSince, pendingPodHtml, sortPending, type PendingPod, type PendingSort } from "./pendingPod";

const SORTS: { value: PendingSort; label: string }[] = [
  { value: "carrier", label: "Carrier A-Z" },
  { value: "oldest", label: "Oldest first" },
  { value: "newest", label: "Newest first" },
];

// Prints from a hidden frame, so only the report is on the paper and no pop-up is needed.
function print(html: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  frame.srcdoc = html;
  document.body.appendChild(frame);
}

export default function PendingPodReport({
  rows,
  initialCarrier,
  onOpenLoad,
  onClose,
}: {
  rows: PendingPod[];
  initialCarrier: string;
  onOpenLoad: (load: Load) => void;
  onClose: () => void;
}) {
  const carriers = [...new Set(rows.map((r) => r.carrier))].sort((a, b) => a.localeCompare(b));
  const [carrier, setCarrier] = useState(carriers.includes(initialCarrier) ? initialCarrier : "");
  const [sort, setSort] = useState<PendingSort>("carrier");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const shown = sortPending(carrier ? rows.filter((r) => r.carrier === carrier) : rows, sort);
  const control = "rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4" onClick={onClose}>
      <div role="dialog" aria-label="Pending PODs" className="w-full max-w-5xl rounded-lg bg-white p-4 text-black shadow-xl dark:bg-neutral-900 dark:text-white" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">
            Pending PODs <span className="text-sm font-normal opacity-60">{shown.length}</span>
          </h2>
          <span className="flex-1" />
          <select value={carrier} onChange={(e) => setCarrier(e.target.value)} aria-label="Carrier" className={control}>
            <option value="">All carriers</option>
            {carriers.map((c) => (
              <option key={c} value={c}>
                {c} ({rows.filter((r) => r.carrier === c).length})
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as PendingSort)} aria-label="Sort by" className={control}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <button onClick={() => print(pendingPodHtml(shown, sort, today))} disabled={shown.length === 0} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            Print report
          </button>
          <button onClick={onClose} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
            Close
          </button>
        </div>

        {shown.length === 0 ? (
          <p className="py-6 text-sm opacity-60">No PODs are pending.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase opacity-60">
                <tr>
                  {["Carrier", "Delivered", "Days", "Order #", "PO #", "Customer", "Destination", "Stage"].map((h) => (
                    <th key={h} className="px-2 py-1 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.load.id} onClick={() => onOpenLoad(r.load)} title="Open this load" className="cursor-pointer border-t border-black/10 hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/10">
                    <td className="px-2 py-1.5 font-medium">{r.carrier}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{formatDateSlash(r.delivered)}</td>
                    <td className="px-2 py-1.5">{daysSince(r.delivered, today)}</td>
                    <td className="px-2 py-1.5">{r.orders}</td>
                    <td className="px-2 py-1.5">{r.pos}</td>
                    <td className="px-2 py-1.5">{r.customers}</td>
                    <td className="px-2 py-1.5">{r.destinations}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">{r.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
