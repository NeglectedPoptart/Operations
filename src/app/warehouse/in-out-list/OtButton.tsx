"use client";

import { useState } from "react";
import { VITA } from "@/lib/vitaOt";

// The OT mark on a line: turning it on asks which warehouse the overtime is at.
export default function OtButton({ on, warehouse, onPick }: { on: boolean; warehouse: string | null | undefined; onPick: (on: boolean, warehouse: string | null) => void }) {
  const [asking, setAsking] = useState(false);
  const pill = "ml-1 rounded-full border-2 px-1.5 text-[10px] font-extrabold leading-4";
  if (asking && !on)
    return (
      <span className="ml-1 flex items-center gap-0.5 rounded-full border-2 border-red-600 bg-white px-1">
        {[
          { label: "Envision", id: null },
          { label: "Vita", id: VITA },
        ].map((w) => (
          <button
            key={w.label}
            title={`OT at ${w.label}`}
            onClick={() => {
              setAsking(false);
              onPick(true, w.id);
            }}
            className="px-1 text-[10px] font-extrabold leading-4 text-red-600 hover:underline"
          >
            {w.label}
          </button>
        ))}
        <button title="Cancel" aria-label="Cancel" onClick={() => setAsking(false)} className="text-xs leading-4 text-black/40">
          ×
        </button>
      </span>
    );
  return (
    <button
      title={on ? `OT required at ${warehouse === VITA ? "Vita" : "Envision"} (click to clear)` : "Mark OT required"}
      onClick={() => (on ? onPick(false, null) : setAsking(true))}
      className={`${pill} ${on ? "border-red-600 bg-white text-red-600" : "border-black/30 text-black/40 hover:border-red-500 hover:text-red-600"}`}
    >
      {on && warehouse === VITA ? "OT VITA" : "OT"}
    </button>
  );
}
