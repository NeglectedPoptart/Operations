"use client";

import { useState } from "react";

// Charges counted by the hour (overtime) ask how many before they are added.
export default function HoursAsk({ name, onPick, onCancel }: { name: string; onPick: (hours: number) => void; onCancel: () => void }) {
  const [other, setOther] = useState("");
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-green-600 bg-green-50 px-3 py-2 text-sm text-black">
      <span className="font-semibold">{name}: how many hours?</span>
      {[1, 2, 3, 4].map((h) => (
        <button key={h} type="button" onClick={() => onPick(h)} className="rounded border border-green-600 bg-white px-3 py-1 font-semibold hover:bg-green-600 hover:text-white">
          {h}
        </button>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (Number(other) > 0) onPick(Number(other));
        }}
      >
        <input inputMode="decimal" value={other} onChange={(e) => setOther(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Other" aria-label="Other number of hours" className="w-20 rounded border border-gray-300 bg-white px-2 py-1" />
      </form>
      <button type="button" onClick={onCancel} className="text-black/60 hover:underline">
        Cancel
      </button>
    </div>
  );
}
