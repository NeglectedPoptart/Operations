"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDateSlash } from "@/lib/dates";
import { money, qtyText } from "@/lib/repacks";
import { REPACK_REQUEST_STATUSES, repackRequestTotal, type RepackRequest, type RepackRequestStatus } from "@/lib/repackRequests";
import { completeRepackRequest, deleteRepackRequest, updateRepackRequest } from "./actions";

const BADGE: Record<RepackRequestStatus, string> = {
  requested: "bg-yellow-100 text-yellow-800",
  priced: "bg-orange-100 text-orange-800",
  confirmed: "bg-green-100 text-green-800",
  completed: "bg-black/10 text-black/60",
  cancelled: "bg-black/10 text-black/40 line-through",
};

const field = "rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

// Repack requests HOPS read from the emails (CC the HOP@ mailbox on the request to the warehouse).
export default function RepackRequestsPanel({ requests }: { requests: RepackRequest[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prices, setPrices] = useState<Record<string, string>>({});

  const shown = requests.filter((r) => showDone || (r.status !== "completed" && r.status !== "cancelled"));
  const waiting = requests.filter((r) => r.status === "priced").length;

  async function run(p: Promise<{ ok: true } | { error: string }>) {
    setError(null);
    const r = await p;
    if ("error" in r) setError(r.error);
    else router.refresh();
  }

  return (
    <section className="space-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">Repack requests</h2>
        <span className="text-xs text-black/50 dark:text-white/50">Copy HOP@ on the request to the warehouse - HOPS enters it, then the warehouse&apos;s price, then your confirmation.</span>
        {waiting > 0 && <span className="rounded bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-800">{waiting} priced - waiting on you</span>}
        <label className="ml-auto flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show completed / cancelled
        </label>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {shown.length === 0 && <p className="py-3 text-sm text-black/50 dark:text-white/50">No open repack requests.</p>}
      <div className="space-y-1.5">
        {shown.map((r) => {
          const total = repackRequestTotal(r);
          const isOpen = open === r.id;
          return (
            <div key={r.id} className="rounded-md border border-black/10 dark:border-white/10">
              <button onClick={() => setOpen(isOpen ? null : r.id)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
                <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${BADGE[r.status]}`}>{REPACK_REQUEST_STATUSES.find((s) => s.value === r.status)?.label}</span>
                <span className="font-semibold">REF {r.repack_no ?? "?"}</span>
                {r.order_no && <span className="text-black/60 dark:text-white/60">order {r.order_no}</span>}
                <span>{r.product}</span>
                <span className="text-black/50 dark:text-white/50">{r.total_cases !== null ? `${qtyText(r.total_cases)} cases` : ""}</span>
                <span className="ml-auto flex items-center gap-3 text-xs">
                  {r.price_per_case !== null && (
                    <span className="font-medium">
                      {money(r.price_per_case)}/case{total !== null ? ` = ${money(total)}` : ""}
                    </span>
                  )}
                  <span className="text-black/50 dark:text-white/50">{formatDateSlash(r.requested_on)}</span>
                </span>
              </button>
              {isOpen && (
                <div className="space-y-3 border-t border-black/10 px-3 py-3 text-sm dark:border-white/10">
                  {r.instructions && <p className="text-xs">{r.instructions}</p>}
                  {r.tags.length > 0 && (
                    <table className="text-xs">
                      <thead className="text-left text-black/50 dark:text-white/50">
                        <tr>
                          <th className="pr-4">Tag</th>
                          <th className="pr-4">Document</th>
                          <th className="pr-4">Description</th>
                          <th className="pr-4">Size</th>
                          <th>Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.tags.map((t, i) => (
                          <tr key={i}>
                            <td className="pr-4">{t.tag}</td>
                            <td className="pr-4">{t.document}</td>
                            <td className="pr-4">{t.description}</td>
                            <td className="pr-4">{t.size}</td>
                            <td>{t.qty ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <ul className="space-y-0.5 text-xs">
                    {r.timeline.map((e, i) => (
                      <li key={i}>
                        <span className="text-black/50 dark:text-white/50">{new Date(e.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span> - <b>{e.by}</b>: {e.text}
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1 text-xs">
                      $ / case
                      <input
                        type="number"
                        step="0.01"
                        value={prices[r.id] ?? (r.price_per_case ?? "")}
                        onChange={(e) => setPrices((p) => ({ ...p, [r.id]: e.target.value }))}
                        className={`${field} w-24`}
                      />
                    </label>
                    <button
                      onClick={() => run(updateRepackRequest(r.id, { price_per_case: (prices[r.id] ?? "") === "" ? r.price_per_case : Number(prices[r.id]) }))}
                      className="rounded-md border border-black/20 px-2 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                    >
                      Save price
                    </button>
                    <select value={r.status} onChange={(e) => run(updateRepackRequest(r.id, { status: e.target.value as RepackRequestStatus }))} className={field}>
                      {REPACK_REQUEST_STATUSES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    {r.status !== "completed" && r.status !== "cancelled" && !r.repack_id && (
                      <button onClick={() => run(completeRepackRequest(r.id))} className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700">
                        Done - log it as a repack
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        if (await confirm(`Delete the repack request REF ${r.repack_no ?? "?"}?`)) await run(deleteRepackRequest(r.id));
                      }}
                      className="ml-auto text-xs font-medium text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
