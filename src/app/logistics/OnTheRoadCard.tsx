"use client";

import { useState, useTransition } from "react";
import { stopClient } from "@/lib/stopClient";
import { updateEtaNote } from "./board/actions";
import { destinationLabel } from "@/lib/laneLabel";
import type { Load } from "@/lib/types";

export default function OnTheRoadCard({ load }: { load: Load }) {
  const [pending, startTransition] = useTransition();
  const [note, setNote] = useState(load.eta_note ?? "");
  // The ETA note can also change underneath this card (the HOPS Agent writes
  // carrier replies into it) - follow the saved value when it does.
  const [savedNote, setSavedNote] = useState(load.eta_note);
  if (load.eta_note !== savedNote) {
    setSavedNote(load.eta_note);
    setNote(load.eta_note ?? "");
  }
  const stops = [...load.load_stops].sort((a, b) => a.position - b.position);
  const label = destinationLabel(stops);

  function handleSubmit() {
    startTransition(() => updateEtaNote(load.id, note));
  }

  return (
    <div className="rounded-lg border border-black/10 p-3 shadow-sm dark:border-white/10">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {stopClient(stops[0]) || "(no client)"}
          </p>
          <p className="text-sm text-black/70 dark:text-white/70">
            {load.source || "?"} → {label || "?"}
          </p>
        </div>
        <div className="text-right text-sm">
          {load.rate != null && (
            <p className="font-semibold text-emerald-700 dark:text-emerald-400">
              ${load.rate.toLocaleString()}
            </p>
          )}
          {load.brokers?.name && <p className="text-black/60 dark:text-white/60">{load.brokers.name}</p>}
        </div>
      </div>

      <div className="mt-2 space-y-0.5">
        {stops.map((stop, i) => (
          <p key={stop.id} className="text-xs">
            {stops.length > 1 && <span className="font-medium">Drop {i + 1}: </span>}
            {stop.appointment ? (
              <span className="text-black/50 dark:text-white/50">Appt: {stop.appointment}</span>
            ) : (
              <span className="font-semibold text-red-600 dark:text-red-400">⚠ Missing Appointment</span>
            )}
          </p>
        ))}
      </div>

      {load.pod_pending && (
        <p className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">📄 Delivered - Pending POD</p>
      )}

      <p className="mt-1 text-xs">
        {load.rate_con_sent ? (
          <span className="text-black/50 dark:text-white/50">Rate Con: Sent</span>
        ) : (
          <span className="font-semibold text-red-600 dark:text-red-400">⚠ Rate Con Not Sent</span>
        )}
      </p>

      <div className="mt-2 flex items-end gap-2">
        <div className="flex-1">
          <label className="text-xs font-medium text-black/60 dark:text-white/60">
            ETA / location update
          </label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={1}
            placeholder="e.g. Bebo 2pm eta"
            className="w-full resize-y rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-black"
          />
        </div>
        <button
          onClick={handleSubmit}
          disabled={pending}
          className="rounded-md bg-green-600 px-3 py-1 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-60"
        >
          {pending ? "Saving..." : "Update"}
        </button>
      </div>
    </div>
  );
}
