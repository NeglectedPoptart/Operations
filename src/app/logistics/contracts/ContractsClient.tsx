"use client";

import { useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import type { LoadContract } from "@/lib/types";
import { addContractRow, deleteContractRow, updateContractRow } from "./actions";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

export default function ContractsClient({ initialRows }: { initialRows: LoadContract[] }) {
  const confirm = useConfirm();
  const [rows, setRows] = useState<LoadContract[]>(initialRows);
  const [adding, setAdding] = useState(false);

  function save(id: string, patch: Partial<Pick<LoadContract, "name" | "rate" | "details" | "active">>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    updateContractRow(id, patch).catch(() => {});
  }

  async function handleAdd() {
    setAdding(true);
    try {
      const nextPosition = rows.length > 0 ? Math.max(...rows.map((r) => r.position)) + 1 : 1;
      const row = await addContractRow(nextPosition);
      setRows((prev) => [...prev, row]);
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(row: LoadContract) {
    if (!(await confirm(`Delete the contract "${row.name || "(unnamed)"}"? Loads on it keep their price but stop being contract loads.`))) return;
    setRows((prev) => prev.filter((r) => r.id !== row.id));
    await deleteContractRow(row.id).catch(() => {});
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Contracts</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          When a load is marked as a contract truck you pick one of these. The load takes the contract&apos;s price and the price can&apos;t be changed on the load.
        </p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-2">Contract name</th>
              <th className="w-32 px-2 py-2">Price per load $</th>
              <th className="px-2 py-2">Details</th>
              <th className="w-20 px-2 py-2">Active</th>
              <th className="w-16 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-t border-black/10 align-top dark:border-white/10">
                <td className="px-1 py-1">
                  <input defaultValue={row.name} onBlur={(e) => e.target.value !== row.name && save(row.id, { name: e.target.value })} className={field} />
                </td>
                <td className="px-1 py-1">
                  <input
                    type="number"
                    step="0.01"
                    defaultValue={row.rate ?? ""}
                    onBlur={(e) => save(row.id, { rate: e.target.value === "" ? null : Number(e.target.value) })}
                    className={field}
                  />
                </td>
                <td className="px-1 py-1">
                  <textarea
                    defaultValue={row.details ?? ""}
                    rows={2}
                    onBlur={(e) => save(row.id, { details: e.target.value.trim() || null })}
                    placeholder="Lane, term, carrier, anything to remember"
                    className={field}
                  />
                </td>
                <td className="px-2 py-2">
                  <input type="checkbox" checked={row.active} onChange={(e) => save(row.id, { active: e.target.checked })} className="h-4 w-4" />
                </td>
                <td className="px-2 py-2">
                  <button onClick={() => handleDelete(row)} className="text-xs font-medium text-red-600 hover:underline">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                  No contracts yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <button onClick={handleAdd} disabled={adding} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
        {adding ? "Adding..." : "+ Add Contract"}
      </button>
    </div>
  );
}
