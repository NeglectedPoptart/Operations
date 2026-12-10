"use client";

import { useTransition } from "react";
import { stopClient } from "@/lib/stopClient";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDate } from "@/lib/dates";
import type { Load } from "@/lib/types";
import { deleteLoad, reinstateLoad } from "./actions";
import { useRun } from "./LoadExtras";

// What a canceled truck shows when its row is opened: whose end it fell through on, the note, who canceled it and
// when, the load's details for reference, and Reinstate (puts it back where it was).

const STAGE: Record<string, string> = { pending_to_load: "Pending to Load", on_the_road: "On the Road" };

export default function CanceledPanel({ load, onEdit }: { load: Load; onEdit: () => void }) {
  const confirm = useConfirm();
  const { busy, run } = useRun();
  const [deleting, startTransition] = useTransition();
  const stops = [...load.load_stops].sort((a, b) => a.position - b.position);
  const whose = load.cancel_reason === "carrier" ? "Carrier's end" : load.cancel_reason === "us" ? "Our end" : "No reason given";
  const back = STAGE[load.canceled_from_status ?? "pending_to_load"] ?? "Pending to Load";

  async function handleDelete() {
    if (!(await confirm("Delete this canceled load for good? It can't be brought back."))) return;
    startTransition(() => deleteLoad(load.id));
  }

  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-3 text-sm dark:border-white/10">
      <div className="space-y-1 rounded bg-red-50 px-3 py-2 text-red-900 dark:bg-red-900/30 dark:text-red-200">
        <p className="font-semibold">Canceled - {whose}</p>
        {load.cancel_note && <p>{load.cancel_note}</p>}
        <p className="text-xs opacity-80">
          {load.canceled_by ? `Canceled by ${load.canceled_by}` : "Canceled"}
          {load.canceled_at ? ` on ${formatDate(load.canceled_at.slice(0, 10))}` : ""}
          {load.canceled_from_status ? ` · was ${STAGE[load.canceled_from_status] ?? load.canceled_from_status}` : ""}
        </p>
      </div>

      <div className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <p>
          <span className="text-black/55 dark:text-white/55">Carrier: </span>
          {load.brokers?.name ?? "none"}
          {load.rate !== null ? ` · $${Number(load.rate).toLocaleString()}` : ""}
        </p>
        <p>
          <span className="text-black/55 dark:text-white/55">From: </span>
          {load.source ?? "-"}
          {load.loading_date ? ` · loading ${formatDate(load.loading_date)}` : ""}
        </p>
      </div>

      {stops.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {stops.map((s) => (
            <li key={s.id}>
              <b>{stopClient(s) || "(no client)"}</b>
              {s.order_number ? ` · #${s.order_number}` : ""}
              {s.po_number ? ` · PO ${s.po_number}` : ""}
              {s.destination_city ? ` · ${[s.destination_city, s.destination_state].filter(Boolean).join(", ")}` : ""}
              {s.delivery_date ? ` · ${formatDate(s.delivery_date)}` : ""}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          disabled={busy}
          onClick={() => void run(() => reinstateLoad(load.id))}
          className="rounded-md bg-green-600 px-3 py-1.5 font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          title={`Puts it back under ${back}`}
        >
          Reinstate to {back}
        </button>
        <span className="flex-1" />
        <button onClick={onEdit} className="font-medium text-green-600 hover:underline">
          Edit
        </button>
        <button onClick={handleDelete} disabled={deleting} className="font-medium text-red-600 hover:underline">
          Delete
        </button>
      </div>
    </div>
  );
}
