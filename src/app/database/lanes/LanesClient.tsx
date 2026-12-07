"use client";

import { useMemo, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { compareLanes } from "@/lib/laneSort";
import type { Lane } from "@/lib/types";
import { addLane, editLane, removeLane } from "./actions";

const input = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black placeholder:text-black/35";

export default function LanesClient({ initialLanes }: { initialLanes: Lane[] }) {
  const confirm = useConfirm();
  const [lanes, setLanes] = useState(initialLanes);
  const [fromHub, setFromHub] = useState("");
  const [destination, setDestination] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editFrom, setEditFrom] = useState("");
  const [editTo, setEditTo] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();

  const sorted = useMemo(() => [...lanes].sort(compareLanes), [lanes]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((l) => `${l.from_hub} ${l.destination}`.toLowerCase().includes(q)) : sorted;
  }, [sorted, query]);
  const groups = useMemo(() => {
    const out: { source: string; lanes: Lane[] }[] = [];
    for (const l of visible) {
      const last = out[out.length - 1];
      if (last && last.source.toLowerCase() === l.from_hub.trim().toLowerCase()) last.lanes.push(l);
      else out.push({ source: l.from_hub.trim(), lanes: [l] });
    }
    return out;
  }, [visible]);

  function add() {
    setError("");
    startTransition(async () => {
      const r = await addLane(fromHub, destination);
      if ("error" in r) return setError(r.error);
      setLanes((prev) => [...prev, r.lane]);
      setDestination("");
    });
  }

  function startEdit(l: Lane) {
    setEditingId(l.id);
    setEditFrom(l.from_hub);
    setEditTo(l.destination);
    setError("");
  }

  function saveEdit() {
    const id = editingId;
    if (!id) return;
    setError("");
    startTransition(async () => {
      const r = await editLane(id, editFrom, editTo);
      if ("error" in r) return setError(r.error);
      setLanes((prev) => prev.map((l) => (l.id === id ? r.lane : l)));
      setEditingId(null);
    });
  }

  async function remove(l: Lane) {
    if (!(await confirm(`Delete ${l.from_hub} → ${l.destination}? The rates entered for this lane are deleted with it.`))) return;
    setError("");
    startTransition(async () => {
      const r = await removeLane(l.id);
      if ("error" in r) return setError(r.error);
      setLanes((prev) => prev.filter((x) => x.id !== l.id));
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Lanes</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          Every lane (from hub to destination) used on Freight Rates, rate requests and the carrier rate portal. They sort themselves: by source (Pharr first), then same state, Midwest, East Coast and West Coast, nearest first.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
        <label className="min-w-[10rem] flex-1 space-y-0.5 text-xs font-medium text-black/60 dark:text-white/60">
          From hub
          <input className={input} value={fromHub} onChange={(e) => setFromHub(e.target.value)} placeholder="Pharr, TX" />
        </label>
        <label className="min-w-[10rem] flex-1 space-y-0.5 text-xs font-medium text-black/60 dark:text-white/60">
          Destination
          <input className={input} value={destination} onChange={(e) => setDestination(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Houston, TX" />
        </label>
        <button disabled={pending} onClick={add} className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
          Add lane
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input className={`${input} max-w-xs`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search lanes" aria-label="Search lanes" />
        <span className="font-mono text-xs text-black/50 dark:text-white/50">
          {visible.length === lanes.length ? `${lanes.length} lanes` : `${visible.length} of ${lanes.length} lanes`}
        </span>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>

      {groups.length === 0 ? (
        <p className="text-sm text-black/50 dark:text-white/50">{lanes.length === 0 ? "No lanes yet." : "No lanes match."}</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.source} className="rounded-lg border border-black/10 dark:border-white/10">
              <div className="border-b border-black/10 px-3 py-1.5 text-sm font-semibold dark:border-white/10">
                From {g.source} <span className="font-mono text-xs font-normal text-black/50 dark:text-white/50">{g.lanes.length}</span>
              </div>
              <ul className="divide-y divide-black/10 dark:divide-white/10">
                {g.lanes.map((l) =>
                  editingId === l.id ? (
                    <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <input autoFocus className={`${input} max-w-[12rem]`} value={editFrom} onChange={(e) => setEditFrom(e.target.value)} onKeyDown={(e) => (e.key === "Enter" ? saveEdit() : e.key === "Escape" && setEditingId(null))} aria-label="From hub" />
                      <span>→</span>
                      <input className={`${input} max-w-[16rem]`} value={editTo} onChange={(e) => setEditTo(e.target.value)} onKeyDown={(e) => (e.key === "Enter" ? saveEdit() : e.key === "Escape" && setEditingId(null))} aria-label="Destination" />
                      <button disabled={pending} onClick={saveEdit} className="rounded-md bg-green-600 px-3 py-1 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
                        Save
                      </button>
                      <button onClick={() => setEditingId(null)} className="rounded-md border border-black/20 px-3 py-1 text-sm hover:bg-black/5">
                        Cancel
                      </button>
                    </li>
                  ) : (
                    <li key={l.id} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                      <span className="flex-1">
                        {l.priority && (
                          <span title="Priority lane" className="mr-1 text-amber-500">
                            ★
                          </span>
                        )}
                        {l.from_hub} → {l.destination}
                      </span>
                      <button onClick={() => startEdit(l)} className="text-xs font-medium text-green-600 hover:underline">
                        Edit
                      </button>
                      <button disabled={pending} onClick={() => void remove(l)} className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50">
                        Delete
                      </button>
                    </li>
                  ),
                )}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
