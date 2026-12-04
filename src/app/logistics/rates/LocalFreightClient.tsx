"use client";

import { Fragment, useState } from "react";
import { formatTimestampSlash } from "@/lib/dates";
import { listLocalFreightLog, saveLocalFreightCost, type LocalFreightLogEntry, type LocalTruckType } from "./actions";

// Freight Rates > Local Freight. The local carriers don't send rates - the buyer types in what each one charges for each
// truck size so there is a record. A carrier without a given truck is marked "No truck" (no price). Every change is logged.

export interface LocalFreightCost {
  broker_id: string;
  truck_type: LocalTruckType;
  price: number | null;
  no_truck: boolean;
  updated_by: string | null;
  updated_at: string;
}

const TRUCKS: { type: LocalTruckType; label: string; size: string }[] = [
  { type: "bobtail", label: "Bobtail", size: "1-7 plts" },
  { type: "med", label: "Med truck", size: "7-14 plts" },
  { type: "semi", label: "Semi truck", size: "14+ plts" },
];
const TRUCK_LABEL: Record<string, string> = Object.fromEntries(TRUCKS.map((t) => [t.type, `${t.label} (${t.size})`]));

interface Cell {
  price: number | null;
  noTruck: boolean;
  by: string | null;
  at: string | null;
}

const keyOf = (brokerId: string, type: string) => `${brokerId}:${type}`;
const priceText = (n: number | null) => (n === null ? "" : String(n));

export default function LocalFreightClient({ carriers, costs, setupMissing }: { carriers: { id: string; name: string }[]; costs: LocalFreightCost[]; setupMissing: boolean }) {
  const [cells, setCells] = useState<Record<string, Cell>>(() => {
    const m: Record<string, Cell> = {};
    for (const c of costs) m[keyOf(c.broker_id, c.truck_type)] = { price: c.price === null ? null : Number(c.price), noTruck: c.no_truck, by: c.updated_by, at: c.updated_at };
    return m;
  });
  // What is typed in a price box right now (before it is saved on leaving the box).
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [history, setHistory] = useState<LocalFreightLogEntry[] | null>(null);

  async function save(brokerId: string, type: LocalTruckType, price: number | null, noTruck: boolean) {
    const k = keyOf(brokerId, type);
    setError(null);
    setSaving(k);
    try {
      await saveLocalFreightCost(brokerId, type, price, noTruck);
      setCells((prev) => ({ ...prev, [k]: { price: noTruck ? null : price, noTruck, by: "you", at: new Date().toISOString() } }));
      if (historyFor === brokerId) setHistory(await listLocalFreightLog(brokerId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that.");
    } finally {
      setSaving(null);
      setDrafts((d) => {
        const next = { ...d };
        delete next[k];
        return next;
      });
    }
  }

  function commitPrice(brokerId: string, type: LocalTruckType) {
    const k = keyOf(brokerId, type);
    const raw = drafts[k];
    if (raw === undefined) return;
    const cleaned = raw.replace(/[$,\s]/g, "");
    const current = cells[k]?.price ?? null;
    if (cleaned === "") {
      if (current !== null) void save(brokerId, type, null, false);
      else setDrafts((d) => { const n = { ...d }; delete n[k]; return n; });
      return;
    }
    const n = Number(cleaned);
    if (!Number.isFinite(n) || n < 0) {
      setError("Enter a price like 250 or 250.50.");
      return;
    }
    if (n !== current) void save(brokerId, type, n, false);
    else setDrafts((d) => { const nx = { ...d }; delete nx[k]; return nx; });
  }

  async function toggleHistory(brokerId: string) {
    if (historyFor === brokerId) {
      setHistoryFor(null);
      setHistory(null);
      return;
    }
    setHistoryFor(brokerId);
    setHistory(null);
    try {
      setHistory(await listLocalFreightLog(brokerId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the history.");
    }
  }

  if (setupMissing) {
    return (
      <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        Local Freight isn&apos;t set up yet - run migration 194 (<code>supabase/migration_194_local_freight_costs.sql</code>) in Supabase, then reload.
      </p>
    );
  }

  if (carriers.length === 0) {
    return (
      <p className="rounded-lg border border-black/10 p-4 text-sm text-black/60 dark:border-white/10 dark:text-white/60">
        No local carriers yet. A carrier shows up here when its category is <b>Local</b> (set on the Broker Tracker tab, under Manage).
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-black/60 dark:text-white/60">
        What each local carrier charges for each truck size - typed in here for our records. If a carrier doesn&apos;t have that truck, tick <b>No truck</b>.
      </p>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/10">
            <tr>
              <th className="px-3 py-2 font-semibold">Local carrier</th>
              {TRUCKS.map((t) => (
                <th key={t.type} className="px-3 py-2 font-semibold">
                  {t.label}
                  <span className="block text-xs font-normal text-black/50 dark:text-white/50">{t.size}</span>
                </th>
              ))}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {carriers
              .slice()
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((c) => {
                const lastAt = TRUCKS.map((t) => cells[keyOf(c.id, t.type)]?.at ?? "").sort().pop() || null;
                return (
                  <Fragment key={c.id}>
                    <tr className="border-t border-black/10 align-top dark:border-white/10">
                      <td className="px-3 py-2">
                        <p className="font-semibold">{c.name}</p>
                        <p className="text-xs text-black/40 dark:text-white/40">{lastAt ? `Updated ${formatTimestampSlash(lastAt)}` : "No prices yet"}</p>
                      </td>
                      {TRUCKS.map((t) => {
                        const k = keyOf(c.id, t.type);
                        const cell = cells[k];
                        const noTruck = cell?.noTruck ?? false;
                        const shown = drafts[k] ?? priceText(cell?.price ?? null);
                        return (
                          <td key={t.type} className="px-3 py-2">
                            <div className={`flex items-center rounded border px-2 ${noTruck ? "border-black/10 bg-black/5 dark:border-white/10 dark:bg-white/5" : "border-black/20 bg-white dark:border-white/20 dark:bg-transparent"}`}>
                              <span className="text-black/50 dark:text-white/50">$</span>
                              <input
                                inputMode="decimal"
                                disabled={noTruck || saving === k}
                                value={noTruck ? "" : shown}
                                placeholder={noTruck ? "No truck" : "—"}
                                onChange={(e) => setDrafts((d) => ({ ...d, [k]: e.target.value }))}
                                onBlur={() => commitPrice(c.id, t.type)}
                                onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                                className="w-full min-w-[4rem] bg-transparent px-1 py-1.5 outline-none disabled:cursor-not-allowed"
                                aria-label={`${c.name} ${t.label} price`}
                              />
                            </div>
                            <label className="mt-1 flex cursor-pointer items-center gap-1.5 text-xs text-black/60 dark:text-white/60">
                              <input
                                type="checkbox"
                                checked={noTruck}
                                disabled={saving === k}
                                onChange={(e) => void save(c.id, t.type, null, e.target.checked)}
                              />
                              No truck
                            </label>
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-right">
                        <button type="button" onClick={() => void toggleHistory(c.id)} className="text-xs font-medium text-green-700 hover:underline dark:text-green-400">
                          {historyFor === c.id ? "Hide history" : "History"}
                        </button>
                      </td>
                    </tr>
                    {historyFor === c.id && (
                      <tr className="bg-black/[0.03] dark:bg-white/[0.04]">
                        <td colSpan={5} className="px-3 py-2">
                          {history === null ? (
                            <p className="text-xs text-black/50">Loading...</p>
                          ) : history.length === 0 ? (
                            <p className="text-xs text-black/50">No changes recorded yet.</p>
                          ) : (
                            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
                              {history.map((h) => (
                                <li key={h.id} className="flex flex-wrap gap-x-3">
                                  <span className="w-24 text-black/50 dark:text-white/50">{formatTimestampSlash(h.changed_at)}</span>
                                  <span className="w-44 font-medium">{TRUCK_LABEL[h.truck_type]}</span>
                                  <span>{h.no_truck ? "No truck" : h.price === null ? "Price cleared" : `$${Number(h.price).toLocaleString("en-US", { maximumFractionDigits: 2 })}`}</span>
                                  <span className="text-black/40 dark:text-white/40">{h.changed_by ?? ""}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

