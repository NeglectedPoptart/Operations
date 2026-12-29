"use client";

import { useState } from "react";

// The new name for a copy. onCreate returns what went wrong, or null.
export default function DuplicateAsk({ label, from, onCreate, onClose }: { label: string; from: string; onCreate: (name: string) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(from);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const problem = await onCreate(name).catch(() => "Couldn't copy it - try again.");
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  }

  return (
    <div className="space-y-1 rounded-md border border-green-600 p-2">
      <label className="block text-xs font-medium">
        {label}
        <input
          autoFocus
          value={name}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void create();
            if (e.key === "Escape") onClose();
          }}
          className="mt-0.5 w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black"
        />
      </label>
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button onClick={onClose} disabled={busy} className="text-xs hover:underline">
          Cancel
        </button>
        <button onClick={() => void create()} disabled={busy || !name.trim()} className="rounded-md bg-green-600 px-2 py-1 text-xs font-medium text-white disabled:opacity-60">
          {busy ? "Copying..." : "Create copy"}
        </button>
      </div>
    </div>
  );
}
