"use client";

import { useState } from "react";
import { formatDateSlash } from "@/lib/dates";
import { money } from "@/lib/repacks";
import type { RepackRequest } from "@/lib/repackRequests";

// What the warehouse charges per case for each kind of repack, built from the prices saved on the repack requests
// (grouped by the name given when the price is saved).
export default function RepackPricesPanel({ requests }: { requests: RepackRequest[] }) {
  const [openName, setOpenName] = useState<string | null>(null);

  const priced = requests.filter((r) => r.price_per_case !== null && r.status !== "cancelled");
  const groups = new Map<string, { name: string; rows: RepackRequest[] }>();
  for (const r of priced) {
    const name = r.name?.trim() || "(not named yet)";
    const key = name.toLowerCase();
    const g = groups.get(key) ?? { name, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  const list = [...groups.values()]
    .map((g) => {
      const rows = [...g.rows].sort((a, b) => b.requested_on.localeCompare(a.requested_on) || (b.repack_no ?? "").localeCompare(a.repack_no ?? ""));
      const prices = rows.map((r) => Number(r.price_per_case));
      return { name: g.name, rows, latest: prices[0], low: Math.min(...prices), high: Math.max(...prices) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  if (list.length === 0) return null;

  return (
    <section className="space-y-2 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-bold">What we pay per service</h2>
        <span className="text-xs text-black/50 dark:text-white/50">From the prices saved on repack requests, by the name given to the repack.</span>
      </div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-black/50 dark:text-white/50">
          <tr>
            <th className="py-1">Service</th>
            <th>Latest $/case</th>
            <th>Range</th>
            <th>Times</th>
            <th>Last</th>
          </tr>
        </thead>
        <tbody>
          {list.map((g) => (
            <FragmentRows key={g.name} open={openName === g.name} onToggle={() => setOpenName(openName === g.name ? null : g.name)} g={g} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function FragmentRows({ g, open, onToggle }: { g: { name: string; rows: RepackRequest[]; latest: number; low: number; high: number }; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr onClick={onToggle} className="cursor-pointer border-t border-black/10 hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/5">
        <td className="py-1.5 font-medium">{g.name}</td>
        <td className="font-semibold">{money(g.latest)}</td>
        <td className="text-black/60 dark:text-white/60">{g.low === g.high ? "-" : `${money(g.low)} - ${money(g.high)}`}</td>
        <td>{g.rows.length}</td>
        <td className="text-black/60 dark:text-white/60">{formatDateSlash(g.rows[0].requested_on)}</td>
      </tr>
      {open &&
        g.rows.map((r) => (
          <tr key={r.id} className="text-xs text-black/70 dark:text-white/70">
            <td className="py-0.5 pl-4" colSpan={2}>
              <b className="font-mono">REF {r.repack_no ?? "?"}</b>
              {r.order_no ? ` - order ${r.order_no}` : ""} - {r.product}
            </td>
            <td>{money(Number(r.price_per_case))}/case</td>
            <td>{r.total_cases !== null ? `${r.total_cases} cases` : ""}</td>
            <td>{formatDateSlash(r.requested_on)}</td>
          </tr>
        ))}
    </>
  );
}
