"use client";

import { useState } from "react";
import type { LoadContract } from "@/lib/types";
import { createContract } from "./actions";

// "+ New contract" under a Contract dropdown: add a contract without leaving the load. Used by the Add/Edit Load form and the
// Upload Rate Confirmation window. Its inputs have no name, so they never become part of the surrounding form's data.
export default function NewContractForm({ onCreated }: { onCreated: (contract: LoadContract) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const field = "w-full rounded-md border border-black/20 bg-white px-2 py-1.5 text-sm text-black";

  async function save() {
    if (!name.trim()) {
      setError("Enter a contract name.");
      return;
    }
    if (rate === "" || !Number.isFinite(Number(rate))) {
      setError("Enter the contract price per load.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const contract = await createContract({ name: name.trim(), rate: Number(rate), details: details.trim() || null });
      onCreated(contract);
      setName("");
      setRate("");
      setDetails("");
      setOpen(false);
    } catch {
      setError("Couldn't add the contract - has migration 193 been run?");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-blue-700 hover:underline dark:text-blue-300">
        + New contract
      </button>
    );
  }

  const stopEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") e.preventDefault();
  };

  return (
    <div className="space-y-2 rounded-md border border-blue-300 bg-white p-2 dark:border-blue-800 dark:bg-black/20" onKeyDown={stopEnter}>
      <p className="text-xs font-bold text-blue-800 dark:text-blue-200">New contract</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Contract name" className={`${field} sm:col-span-2`} />
        <input type="number" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Price per load $" className={field} />
      </div>
      <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={2} placeholder="Details (lane, term, anything to remember)" className={field} />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={busy} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
          {busy ? "Adding..." : "Add contract"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md px-3 py-1 text-xs font-medium text-black/60 hover:bg-black/5 dark:text-white/60">
          Cancel
        </button>
      </div>
    </div>
  );
}
